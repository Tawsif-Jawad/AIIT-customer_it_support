import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { test, type TestContext } from 'node:test';
import { runBoundedCleanup } from '../apps/worker/src/bounded-cleanup.ts';
import { executeStructuredRegistryCommand } from '../apps/worker/src/device-agent.ts';
import { getRegistryCommand, parseCleanupReport, sanitizeTerminalOutput } from '../packages/shared/src/index.ts';

// Disposable filesystem fixtures only. Nothing outside a fresh mkdtemp directory is touched.
// The 24-hour age rule is exercised by passing the evaluation time (nowMs); no file timestamp is altered.
const DAY = 86_400_000;
const later = () => Date.now() + 2 * DAY;
const QUARANTINE = '.aiit-cleanup-quarantine';

function fixture(t: TestContext, files: Record<string, number> = { 'entry-000.bin': 1024, 'entry-001.bin': 2048 }) {
  const root = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'aiit-cleanup-')));
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  fs.chmodSync(root, 0o700);
  const cache = path.join(root, 'aiit-agent-cache');
  fs.mkdirSync(cache, { mode: 0o700 });
  for (const [name, size] of Object.entries(files)) fs.writeFileSync(path.join(cache, name), crypto.randomBytes(size));
  const sentinels = [path.join(root, 'employee-document.txt'), path.join(cache, '.control'), path.join(cache, 'settings.json')];
  for (const file of sentinels) fs.writeFileSync(file, 'protected ' + file);
  const digestOf = (file: string) => crypto.createHash('sha256').update(fs.readFileSync(file)).digest('hex');
  const sentinelDigests = sentinels.map(digestOf);
  const sentinelsIntact = () => sentinels.every((file, i) => fs.existsSync(file) && digestOf(file) === sentinelDigests[i]);
  const dry = (nowMs = later()) => runBoundedCleanup({ scope: 'aiit-agent-cache', mode: 'dry_run', expectedDigest: 'none', tempRootDir: root, nowMs });
  const execute = (digest: string, extra: Partial<Parameters<typeof runBoundedCleanup>[0]> = {}) =>
    runBoundedCleanup({ scope: 'aiit-agent-cache', mode: 'execute', expectedDigest: digest, tempRootDir: root, nowMs: later(), ...extra });
  const quarantined = () => fs.existsSync(path.join(root, QUARANTINE)) ? fs.readdirSync(path.join(root, QUARANTINE)) : [];
  return { root, cache, dry, execute, sentinelsIntact, quarantined, list: () => fs.readdirSync(cache).sort() };
}

test('dry run is read-only, lists only contract-eligible files and projects recovery', t => {
  const f = fixture(t);
  fs.symlinkSync(path.join(f.root, 'employee-document.txt'), path.join(f.cache, 'entry-010.bin'));
  fs.writeFileSync(path.join(f.root, 'outside.bin'), 'x');
  fs.linkSync(path.join(f.root, 'outside.bin'), path.join(f.cache, 'entry-011.bin'));
  const before = f.list();
  const { exitCode, report } = f.dry();
  assert.equal(exitCode, 0);
  assert.equal(report.outcome, 'MANIFEST_READY');
  assert.equal(report.files, 2);
  assert.equal(report.bytes, 3072);
  assert.deepEqual(report.excluded, { otherNames: 2, notRegular: 1, multiLink: 1, foreignOwner: 0, otherDevice: 0, tooRecent: 0, overLimit: 0, unreadable: 0 });
  const projection = report.projection as { projectedFreeBytes: number; meetsRecoveryCriterion: boolean };
  assert.equal(projection.projectedFreeBytes, (report.before as { freeBytes: number }).freeBytes + 3072);
  assert.deepEqual(f.list(), before);
  assert.deepEqual(f.quarantined(), []);
  assert.ok(f.sentinelsIntact());
  // The sealed job output passes through terminal sanitization; the report must survive it unchanged.
  const stored = parseCleanupReport(sanitizeTerminalOutput(JSON.stringify(report) + '\n', 65_536).text);
  assert.equal(stored?.manifestDigest, report.manifestDigest);
  assert.deepEqual(stored?.projection, report.projection);
});

test('recent files are never eligible under the 24-hour minimum age', t => {
  const { report } = fixture(t).dry(Date.now());
  assert.equal(report.outcome, 'NO_ELIGIBLE_FILES');
  assert.equal((report.excluded as Record<string, number>).tooRecent, 2);
});

test('file-count and byte limits bound the manifest', t => {
  const many = Object.fromEntries(Array.from({ length: 12 }, (_, i) => [`entry-${String(i).padStart(3, '0')}.bin`, 10]));
  const byCount = fixture(t, many).dry().report;
  assert.equal(byCount.files, 10);
  assert.equal((byCount.excluded as Record<string, number>).overLimit, 2);
  const big = fixture(t, { 'entry-000.bin': 400_000, 'entry-001.bin': 400_000, 'entry-002.bin': 400_000 }).dry().report;
  assert.equal(big.files, 2);
  assert.equal(big.bytes, 800_000);
});

test('execute removes exactly the reviewed files via quarantine and leaves protected data unchanged', t => {
  const f = fixture(t);
  const run = f.execute(String(f.dry().report.manifestDigest));
  assert.equal(run.exitCode, 0);
  assert.equal(run.report.outcome, 'COMPLETED');
  assert.deepEqual(run.report.removed, ['entry-000.bin', 'entry-001.bin']);
  assert.equal(run.report.freedBytes, 3072);
  assert.deepEqual(f.list(), ['.control', 'settings.json']);
  assert.equal(fs.existsSync(path.join(f.root, QUARANTINE)), false, 'quarantine is removed when empty');
  assert.ok(f.sentinelsIntact());
});

test('a file replaced immediately before removal is never deleted: it is restored', t => {
  const f = fixture(t, { 'entry-000.bin': 10, 'entry-001.bin': 10, 'entry-002.bin': 10 });
  const digest = String(f.dry().report.manifestDigest);
  const run = f.execute(digest, {
    beforeQuarantine: name => {
      if (name !== 'entry-001.bin') return;
      const swap = path.join(f.cache, 'swap.tmp');
      fs.writeFileSync(swap, 'attacker');
      fs.renameSync(swap, path.join(f.cache, name)); // replacement after every pre-check, right before the move
    },
  });
  assert.equal(run.report.outcome, 'PARTIAL');
  assert.equal(run.report.stopCode, 'ELIGIBILITY_CHANGED');
  assert.deepEqual(run.report.removed, ['entry-000.bin']);
  assert.deepEqual(run.report.restored, ['entry-001.bin']);
  assert.equal(fs.readFileSync(path.join(f.cache, 'entry-001.bin'), 'utf8'), 'attacker', 'the replacement survives intact');
  assert.ok(fs.existsSync(path.join(f.cache, 'entry-002.bin')));
  assert.deepEqual(f.quarantined(), []);
});

test('a symlink or hard link swapped in before removal never deletes its target', t => {
  for (const kind of ['symlink', 'hardlink'] as const) {
    const f = fixture(t, { 'entry-000.bin': 10 });
    const digest = String(f.dry().report.manifestDigest);
    const victim = path.join(f.root, 'employee-document.txt');
    const run = f.execute(digest, {
      beforeQuarantine: (_name, filePath) => {
        fs.unlinkSync(filePath);
        if (kind === 'symlink') fs.symlinkSync(victim, filePath); else fs.linkSync(victim, filePath);
      },
    });
    assert.equal(run.report.outcome, 'ELIGIBILITY_CHANGED', kind);
    assert.deepEqual(run.report.removed, [], kind);
    assert.ok(f.sentinelsIntact(), `${kind}: protected file unchanged`);
  }
});

test('directory replacement and changed filesystem identity remove nothing', t => {
  const f = fixture(t, { 'entry-000.bin': 10 });
  const digest = String(f.dry().report.manifestDigest);
  // Directory swap (only the agent or root can do this under the controlled-root rule).
  const run = f.execute(digest, {
    beforeQuarantine: () => {
      fs.renameSync(f.cache, f.cache + '.moved');
      fs.mkdirSync(f.cache, { mode: 0o700 });
      fs.copyFileSync(path.join(f.cache + '.moved', 'entry-000.bin'), path.join(f.cache, 'entry-000.bin'));
    },
  });
  assert.equal(run.report.outcome, 'ELIGIBILITY_CHANGED');
  assert.deepEqual(run.report.removed, []);
  assert.ok(fs.existsSync(path.join(f.cache + '.moved', 'entry-000.bin')), 'the reviewed original is untouched');
  assert.ok(fs.existsSync(path.join(f.cache, 'entry-000.bin')), 'the copy is restored, not deleted');

  // Cache root replaced by a look-alike after review: the manifest digest no longer matches.
  const g = fixture(t, { 'entry-000.bin': 10 });
  const reviewed = String(g.dry().report.manifestDigest);
  const moved = g.root + '.old';
  fs.renameSync(g.root, moved);
  t.after(() => fs.rmSync(moved, { recursive: true, force: true }));
  fs.cpSync(moved, g.root, { recursive: true });
  assert.equal(g.execute(reviewed).report.outcome, 'ELIGIBILITY_CHANGED');
});

test('tampered manifests and malformed requests remove nothing', t => {
  const f = fixture(t);
  const digest = String(f.dry().report.manifestDigest);
  assert.equal(f.execute(digest.replace(/^./, c => (c === 'a' ? 'b' : 'a'))).report.outcome, 'ELIGIBILITY_CHANGED');
  fs.writeFileSync(path.join(f.cache, 'entry-000.bin'), crypto.randomBytes(1024));
  assert.equal(f.execute(digest).report.outcome, 'ELIGIBILITY_CHANGED');
  for (const [scope, mode, value] of [['../etc', 'execute', digest], ['aiit-agent-cache', 'delete', digest],
    ['aiit-agent-cache', 'execute', 'none'], ['aiit-agent-cache', 'dry_run', digest]]) {
    assert.equal(runBoundedCleanup({ scope, mode, expectedDigest: value, tempRootDir: f.root }).report.outcome, 'MANIFEST_INVALID');
  }
  assert.equal(f.list().filter(name => name.startsWith('entry-')).length, 2);
  assert.ok(f.sentinelsIntact());
});

test('only an agent-controlled cache root is accepted', t => {
  const f = fixture(t);
  assert.equal(runBoundedCleanup({ scope: 'aiit-agent-cache', mode: 'dry_run', expectedDigest: 'none', tempRootDir: f.root,
    agentUid: (process.getuid?.() ?? 0) + 4242 }).report.outcome, 'SCOPE_UNSAFE');
  fs.chmodSync(f.root, 0o770);
  assert.equal(f.dry().report.outcome, 'SCOPE_UNSAFE');
  fs.chmodSync(f.root, 0o700);
  fs.chmodSync(f.cache, 0o777);
  assert.equal(f.dry().report.outcome, 'SCOPE_UNSAFE');
  fs.chmodSync(f.cache, 0o700);
  const elsewhere = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'aiit-elsewhere-')));
  t.after(() => fs.rmSync(elsewhere, { recursive: true, force: true }));
  fs.renameSync(f.cache, path.join(elsewhere, 'real'));
  fs.symlinkSync(path.join(elsewhere, 'real'), f.cache);
  assert.equal(f.dry().report.outcome, 'SCOPE_UNSAFE');
});

test('a failure after quarantine holds the entry, reports uncertainty and blocks every later run', t => {
  const f = fixture(t, { 'entry-000.bin': 10, 'entry-001.bin': 10 });
  const digest = String(f.dry().report.manifestDigest);
  const run = f.execute(digest, {
    afterQuarantine: (name, parked) => { if (name === 'entry-001.bin') fs.chmodSync(parked, 0o000); },
  });
  if (process.getuid?.() === 0) return; // root ignores the permission; this case is meaningful for the unprivileged agent
  assert.equal(run.report.outcome, 'OUTCOME_UNCERTAIN');
  assert.deepEqual(run.report.removed, ['entry-000.bin']);
  assert.deepEqual(run.report.heldInQuarantine, ['entry-001.bin']);
  assert.equal(f.quarantined().length, 1, 'held, not deleted');
  const next = f.execute(digest);
  assert.equal(next.report.outcome, 'OUTCOME_UNCERTAIN', 'no automatic retry until reconciled');
  assert.equal(f.dry().report.outcome, 'OUTCOME_UNCERTAIN', 'even the dry run refuses until reconciled');
});

test('lease, permission, deadline and empty cases are explicit and conservative', t => {
  const f = fixture(t);
  const digest = String(f.dry().report.manifestDigest);
  fs.writeFileSync(path.join(f.cache, '.writer-lease'), '');
  assert.equal(f.execute(digest).report.outcome, 'LEASE_HELD');
  fs.unlinkSync(path.join(f.cache, '.writer-lease'));
  assert.deepEqual(f.quarantined(), []);

  const partial = f.execute(digest, {
    beforeQuarantine: name => { if (name === 'entry-001.bin') throw Object.assign(new Error('denied'), { code: 'EACCES' }); },
  });
  assert.equal(partial.report.outcome, 'PARTIAL');
  assert.equal(partial.report.stopCode, 'PERMISSION_DENIED');
  assert.deepEqual(partial.report.removed, ['entry-000.bin']);
  assert.notEqual(partial.exitCode, 0);

  const g = fixture(t);
  const timed = g.execute(String(g.dry().report.manifestDigest), { deadlineMs: Date.now() - 1 });
  assert.equal(timed.report.outcome, 'TIMED_OUT');
  assert.deepEqual(timed.report.removed, []);
  assert.equal(fixture(t, {}).dry().report.outcome, 'NO_ELIGIBLE_FILES');
});

test('the agent runs the read-only manifest; superseded and disabled cleanup versions cannot execute', async t => {
  const f = fixture(t);
  const options = { timeoutMs: 10_000, maxOutputBytes: 65_536, tempRootDir: f.root };
  const manifest = await executeStructuredRegistryCommand('diag.system.cleanup_manifest', '1.1.0', 'linux', { tempScope: 'aiit-agent-cache' }, options);
  assert.equal(manifest.exitCode, 0);
  assert.equal(JSON.parse(manifest.stdout).outcome, 'NO_ELIGIBLE_FILES'); // real clock: fixture files are seconds old
  for (const [id, version, params] of [
    ['repair.system.cleanup_approved_temp', '1.3.0', { tempScope: 'aiit-agent-cache', manifestDigest: 'a'.repeat(64) }],
    ['repair.system.cleanup_approved_temp', '1.2.0', {}],
    ['diag.system.cleanup_manifest', '1.0.0', {}],
  ] as const) {
    const res = await executeStructuredRegistryCommand(id, version, 'linux', params, options);
    assert.equal(res.exitCode, 126, `${id}@${version}`);
  }
  assert.equal(getRegistryCommand('repair.system.cleanup_approved_temp', '1.3.0')!.enabled, false);
  assert.equal(f.list().filter(name => name.startsWith('entry-')).length, 2);
});

test('image-scoped agent activation runs 1.3.0 only; superseded versions stay refused', async t => {
  const f = fixture(t);
  const prior = process.env.AIIT_AGENT_SCOPED_ACTIVATION;
  process.env.AIIT_AGENT_SCOPED_ACTIVATION = 'repair.system.cleanup_approved_temp@1.3.0,repair.system.cleanup_approved_temp@1.2.0,repair.system.cleanup_approved_temp@1.0.0';
  t.after(() => { if (prior === undefined) delete process.env.AIIT_AGENT_SCOPED_ACTIVATION; else process.env.AIIT_AGENT_SCOPED_ACTIVATION = prior; });
  const options = { timeoutMs: 10_000, maxOutputBytes: 65_536, tempRootDir: f.root };
  const run = await executeStructuredRegistryCommand('repair.system.cleanup_approved_temp', '1.3.0', 'linux',
    { tempScope: 'aiit-agent-cache', manifestDigest: 'a'.repeat(64) }, options);
  assert.equal(JSON.parse(run.stdout).outcome, 'ELIGIBILITY_CHANGED', 'activated, and still bound to a reviewed manifest');
  for (const version of ['1.2.0', '1.0.0']) {
    assert.equal((await executeStructuredRegistryCommand('repair.system.cleanup_approved_temp', version, 'linux', { tempScope: 'aiit-agent-cache' }, options)).exitCode, 126);
  }
  assert.equal(f.list().filter(name => name.startsWith('entry-')).length, 2);
});

test('restoration never overwrites: a name collision keeps the replacement in quarantine and the new file intact', t => {
  const f = fixture(t, { 'entry-000.bin': 10 });
  const digest = String(f.dry().report.manifestDigest);
  const run = f.execute(digest, {
    beforeQuarantine: (_name, filePath) => { fs.unlinkSync(filePath); fs.writeFileSync(filePath, 'replacement'); },
    afterQuarantine: (name) => fs.writeFileSync(path.join(f.cache, name), 'newer file at the same name'),
  });
  assert.equal(run.report.outcome, 'OUTCOME_UNCERTAIN');
  assert.deepEqual(run.report.removed, []);
  assert.deepEqual(run.report.heldInQuarantine, ['entry-000.bin']);
  assert.equal(fs.readFileSync(path.join(f.cache, 'entry-000.bin'), 'utf8'), 'newer file at the same name');
  assert.equal(f.quarantined().length, 1);
  const held = path.join(f.root, QUARANTINE, f.quarantined()[0]);
  assert.equal(fs.readFileSync(held, 'utf8'), 'replacement', 'the replacement is preserved, not deleted');
});

test('a pre-existing quarantine path that is not an agent-made directory stops the run with nothing removed', t => {
  const f = fixture(t, { 'entry-000.bin': 10 });
  const digest = String(f.dry().report.manifestDigest);
  const elsewhere = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'aiit-q-')));
  t.after(() => fs.rmSync(elsewhere, { recursive: true, force: true }));
  fs.symlinkSync(elsewhere, path.join(f.root, QUARANTINE));
  const run = f.execute(digest);
  assert.notEqual(run.report.outcome, 'COMPLETED');
  assert.ok(fs.existsSync(path.join(f.cache, 'entry-000.bin')));
  assert.deepEqual(fs.readdirSync(elsewhere), []);
});
