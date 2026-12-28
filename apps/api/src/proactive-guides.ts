/**
 * Approved, organisation-wide help guides for AIIT's five proactive device-health alerts, and the
 * requester's own fresh device metrics for Ask AIIT when a message is about one of those alerts.
 *
 * Guides ship with the code and are merged into every store's approved knowledge (an article with the
 * same id in the store wins), so existing JSON and PostgreSQL data get them without a data migration.
 * Guidance is read-only and plain-language: no command runs, nothing is deleted, repairAuthorized stays false.
 */
import type { KnowledgeArticle, ManagedDevice } from '../../../packages/shared/src/index.ts';
import { telemetryOwner, type DeviceViewer } from './diagnostic-device.ts';
import type { EndpointMultiSignalHealthState } from '../../../packages/shared/src/terminal-contracts.ts';
import type { EndpointDiagnosticEvidence } from '../../../packages/shared/src/ai-orchestrator-contract.ts';

const at = '2026-12-06T00:00:00.000Z';
const guide = (id: string, slug: string, title: string, tags: string[], content: string): KnowledgeArticle =>
  ({ id, slug, title, category: 'endpoint-health', tags: ['proactive-alert', 'device-health', ...tags], content, isApproved: true, createdAt: at, updatedAt: at });

export const PROACTIVE_HEALTH_GUIDES: KnowledgeArticle[] = [
  guide('kb-proactive-memory', 'proactive-memory-swap-pressure', 'Device alert: sustained memory or swap pressure',
    ['memory', 'ram', 'swap', 'slow', 'pressure', 'মেমরি', 'ram full'],
    '## What it means\nYour computer has been using almost all of its memory (RAM) for a while, so it is borrowing slower disk space (swap). Apps can feel slow or freeze.\n' +
    '## Safe checks you can do\n1. Save your work in every open app first.\n2. Close browser tabs and apps you are not using, especially video calls, large spreadsheets and many browser tabs.\n' +
    '3. On a Mac open Activity Monitor > Memory and sort by Memory; on Windows open Task Manager > Processes and sort by Memory. Note which app uses the most. Close it normally from the app itself if you can.\n' +
    '4. Restart the computer at a convenient time if it stays slow.\n## Do not\n- Do not force-quit apps or processes you do not recognise; they may be system or security software.\n- Do not install "memory cleaner" tools.\n' +
    '## When to ask IT\nIf memory stays high after closing apps and restarting, or one unknown process keeps using a lot of memory, open an IT Support request and mention the app name you saw.'),
  guide('kb-proactive-cpu', 'proactive-sustained-high-cpu', 'Device alert: sustained high CPU usage',
    ['cpu', 'processor', 'hot', 'fan', 'slow', 'busy'],
    '## What it means\nThe processor has been very busy for a while. The computer may be slow, warm or noisy.\n' +
    '## Safe checks you can do\n1. Save your work.\n2. On a Mac open Activity Monitor > CPU; on Windows open Task Manager > Processes and sort by CPU. Note the top app.\n' +
    '3. If it is an app you opened (browser tab, video, export), finish or close it normally.\n4. Make sure the vents are not blocked and the computer is on a hard surface.\n5. Restart at a convenient time if it stays busy.\n' +
    '## Do not\n- Do not end processes you do not recognise.\n## When to ask IT\nIf the same unknown process stays at high CPU after a restart, open an IT Support request with its name.'),
  guide('kb-proactive-disk', 'proactive-low-disk-space', 'Device alert: low disk space',
    ['disk', 'storage', 'space', 'full', 'inode', 'ডিস্ক'],
    '## What it means\nThe computer is running out of storage space. Saving files, updates and apps can fail.\n' +
    '## Safe checks you can do\n1. Empty the Trash / Recycle Bin of files you are sure you deleted on purpose.\n2. Move large personal files you no longer need on this computer (old downloads, videos) to approved company storage.\n' +
    '3. On a Mac open System Settings > General > Storage; on Windows open Settings > System > Storage to see what is using space.\n' +
    '## Do not\n- Never delete files or folders you do not recognise, system folders, or anything in Library, Program Files or Windows.\n- Do not use "disk cleaner" tools that are not approved.\n' +
    '## When to ask IT\nIf space stays low or you are unsure what is safe to remove, open an IT Support request. IT can review it safely.'),
  guide('kb-proactive-network', 'proactive-network-dns-issues', 'Device alert: network or DNS connection problems',
    ['network', 'internet', 'wifi', 'dns', 'gateway', 'vpn', 'ইন্টারনেট'],
    '## What it means\nThe computer had trouble reaching the office network gateway or looking up website names (DNS). Websites, mail or VPN may fail.\n' +
    '## Safe checks you can do\n1. Check that Wi-Fi is on and connected to the office network, or that the network cable is plugged in.\n2. Turn Wi-Fi off and on again, or unplug and replug the cable.\n' +
    '3. Try opening a well-known website. Ask a colleague nearby whether their connection works.\n4. If you use VPN, disconnect and reconnect it.\n' +
    '## Do not\n- Do not change DNS, proxy or network settings yourself.\n## When to ask IT\nIf it fails for you but works for others, or keeps happening, open an IT Support request with the time it started.'),
  guide('kb-proactive-service', 'proactive-critical-service-agent-health', 'Device alert: a critical service or the AIIT agent stopped',
    ['service', 'agent', 'background', 'collector', 'stopped', 'failed'],
    '## What it means\nA background service that keeps your computer protected or monitored stopped working, or the AIIT health agent could not collect data.\n' +
    '## Safe checks you can do\n1. Save your work and restart the computer at a convenient time; most services start again automatically.\n2. Make sure the computer is connected to the network after the restart.\n' +
    '## Do not\n- Do not disable, uninstall or change security, backup or monitoring software.\n## When to ask IT\nIf the alert returns after a restart, open an IT Support request. IT will check the service.'),
];

/** Approved store articles plus the shipped proactive-alert guides (store copy wins on the same id). */
export function withProactiveGuides<T extends KnowledgeArticle>(articles: T[]): (T | KnowledgeArticle)[] {
  const ids = new Set(articles.map(article => article.id));
  const slugs = new Set(articles.map(article => article.slug));
  return [...articles, ...PROACTIVE_HEALTH_GUIDES.filter(item => !ids.has(item.id) && !slugs.has(item.slug))];
}

const alertWords = /\b(AIIT noticed|proactive|alert|memory|swap|ram|cpu|processor|disk|storage|space|network|dns|gateway|service|agent)\b|মেমরি|ডিস্ক|নেটওয়ার্ক/i;
export function referencesDeviceAlert(message: string): boolean {
  return /AIIT noticed on my device/i.test(message) || (alertWords.test(message) && /\b(my|device|computer|laptop|mac|pc)\b|আমার/i.test(message));
}

const gb = (bytes: number | undefined) => typeof bytes === 'number' ? Math.round(bytes / 1e8) / 10 : null;
const pct = (value: number | undefined) => typeof value === 'number' && Number.isFinite(value) ? Math.round(value) : null;

/**
 * Fresh metrics from the requester's own enrolled devices (same owner and business unit, not revoked).
 * Only numbers and short states; no hostnames, IPs, process paths or service names.
 */
export function ownDeviceAlertEvidence(devices: ManagedDevice[], user: DeviceViewer, now = Date.now(), maxAgeMs = 30 * 60 * 1000): EndpointDiagnosticEvidence[] {
  const out: EndpointDiagnosticEvidence[] = [];
  for (const device of devices) {
    // The viewer's own devices, or the computer in focus (pinned / this computer) whoever it is assigned to.
    const owner = telemetryOwner(device, user);
    if (!owner || device.status === 'REVOKED') continue;
    const health = device.capabilities?.endpointHealth as EndpointMultiSignalHealthState | undefined;
    if (!health || (health.assignedEmployeeId ?? null) !== owner.id || now - health.lastReceivedAtMs > maxAgeMs) continue;
    const s = health.latestSignals ?? {};
    const open = (health.incidents ?? []).filter(item => item.status === 'OPEN').map(item => item.title).slice(0, 3);
    out.push({
      source: 'enrolled-device-telemetry',
      observedAt: new Date(health.lastReceivedAtMs).toISOString(),
      facts: {
        openAlerts: open.join('; ') || 'none',
        memoryUsedPercent: pct(s.memory?.usedPercent), memoryTotalGb: gb(s.memory?.totalBytes), memoryAvailableGb: gb(s.memory?.availableBytes),
        swapUsedPercent: pct(s.memory?.swapUsedPercent), swapUsedGb: gb(s.memory?.swapUsedBytes),
        cpuUtilizationPercent: pct(s.cpu?.utilizationPercent), cpuCores: s.cpu?.coreCount ?? null,
        diskWorstUsedPercent: pct(s.storage?.worstUsedPercent),
        gatewayReachable: s.network?.gatewayReachable ?? null, dnsReachable: s.network?.dnsReachable ?? null,
        failedServiceCount: s.services ? s.services.failedServices.length : null,
      },
    });
    if (out.length >= 2) break;
  }
  return out;
}
