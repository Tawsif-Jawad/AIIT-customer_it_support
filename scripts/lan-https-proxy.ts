/**
 * Optional HTTPS entry for computers on the local network: https://<this computer>:8443 -> the AIIT web app on
 * 127.0.0.1:3000 (which already forwards /api/*). The API and the web app themselves stay on loopback.
 *
 *   node scripts/lan-https-proxy.ts              start it (AIIT_LAN_PORT or 8443, WEB_PORT or 3000)
 *
 * - Creates a private CA and a server certificate with openssl on first use, outside the project folder (which may be
 *   synced to a cloud drive). Private keys are owner-only. The CA can only sign for private addresses and .local names.
 * - Give other computers ca.pem, never ca-key.pem. Clients keep full certificate verification.
 * - Accepts only private-network clients and only this computer's own names, so a foreign Host or Origin is refused.
 * - With AUTH_MODE=dev_oidc anyone who can reach this port can sign in as any account: use it on a trusted network only.
 */
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import http from 'node:http';
import type net from 'node:net';
import https from 'node:https';
import os from 'node:os';
import path from 'node:path';

export function lanTlsDir(env: NodeJS.ProcessEnv = process.env): string {
  if (env.AIIT_LAN_TLS_DIR) return path.resolve(env.AIIT_LAN_TLS_DIR);
  if (process.platform === 'darwin') return path.join(os.homedir(), 'Library/Application Support/AIIT Server/lan-tls');
  if (process.platform === 'win32') return path.join(env.LOCALAPPDATA || os.homedir(), 'AIIT Server', 'lan-tls');
  return path.join(os.homedir(), '.local/share/aiit-server/lan-tls');
}

export function isPrivateClient(address = ''): boolean {
  const ip = address.replace(/^::ffff:/i, '').replace(/%.*$/, '').toLowerCase();
  if (/^(127\.|10\.|192\.168\.|172\.(1[6-9]|2\d|3[01])\.)/.test(ip) || ip === '::1') return true;
  // IPv6 on the local network: link-local fe80::/10 (what Windows uses for a .local name) and unique-local fc00::/7.
  return ip.includes(':') && /^(fe[89ab][0-9a-f]|f[cd][0-9a-f]{2}):/.test(ip);
}

/**
 * Listen on IPv6 and IPv4 together, so a Windows PC that resolves the .local name to fe80::... connects instead of getting
 * ECONNREFUSED. A computer without IPv6 falls back to IPv4 only. Other listen errors go to the server's own 'error' listeners.
 */
export function listenDualStack(server: net.Server, port: number, onListening: () => void): void {
  const fallback = (error: NodeJS.ErrnoException) => {
    if (error.code !== 'EAFNOSUPPORT' && error.code !== 'EADDRNOTAVAIL') return;
    server.listen(port, '0.0.0.0', onListening);
  };
  server.once('error', fallback);
  server.listen({ port, host: '::', ipv6Only: false }, () => { server.removeListener('error', fallback); onListening(); });
}

/**
 * The name this computer answers to over Bonjour / mDNS, such as tawsifs-macbook-pro.local. Unlike its network address it stays
 * the same when DHCP hands out a new one. On a Mac that is the Bonjour LocalHostName (Sharing settings), which can differ
 * from os.hostname() (a name the network gave it); elsewhere the host name, with .local added to a single-label name.
 */
export function mdnsHostname(hostname = os.hostname(), bonjourName: string | null = process.platform === 'darwin' ? macLocalHostName() : null): string | null {
  const label = /^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?$/i;
  for (const candidate of [bonjourName, hostname]) {
    const name = candidate?.trim().toLowerCase().replace(/\.$/, '') ?? '';
    if (label.test(name)) return `${name}.local`;
    if (name.endsWith('.local') && label.test(name.slice(0, -'.local'.length))) return name;
  }
  return null;
}

function macLocalHostName(): string | null {
  try { return execFileSync('/usr/sbin/scutil', ['--get', 'LocalHostName'], { stdio: ['ignore', 'pipe', 'ignore'], timeout: 2000 }).toString().trim() || null; } catch { return null; }
}

/** Names the certificate covers: this computer's private IPv4 addresses, its .local name, and loopback. */
export function lanNames(interfaces = os.networkInterfaces(), local: string | null = mdnsHostname()) {
  const ips = Object.values(interfaces).flatMap(list => list ?? [])
    .filter(entry => entry.family === 'IPv4' && !entry.internal && isPrivateClient(entry.address)).map(entry => entry.address);
  const dns = local && /^[a-z0-9-]+\.local$/i.test(local) ? [local.toLowerCase()] : [];
  return { ips: [...new Set(ips)].sort(), dns };
}

/**
 * The address other computers are given (Setup Codes, current.json): the .local name when there is one, because a DHCP lease
 * can move the private address and the devices would then go offline; else the first private address.
 */
export function primaryLanName(names: { ips: string[]; dns: string[] }): string | undefined {
  return names.dns[0] ?? names.ips[0];
}

/** Host must be one of ours; a same-origin Origin becomes the loopback origin, and any other Origin is left for the API to deny. */
export function rewriteHeaders(headers: http.IncomingHttpHeaders, allowedHosts: ReadonlySet<string>, webPort: number) {
  const host = headers.host?.toLowerCase();
  if (!host || !allowedHosts.has(host)) return undefined;
  const local = `127.0.0.1:${webPort}`;
  return { ...headers, host: local, ...(headers.origin?.toLowerCase() === `https://${host}` ? { origin: `http://${local}` } : {}) };
}

function openssl(): string {
  const candidates = [process.env.AIIT_OPENSSL, '/usr/bin/openssl', 'C:\\Program Files\\Git\\usr\\bin\\openssl.exe',
    'C:\\Program Files\\OpenSSL\\bin\\openssl.exe'];
  return candidates.find(file => file && fs.existsSync(file)) ?? 'openssl';
}

export function ensureCertificates(dir: string, names: { ips: string[]; dns: string[] }) {
  fs.mkdirSync(dir, { recursive: true, mode: 0o700 });
  const file = (name: string) => path.join(dir, name);
  const run = (...args: string[]) => execFileSync(openssl(), args, { stdio: 'pipe' });
  const newKey = (name: string) => {
    fs.rmSync(file(name), { force: true });
    fs.writeFileSync(file(name), '', { mode: 0o600 }); // created owner-only before openssl fills it
    run('genrsa', '-out', file(name), '2048');
    fs.chmodSync(file(name), 0o600);
  };
  const validFor = (name: string, days: number) => {
    try { run('x509', '-checkend', String(days * 86_400), '-noout', '-in', file(name)); return true; } catch { return false; }
  };
  const newCa = !fs.existsSync(file('ca-key.pem')) || !validFor('ca.pem', 30);
  if (newCa) {
    newKey('ca-key.pem');
    fs.writeFileSync(file('ca.cnf'), ['[req]', 'distinguished_name=dn', 'x509_extensions=ca', 'prompt=no', '[dn]', 'CN=AIIT LAN CA',
      '[ca]', 'basicConstraints=critical,CA:TRUE,pathlen:0', 'keyUsage=critical,keyCertSign,cRLSign', 'subjectKeyIdentifier=hash',
      'nameConstraints=critical,@nc', '[nc]', 'permitted;IP.1=127.0.0.0/255.0.0.0', 'permitted;IP.2=10.0.0.0/255.0.0.0',
      'permitted;IP.3=172.16.0.0/255.240.0.0', 'permitted;IP.4=192.168.0.0/255.255.0.0', 'permitted;DNS.1=localhost',
      'permitted;DNS.2=local', ''].join('\n'));
    run('req', '-x509', '-new', '-sha256', '-days', '1825', '-key', file('ca-key.pem'), '-config', file('ca.cnf'), '-out', file('ca.pem'));
  }
  const san = ['IP:127.0.0.1', 'DNS:localhost', ...names.ips.map(ip => `IP:${ip}`), ...names.dns.map(name => `DNS:${name}`)].join(',');
  const sanFile = file('server-names.txt');
  const sameNames = fs.existsSync(sanFile) && fs.readFileSync(sanFile, 'utf8') === san;
  if (newCa || !sameNames || !fs.existsSync(file('server-key.pem')) || !validFor('server.pem', 14)) {
    newKey('server-key.pem');
    fs.writeFileSync(file('server.cnf'), ['[req]', 'distinguished_name=dn', 'prompt=no', '[dn]', 'O=AIIT LAN server', '[server]',
      'basicConstraints=critical,CA:FALSE', 'keyUsage=critical,digitalSignature,keyEncipherment', 'extendedKeyUsage=serverAuth',
      'authorityKeyIdentifier=keyid', `subjectAltName=${san}`, ''].join('\n'));
    run('req', '-new', '-sha256', '-key', file('server-key.pem'), '-config', file('server.cnf'), '-out', file('server.csr'));
    run('x509', '-req', '-sha256', '-days', '397', '-in', file('server.csr'), '-CA', file('ca.pem'), '-CAkey', file('ca-key.pem'),
      '-set_serial', String(Date.now()), '-extfile', file('server.cnf'), '-extensions', 'server', '-out', file('server.pem'));
    fs.writeFileSync(sanFile, san);
  }
  return { caFile: file('ca.pem'), key: fs.readFileSync(file('server-key.pem')), cert: fs.readFileSync(file('server.pem')) };
}

export function createLanProxy(options: { key: Buffer; cert: Buffer; hosts: string[]; port: number; webPort: number }): https.Server & { setHosts(hosts: string[]): void } {
  const hostsFor = (hosts: string[]) => new Set(hosts.flatMap(host => [`${host}:${options.port}`, ...(options.port === 443 ? [host] : [])]));
  let allowed = hostsFor(options.hosts);
  const server = https.createServer({ key: options.key, cert: options.cert, minVersion: 'TLSv1.2' }, (req, res) => {
    const deny = (status: number, message: string) => { res.writeHead(status, { 'Content-Type': 'text/plain' }); res.end(message); };
    if (!isPrivateClient(req.socket.remoteAddress)) { deny(403, 'Only computers on the local network can use this address.'); return; }
    const headers = rewriteHeaders(req.headers, allowed, options.webPort);
    if (!headers) { deny(421, 'This server does not answer for that address.'); return; }
    const upstream = http.request({ host: '127.0.0.1', port: options.webPort, method: req.method, path: req.url, headers, agent: false }, reply => {
      const out = { ...reply.headers };
      // The browser connection is https, so session cookies must never travel over plain http.
      if (out['set-cookie']) out['set-cookie'] = out['set-cookie'].map(cookie => /;\s*secure/i.test(cookie) ? cookie : `${cookie}; Secure`);
      res.writeHead(reply.statusCode || 502, out);
      res.flushHeaders();
      reply.pipe(res);
    });
    upstream.on('error', () => { if (res.headersSent) res.destroy(); else deny(502, 'AIIT is not running on this computer.'); });
    res.once('close', () => { if (!res.writableFinished) upstream.destroy(); });
    req.pipe(upstream);
  });
  /** A new network address: the names this proxy answers for. The certificate is changed with setSecureContext. */
  return Object.assign(server, { setHosts(hosts: string[]) { allowed = hostsFor(hosts); } });
}

function main() {
  const port = Number(process.env.AIIT_LAN_PORT || 8443);
  const webPort = Number(process.env.WEB_PORT || 3000);
  const dir = lanTlsDir();
  let names = lanNames();
  const { caFile, key, cert } = ensureCertificates(dir, names);
  if (!names.ips.length) throw new Error('This computer has no private network address. Connect it to the office network first.');
  const hostsOf = (current: typeof names) => ['127.0.0.1', 'localhost', ...current.ips, ...current.dns];
  const server = createLanProxy({ key, cert, hosts: hostsOf(names), port, webPort });
  server.on('error', (error: NodeJS.ErrnoException) => {
    if (server.listening || (error.code !== 'EAFNOSUPPORT' && error.code !== 'EADDRNOTAVAIL')) {
      console.error(JSON.stringify({ event: 'LAN_HTTPS_FAILED', code: error.code, port })); process.exit(1);
    }
  });
  /** Read by the desktop launchers and the Setup Code: the .local name first, so devices survive a new DHCP address. */
  const publish = () => {
    const current = { url: `https://${primaryLanName(names)}:${port}`, addresses: [...names.dns, ...names.ips].map(name => `https://${name}:${port}`), caFile };
    fs.writeFileSync(path.join(dir, 'current.json'), JSON.stringify(current, null, 2));
    return current;
  };
  listenDualStack(server, port, () => {
    const current = publish();
    console.log(JSON.stringify({ event: 'LAN_HTTPS_LISTENING', ...current }));
    fetch(`http://127.0.0.1:${webPort}/api/auth/config`, { signal: AbortSignal.timeout(5000) }).then(reply => reply.json()).then((config: { mode?: string }) => {
      if (config.mode === 'development') {
        console.warn('*** WARNING: in development sign-in mode, anyone who can reach this address can sign in as any account, including the CTO. Use a trusted network only. ***');
      }
    }).catch(() => console.warn('Could not read the AIIT sign-in mode.'));
  });
  // A changed address (DHCP, new Wi-Fi) gets a new certificate from the same CA without a restart, so devices that connect by
  // the .local name stay online. With no private address left there is nothing to answer for, so the proxy stops.
  setInterval(() => {
    const next = lanNames();
    if (JSON.stringify(next) === JSON.stringify(names)) return;
    if (!next.ips.length) { console.error(JSON.stringify({ event: 'LAN_ADDRESS_LOST' })); process.exit(1); }
    try {
      const renewed = ensureCertificates(dir, next);
      server.setSecureContext({ key: renewed.key, cert: renewed.cert, minVersion: 'TLSv1.2' });
      names = next;
      server.setHosts(hostsOf(names));
      console.log(JSON.stringify({ event: 'LAN_ADDRESS_CHANGED', ...publish() }));
    } catch (error) {
      console.error(JSON.stringify({ event: 'LAN_HTTPS_FAILED', error: error instanceof Error ? error.message.split('\n')[0] : 'unknown' })); process.exit(1);
    }
  }, 30_000).unref();
  const stop = () => { server.close(() => process.exit(0)); server.closeAllConnections(); };
  process.once('SIGINT', stop);
  process.once('SIGTERM', stop);
}

if (import.meta.main) {
  try { main(); } catch (error) {
    console.error(JSON.stringify({ event: 'LAN_HTTPS_FAILED', error: error instanceof Error ? error.message.split('\n')[0] : 'unknown' }));
    process.exitCode = 1;
  }
}
