import { rootCauseDetailsSchema, type DeviceRootCauseSnapshot } from '../../../packages/shared/src/root-cause-telemetry.ts';
import type { ManagedDevice, User } from '../../../packages/shared/src/index.ts';
import { telemetryOwner, type DeviceViewer } from './diagnostic-device.ts';

const explicitScan = /\b(?:scan|diagnose|inspect)\b.{0,28}\b(?:device|computer|laptop|desktop|pc|mac|workstation)\b|\bcheck (?:my|this) (?:computer|laptop|pc|mac|workstation)[.!?]*$/i;
const symptom = /\b(?:cpu|processor|gpu|ram|memory|swap|disk|storage|wi[ -]?fi|internet|dns|network|gateway|packet loss|spooler|background services?)\b/i;
const problem = /\b(?:high|low|full|slow|lag\w*|busy|stopped|fail\w*|unreachable|usage|pressure|timeout|latency|loss|freeze|freezing|check|why|spike|off|issue|problem)\b/i;
const general = /\b(?:computer|laptop|desktop|device|pc|mac|workstation)\b.{0,28}\b(?:slow|lag\w*|freez\w*|sluggish|noisy|warm|hot|overheat\w*|hang\w*)\b|\bslow\b.{0,20}\b(?:computer|laptop|desktop|device|pc|mac|workstation)\b/i;
const banglaDevice = /ল্যাপটপ|কম্পিউটার|ডিভাইস|সিপিইউ|প্রসেসর|মেম[রিোরি]+|র‍্যাম|র্যাম|ডিস্ক|স্টোরেজ|ওয়াই[ -]?ফাই|ইন্টারনেট|নেটওয়ার্ক|ডিএনএস|সার্ভিস/u;
const banglaProblem = /স্ক্যান|ধীর|স্লো|ল্যাগ|হ্যাং|চেক|পরীক্ষা|বেশি|ভরে|ভর্তি|ফুল|সমস্যা|কেন|ল্যাগ|বন্ধ/u;

export function isDeviceDiagnosisIntent(message: string) {
  const text = message.normalize('NFC');
  if (/AIIT noticed on my device|AIIT আমার ডিভাইসে দেখেছে/i.test(text)) return true;
  return explicitScan.test(text) || general.test(text) || (symptom.test(text) && problem.test(text)) ||
    (banglaDevice.test(text) && banglaProblem.test(text)) ||
    /\b(?:laptop|computer|device|pc|ram|memory|cpu|disk|net|internet|wifi)\b.{0,32}\b(?:dhekho|dekho|dhir|beshi|bere geche|vorti|bhorti|keno|chole na|joruri|kom|atke|scan koro|check koro)\b/i.test(text) ||
    /\b(?:keno|amar)\b.{0,28}\b(?:cpu|ram|disk|wifi|net)\b.{0,20}\b(?:beshi|slow|full|kom|problem)\b/i.test(text);
}

const maxAgeMs = 2 * 60_000;
const pct = (n: number | null) => n !== null && Number.isFinite(n) && n >= 0 && n <= 100 ? n : null;
const fresh = (value: string, now: number) => {
  const age = now - Date.parse(value);
  return Number.isFinite(age) && age >= -5000 && age <= maxAgeMs;
};
/** The device's telemetry owner when the viewer may read it now (online, not stopped), else null. See telemetryOwner. */
const visible = (device: ManagedDevice, user: DeviceViewer) => {
  const owner = telemetryOwner(device, user);
  return owner && device.status === 'ONLINE' && !device.revokedAt && !device.emergencyStopped &&
    (device.capabilities?.endpointHealth?.assignedEmployeeId ?? null) === owner.id ? owner : null;
};

export interface DeviceScanBinding { deviceId: string; credentialId: string; sampledAt: string }

export function gatherDeviceScans(devices: ManagedDevice[], user: DeviceViewer, now = Date.now()) {
  const eligible = devices.flatMap(device => {
    const owner = visible(device, user);
    if (!owner) return [];
    const health = device.capabilities.endpointHealth!;
    const scan = health.latestRootCause;
    if (!scan || scan.sbuId !== owner.sbuId || scan.credentialId !== device.credentialId || !Number.isFinite(health.lastReceivedAtMs) ||
        Math.abs(now - health.lastReceivedAtMs) > maxAgeMs || !fresh(scan.sampledAt, now)) return [];
    const details = rootCauseDetailsSchema.safeParse(scan.details);
    if (!details.success) return [];
    return [{ device, scan: { sampledAt: scan.sampledAt, details: details.data,
      cpuPercent: pct(scan.cpuPercent), memoryPercent: pct(scan.memoryPercent), swapPercent: pct(scan.swapPercent) } satisfies DeviceRootCauseSnapshot }];
  }).sort((a, b) => Date.parse(b.scan.sampledAt) - Date.parse(a.scan.sampledAt)).slice(0, 1);
  return {
    scans: eligible.map(({ scan }) => scan),
    bindings: eligible.map(({ device, scan }) => ({ deviceId: device.id, credentialId: device.credentialId, sampledAt: scan.sampledAt })),
  };
}

/** Recheck device assignment and freshness after inference, without rejecting ordinary newer samples. */
export function verifyDeviceScanBindings(bindings: DeviceScanBinding[], devices: ManagedDevice[], user: DeviceViewer, now = Date.now()) {
  return bindings.every(binding => fresh(binding.sampledAt, now) && devices.some(device =>
    device.id === binding.deviceId && device.credentialId === binding.credentialId && visible(device, user) &&
    device.capabilities.endpointHealth?.latestRootCause?.sbuId === device.sbuId &&
    device.capabilities.endpointHealth.latestRootCause.credentialId === device.credentialId &&
    Date.parse(device.capabilities.endpointHealth.latestRootCause.sampledAt) >= Date.parse(binding.sampledAt)));
}

/**
 * Network summaries from other online devices in the requester's business unit, for Tier 1 fleet correlation.
 * Same freshness and credential checks as the requester's own scan; only the network numbers leave this function,
 * never a device name, owner or address.
 */
export function gatherPeerNetworks(devices: ManagedDevice[], user: Pick<User, 'id' | 'sbuId'>, now = Date.now(), limit = 50) {
  return devices.flatMap(device => {
    if (device.sbuId !== user.sbuId || device.assignedUserId === user.id || device.status !== 'ONLINE' || device.revokedAt || device.emergencyStopped) return [];
    const health = device.capabilities?.endpointHealth;
    const scan = health?.latestRootCause;
    if (!health || !scan || scan.sbuId !== user.sbuId || scan.credentialId !== device.credentialId || !Number.isFinite(health.lastReceivedAtMs) ||
        Math.abs(now - health.lastReceivedAtMs) > maxAgeMs || !fresh(scan.sampledAt, now)) return [];
    const details = rootCauseDetailsSchema.safeParse(scan.details);
    return details.success && details.data.networkSummary ? [details.data.networkSummary] : [];
  }).slice(0, limit);
}
