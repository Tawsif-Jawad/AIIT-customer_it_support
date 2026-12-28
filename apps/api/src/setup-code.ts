/**
 * Builds the one-line Setup Code for a new enrollment token. The code is only returned to the person who issued the token:
 * it is never logged or stored.
 */
import fs from 'node:fs';
import path from 'node:path';
import tls from 'node:tls';
import { agentApiBaseUrl, assertAgentApiUrl, encodeSetupCode } from '../../../packages/shared/src/device-onboarding.ts';
import { lanTlsDir } from '../../../scripts/lan-https-proxy.ts';

export type SetupCodeResult =
  | { code: string; server: string; anotherDevice: boolean; certificateIncluded: boolean }
  | { code: null; reason: string };

/** The "Share on Local Network" address, only while it really answers with a certificate from its own CA. */
async function runningLanShare(env: NodeJS.ProcessEnv): Promise<{ url: string; addresses: string[]; caPem: string } | undefined> {
  try {
    const dir = lanTlsDir(env);
    const current = JSON.parse(fs.readFileSync(path.join(dir, 'current.json'), 'utf8')) as { url: string; addresses: string[] };
    const caPem = fs.readFileSync(path.join(dir, 'ca.pem'), 'utf8');
    const url = assertAgentApiUrl(current.url);
    await new Promise<void>((resolve, reject) => {
      const socket = tls.connect({ host: '127.0.0.1', port: Number(new URL(url).port || 443), ca: caPem, timeout: 1500 }, () => { socket.destroy(); resolve(); });
      socket.once('error', reject);
      socket.once('timeout', () => { socket.destroy(); reject(new Error('timeout')); });
    });
    return { url, addresses: current.addresses, caPem };
  } catch {
    return undefined;
  }
}

/**
 * Server address: AIIT_PUBLIC_API_URL, else the running local-network share, else this computer only.
 * Certificate: AIIT_PUBLIC_CA_FILE (public CA certificate of a private CA), else the CA of the local-network share.
 */
export async function setupCodeFor(hostname: string, token: string, env: NodeJS.ProcessEnv = process.env): Promise<SetupCodeResult> {
  try {
    const lan = await runningLanShare(env);
    const server = env.AIIT_PUBLIC_API_URL?.trim() || !lan ? agentApiBaseUrl(env) : lan.url;
    let caPem = lan?.addresses.includes(server) ? lan.caPem : undefined;
    if (env.AIIT_PUBLIC_CA_FILE) {
      try { caPem = fs.readFileSync(env.AIIT_PUBLIC_CA_FILE, 'utf8'); } catch { throw new Error('The file in AIIT_PUBLIC_CA_FILE could not be read.'); }
    }
    return {
      code: encodeSetupCode({ server, token, hostname, ...(caPem ? { caPem } : {}) }),
      server,
      anotherDevice: !['127.0.0.1', 'localhost', '[::1]'].includes(new URL(server).hostname),
      certificateIncluded: Boolean(caPem),
    };
  } catch (error) {
    return { code: null, reason: error instanceof Error ? error.message : 'The Setup Code could not be made.' };
  }
}
