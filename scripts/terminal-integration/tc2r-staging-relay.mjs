import fs from 'node:fs';
import http from 'node:http';
import https from 'node:https';

const agentHeaders = new Set([
  'content-type', 'content-length', 'x-agent-device-id', 'x-agent-credential-id', 'x-agent-secret',
]);

const [certificate, privateKey] = process.argv.slice(2);
if (!certificate || !privateKey) {
  throw new Error('Usage: node tc2r-staging-relay.mjs CERTIFICATE PRIVATE_KEY');
}

// The guest gets agent routes only. Portal and database ports stay on the host.
https.createServer({
  cert: fs.readFileSync(certificate),
  key: fs.readFileSync(privateKey),
  minVersion: 'TLSv1.2',
}, (request, response) => {
  const pathname = new URL(request.url, 'https://10.0.2.100:4443').pathname;
  const agentRoute = pathname === '/api/terminal/devices/enroll' || pathname.startsWith('/api/terminal/agent/');
  if (!agentRoute || !['GET', 'POST'].includes(request.method)) {
    response.writeHead(404).end();
    return;
  }

  const upstream = http.request({
    host: '127.0.0.1',
    // Default upstream is the disposable PostgreSQL API; TC-3R.1 may target a separate disposable port.
    port: Number(process.env.AIIT_TC2R_UPSTREAM_PORT || 44000),
    method: request.method,
    path: pathname,
    headers: Object.fromEntries(Object.entries(request.headers).filter(([name]) => agentHeaders.has(name))),
    timeout: 15000,
  }, result => {
    response.writeHead(result.statusCode ?? 502, result.headers);
    result.pipe(response);
  });
  upstream.on('timeout', () => upstream.destroy());
  upstream.on('error', () => {
    if (response.headersSent) response.destroy();
    else response.writeHead(502).end();
  });
  request.on('aborted', () => upstream.destroy());
  request.pipe(upstream);
}).listen(4443, '127.0.0.1', () => {
  console.log('TC-2R staging relay listening on loopback port 4443');
});
