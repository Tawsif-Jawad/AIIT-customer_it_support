/**
 * Quarantine-then-verify for allowlisted browser and mail-client cache folders.
 *
 * Only fixed, per-platform cache folders (browser HTTP / GPU cache, mail attachment / temp cache) are ever
 * considered. Profile folders, passwords, cookies, bookmarks, history, mailbox data, credentials and settings
 * are never opened: a folder that contains anything that looks like them is refused outright.
 * Execute renames each reviewed folder to a sibling quarantine on the same volume (reversible) and recreates an
 * empty 0700 folder. Nothing is deleted.
 */
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createHash } from 'node:crypto';
import type { SupportedPlatform } from '../../../packages/shared/src/terminal-contracts.ts';

export type SafeCacheKind = 'browser' | 'mail';
const maxEntries = 20_000;
const maxBytes = 2 * 1024 * 1024 * 1024;
/** Anything that looks like personal or credential data makes the whole folder ineligible. */
export const PERSONAL_DATA_PATTERN =
  /cookie|login data|logins\.json|key[34]\.db|password|bookmark|history|places\.sqlite|web data|local state|preferences|\.pst$|\.ost$|\.olm$|\.mbox$|\.emlx$|\.msf$|keychain|credential|token/i;

/** The exact folders eligible for each app. Relative to the user's home (POSIX) or %LOCALAPPDATA% (Windows). */
export function safeCacheFolders(kind: SafeCacheKind, app: string, platform: SupportedPlatform,
  env: { home?: string; localAppData?: string } = {}): string[] {
  const home = env.home ?? os.homedir();
  const local = env.localAppData ?? process.env.LOCALAPPDATA ?? path.join(home, 'AppData', 'Local');
  const map: Record<string, Partial<Record<SupportedPlatform, string[]>>> = {
    'browser:chrome': {
      macos: [path.join(home, 'Library/Caches/Google/Chrome/Default/Cache'), path.join(home, 'Library/Application Support/Google/Chrome/Default/GPUCache')],
      linux: [path.join(home, '.cache/google-chrome/Default/Cache'), path.join(home, '.config/google-chrome/Default/GPUCache')],
      windows: [path.win32.join(local, 'Google\\Chrome\\User Data\\Default\\Cache'), path.win32.join(local, 'Google\\Chrome\\User Data\\Default\\GPUCache')],
    },
    'browser:edge': {
      macos: [path.join(home, 'Library/Caches/Microsoft Edge/Default/Cache'), path.join(home, 'Library/Application Support/Microsoft Edge/Default/GPUCache')],
      linux: [path.join(home, '.cache/microsoft-edge/Default/Cache'), path.join(home, '.config/microsoft-edge/Default/GPUCache')],
      windows: [path.win32.join(local, 'Microsoft\\Edge\\User Data\\Default\\Cache'), path.win32.join(local, 'Microsoft\\Edge\\User Data\\Default\\GPUCache')],
    },
    'mail:outlook': {
      macos: [path.join(home, 'Library/Containers/com.microsoft.Outlook/Data/tmp')],
      windows: [path.win32.join(local, 'Microsoft\\Windows\\INetCache\\Content.Outlook')],
    },
    'mail:apple-mail': {
      macos: [path.join(home, 'Library/Containers/com.apple.mail/Data/Library/Mail Downloads')],
    },
  };
  return map[`${kind}:${app}`]?.[platform] ?? [];
}

type Folder = { dir: string; id: string; entries: number; bytes: number };
export type SafeCacheManifest = { folders: Folder[]; entries: number; bytes: number };

function privateFolder(dir: string, platform: SupportedPlatform) {
  const stat = fs.lstatSync(dir, { bigint: true });
  if (!stat.isDirectory() || stat.isSymbolicLink() || fs.realpathSync(dir) !== path.resolve(dir)) return null;
  if (platform !== 'windows' && process.getuid && stat.uid !== BigInt(process.getuid())) return null;
  return stat;
}

/** Walks without following links; refuses personal-looking names, foreign owners and oversized trees. */
function inspect(dir: string, platform: SupportedPlatform): Folder | null {
  let root: fs.BigIntStats | null;
  try { root = privateFolder(dir, platform); } catch { return null; }
  if (!root) return null;
  const hash = createHash('sha256').update(`${root.dev}:${root.ino}`);
  const records: string[] = [];
  let entries = 0;
  let bytes = 0;
  const walk = (current: string): boolean => {
    for (const name of fs.readdirSync(current)) {
      if (PERSONAL_DATA_PATTERN.test(name) || ++entries > maxEntries) return false;
      const full = path.join(current, name);
      const item = fs.lstatSync(full, { bigint: true });
      if (item.dev !== root!.dev) return false;
      if (platform !== 'windows' && item.uid !== root!.uid) return false;
      records.push(JSON.stringify([path.relative(dir, full), String(item.ino), String(item.size), String(item.mtimeNs)]));
      if (item.isDirectory()) { if (!walk(full)) return false; } else {
        bytes += Number(item.size);
        if (bytes > maxBytes) return false;
      }
    }
    return true;
  };
  try { if (!walk(dir)) return null; } catch { return null; }
  for (const record of records.sort()) hash.update(record);
  return { dir, id: hash.digest('hex'), entries, bytes };
}

const quarantineOf = (dir: string) => dir + '.aiit-quarantine';

export function manageSafeCache(input: {
  folders: string[]; stage: 'manifest' | 'execute' | 'verify'; platform: SupportedPlatform;
  matches: (manifest: SafeCacheManifest) => boolean; signal?: AbortSignal;
}): SafeCacheManifest | null {
  if (!input.folders.length || input.folders.some(dir => !path.isAbsolute(dir) && !path.win32.isAbsolute(dir))) return null;
  const total = (folders: Folder[]) => ({ folders, entries: folders.reduce((n, f) => n + f.entries, 0), bytes: folders.reduce((n, f) => n + f.bytes, 0) });

  if (input.stage === 'verify') {
    const held: Folder[] = [];
    for (const dir of input.folders) {
      const quarantine = inspect(quarantineOf(dir), input.platform);
      const fresh = inspect(dir, input.platform);
      if (!quarantine || !fresh) return null;
      held.push({ ...quarantine, dir });
    }
    const manifest = total(held);
    return input.matches(manifest) ? manifest : null;
  }

  const folders: Folder[] = [];
  for (const dir of input.folders) {
    try { fs.lstatSync(quarantineOf(dir)); return null; } catch (error) { if ((error as NodeJS.ErrnoException).code !== 'ENOENT') return null; }
    const folder = inspect(dir, input.platform);
    if (!folder) return null;
    folders.push(folder);
  }
  const manifest = total(folders);
  if (!manifest.entries) return null;
  if (input.stage === 'manifest') return manifest;
  if (!input.matches(manifest) || input.signal?.aborted) return null;

  const moved: string[] = [];
  try {
    for (const dir of input.folders) {
      fs.renameSync(dir, quarantineOf(dir));
      moved.push(dir);
      const held = inspect(quarantineOf(dir), input.platform);
      if (!held || held.id !== folders.find(f => f.dir === dir)!.id || input.signal?.aborted) throw new Error('CACHE_CHANGED');
      fs.mkdirSync(dir, { mode: 0o700 });
    }
    return manifest;
  } catch {
    for (const dir of moved.reverse()) {
      try { fs.rmdirSync(dir); } catch { /* keep a non-empty replacement */ }
      try { fs.lstatSync(dir); } catch { try { fs.renameSync(quarantineOf(dir), dir); } catch { /* left in quarantine for IT */ } }
    }
    return null;
  }
}
