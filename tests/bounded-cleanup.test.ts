import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { test, type TestContext } from 'node:test';
import { runBoundedCleanup } from '../apps/worker/src/bounded-cleanup.ts';
import { executeStructuredRegistryCommand } from '../apps/worker/src/device-agent.ts';

// Disposable filesystem fixtures only. Nothing outside a fresh mkdtemp directory is touched.
const DAY = 86_400_000;
const later = () => Date.now() + 2 * DAY;

function fixture(t: TestContext, files: Record<string, number> = { 'entry-000.bin': 1024, 'entry-001.bin': 2048 }) {
  const root = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'aiit-cleanup-')));
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  const cache = path.join(root, 'aiit-agent-cache');
  fs.mkdirSync(cache, { mode: 0o700 });
  for (const [name, size] of Object.entries(files)) fs.writeFileSync(path.join(cache, name), crypto.randomBytes(size));
  // Protected sentinels: outside the cache, a control file inside it, and a non-contract name inside it.
  const sentinels = [path.join(root, 'employee-document.txt'), path.join(cache, '.control'), path.join(cache, 'settings.json')];
  for (const file of sentinels) fs.writeFileSync(file, 'protected ' + file);
  const digestOf = (file: string) => crypto.createHash('sha256').update(fs.readFileSync(file)).digest('hex');
  const sentinelDigests = sentinels.map(digestOf);
  const sentinelsIntact = () => sentinels.every((file, i) => fs.existsSync(file) && digestOf(file) === sentinelDigests[i]);
  const dry = (nowMs = later()) => runBoundedCleanup({ scope: 'aiit-agent-cache', mode: 'dry_run', expectedDigest: 'none', tempRootDir: root, nowMs });
  const execute = (digest: string, extra: Partial<Parameters<typeof runBoundedCleanup>[0]> = {}) =>
    runBoundedCleanup({ scope: 'aiit-agent-cache', mode: 'execute', expectedDigest: digest, tempRootDir: root, nowMs: later(), ...extra });
  return { root, cache, dry, execute, sentinelsIntact, list: () => fs.readdirSync(cache).sort() };
}

test('dry run is read-only and lists only contract-eligible files with exclusion counts', t => {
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
  assert.match(String(report.manifestDigest), /^[a-f0-9]{64}$/);
  assert.deepEqual(f.list(), before);
  assert.ok(f.sentinelsIntact());
});

test('recent files are never eligible under the 24-hour minimum age', t => {
  const f = fixture(t);
  const { report } = f.dry(Date.now());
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
  assert.equal((big.excluded as Record<string, number>).overLimit, 1);
});

test('execute removes exactly the reviewed files and leaves protected data unchanged', t => {
  const f = fixture(t);
  const { report } = f.dry();
  const run = f.execute(String(report.manifestDigest));
  assert.equal(run.exitCode, 0);
  assert.equal(run.report.outcome, 'COMPLETED');
  assert.deepEqual(run.report.removed, ['entry-000.bin', 'entry-001.bin']);
  assert.equal(run.report.freedBytes, 3072);
  assert.deepEqual(f.list(), ['.control', 'settings.json']);
  assert.ok(f.sentinelsIntact());
  assert.equal(fs.existsSync(path.join(f.cache, '.writer-lease')), false);
});

test('tampered or superseded manifests remove nothing', t => {
  const f = fixture(t);
  const { report } = f.dry();
  const tampered = String(report.manifestDigest).replace(/^./, c => (c === 'a' ? 'b' : 'a'));
  assert.equal(f.execute(tampered).report.outcome, 'ELIGIBILITY_CHANGED');
  fs.writeFileSync(path.join(f.cache, 'entry-000.bin'), crypto.randomBytes(1024)); // same size, new content and ctime
  assert.equal(f.execute(String(report.manifestDigest)).report.outcome, 'ELIGIBILITY_CHANGED');
  assert.equal(f.list().filter(name => name.startsWith('entry-')).length, 2);
  for (const [scope, mode, digest] of [['../etc', 'execute', report.manifestDigest], ['aiit-agent-cache', 'delete', report.manifestDigest],
    ['aiit-agent-cache', 'execute', 'none'], ['aiit-agent-cache', 'dry_run', report.manifestDigest]]) {
    assert.equal(runBoundedCleanup({ scope: String(scope), mode: String(mode), expectedDigest: String(digest), tempRootDir: f.root }).report.outcome, 'MANIFEST_INVALID');
  }
  assert.ok(f.sentinelsIntact());
});

test('unsafe scopes are refused: symlinked or world-writable cache directory', t => {
  const f = fixture(t);
  fs.chmodSync(f.cache, 0o777);
  assert.equal(f.dry().report.outcome, 'SCOPE_UNSAFE');
  fs.chmodSync(f.cache, 0o700);
  const elsewhere = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'aiit-elsewhere-')));
  t.after(() => fs.rmSync(elsewhere, { recursive: true, force: true }));
  fs.renameSync(f.cache, path.join(elsewhere, 'real'));
  fs.symlinkSync(path.join(elsewhere, 'real'), f.cache);
  assert.equal(f.dry().report.outcome, 'SCOPE_UNSAFE');
});

test('file replacement after review stops the run and reports the partial result exactly', t => {
  const f = fixture(t, { 'entry-000.bin': 10, 'entry-001.bin': 10, 'entry-002.bin': 10 });
  const { report } = f.dry();
  const run = f.execute(String(report.manifestDigest), {
    beforeUnlink: name => {
      if (name === 'entry-001.bin') {
        const swap = path.join(f.cache, 'swap.tmp');
        fs.writeFileSync(swap, 'attacker');
        fs.renameSync(swap, path.join(f.cache, name));
      }
    },
  });
  assert.equal(run.report.outcome, 'PARTIAL');
  assert.equal(run.report.stopCode, 'ELIGIBILITY_CHANGED');
  assert.deepEqual(run.report.removed, ['entry-000.bin']);
  assert.equal(fs.readFileSync(path.join(f.cache, 'entry-001.bin'), 'utf8'), 'attacker');
  assert.ok(fs.existsSync(path.join(f.cache, 'entry-002.bin')));
});

test('directory replacement during the run stops further removal', t => {
  const g = fixture(t, { 'entry-000.bin': 10, 'entry-001.bin': 10 });
  const manifest = g.dry().report;
  // Swap the whole cache directory for a look-alike immediately after the first unlink.
  const result = g.execute(String(manifest.manifestDigest), { beforeUnlink: name => { if (name === 'entry-000.bin') queueSwap(g.cache); } });
  assert.equal(result.report.outcome, 'PARTIAL');
  assert.equal(result.report.stopCode, 'SCOPE_CHANGED');
  assert.deepEqual(result.report.removed, ['entry-000.bin']);
  assert.ok(fs.existsSync(path.join(g.cache, 'entry-001.bin')));
});

let pendingSwap: string | null = null;
function queueSwap(cache: string) { pendingSwap = cache; }
// The swap must happen between files, after entry-000's unlink. Patch unlink order by wrapping fs.unlinkSync once.
const originalUnlink = fs.unlinkSync;
(fs as { unlinkSync: typeof fs.unlinkSync }).unlinkSync = (target: fs.PathLike) => {
  originalUnlink(target);
  if (pendingSwap && String(target).startsWith(pendingSwap + path.sep)) {
    const cache = pendingSwap;
    pendingSwap = null;
    fs.renameSync(cache, cache + '.moved');
    fs.mkdirSync(cache, { mode: 0o700 });
    for (const entry of fs.readdirSync(cache + '.moved')) fs.copyFileSync(path.join(cache + '.moved', entry), path.join(cache, entry));
  }
};

test('a held writer lease or an interrupted earlier run blocks cleanup until reconciled', t => {
  const f = fixture(t);
  const { report } = f.dry();
  fs.writeFileSync(path.join(f.cache, '.writer-lease'), '');
  const run = f.execute(String(report.manifestDigest));
  assert.equal(run.report.outcome, 'LEASE_HELD');
  assert.equal(f.list().filter(name => name.startsWith('entry-')).length, 2);
});

test('permission failures part-way report a partial result; deadlines and empty manifests are explicit', t => {
  const f = fixture(t);
  const { report } = f.dry();
  const partial = f.execute(String(report.manifestDigest), {
    beforeUnlink: name => { if (name === 'entry-001.bin') throw Object.assign(new Error('denied'), { code: 'EACCES' }); },
  });
  assert.equal(partial.report.outcome, 'PARTIAL');
  assert.equal(partial.report.stopCode, 'PERMISSION_DENIED');
  assert.deepEqual(partial.report.removed, ['entry-000.bin']);
  assert.notEqual(partial.exitCode, 0);

  const g = fixture(t);
  const timed = g.execute(String(g.dry().report.manifestDigest), { deadlineMs: Date.now() - 1 });
  assert.equal(timed.report.outcome, 'TIMED_OUT');
  assert.deepEqual(timed.report.removed, []);

  const empty = fixture(t, {});
  assert.equal(empty.dry().report.outcome, 'NO_ELIGIBLE_FILES');
});

test('the agent runs the read-only manifest but rejects the disabled bounded repair', async t => {
  const f = fixture(t);
  const options = { timeoutMs: 10_000, maxOutputBytes: 65_536, tempRootDir: f.root };
  const manifest = await executeStructuredRegistryCommand('diag.system.cleanup_manifest', '1.0.0', 'linux', { tempScope: 'aiit-agent-cache' }, options);
  assert.equal(manifest.exitCode, 0);
  assert.equal(JSON.parse(manifest.stdout).outcome, 'NO_ELIGIBLE_FILES'); // real clock: fixture files are seconds old
  const repair = await executeStructuredRegistryCommand('repair.system.cleanup_approved_temp', '1.2.0', 'linux',
    { tempScope: 'aiit-agent-cache', manifestDigest: 'a'.repeat(64) }, options);
  assert.equal(repair.exitCode, 126);
  assert.match(repair.stderr, /disabled/);
  assert.equal(f.list().filter(name => name.startsWith('entry-')).length, 2);
});
