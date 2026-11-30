"""Guest-only persistence. The virtual block device must match its declared identity."""
import json
import os
from pathlib import Path
import re
import subprocess
import time
import uuid

STATE = Path('/var/lib/socc')
DISK = Path('/dev/vda')
MARKER = STATE / '.socc-volume'


def write_json(path, value, mode=0o600, gid=None):
    temporary = path.with_name(path.name + '.new')
    fd = os.open(temporary, os.O_WRONLY | os.O_CREAT | os.O_TRUNC | os.O_NOFOLLOW, mode)
    with os.fdopen(fd, 'w') as stream:
        os.fchmod(stream.fileno(),mode)
        if gid is not None:
            os.fchown(stream.fileno(),0,gid)
        json.dump(value,stream)
        stream.flush()
        os.fsync(stream.fileno())
    temporary.replace(path)
    directory=os.open(path.parent,os.O_RDONLY|os.O_DIRECTORY)
    try:
        os.fsync(directory)
    finally:
        os.close(directory)


def guest_command(*args, check=True):
    return subprocess.run(args, check=check, stdout=subprocess.PIPE, stderr=subprocess.PIPE,
                          stdin=subprocess.DEVNULL, text=True, timeout=15)


def initialize():
    config = dict(part.split('=',1) for part in Path('/proc/cmdline').read_text().split() if '=' in part)
    identity = config.get('socc.volume')
    if not identity:
        return {'mode':'ephemeral'}
    if not re.fullmatch(r'[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}',identity):
        raise RuntimeError('Invalid virtual disk identity')
    guest_command('modprobe','virtio_blk',check=False)
    guest_command('modprobe','ext4',check=False)
    for _ in range(50):
        if DISK.is_block_device():
            break
        time.sleep(0.1)
    if not DISK.is_block_device():
        raise RuntimeError('Expected virtual disk unavailable')
    def superblock_id():
        with DISK.open('rb') as stream:
            stream.seek(1024)
            block=stream.read(1024)
        return str(uuid.UUID(bytes=block[104:120])) if block[56:58]==b'\x53\xef' else None
    actual=superblock_id()
    if not actual:
        with DISK.open('rb') as stream:
            blank = not any(stream.read(65536))
            stream.seek(-65536,os.SEEK_END)
            blank = blank and not any(stream.read(65536))
        if not blank or config.get('socc.initialize')!='1':
            raise RuntimeError('Virtual disk is not initialized or cannot be identified')
        guest_command('mke2fs','-t','ext4','-q','-U',identity,'-F',str(DISK))
        actual=superblock_id()
    if actual!=identity:
        raise RuntimeError('Virtual disk UUID does not match')
    STATE.mkdir(parents=True,exist_ok=True)
    guest_command('mount','-t','ext4','-o','nodev,nosuid,noexec',str(DISK),str(STATE))
    expected={'version':1,'id':identity}
    if not MARKER.exists():
        if config.get('socc.initialize')!='1' or set(p.name for p in STATE.iterdir())-{'lost+found'}:
            raise RuntimeError('Guest state is unclaimed')
        write_json(MARKER,expected)
    if json.loads(MARKER.read_text())!=expected:
        raise RuntimeError('Guest storage schema or ownership mismatch')
    os.environ['SOCC_GUEST_STATE']=str(STATE)
    return {'mode':'persistent','schemaVersion':1,'id':identity}


def health(state):
    if state['mode']!='persistent':
        return state
    usage=os.statvfs(STATE)
    return {**state,'availableBytes':usage.f_bavail*usage.f_frsize,'mounted':os.path.ismount(STATE)}
