/**
 * Standalone CLI Entrypoint for the AIIT Lightweight Device Agent
 * Usage:
 *   AIIT_API_URL=http://127.0.0.1:4000 AIIT_ENROLLMENT_TOKEN=enr_... node apps/worker/src/agent-cli.ts
 * Or with persisted state file:
 *   AIIT_API_URL=http://127.0.0.1:4000 AIIT_AGENT_STATE=.data/local-agent.json node apps/worker/src/agent-cli.ts
 */

import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { DeviceAgentClient, detectHostPlatform, type AgentCredentials } from './device-agent.ts';

async function main() {
  const apiBaseUrl = process.env.AIIT_API_URL || 'http://127.0.0.1:4000';
  const statePath = path.resolve(process.env.AIIT_AGENT_STATE || path.join(process.cwd(), '.data', 'local-device-agent.json'));
  const enrollmentToken = process.env.AIIT_ENROLLMENT_TOKEN;
  const hostname = process.env.AIIT_AGENT_HOSTNAME || os.hostname();
  const pollMs = Math.max(500, Number(process.env.AIIT_AGENT_POLL_MS || 1500));

  let agent: DeviceAgentClient;

  if (enrollmentToken) {
    agent = await DeviceAgentClient.enroll({
      apiBaseUrl,
      enrollmentToken,
      hostname,
      displayName: process.env.AIIT_AGENT_DISPLAY_NAME,
      platform: detectHostPlatform(),
    });
    fs.mkdirSync(path.dirname(statePath), { recursive: true });
    // Persist agent identity with owner-only permissions (0600)
    const raw = (agent as unknown as { credentials: AgentCredentials }).credentials;
    fs.writeFileSync(statePath, JSON.stringify(raw, null, 2), { mode: 0o600 });
    console.log(
      JSON.stringify({
        event: 'DEVICE_AGENT_ENROLLED',
        ...agent.getIdentity(),
        statePath,
        timestamp: new Date().toISOString(),
      })
    );
  } else if (fs.existsSync(statePath)) {
    const saved = JSON.parse(fs.readFileSync(statePath, 'utf8')) as AgentCredentials;
    saved.apiBaseUrl = apiBaseUrl;
    agent = new DeviceAgentClient(saved);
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
        message: 'Provide AIIT_ENROLLMENT_TOKEN on first startup or point AIIT_AGENT_STATE to an enrolled credential file.',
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
