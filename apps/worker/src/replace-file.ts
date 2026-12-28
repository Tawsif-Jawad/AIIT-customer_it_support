/**
 * Moves a finished temporary file over its target. On Windows a virus scanner, or the tray while it reads the file, can hold
 * the target for a moment and the rename then fails with EPERM, EACCES or EBUSY, so it is tried again for up to half a second.
 * The temporary file never stays behind.
 */
import fs from 'node:fs';

const pause = (ms: number) => { Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, ms); };

export function replaceFile(temporary: string, target: string, rename: (from: string, to: string) => void = fs.renameSync): void {
  for (let attempt = 1; ; attempt++) {
    try { rename(temporary, target); return; } catch (error) {
      if (attempt < 6 && ['EPERM', 'EACCES', 'EBUSY'].includes((error as NodeJS.ErrnoException).code ?? '')) { pause(20 * attempt); continue; }
      fs.rmSync(temporary, { force: true });
      throw error;
    }
  }
}
