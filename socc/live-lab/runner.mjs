import { claimVolume, markVolumeInitialized, readVolume } from './volume.mjs';
// The only guest channel is a fixed operation protocol over the virtual console.
import { spawn } from 'node:child_process';
import { createServer } from 'node:http';
import { createHash, randomBytes, randomUUID, timingSafeEqual } from 'node:crypto';
import { appendFileSync, existsSync, mkdirSync, readFileSync, rmSync, writeFileSync, renameSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { createInterface } from 'node:readline';
import { setTimeout as delay } from 'node:timers/promises';

const directory = resolve(process.argv[2]);
const volume=readVolume(directory);
if (volume && process.env.SOCC_LAB_VMM==='qemu') throw Error('Persistent storage requires native virtualization');
if (volume) claimVolume(directory);
const port = Number(process.argv[3] ?? 17481);

// Bounded, private record of guest console lines that are NOT protocol replies
// (kernel messages, Python tracebacks, exit notices). Previously these were
// discarded, which left no evidence when a VM stopped unexpectedly.
const consoleLogs = { infra: join(directory, 'guest-console-infra.log'), employee: join(directory, 'guest-console-employee.log') };
function recordConsole(which, text) {
  try {
    const file = consoleLogs[which];
    const clean = String(text).replace(/[\u0000-\u0008\u000b-\u001f]/g, '').slice(0, 2000);
    if (!clean.trim()) return;
    appendFileSync(file, `${new Date().toISOString()} ${clean}\n`, { mode: 0o600 });
    const size = readFileSync(file).length;
    if (size > 512 * 1024) writeFileSync(file, readFileSync(file, 'utf8').slice(-256 * 1024), { mode: 0o600 });
  } catch { /* never let diagnostics affect the lab */ }
}
if (!Number.isInteger(port) || port < 1024 || port > 65535) throw new Error('Invalid runner port');
function credential(filename) {
  const file = join(directory,filename);
  try { writeFileSync(file,randomBytes(32).toString('hex'),{mode:0o600,flag:'wx'}); }
  catch (error) { if (error.code !== 'EEXIST') throw error; }
  const token = readFileSync(file,'utf8').trim();
  if (!/^[a-f0-9]{64}$/.test(token)) throw new Error('Invalid runner credential');
  return Buffer.from('Bearer '+token);
}
const operatorCredential = credential('runner-token');
const recoveryCredential = credential('runner-repair-token');
const ids = '[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}';
const repairs = 'restore-latency|restart-live-dns|restart-live-http|restore-packet-path|restore-endpoint-link|unlock-live-account|restore-live-share|restore-live-smtp|restore-live-imap|restore-emp-imap|restore-emp-smtp';
const faults = 'latency|packet-loss|packet-repair-test|disconnect|dns-down|dns-repair-test|http-down|gateway-down|account-lockout|smb-permission|smtp-down|imap-down|guest-cpu-load|guest-disk-full|guest-printer-down|guest-printer-stall|guest-vpn-down';
const scopedRepair = new RegExp('^('+repairs+')/('+ids+')/('+ids+')$');
const scopedFault = new RegExp('^('+faults+')/(employee-00[3-8])/('+ids+')$');
const scopedRestore = new RegExp('^restore/('+ids+')$');
const enterpriseProbe = /^\/enterprise\/(directory|files|mail)\/(employee-00[13-8])$/;
const mailDelivery = new RegExp('^/deliver/(employee-00[13-8])/('+ids+')$');
const lifecycleRun = new RegExp('^/lifecycle/(password-reset|onboard|offboard|software-install|software-remove)/(employee-(?:00[3-9]|010))/('+ids+')$');
const enrollPath=new RegExp('^/enrollment/(employee-(?:00[3-9]|010))/('+ids+')$');
const softwareStatus=/^\/software\/status\/(employee-00[3-8])$/;
const lifecycleStatus = new RegExp('^/lifecycle/status/('+ids+')$');
const lifecycleProbe = new RegExp('^/lifecycle/probe/(employee-(?:009|010))(?:/('+ids+'))?$');
const executionPath = new RegExp('^/executions/('+ids+')$');
const allowed = new Set([...faults.split('|'),'restore','emergency-stop','resume','guest-print-test']);
const epoch = randomUUID();
const stopPath = join(directory, 'emergency-stop');
const executionFile = id => join(directory, 'execution-'+id+'.json');
function saveExecution(id, record) {
  const file = executionFile(id);
  writeFileSync(file+'.tmp', JSON.stringify(record), {mode:0o600, flush:true});
  renameSync(file+'.tmp', file);
}

const qemu = process.env.SOCC_LAB_VMM === 'qemu';
const enableEmployeeVm = !qemu && (
  process.env.SOCC_ENABLE_EMPLOYEE_VM === '1' ||
  (process.env.SOCC_ENABLE_EMPLOYEE_VM !== '0' && existsSync(join(directory, 'enable-employee-vm')))
);

// Short socket directory under /tmp (< 104-byte macOS sockaddr_un.sun_path limit)
const linkHash = createHash('sha256').update(directory + ':' + port).digest('hex').slice(0, 12);
const linkDir = `/tmp/socc3-${linkHash}`;
if (enableEmployeeVm) {
  mkdirSync(linkDir, { recursive: true, mode: 0o700 });
}
const gwSock = join(linkDir, 'gw.sock');
const empSock = join(linkDir, 'emp.sock');

let ready = false;
let pending;
let execChain = Promise.resolve();
let cached;
let stopping = false;
let emergencyRequested = false;
let operationTimes = [];

let empReady = false;
let empProvisioned = false;
let empPending;
let empChain = Promise.resolve();
let empGuest;

const command = qemu ? '/opt/homebrew/bin/qemu-system-aarch64' : join(directory,'boot');
const kernel = join(directory,'kernel');
const initrd = join(directory,'initramfs.gz');
const arguments_ = qemu ? [
  '-M','virt','-cpu','cortex-a57','-accel','tcg','-smp','2','-m','768M',
  '-nodefaults','-display','none','-monitor','none','-nic','none','-no-reboot',
  '-chardev','stdio,id=socc,signal=off','-device','virtio-serial-device','-device','virtconsole,chardev=socc',
  '-kernel',kernel,'-initrd',initrd,'-append','console=hvc0 quiet panic=-1 rdinit=/init',
] : [kernel,initrd,...(volume?[volume.image,volume.id,volume.initialized?'0':'1']:[])];
let guest;

function audit(operation, accepted, incidentId) {
  try {
    appendFileSync(join(directory,'audit.jsonl'), JSON.stringify({
      at:new Date().toISOString(), operation, accepted, incidentId:incidentId ?? null,
    })+'\n', {mode:0o600});
    return true;
  } catch {
    ready = false;
    cached = undefined;
    guest?.kill();
    return false;
  }
}

async function maybeBootstrapEmployeeVm() {
  if (!enableEmployeeVm || !ready || !empReady || empProvisioned || stopping) return;
  try {
    const bootRes = await executeSerialized('v3 bootstrap-emp01');
    if (bootRes.status === 200 && bootRes.value?.ok) {
      const b64 = Buffer.from(JSON.stringify(bootRes.value)).toString('base64');
      const provRes = await executeEmpSerialized('provision-credentials ' + b64);
      if (provRes.status === 200 && provRes.value?.ok) {
        empProvisioned = true;
        audit('employee-vm-provisioned', true, null);
      }
    }
  } catch {
    // Retried lazily if needed
  }
}

function startEmployeeVm() {
  if (!enableEmployeeVm) return;
  const empArgs = [kernel, initrd];
  const empEnv = {
    PATH: '/usr/bin:/bin',
    SOCC_VM_ROLE: 'employee-vm',
    SOCC_VM_CPUS: '1',
    SOCC_VM_MEM_MIB: '768',
    SOCC_VM_SOCK_LOCAL: empSock,
    SOCC_VM_SOCK_PEER: gwSock,
    SOCC_VM_MAC: '52:54:00:22:17:02',
  };
  empGuest = spawn(command, empArgs, { stdio: ['pipe', 'pipe', 'inherit'], env: empEnv });
  const output = createInterface({ input: empGuest.stdout });
  output.on('line', line => {
    const offset = line.indexOf('SOCC30_EMP ');
    if (offset < 0) { recordConsole('employee', line); return; }
    if (line.length > 65536) return;
    let result;
    try { result = JSON.parse(line.slice(offset + 11)); } catch { return; }
    if (typeof result.ready === 'boolean') {
      empReady = result.ready;
      if (empReady) void maybeBootstrapEmployeeVm();
      else process.stderr.write(JSON.stringify({ vm: 'employee-001', ...result }) + '\n');
      return;
    }
    if (result.event === 'auto-restore') {
      audit('emp-vm-auto-restore', true, result.faultId);
      return;
    }
    if (empPending) {
      const { done, timer } = empPending;
      empPending = undefined;
      clearTimeout(timer);
      done(result);
    }
  });
  function empFailed() {
    empReady = false;
    empProvisioned = false;
    if (empPending) {
      const { done, timer } = empPending;
      empPending = undefined;
      clearTimeout(timer);
      done({ unavailable: true });
    }
  }
  empGuest.on('error', empFailed);
  empGuest.stdin.on('error', empFailed);
  empGuest.on('exit', (code, signal) => { recordConsole('employee', `[runner] employee VM process exited code=${code} signal=${signal}`); empFailed(); });
}

function startGuest() {
  const infraEnv = enableEmployeeVm ? {
    PATH: '/usr/bin:/bin',
    SOCC_VM_ROLE: 'office-infra',
    SOCC_VM_CPUS: '2',
    SOCC_VM_MEM_MIB: '768',
    SOCC_VM_SOCK_LOCAL: gwSock,
    SOCC_VM_SOCK_PEER: empSock,
    SOCC_VM_MAC: '52:54:00:22:17:01',
  } : { PATH: '/usr/bin:/bin' };
  guest = spawn(command, arguments_, { stdio: ['pipe','pipe','inherit'], env: infraEnv });
  const output = createInterface({input: guest.stdout});
  output.on('line', line => {
    const offset = line.indexOf('SOCC20 ');
    if (offset < 0) { recordConsole('infra', line); return; }
    if (line.length > 32768) return;
    let result;
    try { result = JSON.parse(line.slice(offset+7)); } catch { return; }
    if (typeof result.ready === 'boolean') {
      ready = result.ready && (!volume || (result.storage?.mode==='persistent' && result.storage.id===volume.id));
      if (ready && volume) markVolumeInitialized(volume);
      if (ready) void maybeBootstrapEmployeeVm();
      if (!ready) process.stderr.write(JSON.stringify(result) + '\n');
      return;
    }
    if (result.event === 'auto-restore') { cached = undefined; audit('auto-restore', true, result.incidentId); return; }
    if (result.event === 'v3-auto-restore') { cached = undefined; audit('v3-auto-restore', true, result.faultId); return; }
    if (pending) {
      const { done, timer } = pending;
      pending = undefined;
      clearTimeout(timer);
      done(result);
    }
  });
  function guestFailed() {
    ready = false;
    cached = undefined;
    if (pending) {
      const { done, timer } = pending;
      pending = undefined;
      clearTimeout(timer);
      done({ unavailable:true });
    }
  }
  guest.on('error', guestFailed);
  guest.stdin.on('error', guestFailed);
  guest.on('exit', (code, signal) => { recordConsole('infra', `[runner] infrastructure VM process exited code=${code} signal=${signal}`); guestFailed(); });
  if (enableEmployeeVm) startEmployeeVm();
}

function execute(operation) {
  if (!ready || stopping && operation!=='shutdown') return Promise.resolve({status:503, value:{mode:'live-lab', status:'unavailable'}});
  if (pending) return Promise.resolve({status:409, value:{mode:'live-lab', status:'busy'}});
  return new Promise(resolveRequest => {
    const timer = setTimeout(() => {
      pending = undefined;
      ready = false;
      cached = undefined;
      guest.kill();
      resolveRequest({status:503, value:{mode:'live-lab', status:'unavailable'}});
    }, (operation.startsWith('lifecycle ') || operation.startsWith('v3 ')) ? 29_000 : 12_000);
    pending = {
      timer,
      done(result) {
        if (result.unavailable) {
          resolveRequest({status:503,value:{status:'unavailable'}});
          return;
        }
        if (operation !== 'measure' && !operation.startsWith('witness ') && !operation.startsWith('enterprise-probe ') &&
            operation !== 'v3 status' && operation !== 'v3 bootstrap-emp01' && !operation.startsWith('v3 server-mailbox') &&
            !operation.startsWith('v3 probe-endpoint') && !operation.startsWith('v3 enterprise-probe')) {
          if (!audit(operation.split(' ').slice(0,2).join(':'), result.ok === true || result.data?.received === true || result.state==='verified', result.incidentId ?? result.faultId ?? null)) {
            resolveRequest({status:503,value:{mode:'live-lab',status:'unavailable'}});
            return;
          }
          cached = undefined;
        }
        if (operation === 'measure' && result.source === 'guest-probes') {
          result.epoch = epoch;
          result.paused ||= existsSync(stopPath) && readFileSync(stopPath, 'utf8') === 'paused';
          cached = {at:Date.now(),value:result};
        }
        resolveRequest({status:result.ok === false ? 409 : 200, value:result});
      },
    };
    guest.stdin.write(operation+'\n');
  });
}

function executeSerialized(operation) {
  const next = execChain.then(() => execute(operation));
  execChain = next.catch(() => {});
  return next;
}

function executeEmpRaw(operation) {
  if (!enableEmployeeVm || !empReady || (stopping && operation !== 'shutdown')) {
    return Promise.resolve({ status: 503, value: { ok: false, status: 'employee-vm-unavailable' } });
  }
  if (empPending) {
    return Promise.resolve({ status: 409, value: { ok: false, status: 'employee-vm-busy' } });
  }
  return new Promise(resolveRequest => {
    const timer = setTimeout(() => {
      empPending = undefined;
      empReady = false;
      empGuest?.kill();
      resolveRequest({ status: 503, value: { ok: false, status: 'employee-vm-timeout' } });
    }, 18_000);
    empPending = {
      timer,
      done(result) {
        if (result.unavailable) {
          resolveRequest({ status: 503, value: { ok: false, status: 'employee-vm-unavailable' } });
          return;
        }
        resolveRequest({ status: result.ok === false && !result.errorCode && !result.source ? 409 : 200, value: result });
      },
    };
    empGuest.stdin.write(operation + '\n');
  });
}

function executeEmpSerialized(operation) {
  const next = empChain.then(() => executeEmpRaw(operation));
  empChain = next.catch(() => {});
  return next;
}

async function readJsonBody(req, maxBytes = 65536) {
  if (!req.headers['content-type']?.startsWith('application/json')) return null;
  const chunks = [];
  let len = 0;
  for await (const c of req) {
    len += c.length;
    if (len > maxBytes) return null;
    chunks.push(c);
  }
  try {
    const parsed = JSON.parse(Buffer.concat(chunks).toString('utf8'));
    return parsed && typeof parsed === 'object' && !Array.isArray(parsed) ? parsed : null;
  } catch {
    return null;
  }
}

const V3_ROUTER_FAULTS = new Set([
  'mail-incoming-block', 'mail-outgoing-block', 'mail-server-down', 'mail-auth-fail',
  'dns-device-block', 'dns-dept-block', 'dns-office-down', 'device-disconnect',
  'net-latency', 'net-pktloss', 'service-unreach', 'firewall-restrict',
  'fileserver-down', 'share-perm', 'web-down', 'account-lock',
]);
const V3_EMP_FAULTS = new Set(['mail-client-misconfig', 'high-cpu', 'high-memory', 'app-down', 'disk-full']);
const V3_TARGETS = new Set([
  'employee-001', 'employee-003', 'employee-004', 'employee-005', 'employee-006', 'employee-007', 'employee-008',
  'office-mail', 'office-dns', 'office-http', 'office-files', 'sbu-1', 'sbu-2', 'sbu-3',
  'dept-1-1', 'dept-1-2', 'dept-2-1', 'dept-2-2', 'dept-3-1', 'dept-3-2',
]);
const uuidRegex = new RegExp('^' + ids + '$');

const server = createServer(async (req,res) => {
  const send = (status,value) => {
    res.writeHead(status,{'content-type':'application/json','cache-control':'no-store'});
    res.end(JSON.stringify(value));
  };
  const got = Buffer.from(req.headers.authorization ?? '');
  const authorized = key => got.length === key.length && timingSafeEqual(got,key);
  if (!authorized(operatorCredential) && !authorized(recoveryCredential)) return send(401,{error:'Unauthorized'});

  // --- SOCC 3.0 Dual-VM & Router API (/v3/*) ---
  if (req.url?.startsWith('/v3/')) {
    if (!ready || stopping) return send(503, { ok: false, status: 'unavailable' });
    if (enableEmployeeVm && empReady && !empProvisioned) await maybeBootstrapEmployeeVm();

    if (req.method === 'GET' && req.url === '/v3/status') {
      const [infraSnap, routerSnap, empSnap] = await Promise.all([
        executeSerialized('measure'),
        executeSerialized('v3 status'),
        enableEmployeeVm && empReady
          ? executeEmpSerialized('status')
          : Promise.resolve({ status: 200, value: { ok: false, enabled: enableEmployeeVm, ready: empReady } }),
      ]);
      return send(200, {
        ok: true,
        epoch,
        dualVmEnabled: enableEmployeeVm,
        infraVm: {
          ready,
          pid: guest?.pid ?? null,
          vcpus: 2,
          memoryMiB: 768,
          snapshot: infraSnap.status === 200 ? infraSnap.value : null,
        },
        router: routerSnap.status === 200 ? routerSnap.value : null,
        employeeVm: {
          enabled: enableEmployeeVm,
          ready: empReady,
          provisioned: empProvisioned,
          pid: empGuest?.pid ?? null,
          vcpus: 1,
          memoryMiB: 768,
          status: empSnap.status === 200 ? empSnap.value : null,
        },
        windowsVm: {
          enabled: false,
          status: 'UNSUPPORTED',
          reason: 'Apple Silicon 8 GiB RAM / ~7.4 GiB free disk host has no licensed Windows 11 ARM guest image provisioned.',
        },
        measuredAt: new Date().toISOString(),
      });
    }

    if (req.method === 'POST' && req.url === '/v3/router') {
      const body = await readJsonBody(req);
      if (!body || typeof body.action !== 'string') return send(400, { ok: false, error: 'Invalid JSON request' });
      // Allow recoveryCredential ONLY for scoped fault rollback ('rollback') or server-mailbox/probe checks
      if (!authorized(operatorCredential)) {
        if (!['rollback', 'probe-endpoint', 'server-mailbox'].includes(body.action)) {
          return send(403, { ok: false, error: 'Operator credential required' });
        }
      }
      if (body.action === 'inject') {
        const { kind, target, faultId, ttlSeconds = 180, param } = body;
        if (!V3_ROUTER_FAULTS.has(kind) || !V3_TARGETS.has(target) || !uuidRegex.test(faultId ?? '') ||
            !Number.isInteger(ttlSeconds) || ttlSeconds < 10 || ttlSeconds > 600 ||
            (param !== undefined && param !== null && !/^\d{1,4}$/.test(String(param)))) {
          return send(400, { ok: false, error: 'Invalid router fault parameters' });
        }
        const cmd = `v3 inject ${kind} ${target} ${faultId} ${ttlSeconds}` + (param !== undefined && param !== null ? ` ${param}` : '');
        const r = await executeSerialized(cmd);
        return send(r.status, r.value);
      }
      if (body.action === 'rollback') {
        if (!uuidRegex.test(body.faultId ?? '')) return send(400, { ok: false, error: 'Invalid faultId' });
        const r = await executeSerialized(`v3 rollback ${body.faultId}`);
        return send(r.status, r.value);
      }
      if (body.action === 'send-mail') {
        const { sender = 'employee-003', recipient = 'employee-001', messageId, subject, body: text } = body;
        if (!/^employee-00[13-8]$/.test(sender) || !/^employee-00[13-8]$/.test(recipient) ||
            !/^[A-Za-z0-9._-]{4,80}$/.test(messageId ?? '')) {
          return send(400, { ok: false, error: 'Invalid mail parameters' });
        }
        const b64 = Buffer.from(JSON.stringify({ subject: String(subject ?? 'Test Email'), body: String(text ?? '') })).toString('base64');
        const r = await executeSerialized(`v3 send-mail ${sender} ${recipient} ${messageId} ${b64}`);
        return send(r.status, r.value);
      }
      if (body.action === 'server-mailbox') {
        const { recipient = 'employee-001', messageId } = body;
        if (!/^employee-00[13-8]$/.test(recipient) || (messageId && !/^[A-Za-z0-9._@-]{4,96}$/.test(messageId))) {
          return send(400, { ok: false, error: 'Invalid mailbox query' });
        }
        const r = await executeSerialized(`v3 server-mailbox ${recipient}` + (messageId ? ` ${messageId}` : ''));
        return send(r.status, r.value);
      }
      if (body.action === 'probe-endpoint') {
        if (!/^employee-00[3-8]$/.test(body.employeeId ?? '')) return send(400, { ok: false, error: 'Invalid namespace endpoint' });
        const flags = typeof body.flags === 'string' && /^[a-z,]{1,32}$/.test(body.flags) ? ` ${body.flags}` : '';
        const r = await executeSerialized(`v3 probe-endpoint ${body.employeeId}${flags}`);
        return send(r.status, r.value);
      }
      return send(400, { ok: false, error: 'Unknown router action' });
    }

    if (req.method === 'POST' && req.url === '/v3/workstation') {
      const body = await readJsonBody(req);
      if (!body || typeof body.action !== 'string') return send(400, { ok: false, error: 'Invalid JSON request' });
      if (!authorized(operatorCredential) && !['status', 'mail-probe', 'files-probe', 'fault-restore'].includes(body.action)) {
        return send(403, { ok: false, error: 'Operator credential required' });
      }
      if (body.action === 'status') {
        const r = await executeEmpSerialized('status');
        return send(r.status, r.value);
      }
      if (body.action === 'renew-dhcp') {
        const r = await executeEmpSerialized('renew-dhcp');
        return send(r.status, r.value);
      }
      if (body.action === 'mail-sync') {
        const r = await executeEmpSerialized('mail-sync');
        return send(r.status, r.value);
      }
      if (body.action === 'mail-send') {
        const { to, subject, body: text, messageId } = body;
        if (typeof to !== 'string' || !/^employee-00[1-8]@office\.test$/.test(to)) {
          return send(400, { ok: false, error: 'Recipient must be an isolated @office.test address' });
        }
        const b64 = Buffer.from(JSON.stringify({ to, subject: String(subject ?? ''), body: String(text ?? ''), messageId })).toString('base64');
        const r = await executeEmpSerialized('mail-send ' + b64);
        return send(r.status, r.value);
      }
      if (body.action === 'web-browse') {
        const r = await executeEmpSerialized('web-browse');
        return send(r.status, r.value);
      }
      if (body.action === 'ping') {
        const count = Number.isInteger(body.count) ? Math.min(20, Math.max(1, body.count)) : 8;
        const target = typeof body.target === 'string' && /^10\.220\.\d+\.\d+$/.test(body.target) ? body.target : '10.220.20.2';
        const r = await executeEmpSerialized(`ping ${count} ${target}`);
        return send(r.status, r.value);
      }
      if (body.action === 'mail-probe') {
        const deliv = body.deliveryId && uuidRegex.test(body.deliveryId) ? ' ' + body.deliveryId : '';
        const r = await executeEmpSerialized('mail-probe' + deliv);
        return send(r.status, { ...r.value, epoch });
      }
      if (body.action === 'files-list') {
        const r = await executeEmpSerialized('files-list');
        return send(r.status, r.value);
      }
      if (body.action === 'files-read') {
        if (!['dept-1-1', 'dept-2-1'].includes(body.share) || typeof body.name !== 'string' || !/^[a-z0-9][a-z0-9._-]{0,63}\.(txt|csv)$/.test(body.name)) {
          return send(400, { ok: false, error: 'File not allowed' });
        }
        const r = await executeEmpSerialized(`files-read ${body.share} ${body.name}`);
        return send(r.status, r.value);
      }
      if (body.action === 'files-probe') {
        const r = await executeEmpSerialized('files-probe');
        return send(r.status, { ...r.value, epoch });
      }
      if (body.action === 'fault-apply') {
        const { kind, faultId, ttlSeconds = 180 } = body;
        if (!V3_EMP_FAULTS.has(kind) || !uuidRegex.test(faultId ?? '') || !Number.isInteger(ttlSeconds) || ttlSeconds < 10 || ttlSeconds > 600) {
          return send(400, { ok: false, error: 'Invalid workstation fault parameters' });
        }
        const r = await executeEmpSerialized(`fault-apply ${kind} ${faultId} ${ttlSeconds}`);
        return send(r.status, r.value);
      }
      if (body.action === 'fault-restore') {
        if (!uuidRegex.test(body.faultId ?? '')) return send(400, { ok: false, error: 'Invalid faultId' });
        const r = await executeEmpSerialized(`fault-restore ${body.faultId}`);
        return send(r.status, r.value);
      }
      return send(400, { ok: false, error: 'Unknown workstation action' });
    }

    if (req.method === 'POST' && req.url === '/v3/emergency-restore') {
      if (!authorized(operatorCredential)) return send(403, { ok: false, error: 'Operator credential required' });
      const [r1, r2] = await Promise.all([
        executeSerialized('v3 emergency-restore'),
        enableEmployeeVm && empReady ? executeEmpSerialized('emergency-restore') : Promise.resolve({ status: 200, value: { ok: true } }),
      ]);
      return send(r1.status === 200 && r2.status === 200 ? 200 : 503, {
        ok: r1.value?.ok === true && r2.value?.ok === true,
        router: r1.value,
        employeeVm: r2.value,
      });
    }

    return send(404, { ok: false, error: 'Unknown /v3 route' });
  }

  const enrollment=enrollPath.exec(req.url??'');
  if(enrollment){
    if(req.method!=='POST'||!authorized(recoveryCredential))return send(403,{error:'Credential scope denied'});
    if(!ready||stopping||emergencyRequested||existsSync(stopPath)&&readFileSync(stopPath,'utf8')==='paused')return send(503,{status:'unavailable'});
    if(pending)return send(409,{status:'busy'});
    const size=Number(req.headers['content-length']);
    if(req.headers['transfer-encoding']||!Number.isInteger(size)||size<12||size>128)return send(400,{error:'Invalid enrollment payload'});
    const chunks=[];
    for await(const chunk of req)chunks.push(chunk);
    const password=Buffer.concat(chunks);
    if(password.length!==size)return send(400,{error:'Invalid enrollment payload'});
    const result=await execute('lifecycle enroll '+enrollment[1]+' '+enrollment[2]+' '+password.toString('base64'));
    return send(result.status,result.value);
  }
  if (!['GET','POST'].includes(req.method) || req.headers['transfer-encoding'] || Number(req.headers['content-length']??0)!==0) return send(400,{error:'Unsupported request'});
  if (req.method === 'GET' && ['/status','/status?fresh=1'].includes(req.url)) {
    if (!authorized(operatorCredential)) return send(403,{error:'Operator credential required'});
    if (!ready) return send(503,{mode:'live-lab',status:'unavailable'});
    if (emergencyRequested) return send(409,{mode:'live-lab',status:'busy'});
    if(req.url==='/status' && cached && Date.now()-cached.at<1500) return send(200,cached.value);
    const result = await executeSerialized('measure');
    return send(result.status,result.value);
  }
  const lookup = executionPath.exec(req.url);
  const lifecycle = lifecycleRun.exec(req.url);
  const softwareProbe=softwareStatus.exec(req.url);
  const lifeStatus = lifecycleStatus.exec(req.url);
  const lifeProbe = lifecycleProbe.exec(req.url);
  const probe = enterpriseProbe.exec(req.url);
  const delivery = mailDelivery.exec(req.url);
  const requested = req.url?.startsWith('/operations/') ? req.url.slice(12) : '';
  const scoped = scopedRepair.exec(requested);
  const inject = scopedFault.exec(requested);
  const restore = scopedRestore.exec(requested);
  const operation = lifecycle ? 'lifecycle '+lifecycle.slice(1).join(' ') : delivery ? 'enterprise-deliver '+delivery.slice(1).join(' ') : scoped ? scoped[1]+' '+scoped[2] : inject ? inject.slice(1).join(' ') : restore ? 'restore '+restore[1] : requested;
  if (!authorized((lookup || scoped || delivery || lifecycle || lifeStatus || lifeProbe) ? recoveryCredential : operatorCredential)) return send(403,{error:'Credential scope denied'});
  try {
    if(req.method==='GET'&&req.url==='/vpn/status'){
      const result=await execute('vpn-status');
      return send(result.status,result.value);
    }
    if(req.method==='GET'&&softwareProbe){
      const result=await execute('software-status '+softwareProbe[1]);
      return send(result.status,result.value);
    }
    if (req.method==='GET' && (lifeStatus||lifeProbe)) {
      const operation=lifeStatus ? 'lifecycle-status '+lifeStatus[1] : 'lifecycle-probe '+lifeProbe.slice(1).filter(Boolean).join(' ');
      const result=await execute(operation);
      return send(result.status,result.value);
    }
    if (req.method === 'GET' && delivery) {
      const result = await execute('enterprise-mail-receipt '+delivery.slice(1).join(' '));
      return send(result.status,result.value);
    }
    if (req.method === 'GET' && probe) {
      if (emergencyRequested) return send(409,{status:'busy'});
      if (probe[2] === 'employee-001' && enableEmployeeVm && empReady) {
        if (!empProvisioned) await maybeBootstrapEmployeeVm();
        if (probe[1] === 'mail') {
          const empMail = await executeEmpSerialized('mail-probe');
          return send(empMail.status, { ...empMail.value, epoch });
        }
        if (probe[1] === 'files') {
          const empFiles = await executeEmpSerialized('files-probe');
          return send(empFiles.status, { ...empFiles.value, epoch });
        }
      }
      const result = await executeSerialized('enterprise-probe '+probe.slice(1).join(' '));
      return send(result.status,{...result.value,epoch});
    }
    if (req.method === 'GET' && lookup) {
      if (!ready) return send(503,{status:'unavailable'});
      const file = executionFile(lookup[1]);
      if (!existsSync(file)) return send(404,{status:'not-started',epoch});
      const entry = JSON.parse(readFileSync(file,'utf8'));
      if (entry.epoch !== epoch) return send(200,entry);
      if (['restore-emp-imap', 'restore-emp-smtp'].includes(entry.action)) {
        return send(200, { ...entry, resolution: entry.status === 'acknowledged' ? 'repair' : null });
      }
      const witness = await execute('witness '+entry.incidentId);
      const resolution = witness.status === 200 ? witness.value.resolution : null;
      if (entry.status === 'running' && resolution === 'repair') {
        entry.status = 'acknowledged';
        saveExecution(lookup[1], entry);
      }
      return send(200,{...entry,resolution});
    }
    if (req.method !== 'POST' || (!scoped && !inject && !restore && !delivery && !lifecycle && !allowed.has(operation))) return send(404,{error:'Operation denied'});
    if (emergencyRequested) return send(409,{mode:'live-lab',status:'busy'});
    if (operation === 'emergency-stop') writeFileSync(stopPath,'paused',{mode:0o600,flush:true});
    if (!ready || stopping) return send(503,{status:'unavailable'});
    if (existsSync(stopPath) && readFileSync(stopPath,'utf8') === 'paused' &&
        !['restore','emergency-stop','resume'].includes(operation.split(' ')[0])) return send(409,{status:'paused'});
    operationTimes = operationTimes.filter(timestamp => Date.now()-timestamp<10_000);
    if (operation !== 'emergency-stop' && operationTimes.length >= 40) return send(429,{error:'Rate limit'});
    if (operation !== 'emergency-stop') operationTimes.push(Date.now());

    const attemptId = scoped?.[3];
    if (operation === 'emergency-stop') {
      emergencyRequested = true;
      const deadline = Date.now()+12_000;
      while (pending && Date.now()<deadline) await delay(25);
    }
    if (pending) return send(409,{status:'busy'});
    let entry;
    if (attemptId) {
      const file = executionFile(attemptId);
      if (existsSync(file)) {
        entry = JSON.parse(readFileSync(file,'utf8'));
        if (entry.incidentId !== scoped[2] || entry.action !== scoped[1]) return send(409,{error:'Execution scope mismatch'});
        return send(200,entry);
      }
      entry = {attemptId, incidentId:scoped[2], action:scoped[1], epoch, status:'running'};
      saveExecution(attemptId, entry);
    }
    let result;
    if (scoped && ['restore-emp-imap', 'restore-emp-smtp'].includes(scoped[1])) {
      result = await executeSerialized(`v3 rollback ${scoped[2]}`);
    } else if (delivery && delivery[1] === 'employee-001' && enableEmployeeVm && empReady) {
      const deliverRes = await executeSerialized('enterprise-deliver ' + delivery.slice(1).join(' '));
      const empRead = await executeEmpSerialized('mail-probe ' + delivery[2]);
      result = empRead.status === 200 ? empRead : deliverRes;
    } else {
      result = await execute(operation);
    }
    if (entry) {
      if (result.status === 200) entry.status = 'acknowledged';
      if (result.status === 409 && result.value.ok === false) entry.status = 'reconciliation-required';
      saveExecution(attemptId, entry);
      return send(200,entry);
    }
    if (operation === 'resume' && result.status === 200) {
      writeFileSync(stopPath,'resumed',{mode:0o600,flush:true});
    }
    if (operation === 'emergency-stop' && enableEmployeeVm && empReady) {
      await executeEmpSerialized('emergency-restore');
    }
    return send(result.status,delivery?{...result.value,epoch}:result.value);
  } catch {
    return send(503,{mode:'live-lab',status:'unavailable'});
  } finally {
    if (operation === 'emergency-stop') emergencyRequested = false;
  }
});
server.listen(port,'127.0.0.1',() => {
  process.stdout.write('Live Lab runner listening on loopback\n');
  startGuest();
});
for (const signal of ['SIGTERM','SIGINT']) process.on(signal,async () => {
  if (stopping) return;
  stopping = true;
  server.closeAllConnections();
  server.close();
  if (enableEmployeeVm && empReady) {
    await executeEmpSerialized('shutdown').catch(() => {});
  }
  empGuest?.kill();
  if (volume && ready) {
    const deadline=Date.now()+12_000;
    while(pending && Date.now()<deadline) await delay(30);
    const result=await execute('shutdown');
    if(result.status!==200 || result.value.storageFlushed!==true) {
      process.exitCode=1;
      process.stderr.write('Guest storage shutdown was not verified\n');
    }
  }
  guest?.kill();
  if (enableEmployeeVm) {
    try { rmSync(linkDir, { recursive: true, force: true }); } catch {}
  }
});
