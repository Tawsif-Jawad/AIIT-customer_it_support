import assert from 'node:assert/strict';
import fs from 'node:fs';
import { execFileSync } from 'node:child_process';
import { resolve } from 'node:path';
import { pathToFileURL } from 'node:url';

const lab = process.env.AIIT_2C1_LAB;
assert.match(lab ?? '', /^\/tmp\/aiit-2c1\.[A-Za-z0-9]+$/);
const info = JSON.parse(fs.readFileSync(resolve(lab, 'aiit-instance.json')));
assert.equal(info.publicUrl, 'http://127.0.0.1:13963');
const { login, sleep } = await import(pathToFileURL(resolve('../m9d-reviewer-workspace/socc/live-lab/endpoint/aiit-client.mjs')));
const employee = await login(info, 'employee1@example.test');
const other = await login(info, 'employee2@example.test');
const read = async () => (await employee.get('/api/device-health')).data.items[0];
const call = route => JSON.parse(execFileSync('curl', ['-fsS', '--max-time', '25', '--unix-socket', resolve(lab, 'control.sock'),
  '-d', '{}', 'http://localhost/guest/' + route], {encoding:'utf8'}));
const before = await read();
assert.equal(before.status,'ACTIONABLE');
const otherResult = await other.get('/api/device-health');
assert.equal(otherResult.status,200);
assert.ok(!otherResult.data.items.some(row => row.deviceId === before.deviceId));
const rejected = await fetch(info.publicUrl + '/api/terminal/agent/heartbeat', {
  method:'POST', headers:{'content-type':'application/json'}, body:'{}',
});
assert.equal(rejected.status,401);
const foreignOrigin = await fetch(info.publicUrl + '/api/terminal/agent/heartbeat', {
  method:'POST', headers:{'content-type':'application/json',origin:'https://invalid.example'}, body:'{}',
});
assert.equal(foreignOrigin.status,403);
async function until(status, seconds) {
  for (const deadline=Date.now()+seconds*1000;Date.now()<deadline;) {
    const result=await read();
    if (result.status===status) return result;
    await sleep(2_000);
  }
  throw new Error('Expected health state ' + status);
}
let offline;
try {
  call('agent-stop');
  offline=await until('OFFLINE',60);
} finally {
  call('agent-start');
}
const reconnected=await until('ACTIONABLE',35);
assert.equal(offline.deviceId,before.deviceId);
assert.equal(reconnected.incident.id,before.incident.id);
const notices=(await employee.get('/api/notifications')).data.items.filter(row=>row.id===before.incident.id);
assert.equal(notices.length,1);
console.log(JSON.stringify({deviceId:before.deviceId,incidentId:before.incident.id,
  states:[before.status,offline.status,reconnected.status], notificationCount:notices.length,
  otherEmployeeVisibility:false, unsignedAgentStatus:rejected.status, foreignOriginStatus:foreignOrigin.status}));
