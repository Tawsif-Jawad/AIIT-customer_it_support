import { timingSafeEqual } from 'node:crypto';
import { execFileSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import http from 'node:http';
import https from 'node:https';
import type net from 'node:net';
import path from 'node:path';
import tls from 'node:tls';
import { proxyTokenHeader } from '../../packages/shared/src/ingress.ts';

export async function listenOnLoopback(server: net.Server) {
  await new Promise<void>((resolve, reject) => {
    server.once('error', reject);
    server.listen(0, '127.0.0.1', () => {
      server.off('error', reject);
      resolve();
    });
  });
  return (server.address() as net.AddressInfo).port;
}

export function rehearsalCertificate(dir: string, hostname = 'localhost') {
  const caFile = path.join(dir, 'rehearsal-cert.pem');
  const keyFile = path.join(dir, 'rehearsal-key.pem');
  execFileSync('openssl', [
    'req', '-x509', '-newkey', 'rsa:2048', '-nodes', '-days', '1', '-subj', '/CN=' + hostname,
    '-addext', 'subjectAltName=DNS:' + hostname + ',IP:127.0.0.1', '-keyout', keyFile, '-out', caFile,
  ], { stdio: 'ignore' });
  return { caFile, cert: readFileSync(caFile), key: readFileSync(keyFile), minVersion: 'TLSv1.2' as const };
}

export function createRehearsalEdge(certificate: ReturnType<typeof rehearsalCertificate>, token: string, target: () => number) {
  return https.createServer(certificate, (req, res) => {
    const headers = Object.fromEntries(Object.entries(req.headers).filter(([name]) =>
      name !== 'forwarded' && !name.startsWith('x-forwarded-') && name !== 'x-real-ip' && name !== proxyTokenHeader));
    headers['x-forwarded-for'] = req.socket.remoteAddress;
    headers[proxyTokenHeader] = token;
    const proxy = http.request({ host: '127.0.0.1', port: target(), path: req.url, method: req.method, headers }, reply => {
      res.writeHead(reply.statusCode ?? 502, { ...reply.headers, 'strict-transport-security': 'max-age=300' });
      reply.pipe(res);
    });
    proxy.setTimeout(5000, () => proxy.destroy());
    proxy.on('error', () => {
      if (res.headersSent) res.destroy();
      else res.writeHead(502).end();
    });
    req.pipe(proxy);
  });
}

/** A local single-recipient SMTP fixture. Successful messages are retained in memory and never relayed. */
export async function startRehearsalSink(certificate: ReturnType<typeof rehearsalCertificate>, options: {
  auth?: { user: string; pass: string }; port?: number;
  intake?: { sender: string; recipient: string; persist: (data: string) => Promise<boolean> };
} = {}) {
  if (options.intake && !options.auth) throw new Error('INTAKE_AUTH_REQUIRED');
  const expectedAuth = options.auth ? Buffer.from('\0' + options.auth.user + '\0' + options.auth.pass) : undefined;
  const received: { recipient: string; data: string }[] = [];
  const sockets = new Set<net.Socket>();
  let rejected = 0;
  let loseAcknowledgment: 'store' | 'discard' | undefined;
  let rejectNext: 451 | 550 | undefined;
  let requireAuthentication = false;
  let authGateHits = 0;
  const server = tls.createServer(certificate, socket => {
    sockets.add(socket);
    socket.once('close', () => sockets.delete(socket));
    socket.on('error', () => {});
    socket.setTimeout(5000, () => socket.destroy());
    socket.setEncoding(options.intake ? 'latin1' : 'utf8');
    socket.write('220 localhost AIIT rehearsal\r\n');
    let pending = '';
    let data = '';
    let sending = false;
    let senderAccepted = false;
    let authenticated = false;
    let recipient = '';
    socket.on('data', (chunk: string) => {
      pending += chunk;
      if (pending.length + data.length > (options.intake ? 320 * 1024 : 65536)) return socket.destroy();
      let boundary = pending.indexOf('\r\n');
      while (boundary >= 0) {
        const line = pending.slice(0, boundary);
        pending = pending.slice(boundary + 2);
        boundary = pending.indexOf('\r\n');
        if (sending) {
          if (line !== '.') {
            data += line + '\r\n';
            continue;
          }
          if (options.intake) {
            const submitted = data;
            const intake = options.intake;
            sending = senderAccepted = false;
            recipient = data = '';
            socket.pause();
            void intake.persist(submitted).then(
              accepted => socket.write(accepted ? '250 Durably staged\r\n' : '550 Malformed message\r\n'),
              () => socket.write('451 Intake unavailable\r\n'),
            ).finally(() => {
              if (pending) socket.destroy(); // SMTP pipelining is not negotiated by this fixture.
              else socket.resume();
            });
            return;
          }
          if (loseAcknowledgment) {
            if (loseAcknowledgment === 'store') received.push({ recipient, data });
            loseAcknowledgment = undefined;
            socket.destroy();
            return;
          }
          if (rejectNext) {
            socket.write(rejectNext + ' Synthetic rejection\r\n');
            rejectNext = undefined;
            rejected++;
          } else {
            received.push({ recipient, data });
            socket.write('250 Accepted into isolated sink\r\n');
          }
          sending = false;
          senderAccepted = false;
          recipient = '';
          data = '';
          continue;
        }
        if (/^(EHLO|HELO) /i.test(line)) {
          socket.write(expectedAuth ? '250-localhost\r\n250 AUTH PLAIN\r\n' : '250 localhost\r\n');
        } else if (expectedAuth && /^AUTH PLAIN [a-z0-9+/]+={0,2}$/i.test(line)) {
          const receivedAuth = Buffer.from(line.slice(11), 'base64');
          authenticated = receivedAuth.length === expectedAuth.length && timingSafeEqual(receivedAuth, expectedAuth);
          socket.write(authenticated ? '235 Authentication successful\r\n' : '535 Authentication failed\r\n');
        } else if (options.intake
          ? line.toLowerCase() === 'mail from:<' + options.intake.sender.toLowerCase() + '>'
          : /^MAIL FROM:<aiit-rehearsal@example\.test>$/i.test(line)) {
          if ((expectedAuth && !authenticated) || requireAuthentication) {
            authGateHits++;
            socket.write('530 Authentication required\r\n');
          } else {
            senderAccepted = true;
            socket.write('250 Sender accepted\r\n');
          }
        } else if (senderAccepted && !recipient && (options.intake
          ? line.toLowerCase() === 'rcpt to:<' + options.intake.recipient.toLowerCase() + '>'
          : /^RCPT TO:<[a-z0-9][a-z0-9._+-]{0,63}@example\.test>$/i.test(line))) {
          recipient = line.slice(line.indexOf('<') + 1, -1);
          socket.write('250 Recipient accepted\r\n');
        } else if (line === 'DATA' && recipient && (!options.intake || authenticated)) {
          sending = true;
          socket.write('354 End data with <CRLF>.<CRLF>\r\n');
        } else if (line === 'QUIT') socket.end('221 Bye\r\n');
        else socket.write('550 Rehearsal envelope or command rejected\r\n');
      }
    });
  });
  await new Promise<void>((resolve, reject) => {
    server.once('error', reject);
    server.listen(options.port ?? 0, '127.0.0.1', () => { server.off('error', reject); resolve(); });
  });
  return {
    port: (server.address() as net.AddressInfo).port,
    received,
    rejectNextMessage: (code: 451 | 550 = 451) => { rejectNext = code; },
    loseNextAcknowledgment: (mode: 'store' | 'discard') => { loseAcknowledgment = mode; },
    rejectedCount: () => rejected,
    authenticationRequired: (required: boolean) => { requireAuthentication = required; },
    authGateHits: () => authGateHits,
    close: () => new Promise<void>(resolve => {
      for (const socket of sockets) socket.destroy();
      server.close(() => resolve());
    }),
  };
}
