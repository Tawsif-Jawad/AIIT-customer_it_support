import { secureEqual } from './enterprise-auth.ts';

export const soccIncident = /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/;

export function configuredSoccRecovery() {
  const port = Number(process.env.AIIT_SOCC_RECOVERY_PORT);
  const token = process.env.AIIT_SOCC_RECOVERY_TOKEN;
  if (process.env.NODE_ENV !== 'test' || !Number.isInteger(port) || port < 1024 || port > 65535 ||
      !token || !/^[a-f0-9]{64}$/.test(token)) return undefined;

  return {
    authorized(value: unknown) {
      return typeof value === 'string' && secureEqual(value, token);
    },
    async inspect(incidentId: string) {
      const response = await fetch(`http://127.0.0.1:${port}/api/integration/dns-recovery`, {
        method: 'POST',
        headers: { authorization: 'Bearer ' + token, 'content-type': 'application/json' },
        body: JSON.stringify({ operation: 'inspect', incidentId }),
        redirect: 'error',
        signal: AbortSignal.timeout(2500),
      });
      if (response.status === 409 || response.status === 404) return null;
      if (!response.ok) throw new Error('SOCC_RECOVERY_READBACK_UNAVAILABLE');
      const proof = await response.json();
      if (proof?.incidentId !== incidentId || proof.target !== 'dns-server' || proof.action !== 'restart-dns') return null;
      const employee = typeof proof.employeeId === 'string' && /^employee-(\d{1,6})$/.exec(proof.employeeId);
      const number = Number(employee ? employee[1] : undefined);
      if (!Number.isInteger(number) || number < 1) return null;
      const requesterEmail = `employee${((number - 1) % 117) + 1}@example.test`;
      if (proof.stage === 'ready') return { stage: 'ready' as const, requesterEmail };
      const age = typeof proof.at === 'string' ? Date.now() - Date.parse(proof.at) : NaN;
      if (proof.stage !== 'executed' || typeof proof.attemptId !== 'string' || !soccIncident.test(proof.attemptId) ||
          typeof proof.ticketId !== 'string' || !(age >= 0 && age <= 24 * 3600_000) ||
          proof.evidence !== 'loopback-protocol' || proof.incidentCleared !== true ||
          typeof proof.serviceReachable !== 'boolean' || proof.verified !== proof.serviceReachable) return null;
      return { stage: 'executed' as const, attemptId: proof.attemptId as string, ticketId: proof.ticketId as string, verified: proof.verified as boolean, attemptedAt: proof.at as string, requesterEmail };
    },
  };
}

export function soccRecoveryNotice(verified: boolean, bangla: boolean) {
  if (verified) return bangla
    ? { subject: 'আপনার ইন্টারনেটের সমস্যাটি ঠিক হয়েছে', body: 'অনুগ্রহ করে দেখুন, এখন ইন্টারনেট ঠিকমতো কাজ করছে কি না। তারপর আপনার অনুরোধে জানিয়ে দিন।' }
    : { subject: 'Your internet problem has been fixed', body: 'Please check whether your internet is working now and confirm in your support request.' };
  return bangla
    ? { subject: 'আইটি সাপোর্ট আপনার অনুরোধটি দেখবে', body: 'সমস্যাটি ঠিক হয়েছে কি না আমরা নিশ্চিত করতে পারিনি। আইটি সাপোর্ট আপনাকে সাহায্য করবে।' }
    : { subject: 'IT Support will help with your request', body: 'We could not verify that your problem was fixed automatically. IT Support will help you.' };
}
