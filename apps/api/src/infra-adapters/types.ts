/**
 * Shared adapter contract for Tier 2 server operations. Adapters never decide policy: the workflow in
 * infra-ops.ts validates, guards, collects approval and audits. Adapters only read (dryRun / verify) or make the
 * one bounded change described by the approved manifest (execute / rollback).
 */
import { spawn } from 'node:child_process';
import { isAbsolute, normalize } from 'node:path';
import type { InfraOperationRequest } from '../../../../packages/shared/src/infra-runbooks.ts';

export interface AdapterDryRun {
  /** The exact pre-change state, kept for rollback and bound into the manifest digest. */
  snapshot: unknown;
  /** What execute will do, limited to the items named here. */
  plan: unknown;
  facts: { matchedMessages?: number; apex?: boolean; activeMxAtApex?: number; noop?: boolean };
}
export interface AdapterOutcome { ok: boolean; detail: unknown }
export interface AdapterVerification { ok: boolean; observed: unknown }
export interface Manifest { snapshot: unknown; plan: unknown }

export interface InfraAdapter<R extends InfraOperationRequest = InfraOperationRequest> {
  readonly mode: string;
  dryRun(request: R): Promise<AdapterDryRun>;
  execute(request: R, manifest: Manifest): Promise<AdapterOutcome>;
  /** Independent read-back: 'executed' expects the planned change, 'restored' expects the snapshot again. */
  verify(request: R, manifest: Manifest, phase: 'executed' | 'restored'): Promise<AdapterVerification>;
  rollback(request: R, manifest: Manifest): Promise<AdapterOutcome>;
}

export class AdapterRefusal extends Error {
  readonly code: string;
  constructor(code: string) { super(code); this.code = code; }
}

export interface CommandResult { exitCode: number; stdout: string; stderr: string }
/** Fixed executable + argument array (never a shell string); optional stdin for batch tools such as nsupdate. */
export type CommandRunner = (bin: string, args: string[], options?: { timeoutMs?: number; input?: string }) => Promise<CommandResult>;

const MAX_OUTPUT = 4 * 1024 * 1024;

export const spawnRunner: CommandRunner = (bin, args, options = {}) => new Promise(resolve => {
  const child = spawn(bin, args, { shell: false, stdio: ['pipe', 'pipe', 'pipe'], env: { PATH: '/usr/sbin:/usr/bin:/sbin:/bin', LC_ALL: 'C' } });
  let stdout = '';
  let stderr = '';
  let settled = false;
  const finish = (exitCode: number) => { if (!settled) { settled = true; clearTimeout(timer); resolve({ exitCode, stdout, stderr: stderr.slice(0, 4000) }); } };
  const timer = setTimeout(() => { child.kill('SIGKILL'); finish(124); }, options.timeoutMs ?? 10_000);
  child.stdout.on('data', chunk => { stdout += chunk; if (stdout.length > MAX_OUTPUT) { child.kill('SIGKILL'); finish(125); } });
  child.stderr.on('data', chunk => { stderr += chunk; });
  child.on('error', () => finish(127));
  child.on('close', code => finish(code ?? 1));
  child.stdin.end(options.input ?? '');
});

const binaryDirs = ['/usr/sbin', '/usr/bin', '/sbin', '/bin', '/usr/local/sbin', '/usr/local/bin', '/opt/homebrew/sbin', '/opt/homebrew/bin'];
/** An absolute path to a named tool in a system directory; an env override must stay inside those directories. */
export function allowlistedBinary(name: string, override?: string): string {
  const path = override?.trim() || `/usr/sbin/${name}`;
  const clean = normalize(path);
  if (!isAbsolute(clean) || clean !== path || !binaryDirs.some(dir => clean === `${dir}/${name}`)) throw new AdapterRefusal(`BINARY_NOT_ALLOWED:${name}`);
  return clean;
}
