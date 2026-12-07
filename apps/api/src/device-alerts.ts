/** Reduces confirmed incidents to the fields an agent needs for a desktop notification. */
import type { ManagedDevice } from '../../../packages/shared/src/index.ts';
import type { ProactiveHealthIncident } from '../../../packages/shared/src/terminal-contracts.ts';

/** Confirmed (sustained) opened/recovered incidents of the agent's own device, reduced to notification fields. */
export function deviceAlertsForAgent(device: ManagedDevice, opened: string[], recovered: string[]) {
  const health = device.capabilities.endpointHealth as { incidents?: ProactiveHealthIncident[];
    latestRootCause?: { details?: { topCpuProcesses?: { name?: unknown }[] | null; topMemoryProcesses?: { name?: unknown }[] | null } } } | undefined;
  const incidents = health?.incidents ?? [];
  const top = health?.latestRootCause?.details;
  const pick = (id: string, kind: 'opened' | 'recovered') => {
    const incident = incidents.find(item => item.id === id && item.deviceId === device.id);
    if (!incident) return [];
    const m = incident.metricsSnapshot as Record<string, unknown>;
    const value = incident.signal === 'cpu' ? m.utilizationPercent : incident.signal === 'memory' ? m.usedPercent
      : incident.signal === 'storage' ? m.worstUsedPercent : null;
    // The process name is a signed executable basename (never arguments or paths).
    const culprit = (m.runawayProcess as { commandName?: unknown } | null | undefined)?.commandName
      ?? (incident.signal === 'cpu' ? top?.topCpuProcesses?.[0]?.name : incident.signal === 'memory' ? top?.topMemoryProcesses?.[0]?.name : undefined);
    return [{ incidentId: incident.id, kind, signal: incident.signal, severity: incident.severity, title: incident.title,
      summary: incident.employeeSummary, metricPercent: typeof value === 'number' ? Math.round(value) : null,
      culprit: typeof culprit === 'string' && kind === 'opened' ? culprit.slice(0, 60) : null }];
  };
  return [...opened.flatMap(id => pick(id, 'opened')), ...recovered.flatMap(id => pick(id, 'recovered'))].slice(0, 10);
}

