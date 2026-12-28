/**
 * Runs a test on a fixed date inside the cleanup pilot window. The window's end (10 December 2026, 18:00 Asia/Dhaka) is a
 * production safety limit, so tests move their own clock instead of that limit.
 *
 * The agent judges the age of cache entries by kernel ctime, which a test cannot set. Files written after this call
 * therefore report a ctime moved by the same offset as the clock; inode, size, links and content stay real.
 */
import fs from 'node:fs';
import { mock } from 'node:test';

export const PILOT_TEST_NOW = Date.parse('2026-12-10T06:00:00.000Z');

export function pinPilotClock() {
  const offset = PILOT_TEST_NOW - Date.now();
  const lstatSync = fs.lstatSync;
  const stat = mock.method(fs, 'lstatSync', ((...args: Parameters<typeof lstatSync>) => {
    const result = lstatSync(...args);
    if (result && typeof result.ctimeMs === 'number') result.ctimeMs += offset;
    return result;
  }) as typeof lstatSync);
  mock.timers.enable({ apis: ['Date'], now: PILOT_TEST_NOW });
  return {
    /** Moves the clock to this many milliseconds after the pinned start. */
    set: (elapsedMs: number) => mock.timers.setTime(PILOT_TEST_NOW + elapsedMs),
    restore: () => { mock.timers.reset(); stat.mock.restore(); },
  };
}
