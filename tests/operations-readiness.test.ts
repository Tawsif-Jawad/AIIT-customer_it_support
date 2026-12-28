/** Starting, restarting and deploying AIIT: failures are quick, loud and say why. */
import assert from 'node:assert/strict';
import { execFileSync, spawn, spawnSync } from 'node:child_process';
import fs from 'node:fs';
import http from 'node:http';
import type { AddressInfo } from 'node:net';
import os from 'node:os';
import path from 'node:path';
import { test } from 'node:test';
import { createApiServer } from '../apps/api/src/app.ts';
import { DeviceAgentClient, HttpLoopbackAgentTransport, loadAgentCredentialsFile } from '../apps/worker/src/device-agent.ts';
import { savedAgentRefused } from '../scripts/enroll-local-agent.ts';
import { disposablePostgres, postgresBinaries } from './support/disposable-postgres.ts';

const windows = process.platform === 'win32' ? 'needs bash' : false;
type Cleanup = { after(fn: () => void | Promise<void>): void };
/** A throwaway project, so the real one and its .data are never used. */
function project(t: Cleanup, files: Record<string, string>) {
  const root = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'aiit-ops-')));
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  for (const [name, text] of Object.entries(files)) {
    fs.mkdirSync(path.dirname(path.join(root, name)), { recursive: true });
    fs.writeFileSync(path.join(root, name), text, { mode: name.startsWith('bin/') ? 0o755 : 0o644 });
  }
  return root;
}
const alive = (pid: number) => { try { process.kill(pid, 0); return true; } catch { return false; } };

test('dev:live never leaves half of the server running', { skip: windows, timeout: 30_000 }, async t => {
  const child = (name: string) => `console.log('${name} ' + process.pid); setInterval(() => {}, 1000);`;
  const root = project(t, { 'scripts/dev-live-server.ts': fs.readFileSync('scripts/dev-live-server.ts', 'utf8'), 'package.json': '{"type":"module"}',
    'apps/api/src/main.ts': child('api'), 'apps/web/src/server.ts': child('web') });
  const start = async () => {
    const server = spawn(process.execPath, ['scripts/dev-live-server.ts'], { cwd: root, env: { PATH: process.env.PATH, NODE_ENV: 'development' }, stdio: ['ignore', 'pipe', 'pipe'] });
    t.after(() => { server.kill('SIGKILL'); });
    let out = '', err = '';
    server.stderr.on('data', chunk => { err += chunk; });
    const ended = new Promise<number | null>(resolve => server.once('exit', resolve));
    await new Promise<void>(resolve => server.stdout.on('data', chunk => { out += chunk; if (/api \d+/.test(out) && /web \d+/.test(out)) resolve(); }));
    const pid = (name: string) => Number(new RegExp(`${name} (\\d+)`).exec(out)![1]);
    return { server, ended, api: pid('api'), web: pid('web'), err: () => err };
  };
  const crashed = await start();
  process.kill(crashed.api, 'SIGKILL');
  assert.equal(await crashed.ended, 1);
  assert.match(crashed.err(), /AIIT API stopped \(SIGKILL\)/);
  assert.equal(alive(crashed.web), false);
  const stopped = await start();
  stopped.server.kill('SIGTERM');
  assert.equal(await stopped.ended, 0, 'an intended stop is not a failure');
  assert.deepEqual([alive(stopped.api), alive(stopped.web), stopped.err()], [false, false, '']);
});

test('a server that ends while starting is reported at once, with its reason', { skip: windows, timeout: 30_000 }, async t => {
  const root = project(t, { 'scripts/ensure-aiit-live.sh': fs.readFileSync('scripts/ensure-aiit-live.sh', 'utf8'), 'package.json': '{}',
    'bin/npm': '#!/bin/sh\necho "Error: listen EADDRINUSE 127.0.0.1:4000"\nexit 1\n', 'bin/ollama': '#!/bin/sh\nexit 0\n' });
  const probes = [http.createServer(), http.createServer()];
  for (const probe of probes) await new Promise<void>(resolve => probe.listen(0, '127.0.0.1', resolve));
  const [API_PORT, WEB_PORT] = probes.map(probe => String((probe.address() as AddressInfo).port));
  for (const probe of probes) await new Promise(resolve => probe.close(resolve));
  const started = Date.now();
  const result = spawnSync('bash', [path.join(root, 'scripts/ensure-aiit-live.sh')], { encoding: 'utf8', timeout: 25_000,
    env: { PATH: process.env.PATH, HOME: root, AIIT_NODE_BIN: path.join(root, 'bin/node'), AIIT_SKIP_LOCAL_AGENT: '1', AIIT_START_TIMEOUT: '20', API_PORT, WEB_PORT } });
  assert.equal(result.status, 1, result.stderr);
  assert.ok(Date.now() - started < 12_000, 'it does not wait for the time limit');
  assert.match(result.stderr, /stopped while it was starting/);
  assert.match(result.stderr, /EADDRINUSE/);
  assert.equal(fs.existsSync(path.join(root, '.data/pids/start.lock')), false);
});

test('the local agent connects again when the server no longer accepts it', async t => {
  const dir = project(t, {});
  const app = createApiServer(path.join(dir, 'db.json'));
  await new Promise<void>(resolve => app.server.listen(0, '127.0.0.1', resolve));
  t.after(() => new Promise<void>(resolve => app.server.close(() => resolve())));
  const base = `http://127.0.0.1:${(app.server.address() as AddressInfo).port}`;
  const token = (await app.inject({ method: 'POST', url: '/api/auth/login', body: { email: 'cto@example.test' } })).data.token as string;
  const issued = await app.inject({ method: 'POST', url: '/api/terminal/devices/enrollment-tokens', token, body: { expectedHostname: 'LOCAL-1', platform: 'macos', sbuId: 'sbu-tech-001', assignedUserId: null, ttlMinutes: 5 } });
  const statePath = path.join(dir, 'agent.json');
  await DeviceAgentClient.enroll({ apiBaseUrl: base, enrollmentToken: issued.data.enrollmentToken, hostname: 'LOCAL-1', platform: 'macos', stateFilePath: statePath,
    transport: new HttpLoopbackAgentTransport(base), telemetryOptions: { notifier: null, status: null, enabled: false } });
  const saved = loadAgentCredentialsFile(statePath);
  assert.equal(await savedAgentRefused(saved, base), false);
  app.terminalService.revokeDevice(app.store.getState(), saved.deviceId, 'test');
  app.store.persist();
  assert.equal(await savedAgentRefused(saved, base), true);
});

test('the production stack is pinned, starts in a safe order and uses settings the API accepts', () => {
  const compose = fs.readFileSync('infra/production/docker-compose.prod.yml', 'utf8');
  const example = fs.readFileSync('infra/production/.env.production.example', 'utf8');
  for (const [, image] of compose.matchAll(/^\s+image: (.+)$/gm)) assert.match(image!, /@sha256:[0-9a-f]{64}$|^\$\{AIIT_\w+_IMAGE:-|^\*postgres-image$/, image);
  // The API refuses to start with any other mail provider, which used to keep the whole stack down.
  assert.match(compose, /MAIL_PROVIDER: \$\{API_MAIL_PROVIDER:-mock\}/);
  assert.match(example, /^API_MAIL_PROVIDER=mock$/m);
  const service = (name: string) => new RegExp(`^  ${name}:\\n(?:(?:    .*|\\s*#.*|)\\n)+`, 'm').exec(compose)![0];
  for (const name of ['api', 'worker']) assert.match(service(name), /migrate:\n\s+condition: service_completed_successfully/, name);
  for (const name of ['api', 'ollama']) assert.match(service(name), /volume-init:\n\s+condition: service_completed_successfully/, name);
  assert.doesNotMatch(service('postgres'), /^\s+ports:/m);
  assert.ok(!/AUTH_MODE.*dev_oidc|^AUTH_MODE=dev/m.test(compose.replace(/#.*$/gm, '') + example.replace(/#.*$/gm, '')));
  // Every file the stack mounts from the repository exists, and every setting it needs is in the template.
  for (const file of ['Caddyfile', 'apply-migrations.sh']) assert.ok(fs.existsSync(path.join('infra/production', file)), file);
  for (const [, name] of compose.matchAll(/\$\{(\w+):\?/g)) assert.match(example, new RegExp(`^${name}=.+`, 'm'), name);
  for (const file of ['scripts/ensure-aiit-live.ps1', 'apps/desktop/windows/start-aiit-server.ps1']) assert.doesNotMatch(fs.readFileSync(file, 'utf8'), /pnpm/, file);
});

const skip = windows || (process.env.DB_REQUIRED !== 'true' && !postgresBinaries() ? 'PostgreSQL initdb unavailable' : false);
test('the migration step brings an empty database up to date as Prisma would, and stops on trouble', { skip, timeout: 90_000 }, async t => {
  const db = await disposablePostgres();
  t.after(() => db.close());
  const url = new URL(db.url);
  const bin = postgresBinaries()!;
  const database = 'aiit_test_migrate';
  const env = { PATH: `${bin}:${process.env.PATH}`, LC_ALL: 'C', PGHOST: url.hostname, PGPORT: url.port, PGUSER: decodeURIComponent(url.username), PGPASSWORD: decodeURIComponent(url.password), PGDATABASE: database };
  execFileSync('createdb', [database], { env: { ...env, PGDATABASE: 'postgres' } });
  const apply = (dir: string) => spawnSync('sh', ['infra/production/apply-migrations.sh', dir], { env, encoding: 'utf8' });
  const real = 'apps/api/prisma/migrations';
  const count = fs.readdirSync(real).filter(name => fs.existsSync(path.join(real, name, 'migration.sql'))).length;
  const first = apply(real);
  assert.equal(first.status, 0, first.stderr);
  assert.match(first.stdout, new RegExp(`Database is up to date \\(${count} new\\)`));
  assert.match(apply(real).stdout, /\(0 new\)/);
  url.pathname = '/' + database;
  const status = spawnSync(process.execPath, ['node_modules/prisma/build/index.js', 'migrate', 'status', '--schema', 'apps/api/prisma/schema.prisma'],
    { env: { ...process.env, DATABASE_URL: url.href }, encoding: 'utf8' });
  assert.match(status.stdout, /Database schema is up to date/, status.stdout + status.stderr);

  const copy = path.join(project(t, {}), 'migrations');
  fs.cpSync(real, copy, { recursive: true });
  fs.mkdirSync(path.join(copy, '29990101000000_broken'));
  fs.writeFileSync(path.join(copy, '29990101000000_broken', 'migration.sql'), 'ALTER TABLE "NoSuchTable" ADD COLUMN x INT;');
  const broken = apply(copy);
  assert.equal(broken.status, 1);
  assert.match(broken.stderr, /29990101000000_broken failed/);
  assert.match(apply(real).stderr, /29990101000000_broken failed earlier/);
  execFileSync('psql', ['-qc', 'DELETE FROM "_prisma_migrations" WHERE finished_at IS NULL'], { env });
  const some = fs.readdirSync(copy).sort()[0]!;
  fs.appendFileSync(path.join(copy, some, 'migration.sql'), '\n-- edited\n');
  assert.match(apply(copy).stderr, /was changed after it was applied/);
});
