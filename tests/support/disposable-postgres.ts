import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import net from 'node:net';
import { execFileSync } from 'node:child_process';
import { createInitialSeedState } from '../../apps/api/src/store.ts';

export function postgresBinaries() {
  try {
    const dir = process.env.PG_BINDIR || path.dirname(execFileSync('which', ['initdb'], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] }).trim());
    return fs.existsSync(path.join(dir, 'initdb')) ? dir : undefined;
  } catch { return undefined; }
}

const ownershipFile = '.aiit-fixture-owner';
function fixtureIdentity(dir: string) {
  const status=fs.lstatSync(dir);
  if (!status.isDirectory() || status.isSymbolicLink() || (status.mode & 0o077)!==0 ||
      !/^aiit-day5-[0-9a-z]+$/i.test(path.basename(dir))) throw Error('UNOWNED_POSTGRES_FIXTURE');
  return `${status.dev}:${status.ino}`;
}
function assertFixture(dir: string) {
  const marker=path.join(dir,ownershipFile);
  if (!fs.existsSync(marker) || !fs.lstatSync(marker).isFile() || fs.readFileSync(marker,'utf8')!==fixtureIdentity(dir)) {
    throw Error('UNOWNED_POSTGRES_FIXTURE');
  }
}
function removeFixture(dir: string) {
  assertFixture(dir);
  fs.rmSync(dir,{recursive:true,force:true});
}

export function localPostgres(dir: string, port: number, database = 'aiit_test') {
  const bindir = postgresBinaries();
  if (!bindir || !/^\/[-_a-z0-9/.]+$/i.test(dir) || !Number.isInteger(port) || port < 1024 || port > 65535 ||
      !/^aiit_test(?:_[a-z0-9_]+)?$/.test(database)) throw new Error('INVALID_DISPOSABLE_POSTGRES_IDENTITY');
  const data = path.join(dir, 'pg');
  const pg = (command: string, args: string[]) => execFileSync(path.join(bindir, command), args, {
    encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'],
  });
  const connection = ['-h', dir, '-p', String(port), '-U', 'aiit_test'];
  const systemId = () => {
    const value = /^Database system identifier:\s*(\d+)$/m.exec(pg('pg_controldata', [data]))?.[1];
    if (!value) throw new Error('UNKNOWN_DISPOSABLE_POSTGRES_SYSTEM');
    return value;
  };
  const start = () => {
    const logPath = path.join(dir, 'postgres.log');
    try {
      return pg('pg_ctl', ['-D', data, '-l', logPath, '-o',
        `-h 127.0.0.1 -p ${port} -k ${dir} -c unix_socket_permissions=0700`, '-w', 'start']);
    } catch (error) {
      const lines = fs.existsSync(logPath) ? fs.readFileSync(logPath, 'utf8').trim().split('\n').slice(-12) : [];
      throw new Error('Disposable PostgreSQL failed to start.' + (lines.length ? '\n' + lines.join('\n') : ''), { cause: error });
    }
  };
  const isRunning = () => {
    try { pg('pg_ctl', ['-D', data, 'status']); return true; }
    catch (error) {
      if ((error as { status?: number }).status === 3) return false;
      throw error;
    }
  };
  const stop = () => { if (isRunning()) pg('pg_ctl', ['-D', data, '-m', 'immediate', '-w', 'stop']); };
  const close = () => {
    assertFixture(dir);
    stop();
    removeFixture(dir);
  };
  const url = `postgresql://aiit_test@127.0.0.1:${port}/${database}?connect_timeout=2`;
  const sql = (statement: string, db = database) => pg('psql', [...connection, '-X', '-Aqt', '-v', 'ON_ERROR_STOP=1', '-d', db, '-c', statement]).trim();
  const assertOwnedServer = () => {
    const identity = sql('SELECT system_identifier::text FROM pg_control_system()');
    if (identity !== systemId()) throw new Error('DISPOSABLE_POSTGRES_OWNER_MISMATCH');
  };
  const dump = (file: string, excludeRuntime = true) => pg('pg_dump', [...connection, '--format=custom', '--no-owner', '--file', file,
    ...(excludeRuntime ? ['--exclude-table-data=public."AuthSession"', '--exclude-table-data=public."OidcLoginFlow"', '--exclude-table-data=public."AbuseKey"', '--exclude-table-data=public."AbuseBucket"'] : []), database]);
  const restore = (file: string, name: string) => {
    if (!/^aiit_test_[a-z0-9_]+$/.test(name) || name === database) throw new Error('INVALID_DISPOSABLE_RESTORE_TARGET');
    pg('createdb', [...connection, name]);
    try {
      pg('pg_restore', [...connection, '--exit-on-error', '--single-transaction', '--no-owner', '--dbname', name, file]);
    } catch (error) {
      pg('dropdb', [...connection, name]);
      throw error;
    }
    const restored = new URL(url);
    restored.pathname = '/' + name;
    return restored.href;
  };
  const restoreBackup = () => {
    const file = path.join(dir, 'runtime.dump');
    dump(file, false);
    return restore(file, 'aiit_test_runtime_restore');
  };
  return { url, dir, port, database, start, stop, close, isRunning, systemId, assertOwnedServer, pg, sql, dump, restore, restoreBackup, version: pg('postgres', ['--version']).trim() };
}

export async function disposablePostgres(parent = os.tmpdir()) {
  const dir = fs.mkdtempSync(path.join(parent, 'aiit-day5-'));
  fs.writeFileSync(path.join(dir,ownershipFile),fixtureIdentity(dir),{mode:0o600,flag:'wx'});
  const listener = net.createServer();
  await new Promise<void>(resolve => listener.listen(0, '127.0.0.1', resolve));
  const port = (listener.address() as net.AddressInfo).port;
  await new Promise<void>(resolve => listener.close(() => resolve()));
  const cluster = localPostgres(dir, port);
  try {
    cluster.pg('initdb', ['-D', path.join(dir, 'pg'), '-U', 'aiit_test', '-A', 'trust', '--no-locale', '-E', 'UTF8']);
    cluster.start();
    cluster.pg('createdb', ['-h', dir, '-p', String(port), '-U', 'aiit_test', 'aiit_test']);
    execFileSync('node_modules/.bin/prisma', ['migrate', 'deploy', '--schema', 'apps/api/prisma/schema.prisma'], {
      env: { ...process.env, DATABASE_URL: cluster.url }, stdio: 'pipe',
    });
    return cluster;
  } catch (error) {
    if (fs.existsSync(path.join(dir, 'pg', 'PG_VERSION'))) cluster.close();
    else removeFixture(dir);
    throw error;
  }
}

export const fixtureIdentities = [
  { email: 'employee@example.test', name: 'Synthetic Employee' },
  { email: 'second-employee@example.test', name: 'Synthetic Other Employee' },
  { email: 'customer@example.test', name: 'Synthetic Customer' },
  { email: 'it@example.test', name: 'Synthetic IT Administrator' },
  { email: 'cto@example.test', name: 'Synthetic CTO' },
];

export function runtimeFixture() {
  const source = createInitialSeedState();
  let serialized = JSON.stringify(source);
  source.users.forEach((user, index) => {
    serialized = serialized.replaceAll(user.email, fixtureIdentities[index].email)
      .replaceAll(user.displayName, fixtureIdentities[index].name);
  });
  return JSON.parse(serialized) as typeof source;
}
