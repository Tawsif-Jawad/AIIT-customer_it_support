/** agent:dev spawns a telemetry-only agent unless the dev self-service walkthrough flag is set in dev mode. */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { agentChildEnv } from '../scripts/enroll-local-agent.ts';

const input = { statePath: '/tmp/state.json', hostname: 'mac.local' };

test('telemetry-only by default; job claiming only with AIIT_DEV_USER_CONSENT_FIXES=1 in development + dev_oidc', () => {
  const plain = agentChildEnv({ PATH: '/bin', AIIT_AGENT_REPAIR_DNS_PROBE_HOST: 'probe.example.test' }, input);
  assert.equal(plain.AIIT_AGENT_TELEMETRY_ONLY, '1');
  assert.equal(plain.AIIT_DEV_USER_CONSENT_FIXES, undefined);
  assert.equal(plain.AIIT_AGENT_REPAIR_DNS_PROBE_HOST, undefined);

  const dev = agentChildEnv({ PATH: '/bin', AIIT_DEV_USER_CONSENT_FIXES: '1', AIIT_AGENT_REPAIR_DNS_PROBE_HOST: 'probe.example.test' }, input);
  assert.equal(dev.AIIT_AGENT_TELEMETRY_ONLY, undefined, 'the agent claims dry-run, safe-fix and readback jobs');
  assert.equal(dev.AIIT_DEV_USER_CONSENT_FIXES, '1');
  assert.equal(dev.AIIT_AGENT_REPAIR_DNS_PROBE_HOST, 'probe.example.test');
  assert.equal(dev.NODE_ENV, 'development');

  for (const shell of [{ NODE_ENV: 'production' }, { NODE_ENV: 'test' }, { AUTH_MODE: 'oidc' }, { AIIT_DEV_USER_CONSENT_FIXES: 'true' }]) {
    const env = agentChildEnv({ AIIT_DEV_USER_CONSENT_FIXES: '1', ...shell }, input);
    assert.equal(env.AIIT_AGENT_TELEMETRY_ONLY, '1', JSON.stringify(shell));
    assert.equal(env.AIIT_DEV_USER_CONSENT_FIXES, undefined);
  }
});

test('companion sync variables pass through; nothing else from the shell leaks', () => {
  const env = agentChildEnv({ AIIT_AGENT_STATUS_FILE: '/x/agent-status.json', AIIT_PORTAL_URL: 'http://127.0.0.1:3000/app',
    GEMINI_API_KEY: 'secret', DATABASE_URL: 'postgres://x' }, { ...input, enrollmentToken: 'tok' });
  assert.equal(env.AIIT_AGENT_STATUS_FILE, '/x/agent-status.json');
  assert.equal(env.AIIT_PORTAL_URL, 'http://127.0.0.1:3000/app');
  assert.equal(env.AIIT_ENROLLMENT_TOKEN, 'tok');
  assert.equal(env.GEMINI_API_KEY, undefined);
  assert.equal(env.DATABASE_URL, undefined);
  assert.equal('AIIT_AGENT_STATUS_FILE' in agentChildEnv({}, input), false);
});
