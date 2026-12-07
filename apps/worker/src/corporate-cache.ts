import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import { createHash } from 'node:crypto';
import type { SupportedPlatform } from '../../../packages/shared/src/terminal-contracts.ts';
import type { ExecCommandFn } from './telemetry/types.ts';
import { queryWindows } from './telemetry/windows.ts';

const maxFiles = 100;
const maxBytes = 64 * 1024 * 1024;
const approvedScope = 'aiit-corporate-app-cache';

type EntrySnapshot = { id: string; files: number; bytes: number };
type CacheManifest = EntrySnapshot & { rootId: string };

function fileIdentity(stat: fs.BigIntStats) {
  return `${stat.dev}:${stat.ino}`;
}

async function privateDirectory(dir: string, platform: SupportedPlatform, execCommand: ExecCommandFn) {
  const stat = fs.lstatSync(dir, { bigint: true });
  if (!stat.isDirectory() || stat.isSymbolicLink() || fs.realpathSync(dir) !== dir || stat.ino === 0n) return null;
  if (platform !== 'windows') {
    return process.getuid && stat.uid === BigInt(process.getuid()) && (stat.mode & 0o077n) === 0n ? stat : null;
  }
  const encoded = Buffer.from(dir).toString('base64');
  // Windows mode bits do not prove privacy. Require an ACL restricted to the agent, SYSTEM and local Administrators.
  const allowed = await queryWindows({ execCommand },
    `$p=[Text.Encoding]::UTF8.GetString([Convert]::FromBase64String('${encoded}')); ` +
    '$self=[Security.Principal.WindowsIdentity]::GetCurrent().User.Value; $acl=Get-Acl -LiteralPath $p; ' +
    '$users=@($self,\'S-1-5-18\',\'S-1-5-32-544\'); $sid=[Security.Principal.SecurityIdentifier]; ' +
    '$untrusted=@($acl.GetAccessRules($true,$true,$sid) | Where-Object { $_.AccessControlType -eq \'Allow\' -and $_.IdentityReference.Value -notin $users }); ' +
    "($acl.GetOwner($sid).Value -eq $self -and $untrusted.Count -eq 0 -and -not ((Get-Item -LiteralPath $p).Attributes -band [IO.FileAttributes]::ReparsePoint)) | ConvertTo-Json -Compress");
  return allowed === true ? stat : null;
}

function snapshot(dir: string, stat: fs.BigIntStats): EntrySnapshot | null {
  const hash = createHash('sha256').update(fileIdentity(stat));
  let files = 0;
  let bytes = 0;
  const entries = fs.opendirSync(dir);
  const records: string[] = [];
  try {
    for (let entry = entries.readSync(); entry; entry = entries.readSync()) {
      // The company app writes only opaque cache objects, never documents or user settings, in this directory.
      if (!/^cache-[a-f0-9]{32}\.bin$/.test(entry.name) || ++files > maxFiles) return null;
      const item = fs.lstatSync(path.join(dir, entry.name), { bigint: true });
      if (!item.isFile() || item.nlink !== 1n || item.dev !== stat.dev || item.uid !== stat.uid || item.size > BigInt(maxBytes)) return null;
      bytes += Number(item.size);
      if (bytes > maxBytes) return null;
      records.push(JSON.stringify([entry.name, fileIdentity(item), String(item.size), String(item.mtimeNs), String(item.ctimeNs)]));
    }
  } finally { entries.closeSync(); }
  for (const record of records.sort()) hash.update(record);
  return { id: hash.digest('hex'), files, bytes };
}

export async function manageCorporateCache(input: {
  root?: string; scope: string; stage: 'manifest' | 'execute' | 'verify';
  platform: SupportedPlatform; execCommand: ExecCommandFn; matches: (manifest: CacheManifest) => boolean;
  signal?: AbortSignal;
}): Promise<CacheManifest | null> {
  if (!input.root || !path.isAbsolute(input.root) || input.scope !== approvedScope) return null;
  const root = path.resolve(input.root);
  if (input.platform === 'windows') {
    const profile = fs.realpathSync(os.homedir());
    if (!root.startsWith(profile + path.sep)) return null;
    for (let dir = path.dirname(root); ; dir = path.dirname(dir)) {
      if (!await privateDirectory(dir, input.platform, input.execCommand)) return null;
      if (dir === profile) break;
    }
  } else {
    for (let dir = path.dirname(root); ; dir = path.dirname(dir)) {
      const owner = fs.lstatSync(dir);
      if (!owner.isDirectory() || (owner.uid !== 0 && owner.uid !== process.getuid?.()) ||
          ((owner.mode & 0o022) !== 0 && !(owner.uid === 0 && (owner.mode & 0o1000) !== 0))) return null;
      if (path.dirname(dir) === dir) break;
    }
  }
  const target = path.join(root, approvedScope);
  const quarantine = path.join(root, approvedScope + '.quarantine');
  const rootStat = await privateDirectory(root, input.platform, input.execCommand);
  if (!rootStat) return null;
  const rootId = fileIdentity(rootStat);
  const inspect = async (dir: string) => {
    const stat = await privateDirectory(dir, input.platform, input.execCommand);
    return stat?.dev === rootStat.dev ? snapshot(dir, stat) : null;
  };
  if (input.stage === 'verify') {
    const empty = await inspect(target);
    const held = await inspect(quarantine);
    return empty?.files === 0 && held && input.matches({ rootId, ...held }) ? { rootId, ...held } : null;
  }
  // Refuse to overwrite or reuse a quarantine, including a dangling symlink.
  try { fs.lstatSync(quarantine); return null; } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== 'ENOENT') return null;
  }
  const original = await inspect(target);
  if (!original?.files) return null;
  const manifest = { rootId, ...original };
  if (input.stage === 'manifest') return manifest;
  if (!input.matches(manifest) || input.signal?.aborted) return null;

  // Both paths stay within the private same-volume root. Rename isolates the reviewed directory atomically.
  fs.renameSync(target, quarantine);
  try {
    const held = await inspect(quarantine);
    if (!held || !input.matches({ rootId, ...held }) || input.signal?.aborted) throw new Error('CACHE_CHANGED');
    fs.mkdirSync(target, { mode: 0o700 });
    return manifest;
  } catch {
    // Never replace a newly created directory or delete the quarantine on failure.
    try {
      fs.lstatSync(target);
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code === 'ENOENT') fs.renameSync(quarantine, target);
    }
    return null;
  }
}
