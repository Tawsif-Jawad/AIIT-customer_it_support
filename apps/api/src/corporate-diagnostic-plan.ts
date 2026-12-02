import { getRegistryCommand, type SupportedPlatform } from '../../../packages/shared/src/index.ts';
import {
  WINDOWS_APPLICATION_ERRORS, WINDOWS_CONNECTIVITY_CHECK, WINDOWS_CPU_MEMORY, WINDOWS_DNS_RESOLUTION,
  WINDOWS_NETWORK_ADAPTERS, WINDOWS_SERVICE_STATUS, WINDOWS_UPTIME,
} from '../../../packages/shared/src/windows-diagnostics.ts';

export function planCorporateDiagnostics(description: string, platform: SupportedPlatform) {
  const text = description.slice(0, 4096);
  const network = /\bdns\b|resolv|internet|connectiv|offline|vpn|shared drive|mail.*connect/i.test(text);
  const identity = /sign[ -]?in|log[ -]?in|password|mfa|lockout|locked out/i.test(text);
  const performance = /slow|freez|cpu|memory|lag/i.test(text);
  const application = /crash|stopp?ed|service|printer|spooler/i.test(text);
  const windows = platform === 'windows';
  const ids = new Set<string>();
  if (network || identity) {
    for (const id of windows ? [WINDOWS_NETWORK_ADAPTERS,WINDOWS_DNS_RESOLUTION,WINDOWS_CONNECTIVITY_CHECK]
      : ['diag.network.adapter_status','diag.network.dns_resolution','diag.network.approved_destination_check']) ids.add(id);
  }
  if (performance) for (const id of windows ? [WINDOWS_CPU_MEMORY,WINDOWS_UPTIME] : ['diag.system.cpu_memory','diag.system.hostname_uptime']) ids.add(id);
  if (application && windows) {
    ids.add(WINDOWS_APPLICATION_ERRORS);
    if (/printer|spooler|service/i.test(text)) ids.add(WINDOWS_SERVICE_STATUS);
  }
  return [...ids].flatMap(id => {
    const entry = getRegistryCommand(id,'1.0.0');
    const adapter = entry?.adapters[platform];
    return entry?.enabled && entry.kind === 'DIAGNOSTIC' && entry.riskLevel === 'LOW' && adapter?.supported &&
      !adapter.requiresElevation && !entry.requiresHumanApproval && !entry.networkDisruptionRisk
      ? [{id:entry.id,version:entry.version,label:entry.name}] : [];
  });
}
