import { enterpriseFaults, enterpriseProfiles } from './enterprise.mjs';
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';

export const incidentIdPattern = /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/;
export const endpointIds = new Set(['employee-003','employee-005','employee-004','employee-006','employee-007','employee-008']);
export const enterpriseEmployeeIds = new Set(['employee-001', ...endpointIds]);
export const endpointFaults = new Set(['latency','packet-loss','packet-repair-test','disconnect']);
export const labOperations = new Set([...endpointFaults,...Object.keys(enterpriseFaults),'dns-down','dns-repair-test','http-down','gateway-down','guest-cpu-load','guest-disk-full','guest-printer-down','guest-printer-stall','guest-vpn-down','guest-print-test','restore','emergency-stop','resume']);
const repairs = new Set(['restore-latency','restart-live-dns','restart-live-http','restore-packet-path','restore-endpoint-link',...Object.values(enterpriseProfiles).map(profile=>profile.action)]);

export function configuredLiveLab() {
  const port = Number(process.env.SOCC_LIVE_LAB_PORT);
  const tokenFile = process.env.SOCC_LIVE_LAB_TOKEN_FILE;
  if (!Number.isInteger(port) || port < 1024 || port > 65535 || !tokenFile) return null;
  const token = readFileSync(tokenFile, 'utf8').trim();
  if (!/^[a-f0-9]{64}$/.test(token)) throw Error('Invalid Live Lab credential');
  async function call(route, method = 'GET', repair = false) {
    try {
      const credential = repair ? readFileSync(join(dirname(tokenFile),'runner-repair-token'),'utf8').trim() : token;
      const response = await fetch('http://127.0.0.1:'+port+route,{
        method, headers:{authorization:'Bearer '+credential},
        redirect:'error', signal:AbortSignal.timeout(route.startsWith('/lifecycle/')?29_000:13_000),
      });
      return {status:response.status,value:await response.json()};
    } catch {
      return {status:503,value:{mode:'live-lab',status:'unavailable'}};
    }
  }
  const client = (operation, incidentId, fresh = false, {employeeId, attemptId} = {}) => {
    if (!operation) return call(fresh ? '/status?fresh=1' : '/status');
    const valid = incidentIdPattern.test(incidentId);
    if (repairs.has(operation) && valid && incidentIdPattern.test(attemptId)) {
      return call('/operations/'+operation+'/'+incidentId+'/'+attemptId, 'POST', true);
    }
    if (!labOperations.has(operation)) return {status:400,value:{error:'Operation denied'}};
    if (valid && operation === 'restore') operation += '/'+incidentId;
    else if (valid && endpointIds.has(employeeId)) operation += '/'+employeeId+'/'+incidentId;
    return call('/operations/'+operation, 'POST');
  };
  client.enterprise = (service,employee) => call('/enterprise/'+service+'/'+employee);
  client.mailReceipt = (employee,delivery) => call('/deliver/'+employee+'/'+delivery,'GET',true);
  client.deliver = (employee,delivery) => call('/deliver/'+employee+'/'+delivery,'POST',true);
  client.lifecycle = (action,employee,id) => call('/lifecycle/'+action+'/'+employee+'/'+id,'POST',true);
  client.vpn = () => call('/vpn/status');
  client.enroll=async (employee,attempt,password)=>{
    try {
      const credential=readFileSync(join(dirname(tokenFile),'runner-repair-token'),'utf8').trim();
      const response=await fetch('http://127.0.0.1:'+port+'/enrollment/'+employee+'/'+attempt,{
        method:'POST',headers:{authorization:'Bearer '+credential},body:password,
        redirect:'error',signal:AbortSignal.timeout(29000),
      });
      return {status:response.status,value:await response.json()};
    } catch {return {status:503,value:{status:'unavailable'}};}
  };
  client.lifecycleStatus = id => call('/lifecycle/status/'+id,'GET',true);
  client.lifecycleProbe = (employee,id) => call('/lifecycle/probe/'+employee+(id?'/'+id:''),'GET',true);
  client.execution = attemptId => call('/executions/'+attemptId,'GET',true);
  return client;
}
