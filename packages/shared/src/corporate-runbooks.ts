import type { CommandParameterSpec, CommandRegistryEntry, PlatformCommandAdapterSpec, SupportedPlatform } from './terminal-contracts.ts';

export const corporateManifestTtlMs = 10 * 60_000;
export const corporateRepairVersion = '1.0.0';

export const corporateRunbooks = {
  dns: { id: 'repair.network.flush_dns_cache', label: 'Flush DNS cache' },
  wifi: { id: 'repair.network.reset_wifi_adapter', label: 'Cycle one connected Wi-Fi adapter' },
  printer: { id: 'repair.printer.restart_spooler', label: 'Restart an idle print spooler' },
  cache: { id: 'repair.app.clear_safe_cache', label: 'Quarantine the approved application cache' },
  browser: { id: 'repair.browser.clear_safe_cache', label: 'Quarantine the browser HTTP and GPU cache' },
  audio: { id: 'repair.audio.reset_service', label: 'Restart the audio service' },
  mail: { id: 'repair.mail.clear_safe_cache', label: 'Quarantine the mail attachment cache' },
  vpn: { id: 'repair.network.reset_vpn_tunnel', label: 'Reconnect the company VPN tunnel' },
} as const;

/**
 * Runbooks an employee may approve for their own device (`USER_CONSENTED_LOW_RISK`), and only once an operator
 * puts them on the user-consented allowlist. Everything else (Wi-Fi, spooler, VPN, temp cleanup) stays IT/CTO-approved.
 */
export const USER_CONSENT_ELIGIBLE_ACTIONS = ['dns', 'cache', 'browser', 'audio', 'mail'] as const satisfies readonly CorporateAction[];
export const isUserConsentEligible = (id: string, version: string) => version === corporateRepairVersion &&
  USER_CONSENT_ELIGIBLE_ACTIONS.some(action => corporateRunbooks[action].id === id);
export const corporateActionFor = (id: string) =>
  (Object.keys(corporateRunbooks) as CorporateAction[]).find(action => corporateRunbooks[action].id === id) ?? null;

export type CorporateAction = keyof typeof corporateRunbooks;

export const corporateDiagnosticId = (action: CorporateAction, mode: 'manifest' | 'verify') =>
  `diag.corporate.${action}_${mode}`;

export function isCorporateRepair(id: string, version: string) {
  return version === corporateRepairVersion && Object.values(corporateRunbooks).some(runbook => runbook.id === id);
}

export function isCorporateCommand(id: string, version: string) {
  return isCorporateRepair(id, version) || (version === corporateRepairVersion &&
    (Object.keys(corporateRunbooks) as CorporateAction[]).some(action =>
      id === corporateDiagnosticId(action, 'manifest') || id === corporateDiagnosticId(action, 'verify')));
}

const platforms: SupportedPlatform[] = ['linux', 'macos', 'windows'];
const adapter = (action: CorporateAction, stage: string): PlatformCommandAdapterSpec => ({
  executable: 'builtin:corporate-runbook',
  argsTemplate: [action, stage],
  shellFamily: 'direct',
  requiresElevation: false,
  supported: true,
});

const digest: CommandParameterSpec = {
  name: 'manifestDigest', label: 'Reviewed manifest digest', description: 'SHA-256 from the signed dry run.',
  type: 'enum', required: true, pattern: '^[a-f0-9]{64}$',
};
const wifiAdapter: CommandParameterSpec = {
  name: 'wifiAdapter', label: 'Wi-Fi interface', description: 'macOS BSD name, Linux interface name, or Windows interface index.',
  type: 'enum', required: true, pattern: '^[a-zA-Z0-9][a-zA-Z0-9_.-]{0,14}$',
};
const browser: CommandParameterSpec = {
  name: 'browser', label: 'Browser', description: 'Browser whose HTTP and GPU cache folders are quarantined (never profiles, passwords, cookies, bookmarks or history).',
  type: 'enum', required: true, allowedValues: ['chrome', 'edge'],
};
const mailClient: CommandParameterSpec = {
  name: 'mailClient', label: 'Mail client', description: 'Mail client whose attachment and temp cache is quarantined (never mailbox data, credentials or settings).',
  type: 'enum', required: true, allowedValues: ['outlook', 'apple-mail'],
};
const vpnService: CommandParameterSpec = {
  name: 'vpnService', label: 'VPN connection', description: 'Name of the configured company VPN connection.',
  type: 'enum', required: true, pattern: '^[A-Za-z0-9][A-Za-z0-9 _.()-]{0,63}$',
};
const cacheScope: CommandParameterSpec = {
  name: 'cacheScope', label: 'Managed cache', description: 'The dedicated company application cache.',
  type: 'directory_allowlisted', required: true, allowedValues: ['aiit-corporate-app-cache'],
};

export const corporateRegistryEntries: CommandRegistryEntry[] =
  (Object.entries(corporateRunbooks) as [CorporateAction, (typeof corporateRunbooks)[CorporateAction]][]).flatMap(([action, runbook]) => {
    const target = { wifi: [wifiAdapter], cache: [cacheScope], browser: [browser], mail: [mailClient], vpn: [vpnService] }[action as string] ?? [];
    const manifestId = corporateDiagnosticId(action, 'manifest');
    const verifyId = corporateDiagnosticId(action, 'verify');
    return (['manifest', 'execute', 'verify'] as const).map(stage => {
      const execute = stage === 'execute';
      const wifi = action === 'wifi';
      const low = action === 'browser' || action === 'audio' || action === 'mail';
      return {
        id: stage === 'manifest' ? manifestId : execute ? runbook.id : verifyId,
        version: corporateRepairVersion,
        name: execute ? runbook.label : `${stage === 'manifest' ? 'Dry run' : 'Verify'} · ${runbook.label}`,
        description: execute ? 'Applies one approved change to the exact target reviewed in the signed dry run.'
          : 'Collects bounded read-only evidence without emitting native command output.',
        category: execute ? 'REPAIR' : 'SYSTEM',
        kind: execute ? 'REPAIR' : 'DIAGNOSTIC',
        supportedPlatforms: platforms,
        adapters: { linux: adapter(action, stage), macos: adapter(action, stage), windows: adapter(action, stage) },
        allowedParameters: execute || stage === 'verify' ? [...target, digest] : target,
        requiredPrivilege: 'STANDARD_AGENT',
        riskLevel: execute ? (wifi ? 'HIGH' : low ? 'LOW' : 'MEDIUM') : 'LOW',
        requiresHumanApproval: execute,
        requiredApprovalRole: execute ? (wifi ? 'CTO' : 'IT_ADMIN') : null,
        allowAiAutoSelection: false,
        networkDisruptionRisk: execute && (wifi || action === 'vpn'),
        idempotent: !execute,
        maxExecutionTimeMs: execute ? 25_000 : 12_000,
        expectedOutputSummary: execute ? 'Bounded execution result and separately checked readback.' : 'Signed dry-run digest or verification result.',
        ...(execute ? {
          manifestCommandId: manifestId, manifestCommandVersion: corporateRepairVersion, verificationCommandId: verifyId,
          rollbackProcedure: action === 'cache' || action === 'browser' || action === 'mail'
            ? 'Quit the application and rename the retained quarantine folder back to its original name.'
            : action === 'audio' ? 'The operating system restarts the audio service on demand; no settings are changed.'
            : action === 'vpn' ? 'Reconnect the same VPN connection; its configuration and credentials are untouched.'
            : wifi ? 'Re-enable the same adapter and reactivate its existing connection when needed.'
              : action === 'printer' ? 'Restore the running spooler; no print jobs are removed.' : 'The resolver repopulates its transient cache.',
        } : {}),
        enabled: !execute,
      };
    });
  });
