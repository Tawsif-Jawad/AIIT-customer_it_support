/**
 * SOCC 3.0 — Scoped Infrastructure Adapters
 *
 * Enforces least privilege, strict allowlists, shell:false execution,
 * out-of-band management plane separation, and truthful runtime status reporting.
 */
import { execFile } from 'node:child_process';
import { existsSync, readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { promisify } from 'node:util';

const execFileAsync = promisify(execFile);

const ALLOWED_DOCKER_CONTAINERS = new Set([
  'socc-v3-router',
  'socc-v3-dns',
  'socc-v3-mail',
  'socc-v3-directory',
  'socc-v3-intranet',
  'socc-v3-postgres',
  'socc-v3-endpoint-01',
]);

const DOCKER_CANDIDATE_PATHS = [
  '/usr/local/bin/docker',
  '/opt/homebrew/bin/docker',
  '/Applications/Docker.app/Contents/Resources/bin/docker',
];

export function createDockerServiceAdapter({ composeFile } = {}) {
  function findDockerBinary() {
    for (const candidate of DOCKER_CANDIDATE_PATHS) {
      if (existsSync(candidate)) return candidate;
    }
    return null;
  }

  async function inspect() {
    const binary = findDockerBinary();
    if (!binary) {
      return {
        available: false,
        daemonRunning: false,
        binaryPath: null,
        composeBlueprintPresent: composeFile ? existsSync(composeFile) : false,
        containers: [],
        networks: [],
        mode: 'native-vz-active',
        reason: 'Docker CLI/daemon is not installed on this macOS arm64 host; isolated office services run inside the Apple Virtualization.framework Linux VM.',
        checkedAt: new Date().toISOString(),
      };
    }
    try {
      const { stdout: infoOut } = await execFileAsync(binary, ['info', '--format', '{{.ServerVersion}}'], {
        timeout: 3000,
        windowsHide: true,
      });
      const { stdout: psOut } = await execFileAsync(binary, ['ps', '-a', '--format', '{{json .}}'], {
        timeout: 3000,
        windowsHide: true,
      });
      const containers = psOut
        .trim()
        .split('\n')
        .filter(Boolean)
        .map(line => {
          try { return JSON.parse(line); } catch { return null; }
        })
        .filter(row => row && ALLOWED_DOCKER_CONTAINERS.has(row.Names));
      return {
        available: true,
        daemonRunning: true,
        serverVersion: infoOut.trim(),
        binaryPath: binary,
        composeBlueprintPresent: composeFile ? existsSync(composeFile) : false,
        containers,
        mode: containers.length > 0 ? 'docker-hybrid' : 'native-vz-active',
        checkedAt: new Date().toISOString(),
      };
    } catch (err) {
      return {
        available: false,
        daemonRunning: false,
        binaryPath: binary,
        composeBlueprintPresent: composeFile ? existsSync(composeFile) : false,
        containers: [],
        mode: 'native-vz-active',
        reason: `Docker daemon unreachable (${err?.code || 'daemon stopped'}); active runtime uses Apple Virtualization.framework.`,
        checkedAt: new Date().toISOString(),
      };
    }
  }

  return { inspect, allowedContainers: [...ALLOWED_DOCKER_CONTAINERS] };
}

export function createNativeVirtualizationAdapter({ port, tokenFile } = {}) {
  const validConfig = Number.isInteger(port) && port >= 1024 && port <= 65535 && typeof tokenFile === 'string' && existsSync(tokenFile);

  function readToken(repair = false) {
    if (!validConfig) return null;
    const path = repair ? join(dirname(tokenFile), 'runner-repair-token') : tokenFile;
    if (!existsSync(path)) return null;
    const raw = readFileSync(path, 'utf8').trim();
    return /^[a-f0-9]{64}$/.test(raw) ? raw : null;
  }

  async function request(route, { method = 'GET', body, repair = false, timeoutMs = 25_000 } = {}) {
    const token = readToken(repair);
    if (!token) {
      return { status: 503, ok: false, data: { ok: false, status: 'runner-unconfigured' } };
    }
    for (let attempt = 0; attempt < 8; attempt++) {
      try {
        const headers = { authorization: `Bearer ${token}` };
        let payload;
        if (body !== undefined) {
          headers['content-type'] = 'application/json';
          payload = JSON.stringify(body);
        }
        const res = await fetch(`http://127.0.0.1:${port}${route}`, {
          method,
          headers,
          body: payload,
          redirect: 'error',
          signal: AbortSignal.timeout(timeoutMs),
        });
        const data = await res.json().catch(() => ({ ok: false }));
        if (res.status === 409 && (data?.status === 'busy' || data?.status === 'employee-vm-busy') && attempt < 7) {
          await new Promise(r => setTimeout(r, 150));
          continue;
        }
        return { status: res.status, ok: res.ok, data };
      } catch (err) {
        return { status: 503, ok: false, data: { ok: false, status: 'runner-unreachable', error: err?.name || 'FetchError' } };
      }
    }
    return { status: 409, ok: false, data: { ok: false, status: 'busy' } };
  }

  return {
    configured: validConfig,
    status: () => request('/v3/status'),
    routerAction: (body, repair = false) => request('/v3/router', { method: 'POST', body, repair }),
    workstationAction: (body, repair = false) => request('/v3/workstation', { method: 'POST', body, repair }),
    emergencyRestore: () => request('/v3/emergency-restore', { method: 'POST', timeoutMs: 18_000 }),
    enterpriseProbe: (service, employeeId) => request(`/enterprise/${service}/${employeeId}`),
  };
}

/**
 * Extensible Network Router & Firewall Adapter Interface.
 * Default backend: Isolated Linux Virtual Router (`socc-gw`) + `nftables` + `tc netem` + `dnsmasq` DHCP.
 * Future backends (Containerlab, GNS3, Cisco Modeling Labs) can implement the same interface.
 */
export function createLinuxRouterAdapter(vzAdapter) {
  return {
    provider: 'linux-netns-nftables-netem',
    async getStatus() {
      const res = await vzAdapter.status();
      if (!res.ok) return { available: false, provider: 'linux-netns-nftables-netem' };
      return {
        available: true,
        provider: 'linux-netns-nftables-netem',
        router: res.data.router,
      };
    },
    injectRule({ kind, target, faultId, ttlSeconds, param }) {
      return vzAdapter.routerAction({ action: 'inject', kind, target, faultId, ttlSeconds, param });
    },
    rollbackRule(faultId, useRepairScope = false) {
      return vzAdapter.routerAction({ action: 'rollback', faultId }, useRepairScope);
    },
    emergencyRestore() {
      return vzAdapter.emergencyRestore();
    },
  };
}
