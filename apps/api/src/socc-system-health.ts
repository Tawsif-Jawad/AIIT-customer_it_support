import { createHmac, randomUUID } from 'node:crypto';
import {setTimeout as delay} from 'node:timers/promises';
import {z} from 'zod';
export const humanReviewCategories=new Set(['cat-socc-endpoint-health','cat-socc-software-request',
  'cat-socc-printer-peripheral','cat-socc-windows-support','cat-socc-remote-access','cat-socc-security-report']);
const evidence=z.strictObject({
  scope:z.literal('guest-system'),
  maxCoreBusyPercent:z.number().min(0).max(100).nullable(),
  memoryTotalKiB:z.number().int().positive(),
  memoryAvailableKiB:z.number().int().nonnegative(),
  testDiskCapacityBytes:z.literal(2097152),
  testDiskAvailableBytes:z.number().int().min(0).max(2097152),
  applicationProcessRunning:z.boolean(),
  measuredAt:z.iso.datetime({offset:true}),
}).refine(reading=>reading.memoryAvailableKiB<=reading.memoryTotalKiB);

export async function readSystemHealth(request:typeof fetch=fetch,now=Date.now) {
  const port=Number(process.env.AIIT_SOCC_RECOVERY_PORT);
  const token=process.env.AIIT_SOCC_RECOVERY_TOKEN;
  if(process.env.NODE_ENV!=='test'||!Number.isInteger(port)||port<1024||port>65535||!/^[a-f0-9]{64}$/.test(token??''))return null;
  try {
    const signal=AbortSignal.timeout(4000);
    const sample=()=>request(`http://127.0.0.1:${port}/api/integration/live-lab/system-health`,{
      headers:{authorization:'Bearer '+token},redirect:'error',signal,
    });
    let result=await sample();
    for(let retry=0;retry<2&&(result.status===409||result.status===503);retry++){
      await delay(330,undefined,{signal});
      result=await sample();
    }
    if(!result.ok)return null;
    const parsed=evidence.safeParse(await result.json());
    if(!parsed.success)return null;
    const age=now()-Date.parse(parsed.data.measuredAt);
    return age>=-2000&&age<=30000?parsed.data:null;
  } catch {return null;}
}

const vpnEvidence=z.strictObject({
  scope:z.literal('isolated-wireguard'),authorizedReachable:z.boolean(),unauthorizedReachable:z.boolean(),
  handshakeObserved:z.boolean(),protectedRouteThroughTunnel:z.boolean(),protectedServiceRunning:z.boolean(),
  measuredAt:z.iso.datetime({offset:true}),
});
export async function readVpnHealth() {
  const port=Number(process.env.AIIT_SOCC_RECOVERY_PORT);
  const token=process.env.AIIT_SOCC_RECOVERY_TOKEN;
  if(process.env.NODE_ENV!=='test'||!Number.isInteger(port)||port<1024||port>65535||!/^[a-f0-9]{64}$/.test(token??''))return null;
  const signal=AbortSignal.timeout(5500);
  try {
    for(let retry=0;retry<3;retry++){
      const r=await fetch(`http://127.0.0.1:${port}/api/integration/live-lab/vpn`,{
        headers:{authorization:'Bearer '+token},redirect:'error',signal,
      });
      if(r.ok){
        const result=vpnEvidence.safeParse(await r.json());
        return result.success&&Math.abs(Date.now()-Date.parse(result.data.measuredAt))<=30000?result.data:null;
      }
      if(r.status!==503)return null;
      await delay(400,undefined,{signal});
    }
  } catch {return null;}
  return null;
}

const workstationReading = z.object({
  ok: z.literal(true),
  vmRole: z.literal('employee-linux-vm'),
  employeeId: z.literal('employee-001'),
  aiitUserId: z.literal('FIC-001'),
  deviceId: z.literal('workstation-001'),
  measuredAt: z.iso.datetime({offset:true}),
  network: z.object({
    linkUp: z.boolean(),
    gatewayReachable: z.boolean(),
    dnsResolvedWeb: z.boolean(),
    intranetHttpReachable: z.boolean(),
    intranetHttpMs: z.number().min(0).max(60000).nullable(),
    packetLossPercent: z.number().min(0).max(100).nullable(),
  }),
  metrics: z.object({
    cpuBusyPercent: z.number().min(0).max(100),
    memoryTotalKiB: z.number().int().positive(),
    memoryAvailableKiB: z.number().int().nonnegative(),
    testDiskTotalBytes: z.literal(2097152),
    testDiskFreeBytes: z.number().int().min(0).max(2097152),
    companionAppRunning: z.boolean(),
  }).refine(value => value.memoryAvailableKiB <= value.memoryTotalKiB),
});

export async function readWorkstationStatus(employeeId: string, requester: typeof fetch) {
  const port = Number(process.env.AIIT_SOCC_DIAGNOSTICS_PORT);
  if (employeeId !== 'employee-001' || !Number.isInteger(port) || port < 1024 || port > 65535) return;
  const origin = `http://127.0.0.1:${port}`;
  const key=process.env.AIIT_SOCC_DIAGNOSTICS_KEY;
  if (key && !/^[a-f0-9]{64}$/.test(key)) return;
  const operation='workstation-status';
  const correlationId=randomUUID();
  const token=key && createHmac('sha256',key).update('office-diagnostics:v1:'+employeeId+':'+operation).digest('hex');
  const response = await requester(origin + (key ? '/api/integration/live-lab/model-evidence' : '/api/employee-workstation'), {
    method:'POST', headers:{origin,'content-type':'application/json',...(token ? {authorization:'Bearer '+token} : {})},
    body:JSON.stringify(key ? {operation,employeeId,correlationId} : {action:'status'}),
    redirect:'error',signal:AbortSignal.timeout(4500),
  });
  if (!response.ok) return;
  const value=await response.json();
  if (key && (value?.correlationId!==correlationId || value?.operation!==operation)) return;
  const parsed=workstationReading.safeParse(value);
  if (!parsed.success) return;
  const age = Date.now() - Date.parse(parsed.data.measuredAt);
  if (age >= -2000 && age <= 30000) return parsed.data;
}

export async function diagnoseWorkstation(employeeId: string, requester: typeof fetch = fetch) {
  const operation = 'workstation-status' as const;
  try {
    const sample = await readWorkstationStatus(employeeId, requester);
    if (sample) {
      const {metrics, measuredAt, deviceId} = sample;
      const findings = [
        metrics.cpuBusyPercent >= 75 && 'HIGH_CPU_SAMPLE',
        metrics.memoryAvailableKiB / metrics.memoryTotalKiB <= 0.1 && 'LOW_AVAILABLE_MEMORY',
        metrics.testDiskFreeBytes === 0 && 'TEST_VOLUME_FULL',
        !metrics.companionAppRunning && 'COMPANION_APPLICATION_UNAVAILABLE',
      ].filter((finding): finding is string => typeof finding === 'string');
      return {operation, state:'measured' as const, measuredAt, deviceId, evidence:metrics, findings};
    }
  } catch {
    // A failed endpoint sample leaves the request with IT for follow-up.
  }
  return {operation, state:'unavailable' as const};
}
