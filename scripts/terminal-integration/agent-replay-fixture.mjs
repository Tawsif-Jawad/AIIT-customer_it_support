import assert from 'node:assert/strict';
import fs from 'node:fs';
import {
  DeviceAgentClient,
  HttpLoopbackAgentTransport,
  loadAgentCredentialsFile,
} from '../../apps/worker/src/device-agent.ts';

const stateFile = process.env.AIIT_AGENT_STATE;
if (!stateFile) throw new Error('Use AIIT_AGENT_STATE for a separate disposable enrollment.');
const credentials = loadAgentCredentialsFile(stateFile);
const caFile = process.env.AIIT_AGENT_CA_FILE;
const transport = new HttpLoopbackAgentTransport(credentials.apiBaseUrl, {
  caCertPem: caFile ? fs.readFileSync(caFile) : undefined,
});
let envelope;
let droppedChunks = 0;

const fixtureTransport = {
  async request(method, endpoint, body, headers) {
    if (endpoint.endsWith('/output')) {
      droppedChunks++;
      throw new Error('Controlled fixture output interruption');
    }
    const response = await transport.request(method, endpoint, body, headers);
    if (endpoint.endsWith('/claim')) envelope = response.data.envelope;
    if (endpoint.endsWith('/complete')) assert.equal(response.status, 200);
    return response;
  },
};

const agent = new DeviceAgentClient(credentials, fixtureTransport, process.env.TMPDIR, stateFile);
if (process.argv[2] === 'heartbeat') {
  assert.equal((await agent.pollOnce(true)).heartbeatOk, true);
  console.log('TC2R1_HEARTBEAT_OK');
} else {
  const executed = await agent.pollOnce();
  assert.ok(droppedChunks > 0 && envelope && executed.executedJobId === envelope.jobId);
  const restarted = new DeviceAgentClient(
    loadAgentCredentialsFile(stateFile),
    fixtureTransport,
    process.env.TMPDIR,
    stateFile,
  );
  const rejected = await restarted.executeSignedEnvelope(envelope);
  assert.match(rejected.rejectedReason, /Replay nonce/);
  console.log(JSON.stringify({
    case: 'interrupted output and durable replay',
    droppedChunks,
    jobId: executed.executedJobId,
    replayed: false,
  }));
}
