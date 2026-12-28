/** JSON store lease: a writer that is certainly gone never blocks the next one; a living writer is never displaced. */
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { test } from 'node:test';
import { EnterpriseDataStore, isStaleLease } from '../apps/api/src/store.ts';

const host = process.platform === 'linux' ? os.hostname() : process.platform;
const lease = (over: Record<string, unknown> = {}) => JSON.stringify({ pid: process.ppid, host, createdAt: new Date().toISOString(), id: 'x', ...over });
const deadPid = () => spawnSync(process.execPath, ['-e', '']).pid;

function fixture(t: { after(fn: () => void): void }) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'aiit-lease-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const file = path.join(dir, 'db.json');
  const store = new EnterpriseDataStore(file);
  const rename = (title: string) => store.transaction(async () => { store.getState().tickets[0].title = title; return true; });
  return { dir, file, lock: file + '.lock', store, rename };
}

test('a lease is stale only when its writer is certainly gone', () => {
  const now = Date.now(), beforeBoot = new Date(now - os.uptime() * 1000 - 60_000).toISOString();
  assert.equal(isStaleLease(lease(), now), false, 'the parent process is alive');
  assert.equal(isStaleLease(lease({ pid: process.pid }), now), false, 'this process holds it now');
  assert.equal(isStaleLease(lease({ pid: deadPid() }), now), true, 'the process is gone');
  assert.equal(isStaleLease(lease({ createdAt: beforeBoot }), now), true, 'written before this computer started');
  assert.equal(isStaleLease(lease({ pid: process.pid, createdAt: new Date(now - process.uptime() * 1000 - 60_000).toISOString() }), now), true, 'a reused pid');
  assert.equal(isStaleLease(lease({ pid: deadPid(), host: 'another-host', createdAt: beforeBoot }), now), false, 'another host cannot be judged here');
  assert.equal(isStaleLease(lease({ pid: deadPid(), host: undefined }), now), true, 'leases from before the host field');
  for (const raw of ['', 'not json', 'null', '{"pid":0}', '{"pid":"1; rm"}']) {
    assert.equal(isStaleLease(raw, now), false, 'fresh and unreadable: a writer may be about to fill it in');
    assert.equal(isStaleLease(raw, now - 61_000), true, 'old and unreadable');
  }
});

test('after a crash the next write recovers by itself and leaves nothing behind', async t => {
  const { dir, file, lock, rename } = fixture(t);
  fs.writeFileSync(lock, lease({ pid: deadPid() }));
  await rename('after the crash');
  assert.equal(new EnterpriseDataStore(file).getState().tickets[0].title, 'after the crash');
  assert.deepEqual(fs.readdirSync(dir), ['db.json']);
});

test('a living writer, a fresh unreadable lease and another recovery in progress still give PERSISTENCE_BUSY', async t => {
  const { file, lock, rename } = fixture(t);
  const before = fs.readFileSync(file, 'utf8');
  for (const held of [lease(), 'half written']) {
    fs.writeFileSync(lock, held);
    await assert.rejects(rename('must not commit'), /PERSISTENCE_BUSY/);
    assert.equal(fs.readFileSync(lock, 'utf8'), held, 'the lease is left alone');
  }
  fs.writeFileSync(lock, lease({ pid: deadPid() }));
  fs.writeFileSync(lock + '.recovery', '');
  await assert.rejects(rename('must not commit'), /PERSISTENCE_BUSY/);
  assert.equal(fs.readFileSync(file, 'utf8'), before);
  // A recovery that itself crashed does not block forever.
  const old = new Date(Date.now() - 120_000);
  fs.utimesSync(lock + '.recovery', old, old);
  await assert.rejects(rename('clears the old guard'), /PERSISTENCE_BUSY/);
  await rename('recovered');
  assert.equal(new EnterpriseDataStore(file).getState().tickets[0].title, 'recovered');
});

test('a writer whose lease was replaced commits nothing and does not remove the new lease', async t => {
  const { file, lock, store } = fixture(t);
  const before = fs.readFileSync(file, 'utf8'), other = lease();
  await assert.rejects(store.transaction(async () => {
    store.getState().tickets[0].title = 'must not commit';
    fs.writeFileSync(lock, other);
    return true;
  }), /PERSISTENCE_CONFLICT/);
  assert.equal(fs.readFileSync(file, 'utf8'), before);
  assert.equal(fs.readFileSync(lock, 'utf8'), other);
});

test('iCloud conflict copies of the data or the lease are ignored', async t => {
  const { dir, file, rename } = fixture(t);
  fs.writeFileSync(path.join(dir, 'db 2.json'), '{"broken":');
  fs.writeFileSync(path.join(dir, 'db.json 2.lock'), lease());
  await rename('unaffected');
  assert.equal(new EnterpriseDataStore(file).getState().tickets[0].title, 'unaffected');
  assert.equal(fs.readFileSync(path.join(dir, 'db 2.json'), 'utf8'), '{"broken":', 'the copy is left for a person to look at');
});
