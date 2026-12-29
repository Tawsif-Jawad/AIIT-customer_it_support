/**
 * Standalone CLI Entrypoint for the AIIT Lightweight Device Agent
 * Supports HTTP loopback or HTTPS/mTLS transport (`AIIT_AGENT_CA_FILE`, `AIIT_AGENT_CERT_FILE`, `AIIT_AGENT_KEY_FILE`)
 * and strict `0600` credential + replay-nonce persistence.
 */

import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {
  DeviceAgentClient,
  detectHostPlatform,
  loadAgentCredentialsFile,
  type TlsTransportOptions,
} from './device-agent.ts';

async function main() {
  const apiBaseUrl = process.env.AIIT_API_URL || 'http://127.0.0.1:4000';
  const statePath = path.resolve(process.env.AIIT_AGENT_STATE || path.join(process.cwd(), '.data', 'local-device-agent.json'));
  const sessionAlertsDir = process.env.AIIT_AGENT_SESSION_ALERTS
    ? path.resolve(process.env.AIIT_AGENT_SESSION_ALERTS)
    : undefined;
  const enrollmentToken = process.env.AIIT_ENROLLMENT_TOKEN;
  const hostname = process.env.AIIT_AGENT_HOSTNAME || os.hostname();
  const enrollOnly = process.argv.includes('--enroll-only');
  if (enrollOnly && (!enrollmentToken || fs.existsSync(statePath))) {
    throw new Error('Enrollment-only mode requires a token and a new state path.');
  }
  if (process.platform === 'win32' && (!process.env.AIIT_AGENT_STATE || new URL(apiBaseUrl).protocol !== 'https:')) {
    throw new Error('Windows enrollment and service startup require HTTPS and an explicit protected state path.');
  }
  if (sessionAlertsDir) {
    const stateDir = path.dirname(statePath);
    if (
      sessionAlertsDir === stateDir ||
      sessionAlertsDir.startsWith(stateDir + path.sep) ||
      stateDir.startsWith(sessionAlertsDir + path.sep)
    ) {
      throw new Error('Session alerts directory must be isolated from the protected credential state directory.');
    }
  }

  const pollMs = Math.max(500, Number(process.env.AIIT_AGENT_POLL_MS || 1500));

  const tlsOptions: TlsTransportOptions = {
    ...(process.env.AIIT_AGENT_CA_FILE ? { caCertPem: fs.readFileSync(process.env.AIIT_AGENT_CA_FILE) } : {}),
    ...(process.env.AIIT_AGENT_CERT_FILE ? { clientCertPem: fs.readFileSync(process.env.AIIT_AGENT_CERT_FILE) } : {}),
    ...(process.env.AIIT_AGENT_KEY_FILE ? { clientKeyPem: fs.readFileSync(process.env.AIIT_AGENT_KEY_FILE) } : {}),
    ...(process.env.AIIT_AGENT_SERVERNAME ? { servername: process.env.AIIT_AGENT_SERVERNAME } : {}),
  };

  let agent: DeviceAgentClient;

  if (enrollmentToken) {
    agent = await DeviceAgentClient.enroll({
      apiBaseUrl,
      enrollmentToken,
      hostname,
      displayName: process.env.AIIT_AGENT_DISPLAY_NAME,
      platform: detectHostPlatform(),
      stateFilePath: statePath,
      tlsOptions,
    });
    console.log(
      JSON.stringify({
        event: 'DEVICE_AGENT_ENROLLED',
        ...agent.getIdentity(),
        statePath,
        timestamp: new Date().toISOString(),
      })
    );
  } else if (fs.existsSync(statePath)) {
    const saved = loadAgentCredentialsFile(statePath);
    saved.apiBaseUrl = apiBaseUrl;
    agent = new DeviceAgentClient(saved, undefined, undefined, statePath, tlsOptions, sessionAlertsDir);
    console.log(
      JSON.stringify({
        event: 'DEVICE_AGENT_LOADED',
        ...agent.getIdentity(),
        statePath,
        timestamp: new Date().toISOString(),
      })
    );
  } else {
    console.error(
      JSON.stringify({
        event: 'DEVICE_AGENT_MISSING_ENROLLMENT',
        message: 'Provide AIIT_ENROLLMENT_TOKEN on first startup or point AIIT_AGENT_STATE to an enrolled 0600 credential file.',
      })
    );
    process.exitCode = 1;
    return;
  }

  if (enrollOnly) return;
  agent.startLoop(pollMs);
  console.log(
    JSON.stringify({
      event: 'DEVICE_AGENT_RUNNING',
      ...agent.getIdentity(),
      pollIntervalMs: pollMs,
      timestamp: new Date().toISOString(),
    })
  );

  const shutdown = () => {
    agent.stopLoop();
    console.log(JSON.stringify({ event: 'DEVICE_AGENT_STOPPED', timestamp: new Date().toISOString() }));
    process.exit(0);
  };
  process.once('SIGINT', shutdown);
  process.once('SIGTERM', shutdown);
}

main().catch(err => {
  console.error(
    JSON.stringify({
      event: 'DEVICE_AGENT_FATAL',
      error: err instanceof Error ? err.message : String(err),
    })
  );
  process.exitCode = 1;
});
