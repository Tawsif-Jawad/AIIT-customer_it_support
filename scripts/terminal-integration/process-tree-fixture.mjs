import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { once } from 'node:events';
import fs from 'node:fs';
import { setTimeout as sleep } from 'node:timers/promises';
import { terminateAgentProcessTree } from '../../apps/worker/src/device-agent.ts';

function live(pid) {
  if (!pid) return false;
  try {
    process.kill(pid, 0);
    if (process.platform !== 'linux') return true;
    return !/\) Z /.test(fs.readFileSync(`/proc/${pid}/stat`, 'utf8'));
  } catch (error) {
    if (['ENOENT', 'ESRCH'].includes(error.code)) return false;
    throw error;
  }
}

for (const trigger of ['cancel', 'timeout']) {
  const parent = spawn(process.execPath, ['-e', `
    const child = require('node:child_process').spawn(process.execPath, ['-e', 'setTimeout(() => {}, 15000)'], {stdio:'ignore'});
    console.log(child.pid);
    setTimeout(() => {}, 15000);
  `], { detached: process.platform !== 'win32', stdio: ['ignore', 'pipe', 'inherit'] });
  const closed = once(parent, 'close');
  let descendant;
  try {
    const [chunk] = await Promise.race([
      once(parent.stdout, 'data'),
      closed.then(() => { throw new Error('Fixture parent exited before announcing its descendant.'); }),
    ]);
    descendant = Number(chunk.toString().trim());
    assert.ok(descendant > 0 && live(parent.pid) && live(descendant));
    const controller = new AbortController();
    controller.signal.addEventListener('abort', () => terminateAgentProcessTree(parent), { once: true });
    if (trigger === 'cancel') controller.abort();
    else await sleep(100).then(() => terminateAgentProcessTree(parent));
    const [exitCode, signal] = await closed;
    for (let i = 0; i < 20 && live(descendant); i++) await sleep(50);
    const result = { trigger, exitCode, signal, parentStopped: !live(parent.pid), descendantStopped: !live(descendant) };
    console.log(JSON.stringify(result));
    assert.ok(result.parentStopped && result.descendantStopped);
  } finally {
    if (live(parent.pid)) parent.kill('SIGKILL');
    if (descendant && live(descendant)) process.kill(descendant, 'SIGKILL');
  }
}
