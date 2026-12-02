import {
  WINDOWS_APPLICATION_ERRORS, WINDOWS_CPU_MEMORY, WINDOWS_CONNECTIVITY_CHECK, WINDOWS_DNS_RESOLUTION, WINDOWS_SERVICE_STATUS,
  parseWindowsApplicationErrors, parseWindowsCpuMemory, parseWindowsConnectivity, parseWindowsDnsResolution, parseWindowsServiceStatus,
} from '../../../packages/shared/src/windows-diagnostics.ts';
import type { TerminalExecutionJob } from '../../../packages/shared/src/terminal-contracts.ts';

export function summarizeCorporateEvidence(jobs: TerminalExecutionJob[]): string | null {
  const findings = new Set<string>();
  for (const job of jobs) {
    switch (job.commandId) {
      case WINDOWS_DNS_RESOLUTION: {
        const result = parseWindowsDnsResolution(job.stdoutPreview);
        if (result && !result.resolved) findings.add('The device could not resolve an approved test name.');
        break;
      }
      case WINDOWS_CONNECTIVITY_CHECK: {
        const result = parseWindowsConnectivity(job.stdoutPreview);
        if (result && !result.tcpReachable) findings.add('The device could not reach the approved test service. This does not establish a general internet outage.');
        break;
      }
      case WINDOWS_CPU_MEMORY: {
        const result = parseWindowsCpuMemory(job.stdoutPreview);
        if (result && (result.cpuLoadPercent >= 90 || result.memoryUsedPercent >= 90)) {
          findings.add('One measurement showed high processor or memory use. A second measurement is needed to establish sustained pressure.');
        }
        break;
      }
      case WINDOWS_SERVICE_STATUS: {
        const result = parseWindowsServiceStatus(job.stdoutPreview);
        if (result?.status === 'Stopped') findings.add('An approved Windows service was stopped when checked.');
        break;
      }
      case WINDOWS_APPLICATION_ERRORS: {
        const result = parseWindowsApplicationErrors(job.stdoutPreview);
        if (result && result.count > 0) findings.add('Windows recorded recent application crash events. IT can check whether they relate to this request.');
        break;
      }
    }
  }
  return findings.size ? [...findings].join(' ') : null;
}
