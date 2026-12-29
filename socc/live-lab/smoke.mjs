import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {setTimeout as delay} from 'node:timers/promises';

const [directory, port='17481', command='smoke'] = process.argv.slice(2);
const token=readFileSync(directory+'/runner-token','utf8').trim();
const base='http://127.0.0.1:'+Number(port);
async function call(operation) {
  const response=await fetch(base+(operation?'/operations/'+operation:'/status'),{
    method:operation?'POST':'GET',headers:{authorization:'Bearer '+token},
    signal:AbortSignal.timeout(15_000),
  });
  const data=await response.json();
  if(!response.ok) throw Error('Live Lab '+response.status+' '+JSON.stringify(data));
  return data;
}
if(command==='status'||command==='restore') {
  console.log(JSON.stringify(await call(command==='restore'?'restore':undefined),null,2));
} else {
  const healthy=measurement=>measurement.source==='guest-probes' &&
    measurement.endpoints.length===6 && measurement.endpoints.every(endpoint=>endpoint.dns&&endpoint.http);
  const measurements={};
  for(let retry=0;;retry++){
    try{
      measurements.baseline=await call();
      if(!healthy(measurements.baseline)) throw Error('Baseline probes did not pass');
      break;
    }
    catch(error){if(retry===30)throw error;await delay(1000);}
  }
  assert.ok(healthy(measurements.baseline),'Baseline probes did not pass');
  assert.equal((await fetch(base+'/status')).status,401);
  assert.equal((await fetch(base+'/operations/shell',{method:'POST',headers:{authorization:'Bearer '+token}})).status,404);
  try{
    const fault=(await call('latency')).fault;
    measurements.latency=await call();
    assert.equal(measurements.latency.fault.id,fault.id);
    assert.ok(healthy(measurements.latency),'Latency is a performance fault, both services should still answer');
    const normal=measurements.baseline.endpoints[0].httpMs;
    const slowed=measurements.latency.endpoints[0].httpMs;
    assert.ok(slowed>normal+120,'NetEm did not produce measurable added HTTP latency');
    assert.ok(measurements.latency.endpoints[1].httpMs<120,'Unaffected endpoint also slowed');
    await call('restore');
    measurements.restored=await call();
    assert.ok(healthy(measurements.restored));
    assert.ok(measurements.restored.endpoints[0].httpMs<Math.max(normal+50,90),'Independent post-restore probe is still slow');

    async function awaitRecovery() {
      for(let attempt=0;attempt<6;attempt++){
        const state=await call();
        if(healthy(state))return state;
        await delay(1600);
      }
      throw Error('Independent endpoint probes did not recover');
    }
    for(const operation of ['disconnect','packet-loss','dns-down','http-down']){
      await call(operation);
      const snapshot=measurements[operation]=await call();
      const [a,b]=snapshot.endpoints;
      if(operation==='disconnect'||operation==='packet-loss'){
        assert.equal(a.http,false);
        assert.equal(b.http,true);
      }else if(operation==='dns-down'){
        assert.ok(snapshot.endpoints.every(endpoint=>!endpoint.dns&&endpoint.http));
      }else{
        assert.ok(snapshot.endpoints.every(endpoint=>endpoint.dns&&!endpoint.http));
      }
      await call('restore');
      await awaitRecovery();
    }
    await call('latency');
    await call('emergency-stop');
    const stopped=measurements.emergencyStop=await call();
    assert.ok(stopped.paused&&healthy(stopped)&&!stopped.fault);
    await assert.rejects(call('latency'),/409/);
  }finally{
    await call('restore');
    await call('resume');
  }
  console.log(JSON.stringify({measurements,unauthenticatedDenied:true,arbitraryOperationDenied:true,verifiedRestoration:true},null,2));
}
