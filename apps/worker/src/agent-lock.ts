/**
 * One agent per enrollment. Two agents that share one credential file would overwrite each other's replay ledger and send
 * every reading twice, which happens when an app, a scheduled task and a terminal each start one.
 *
 * The lock is a small file next to the credential file with the process id of the running agent, touched every 10 seconds.
 * It is free when that process has ended, or when it has not been touched for a minute (the id was reused after a crash).
 */
import fs from 'node:fs';
import { randomUUID } from 'node:crypto';

const TOUCH_MS = 10_000;
const STALE_MS = 60_000;

function alive(pid: number): boolean {
  try { process.kill(pid, 0); return true; } catch (error) { return (error as NodeJS.ErrnoException).code === 'EPERM'; }
}

/** Takes the lock and returns its release function, or null while another agent holds it. */
export function takeAgentLock(statePath: string, nowMs = Date.now()): (() => void) | null {
  const file = statePath + '.lock';
  const owner = `${process.pid} ${randomUUID()}`;
  for (let attempt = 0; attempt < 2; attempt++) {
    try {
      fs.writeFileSync(file, owner, { flag: 'wx', mode: 0o600 });
      const touch = setInterval(() => { try { const now = new Date(); fs.utimesSync(file, now, now); } catch { /* the next touch tries again */ } }, TOUCH_MS);
      touch.unref();
      return () => {
        clearInterval(touch);
        try { if (fs.readFileSync(file, 'utf8') === owner) fs.rmSync(file, { force: true }); } catch { /* already gone */ }
      };
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== 'EEXIST') throw error;
      try {
        const pid = Number(fs.readFileSync(file, 'utf8').split(' ')[0]);
        if (Number.isInteger(pid) && pid > 0 && alive(pid) && nowMs - fs.statSync(file).mtimeMs < STALE_MS) return null;
        fs.rmSync(file, { force: true });
      } catch (gone) { if ((gone as NodeJS.ErrnoException).code !== 'ENOENT') return null; }
    }
  }
  return null;
}

/** Waits for the lock a little longer than a stale one lasts, so a restart right after a crash still starts. */
export async function waitForAgentLock(statePath: string, waitMs = STALE_MS + 15_000, onWait: () => void = () => {}): Promise<(() => void) | null> {
  const deadline = Date.now() + waitMs;
  for (let told = false; ; told = true) {
    const release = takeAgentLock(statePath);
    if (release) return release;
    if (Date.now() >= deadline) return null;
    if (!told) onWait();
    await new Promise(resolve => setTimeout(resolve, Math.min(1000, Math.max(1, deadline - Date.now()))));
  }
}
