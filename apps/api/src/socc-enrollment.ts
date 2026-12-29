import { setTimeout as delay } from 'node:timers/promises';
import { createHash, createHmac, randomBytes, timingSafeEqual } from 'node:crypto';

const shape=/^[A-Za-z0-9_-]{43}$/;
export const enrollmentLifetimeMs=5*60_000;
export function issueEnrollment(recipient:string,attempt:string,now=Date.now()) {
  const capability=randomBytes(32).toString('base64url');
  return {capability,record:{recipient,attempt,digest:digest(capability),expiresAt:now+enrollmentLifetimeMs}};
}
function digest(value:string) {
  return createHash('sha256').update('socc-enrollment-v1\0').update(value).digest('hex');
}
export function matchesEnrollment(record:ReturnType<typeof issueEnrollment>['record'],recipient:string,
  attempt:string,capability:unknown,now=Date.now()) {
  return typeof capability==='string'&&shape.test(capability)&&record.recipient===recipient&&record.attempt===attempt&&
    now<record.expiresAt&&/^[a-f0-9]{64}$/.test(record.digest)&&
    timingSafeEqual(Buffer.from(record.digest,'hex'),Buffer.from(digest(capability),'hex'));
}

export async function enrollmentApply(employee:string,attempt:string,password:string) {
  const port=Number(process.env.AIIT_SOCC_RECOVERY_PORT);
  const token=process.env.AIIT_SOCC_RECOVERY_TOKEN;
  const key=process.env.AIIT_SOCC_REPAIR_GRANT_TOKEN;
  if(!Number.isInteger(port)||port<1024||port>65535||!token||!key) return false;
  const expiresAt=Date.now()+20000;
  const hash=createHash('sha256').update(password).digest('hex');
  const signature=createHmac('sha256',key).update(JSON.stringify(['enrollment-v1',employee,attempt,expiresAt,hash])).digest('hex');
  try {
    const request=()=>fetch(`http://127.0.0.1:${port}/api/integration/live-lab/enrollment`,{
      method:'POST',headers:{authorization:'Bearer '+token,'content-type':'application/json'},
      body:JSON.stringify({employee,attempt,expiresAt,password,signature}),redirect:'error',signal:AbortSignal.timeout(9000),
    });
    let response=await request();
    let receipt=await response.json();
    for(let retry=0;retry<2&&response.status===409&&receipt.status==='busy';retry++){
      await delay(350);
      response=await request();
      receipt=await response.json();
    }
    if(!response.ok)return false;
    return receipt.employee===employee&&receipt.attemptId===attempt&&receipt.action==='enroll'&&receipt.state==='verified'&&
      receipt.evidence?.newSecretAuthenticated===true&&receipt.evidence?.previousSecretRejected===true&&
      receipt.evidence?.mustChangeAtNextSignIn===false&&receipt.evidence?.credentialHandoff==='employee-enrolled';
  } catch {return false;}
}
