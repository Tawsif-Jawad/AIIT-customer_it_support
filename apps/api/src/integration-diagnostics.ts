/**
 * Integration configuration diagnostics (OIDC, LDAPS directory, SMTP mail).
 *
 * Pure and offline: reads environment variables only, never opens a socket, resolves DNS or
 * contacts an identity, directory or mail server (Office Infrastructure Isolation Policy).
 * Every finding is a stable code plus a plain hint. No value of a variable is ever echoed,
 * so secrets, hostnames and bind DNs cannot leak through this report.
 */
import { readAIRuntimeConfig, usesLocalLlm } from '../../../packages/connectors/src/ai-runtime.ts';
import { readEnterpriseSettings } from './enterprise-auth.ts';

export type DiagnosticLevel = 'ok' | 'info' | 'warn' | 'error';
export interface IntegrationFinding { integration: 'auth' | 'directory' | 'mail' | 'ai'; level: DiagnosticLevel; code: string; hint: string }

const errorCode = (error: unknown) => error instanceof Error && /^[A-Z_]+$/.test(error.message) ? error.message : 'CONFIGURATION_INVALID';

/** Why sign-in is or is not available. `null` means sign-in is configured. */
export function authDiagnostic(env: NodeJS.ProcessEnv = process.env): IntegrationFinding {
  const mode = env.AUTH_MODE;
  if (!mode) {
    return { integration: 'auth', level: 'error', code: 'AUTH_MODE_UNSET',
      hint: 'AUTH_MODE is not set, so no sign-in method is enabled. The API does not read .env by itself: start it with `node --env-file=.env apps/api/src/main.ts` or export the variables.' };
  }
  if (mode === 'dev_oidc') {
    return ['development', 'test'].includes(env.NODE_ENV || '')
      ? { integration: 'auth', level: 'ok', code: 'DEV_AUTH_READY', hint: 'Development sign-in is enabled for fictional identities.' }
      : { integration: 'auth', level: 'error', code: 'DEV_AUTH_REQUIRES_DEVELOPMENT_NODE_ENV',
        hint: 'AUTH_MODE=dev_oidc only works with NODE_ENV=development or test. Set NODE_ENV, or configure AUTH_MODE=oidc.' };
  }
  if (mode === 'oidc') {
    try {
      readEnterpriseSettings(env);
      return { integration: 'auth', level: 'ok', code: 'OIDC_CONFIGURED', hint: 'Enterprise sign-in settings are valid. Provider reachability is checked at sign-in time.' };
    } catch (error) {
      const code = errorCode(error);
      const hints: Record<string, string> = {
        OIDC_NOT_CONFIGURED: 'Set OIDC_ISSUER_URL, OIDC_CLIENT_ID and APP_PUBLIC_URL.',
        OIDC_DESTINATION_DENIED: 'The issuer and public URL must be loopback addresses. Corporate identity providers are blocked by the isolation policy.',
        OIDC_TEST_CLIENT_SECRET_DENIED: 'Remove OIDC_CLIENT_SECRET: only public PKCE clients are allowed.',
        OIDC_UNSAFE_URL: 'Use https (or http with OIDC_ALLOW_INSECURE_LOOPBACK=true in development), no credentials, query or fragment, and a root public URL.',
      };
      return { integration: 'auth', level: 'error', code, hint: hints[code] ?? 'The enterprise sign-in settings are invalid.' };
    }
  }
  return { integration: 'auth', level: 'error', code: 'AUTH_MODE_UNKNOWN', hint: 'AUTH_MODE must be dev_oidc or oidc.' };
}

export function integrationDiagnostics(env: NodeJS.ProcessEnv = process.env, localAvailable?: boolean): IntegrationFinding[] {
  const findings: IntegrationFinding[] = [authDiagnostic(env)];

  const adRequested = env.AD_ENABLED === 'true' || (env.AD_PROVIDER !== undefined && env.AD_PROVIDER !== 'mock');
  if (!adRequested) {
    findings.push({ integration: 'directory', level: 'info', code: 'DIRECTORY_MOCK', hint: 'The mock directory adapter is active. No LDAPS connection is made.' });
  } else {
    const url = env.AD_LDAPS_URL ?? '';
    const code = !url ? 'LDAPS_URL_MISSING' : !/^ldaps:\/\//i.test(url) ? 'LDAPS_REQUIRES_TLS' : 'LDAPS_BRIDGE_NOT_ENABLED';
    findings.push({ integration: 'directory', level: 'warn', code,
      hint: (code === 'LDAPS_REQUIRES_TLS' ? 'Only ldaps:// is accepted. ' : code === 'LDAPS_URL_MISSING' ? 'AD_LDAPS_URL is missing. ' : '') +
        'Real directory connections are disabled by policy; the mock adapter stays active and nothing is blocked.' });
  }

  const provider = env.MAIL_PROVIDER || 'mock';
  if (provider === 'mock' && env.MAIL_ENABLED !== 'true') {
    findings.push({ integration: 'mail', level: 'info', code: 'MAIL_MOCK', hint: 'Notifications use the in-memory development transport. No SMTP connection is made.' });
  } else if (provider === 'mock') {
    findings.push({ integration: 'mail', level: 'warn', code: 'MAIL_ENABLED_WITH_MOCK_PROVIDER',
      hint: 'MAIL_ENABLED=true has no effect while MAIL_PROVIDER=mock. Notifications stay in the development transport.' });
  } else {
    findings.push({ integration: 'mail', level: 'error', code: 'SMTP_PROVIDER_DENIED',
      hint: 'Only MAIL_PROVIDER=mock is allowed. Real SMTP delivery is disabled until approved server parameters exist; the API refuses to start with another provider.' });
  }
  if (provider === 'mock' && env.SMTP_HOST && !/^(localhost|127\.0\.0\.1|\[?::1\]?)$/i.test(env.SMTP_HOST)) {
    findings.push({ integration: 'mail', level: 'warn', code: 'SMTP_HOST_IGNORED', hint: 'SMTP_HOST points at a non-loopback host and is ignored in mock mode.' });
  }
  const ai = readAIRuntimeConfig(env);
  if ((env.NODE_ENV ?? process.env.NODE_ENV) !== 'test' && usesLocalLlm(ai.mode)) {
    findings.push(localAvailable === true
      ? { integration: 'ai', level: 'ok', code: 'LOCAL_LLM_AVAILABLE', hint: 'The configured Ollama model is installed and reachable.' }
      : localAvailable === false || !ai.local.origin
        ? { integration: 'ai', level: 'warn', code: 'LOCAL_LLM_UNAVAILABLE', hint: 'Start Ollama with the configured local model on an approved endpoint. The advisor can still answer.' }
        : { integration: 'ai', level: 'info', code: 'LOCAL_LLM_CONFIGURED', hint: 'Check API health for Ollama reachability.' });
  }
  return findings;
}
