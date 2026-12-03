import { diagnoseEnterprise, enterpriseProfiles } from './enterprise.mjs';

export const recoveryProfiles = {
  ...enterpriseProfiles,
  latency: { action: 'restore-latency', target: 'employee-003-network', evidence: 'linux-netem-http' },
  'live-dns': { action: 'restart-live-dns', target: 'office-dns', evidence: 'linux-endpoint-dns-http' },
  'live-packet': { action: 'restore-packet-path', target: 'employee-003-network', evidence: 'linux-endpoint-path' },
  'live-link': { action: 'restore-endpoint-link', target: 'employee-003-network', evidence: 'linux-endpoint-path' },
  'live-gateway': { action: 'refer-gateway-to-it', target: 'office-gateway', evidence: 'linux-endpoint-path', dispatch: false },
  'live-http': { action: 'restart-live-http', target: 'office-http', evidence: 'linux-endpoint-dns-http' },
};

export function readEvidence(endpoints = []) {
  const a = endpoints.find(item => item.employeeId === 'employee-003');
  const b = endpoints.find(item => item.employeeId === 'employee-005');
  if (!a || !b) return null;
  return { dns: Number(a.dns === true) + Number(b.dns === true),
    directHttp: Number(a.http === true) + Number(b.http === true),
    application: Number(a.application === true) + Number(b.application === true),
    link: Number(a.linkUp === true) + Number(b.linkUp === true),
    gateway: Number(a.gatewayReachable === true) + Number(b.gatewayReachable === true),
    affectedOffline: !a.dns && !a.http && b.dns === true && b.http === true && b.gatewayReachable === true,
    aMs: a.httpMs, bMs: b.httpMs };
}

export function diagnose(evidence, baselineMs) {
  if (!evidence) return null;
  if (evidence.dns === 0 && evidence.directHttp === 2 && evidence.application === 0) return 'live-dns';
  if (evidence.dns === 2 && evidence.directHttp === 0 && evidence.application === 0) return 'live-http';
  if (evidence.affectedOffline && evidence.gateway === 1) {
    if (evidence.link === 1) return 'live-link';
    if (evidence.link === 2) return 'live-packet';
  }
  if (evidence.dns === 0 && evidence.directHttp === 0 && evidence.link === 2 && evidence.gateway === 2) return 'live-gateway';
  if (evidence.dns === 2 && evidence.directHttp === 2 &&
      Number.isFinite(baselineMs) && baselineMs < 75 &&
      evidence.aMs >= baselineMs + 120 && evidence.bMs < 120) return 'latency';
  return null;
}

// The classifier receives measured fields and the observable scope only.
export function scopedEvidence(endpoints = [], employees) {
  const rows = employees.map(id => endpoints.find(row => row.employeeId === id));
  if (rows.some(row => !row)) return null;
  return rows.map(({employeeId, segment, address, dns, http, application, linkUp, gatewayReachable, httpMs}) =>
    ({employeeId, segment, address, dns, http, application, linkUp, gatewayReachable, httpMs}));
}

export function diagnoseScope(rows, baselineMs, expectedKind) {
  if (!rows?.length) return null;
  if (rows[0].source==='guest-enterprise-probe') return diagnoseEnterprise(rows[0], expectedKind);
  const every = predicate => rows.every(predicate);
  if (rows.length === 1) {
    const [row] = rows;
    if (!row.linkUp && !row.gatewayReachable && !row.dns && !row.http) return 'live-link';
    if (row.linkUp && !row.gatewayReachable && !row.dns && !row.http) return 'live-packet';
    if (healthyScope(rows) && Number.isFinite(baselineMs) && baselineMs < 75 &&
        row.httpMs >= baselineMs + 120) return 'latency';
    return null;
  }
  if (every(row => row.linkUp && row.gatewayReachable && !row.application)) {
    if (every(row => !row.dns && row.http)) return 'live-dns';
    if (every(row => row.dns && !row.http)) return 'live-http';
    if (every(row => !row.dns && !row.http)) return 'live-gateway';
  }
  return null;
}

export function healthyScope(rows) {
  return !!rows?.length && rows.every(row => row.dns && row.http && row.application &&
    row.linkUp && row.gatewayReachable && Number.isFinite(row.httpMs));
}
