import type { CommandParameterSpec, CommandRegistryEntry, PlatformCommandAdapterSpec, SupportedPlatform } from './terminal-contracts.ts';

export const corporateManifestTtlMs = 10 * 60_000;
export const corporateRepairVersion = '1.0.0';

export const corporateRunbooks = {
  dns: { id: 'repair.network.flush_dns_cache', label: 'Flush DNS cache' },
  wifi: { id: 'repair.network.reset_wifi_adapter', label: 'Cycle one connected Wi-Fi adapter' },
  printer: { id: 'repair.printer.restart_spooler', label: 'Restart an idle print spooler' },
  cache: { id: 'repair.app.clear_safe_cache', label: 'Quarantine the approved application cache' },
} as const;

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
const cacheScope: CommandParameterSpec = {
  name: 'cacheScope', label: 'Managed cache', description: 'The dedicated company application cache.',
  type: 'directory_allowlisted', required: true, allowedValues: ['aiit-corporate-app-cache'],
};

export const corporateRegistryEntries: CommandRegistryEntry[] =
  (Object.entries(corporateRunbooks) as [CorporateAction, (typeof corporateRunbooks)[CorporateAction]][]).flatMap(([action, runbook]) => {
    const target = action === 'wifi' ? [wifiAdapter] : action === 'cache' ? [cacheScope] : [];
    const manifestId = corporateDiagnosticId(action, 'manifest');
    const verifyId = corporateDiagnosticId(action, 'verify');
    return (['manifest', 'execute', 'verify'] as const).map(stage => {
      const execute = stage === 'execute';
      const wifi = action === 'wifi';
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
        riskLevel: execute ? (wifi ? 'HIGH' : 'MEDIUM') : 'LOW',
        requiresHumanApproval: execute,
        requiredApprovalRole: execute ? (wifi ? 'CTO' : 'IT_ADMIN') : null,
        allowAiAutoSelection: false,
        networkDisruptionRisk: execute && wifi,
        idempotent: !execute,
        maxExecutionTimeMs: execute ? 25_000 : 12_000,
        expectedOutputSummary: execute ? 'Bounded execution result and separately checked readback.' : 'Signed dry-run digest or verification result.',
        ...(execute ? {
          manifestCommandId: manifestId, manifestCommandVersion: corporateRepairVersion, verificationCommandId: verifyId,
          rollbackProcedure: action === 'cache' ? 'Stop the application and restore the retained directory from its private quarantine.'
            : wifi ? 'Re-enable the same adapter and reactivate its existing connection when needed.'
              : action === 'printer' ? 'Restore the running spooler; no print jobs are removed.' : 'The resolver repopulates its transient cache.',
        } : {}),
        enabled: !execute,
      };
    });
  });
