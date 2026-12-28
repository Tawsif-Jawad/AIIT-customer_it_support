/**
 * Standalone CLI Entrypoint for the AIIT Lightweight Device Agent
 * Supports HTTP loopback or HTTPS/mTLS transport (`AIIT_AGENT_CA_FILE`, `AIIT_AGENT_CERT_FILE`, `AIIT_AGENT_KEY_FILE`)
 * and strict `0600` credential + replay-nonce persistence.
 *
 *   agent-cli.ts                              runs the agent
 *   agent-cli.ts --launch-url [--hash <tab>]  prints a one-time sign-in link for this computer and exits (device-launch.ts)
 *   agent-cli.ts --auto-enroll                joins this computer by itself with the bundled server defaults (auto-enroll.ts)
 */

import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {
  DeviceAgentClient,
  detectHostPlatform,
  loadAgentCredentialsFile,
  telemetryCollectorConfigFromEnv,
  type DeviceAgentTelemetryOptions,
  type TlsTransportOptions,
} from './device-agent.ts';
import { printLaunchUrl } from './device-launch.ts';
import { printAutoEnroll } from './auto-enroll.ts';
import { waitForAgentLock } from './agent-lock.ts';

async function main() {
  const apiBaseUrl = process.env.AIIT_API_URL || 'http://127.0.0.1:4000';
  const statePath = path.resolve(process.env.AIIT_AGENT_STATE || path.join(process.cwd(), '.data', 'local-device-agent.json'));
  if (process.argv.includes('--launch-url')) return printLaunchUrl(statePath, process.argv);
  if (process.argv.includes('--auto-enroll')) return printAutoEnroll(statePath);
  const enrollmentToken = process.env.AIIT_ENROLLMENT_TOKEN;
  delete process.env.AIIT_ENROLLMENT_TOKEN;
  const hostname = process.env.AIIT_AGENT_HOSTNAME || os.hostname();
  const configuredPoll = Number(process.env.AIIT_AGENT_POLL_MS || 1500);
  const pollMs = Number.isFinite(configuredPoll) ? Math.max(500, configuredPoll) : 1500;
  const configuredTelemetrySeconds = Number(process.env.AIIT_AGENT_TELEMETRY_INTERVAL_SECONDS);
  const telemetryOptions: DeviceAgentTelemetryOptions = {
    ...(process.env.AIIT_AGENT_TELEMETRY === '0'
      ? { enabled: false }
      : process.env.AIIT_AGENT_TELEMETRY === '1'
        ? { enabled: true }
        : {}),
    ...(Number.isFinite(configuredTelemetrySeconds) && configuredTelemetrySeconds >= 5
      ? { intervalMs: configuredTelemetrySeconds * 1000 }
      : {}),
    ...(process.env.AIIT_AGENT_BUFFER_FILE ? { bufferFilePath: path.resolve(process.env.AIIT_AGENT_BUFFER_FILE) } : {}),
    collectorConfig: telemetryCollectorConfigFromEnv(),
    ...(process.env.AIIT_AGENT_TELEMETRY_ONLY === '1' ? { claimJobs: false } : {}),
  };

  const tlsOptions: TlsTransportOptions = {
    ...(process.env.AIIT_AGENT_CA_FILE ? { caCertPem: fs.readFileSync(process.env.AIIT_AGENT_CA_FILE) } : {}),
    ...(process.env.AIIT_AGENT_CERT_FILE ? { clientCertPem: fs.readFileSync(process.env.AIIT_AGENT_CERT_FILE) } : {}),
    ...(process.env.AIIT_AGENT_KEY_FILE ? { clientKeyPem: fs.readFileSync(process.env.AIIT_AGENT_KEY_FILE) } : {}),
    ...(process.env.AIIT_AGENT_SERVERNAME ? { servername: process.env.AIIT_AGENT_SERVERNAME } : {}),
  };

  let agent: DeviceAgentClient;

  fs.mkdirSync(path.dirname(statePath), { recursive: true, mode: 0o700 });
  const release = await waitForAgentLock(statePath, undefined, () => console.log(JSON.stringify({ event: 'DEVICE_AGENT_WAITING', message: 'Another AIIT agent is running for this computer.' })));
  if (!release) {
    console.log(JSON.stringify({ event: 'DEVICE_AGENT_ALREADY_RUNNING', message: 'Another AIIT agent keeps this computer connected, so this one ends.' }));
    return;
  }
  process.once('exit', release);

  if (enrollmentToken) {
    agent = await DeviceAgentClient.enroll({
      apiBaseUrl,
      enrollmentToken,
      hostname,
      displayName: process.env.AIIT_AGENT_DISPLAY_NAME,
      platform: detectHostPlatform(),
      stateFilePath: statePath,
      tlsOptions,
      telemetryOptions,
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
    agent = new DeviceAgentClient(saved, undefined, undefined, statePath, tlsOptions, telemetryOptions);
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
