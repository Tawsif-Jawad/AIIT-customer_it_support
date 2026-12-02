"""Build a separate disposable VM fixture. Never edit the source lab."""
import hashlib
import os
from pathlib import Path
import re
import shutil
import subprocess
import sys

lab, source, prior, cache = map(lambda value: Path(value).resolve(), sys.argv[1:5])
if not re.fullmatch(r'aiit-persistent\.[A-Za-z0-9]+', lab.name) or lab.parent.resolve() != Path('/tmp').resolve():
    raise SystemExit('Expected a new dedicated /tmp/aiit-persistent.* directory')
if any(lab.iterdir()):
    raise SystemExit('Expected an empty lab')
os.umask(0o077)
(lab / 'bin').mkdir()
(lab / 'builder').mkdir()
shutil.copytree(cache, lab / 'apk-cache', copy_function=os.link)

def rewrite(text, old, new):
    if text.count(old) != 1:
        raise ValueError('Baseline drift: ' + old[:90])
    return text.replace(old, new, 1)

builder = (prior / 'builder/build_endpoint_image.py').read_text()
builder = rewrite(builder, "'kmod', 'iputils-ping')", "'kmod', 'iputils-ping', 'e2fsprogs')")
builder = rewrite(builder, "('vmw_vsock_virtio_transport',)", "('vmw_vsock_virtio_transport', 'virtio_blk', 'ext4')")
builder = rewrite(builder, "    'apps/worker/src/device-agent.ts',", """    'apps/worker/src/device-agent.ts',
    'packages/shared/src/windows-storage.ts',
    'packages/shared/src/windows-diagnostics.ts',
    'packages/shared/src/windows-desktop-notifications.ts',""")
# Windows modules exposed by the shared registry import Zod. Bundle the reviewed installed dependency.
builder = rewrite(builder, "        overlay(root)", """        zod = Path(args.aiit_root) / 'node_modules/zod'
        if json.loads((zod / 'package.json').read_text())['version'] != '4.6.7':
            raise ValueError('Expected the project-pinned Zod version')
        shutil.copytree(zod resolves, root / 'opt/aiit-agent/node_modules/zod', symlinks=False)
        overlay(root)""".replace('zod resolves','zod.resolve()'))
if 'import shutil' not in builder:
    builder = 'import shutil\n' + builder
(lab / 'builder/build_endpoint_image.py').write_text(builder)
shutil.copy2(prior / 'builder/init', lab / 'builder/init')

guest = (prior / 'builder/endpoint.py').read_text()
start = guest.index('    for path in (TLS_DIR, STATE_DIR):')
end = guest.index('    os.makedirs(CACHE_DIR', start)
guest = guest[:start] + """    for module in ('virtio_blk', 'ext4'):
        subprocess.run(['/sbin/modprobe', module], check=False, capture_output=True)
    identity_root = HOME + '/persistent-identity'
    for device, target, expected in (('/dev/vda', CACHE_ROOT, 16), ('/dev/vdb', identity_root, 16)):
        os.makedirs(target, exist_ok=True)
        if not os.path.exists(device) or int(open('/sys/class/block/' + device.rsplit('/',1)[1] + '/size').read()) != expected * 2048:
            raise ValueError('Missing bounded lab disk')
        with open(device,'rb') as backing:
            blank = not any(chunk.strip(b'\\x00') for chunk in iter(lambda: backing.read(65536), b''))
        if blank:
            subprocess.run(['/sbin/mke2fs','-t','ext4','-m','0','-F',device], check=True, capture_output=True)
        subprocess.run(['/bin/busybox','mount','-t','ext4','-o','nosuid,nodev,noexec',device,target], check=True)
    os.chown(CACHE_ROOT, AGENT_UID, SHARED_GID)
    os.chmod(CACHE_ROOT, 0o750)
    os.chmod(identity_root, 0o700)
    for target in (TLS_DIR, STATE_DIR):
        backing = identity_root + '/' + target.rsplit('/', 1)[1]
        os.makedirs(backing, exist_ok=True)
        os.chown(backing, AGENT_UID, AGENT_UID)
        os.chmod(backing, 0o700)
        os.makedirs(target, exist_ok=True)
        subprocess.run(['/bin/busybox','mount','--bind',backing,target],check=True)
""" + guest[end:]
guest = guest.replace("    if os.path.exists(key):\n        raise ValueError('device key already generated for this boot')\n", "", 1)
i = guest.index('    gen = run_as', guest.index('def op_csr'))
j = guest.index('    csr =', i)
guest = guest[:i] + "    if not os.path.exists(key):\n" + ''.join('    '+line for line in guest[i:j].splitlines(keepends=True)) + guest[j:]
guest = rewrite(guest, "'ageSeconds': round(now - st.st_ctime, 1),", "'ctimeNs': st.st_ctime_ns, 'mtimeNs': st.st_mtime_ns, 'ageSeconds': round(now - st.st_ctime, 1),")
guest = rewrite(guest, "                    os.write(fd, block[:size - written])\n                    written += min(len(block), size - written)", """                    count = os.write(fd, block[:size - written])
                    if not count:
                        raise OSError(errno.ENOSPC, 'short fixture write')
                    written += count""".replace('errno.ENOSPC','28'))
insert = guest.index("\nOPS =")
guest = guest[:insert] + """
def op_resume(arg):
    payload = json.loads(base64.b64decode(arg, validate=True))
    if not os.path.exists(STATE_FILE):
        raise ValueError('no persistent enrollment state')
    write_owned(TLS_DIR + '/device.crt', payload['certPem'].encode(), 0o644)
    start_relay()
    return {'ok': True, 'agentPid': start_agent()}

def op_ballast(_arg):
    root = os.statvfs(CACHE_ROOT)
    if root.f_blocks * root.f_frsize > 16 * 1024 * 1024 or root.f_bavail * root.f_frsize <= 768 * 1024:
        raise ValueError('unexpected fixture filesystem')
    size = (root.f_bavail * root.f_frsize) - 768 * 1024
    with open(CACHE_ROOT + '/lab-ballast.bin', 'xb') as out:
        while size:
            written = out.write(bytes(min(size, 64 * 1024)))
            size -= written
        out.flush()
        os.fsync(out.fileno())
    return {'ok': True}

def op_flush(_arg):
    proc = agent['proc']
    if proc and proc.poll() is None:
        proc.terminate()
        proc.wait(timeout=10)
    os.sync()
    for target in (TLS_DIR, STATE_DIR, CACHE_ROOT, HOME + '/persistent-identity'):
        subprocess.run(['/bin/busybox','umount',target],check=True)
    return {'ok': True}

""" + guest[insert:]
guest = rewrite(guest, "'cache-write': op_cache_write, 'cache-observe': op_cache_observe,", "'cache-write': op_cache_write, 'cache-observe': op_cache_observe, 'resume': op_resume, 'ballast': op_ballast, 'flush': op_flush,")
(lab / 'builder/endpoint.py').write_text(guest)

swift = (source / 'boot-endpoint.swift').read_text()
swift = rewrite(swift,'guard CommandLine.arguments.count == 5 else','guard CommandLine.arguments.count == 7 else')
swift = rewrite(swift,'config.networkDevices = []',"""config.networkDevices = []
config.storageDevices = try CommandLine.arguments[5...6].map {
    let image = try VZDiskImageStorageDeviceAttachment(url: URL(fileURLWithPath: $0), readOnly: false)
    return VZVirtioBlockDeviceConfiguration(attachment: image)
}""")
(lab / 'builder/boot-endpoint.swift').write_text(swift)
for name in ('cache.raw', 'identity.raw'):
    with (lab / name).open('xb') as out:
        out.truncate(16 * 1024 * 1024)
gateway = (source / 'endpoint-lab.mjs').read_text()
gateway = rewrite(gateway, "'cache-observe', 'gateway-probe'", "'cache-observe', 'ballast', 'gateway-probe'")
gateway = rewrite(gateway, '[sealed.kernel, sealed.initrd, bootId, gatewaySock]', "[sealed.kernel, sealed.initrd, bootId, gatewaySock, path.join(lab,'cache.raw'), path.join(lab,'identity.raw')]")
gateway = rewrite(gateway, "devices: { network: 'none',", "devices: { disk: 'isolated cache and identity disks, 16 MiB each', network: 'none',")
gateway = rewrite(gateway, "      const clock = await guest('clock', String(Math.floor(Date.now() / 1000)));", "      const clock = null;")
gateway = rewrite(gateway, "          audit('DEVICE_BOUND_TO_BOOT'", """          fs.writeFileSync(path.join(lab,'retained-enrollment.json'), JSON.stringify({deviceId: enrolled.device.id}), {mode:0o600});
          audit('DEVICE_BOUND_TO_BOOT'""")
i = gateway.index('    const guestOp =')
gateway = gateway[:i] + """
    if (req.method === 'POST' && url.pathname === '/resume') {
      if (!attestation || !guestReady.value || guestReady.bootId !== attestation.bootId || deviceBinding) return send(409,{error:'cannot resume'});
      const {deviceId} = JSON.parse(fs.readFileSync(path.join(lab,'retained-enrollment.json'),'utf8'));
      if (!/^device-[a-f0-9-]{36}$/.test(deviceId)) return send(409,{error:'invalid retained identity'});
      const csr = await guest('csr');
      if (!csr.ok) return send(500,{error:'csr unavailable'});
      const issued = issueDeviceCert(csr.csrPem,attestation);
      deviceBinding = {fingerprint:issued.fingerprint,uri:issued.uri,deviceId};
      const result = await guest('resume',{certPem:issued.pem});
      audit('PERSISTENT_ENROLLMENT_RESUMED',{bootId:attestation.bootId,deviceId,ok:result.ok === true});
      return send(result.ok ? 200 : 500,result);
    }
""" + gateway[i:]
gateway = rewrite(gateway, "      const child = vm.child;\n      child.kill('SIGTERM');", """      const flushed = await guest('flush');
      if (!flushed.ok) return send(409, {error:'flush failed', details:flushed});
      audit('CONTROLLED_STOP_REQUESTED',{bootId:vm.bootId});
      const child = vm.child;
      child.kill('SIGTERM');""")
(lab / 'builder/endpoint-lab.mjs').write_text(gateway)
entitlements = lab / 'builder/virt.entitlements'
entitlements.write_text('<?xml version="1.0" encoding="UTF-8"?><plist version="1.0"><dict><key>com.apple.security.virtualization</key><true/></dict></plist>')
subprocess.run(['swiftc', str(lab/'builder/boot-endpoint.swift'), '-o', str(lab/'bin/boot-endpoint')], check=True)
subprocess.run(['codesign','--force','--sign','-','--entitlements',str(entitlements),str(lab/'bin/boot-endpoint')], check=True)
subprocess.run([sys.executable,str(lab/'builder/build_endpoint_image.py'),'--aiit-root',os.getcwd(),'--out',str(lab/'image'),'--cache',str(lab/'apk-cache')],check=True)
print('image', hashlib.sha256((lab/'image/image-manifest.json').read_bytes()).hexdigest())
