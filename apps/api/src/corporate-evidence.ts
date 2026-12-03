import {
  WINDOWS_APPLICATION_ERRORS, WINDOWS_CPU_MEMORY, WINDOWS_CONNECTIVITY_CHECK, WINDOWS_DNS_RESOLUTION, WINDOWS_SERVICE_STATUS,
  parseWindowsApplicationErrors, parseWindowsCpuMemory, parseWindowsConnectivity, parseWindowsDnsResolution, parseWindowsServiceStatus,
} from '../../../packages/shared/src/windows-diagnostics.ts';
import type { TerminalExecutionJob } from '../../../packages/shared/src/terminal-contracts.ts';

export function summarizeCorporateEvidence(jobs: TerminalExecutionJob[]): string | null {
  const findings = new Set<string>();
  const dnsFailures: number[] = [];
  const connected: number[] = [];
  const resourceSamples: {at:number; cpu:boolean; memory:boolean}[] = [];
  const near = (left: number, right: number) => Number.isFinite(left) && Number.isFinite(right) && Math.abs(left-right) <= 120_000;
  for (const job of jobs) {
    const at = Date.parse(job.finishedAt ?? '');
    switch (job.commandId) {
      case WINDOWS_DNS_RESOLUTION: {
        const result = parseWindowsDnsResolution(job.stdoutPreview);
        if (result && !result.resolved) dnsFailures.push(at);
        break;
      }
      case WINDOWS_CONNECTIVITY_CHECK: {
        const result = parseWindowsConnectivity(job.stdoutPreview);
        if (result?.tcpReachable) connected.push(at);
        if (result && !result.tcpReachable) findings.add('The device could not reach the approved test service. This does not establish a general internet outage.');
        break;
      }
      case WINDOWS_CPU_MEMORY: {
        const result = parseWindowsCpuMemory(job.stdoutPreview);
        if (result && Number.isFinite(at)) {
          resourceSamples.push({at,cpu:result.cpuLoadPercent>=90,memory:result.memoryUsedPercent>=90});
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
  if (dnsFailures.length) findings.add(dnsFailures.some(failure => connected.some(success => near(failure,success)))
    ? 'The approved DNS lookup failed near a successful connection to an approved test target. Basic connectivity was available during those checks.'
    : 'The approved DNS lookup failed. Obtain a comparable direct connection check before judging whether the underlying network is down.');
  resourceSamples.sort((a,b)=>b.at-a.at);
  const latest = resourceSamples[0];
  if (latest?.cpu || latest?.memory) {
    const previous = resourceSamples.find(sample=>latest.at-sample.at>=60_000 && latest.at-sample.at<=5*60_000);
    const repeated = previous && ((latest.cpu && previous.cpu) || (latest.memory && previous.memory));
    findings.add(repeated
      ? 'Two separated measurements showed pressure on the same resource. IT should correlate it with the employee’s affected operation.'
      : 'The latest measurement showed high processor or memory use. Another separated measurement is needed to assess whether it persists.');
  }
  return findings.size ? [...findings].join(' ') : null;
}
