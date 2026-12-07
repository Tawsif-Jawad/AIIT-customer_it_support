import { createHmac, randomBytes, timingSafeEqual } from 'node:crypto';

export const workstationCookie = 'aiit_lab_workstation';
export const workstationApi = '/api/workstation';

export function workstationKey() {
  const key = process.env.AIIT_LAB_WORKSTATION_KEY;
  return ['test', 'development'].includes(process.env.NODE_ENV ?? '') && process.env.AIIT_LAB_WORKSTATION_ENABLED === 'true' &&
    key && /^[a-f0-9]{64}$/.test(key) ? Buffer.from(key, 'hex') : undefined;
}

export function issueWorkstationContext(key: Buffer, purpose: 'launch' | 'session', audience: string, seconds: number) {
  const value = Buffer.from(JSON.stringify({
    issuer: purpose === 'launch' ? 'socc-lab' : 'aiit-web',
    audience, expires: Date.now() + seconds * 1000, nonce: randomBytes(18).toString('base64url'),
    employee: 'FIC-001', device: 'workstation-001', sbu: 'OFFICE-ALDER',
  })).toString('base64url');
  return value + '.' + createHmac('sha256', key).update(purpose + '.' + value).digest('base64url');
}

export function verifyWorkstationContext(key: Buffer, purpose: 'launch' | 'session', audience: string, token: unknown) {
  if (typeof token !== 'string' || token.length > 1024 || !/^[\w-]+\.[\w-]{43}$/.test(token)) return;
  const [value, signature] = token.split('.');
  const expected = createHmac('sha256', key).update(purpose + '.' + value).digest('base64url');
  if (!timingSafeEqual(Buffer.from(signature), Buffer.from(expected))) return;
  try {
    const claims = JSON.parse(Buffer.from(value, 'base64url').toString('utf8'));
    const now = Date.now();
    if (claims.issuer === (purpose === 'launch' ? 'socc-lab' : 'aiit-web') &&
        claims.audience === audience && Number.isSafeInteger(claims.expires) &&
        claims.expires > now && claims.expires <= now + (purpose === 'launch' ? 30_000 : 3_600_000) &&
        typeof claims.nonce === 'string' && /^[\w-]{24}$/.test(claims.nonce) &&
        claims.employee === 'FIC-001' && claims.device === 'workstation-001' && claims.sbu === 'OFFICE-ALDER') {
      return { expires: claims.expires as number, nonce: claims.nonce as string,
        employee: 'FIC-001', device: 'workstation-001', sbu: 'OFFICE-ALDER' } as const;
    }
  } catch { /* Invalid signed payload. */ }
}
