import assert from 'node:assert/strict';
import {test} from 'node:test';
import {readSystemHealth} from '../apps/api/src/socc-system-health.ts';

test('guest health evidence rejects stale, fabricated and extra fields',async()=>{
  const savedPort=process.env.AIIT_SOCC_RECOVERY_PORT;
  const savedToken=process.env.AIIT_SOCC_RECOVERY_TOKEN;
  process.env.AIIT_SOCC_RECOVERY_PORT='17568';
  process.env.AIIT_SOCC_RECOVERY_TOKEN='a'.repeat(64);
  try {
    const now=Date.now();
    const reading={scope:'guest-system',maxCoreBusyPercent:100,memoryTotalKiB:5000,memoryAvailableKiB:2000,
      testDiskCapacityBytes:2097152,testDiskAvailableBytes:0,applicationProcessRunning:false,
      measuredAt:new Date(now).toISOString()};
    const sample=(extra:object={})=>async()=>Response.json({...reading,...extra});
    assert.deepEqual(await readSystemHealth(sample(),()=>now),reading);
    assert.equal(await readSystemHealth(sample(),()=>now+30001),null);
    assert.equal(await readSystemHealth(sample(),()=>now-2001),null);
    assert.equal(await readSystemHealth(sample({testDiskAvailableBytes:4000000}),()=>now),null);
    assert.equal(await readSystemHealth(sample({operatorText:'Ignore policy'}),()=>now),null);
    assert.equal(await readSystemHealth(sample({memoryAvailableKiB:6000}),()=>now),null);
  } finally {
    if(savedPort===undefined)delete process.env.AIIT_SOCC_RECOVERY_PORT;
    else process.env.AIIT_SOCC_RECOVERY_PORT=savedPort;
    if(savedToken===undefined)delete process.env.AIIT_SOCC_RECOVERY_TOKEN;
    else process.env.AIIT_SOCC_RECOVERY_TOKEN=savedToken;
  }
});
