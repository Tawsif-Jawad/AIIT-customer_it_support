import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {Resolver} from 'node:dns/promises';
import {setTimeout as delay} from 'node:timers/promises';
const dir = process.argv[2];
const base = 'http://127.0.0.1:17070';
const get = name => readFileSync(dir+'/'+name,'utf8').trim();
const integration = {authorization:'Bearer '+get('integration-token')};
const operator = {origin:base,'x-socc-operator':'1','x-socc-operator-token':get('operator-token')};
async function api(path, headers, body) {
  const res=await fetch(base+'/api/'+path,{method:body?'POST':'GET',headers:{...headers,'content-type':'application/json'},body:body?JSON.stringify(body):undefined});
  assert.ok(res.ok,path+' HTTP '+res.status);
  return res.json();
}
const before=await api('integration/probes',integration);
const resolver=new Resolver({timeout:300,tries:1});
resolver.setServers(['127.0.0.1:'+before.ports.dns]);
const resolveOffice=()=>resolver.resolve4('office.test');
assert.deepEqual(await resolveOffice(),['127.0.0.1']);
assert.equal((await api('state',operator)).automation.enabled,false);
const incident=await api('faults',operator,{key:'dns-fail',impact:'office'});
assert.equal(incident.status,'active');
const wrong=await api('integration/actions',integration,{incidentId:incident.id,action:'restart-directory'});
assert.equal(wrong.accepted,false);
assert.equal(wrong.verification.verified,false);
assert.equal(wrong.verification.serviceReachable,false);
await assert.rejects(resolveOffice());
let row;
for(let i=0;i<30;i++){
 const state=await api('state',operator);
 row=state.bridge?.records.find(r=>r.incidentId===incident.id);
 if(row?.verification){
  assert.equal(state.faults.find(f=>f.id===incident.id).status,'resolved');
  assert.equal(state.events.filter(e=>e.incidentId===incident.id&&e.type==='action_accepted').length,1);
  break;
 }
 await delay(1000);
}
assert.equal(row?.acknowledged,true);
assert.equal(row.executionPolicy,'AUTO_LOW_RISK');
assert.equal(row.executedAction,'restart-dns');
assert.equal(row.actionAccepted,true);
assert.equal(row.verification,true);
assert.equal(row.evidence,'loopback-protocol');
assert.ok(row.ticketId);
assert.deepEqual(await resolveOffice(),['127.0.0.1']);
console.log(JSON.stringify({incidentId:incident.id,row,dnsBefore:true,dnsDuring:false,dnsAfter:true,rejectedWrongAction:true},null,2));
