/**
 * Canonical manifest digest for repair.system.cleanup_approved_temp@1.1.0.
 * Shared by the device agent (which derives it) and the AIIT autonomous engine (which re-derives it
 * from the reported manifest before binding it into the execute envelope).
 */
import crypto from 'node:crypto';

export interface CleanupPilotCandidate { name: string; ino: number; bytes: number; ctimeSec: number; sha256: string }

export function cleanupPilotManifestDigest(directory: { dev: number; ino: number }, candidates: readonly CleanupPilotCandidate[]): string {
  const canonical = JSON.stringify({
    v: 1,
    directory: { dev: directory.dev, ino: directory.ino },
    candidates: candidates.map(c => [c.name, c.ino, c.bytes, c.ctimeSec, c.sha256]),
  });
  return crypto.createHash('sha256').update(canonical).digest('hex');
}
