"""Verify and extract a cold archive into a new private fixture directory."""
import hashlib
import json
import os
from pathlib import Path, PurePosixPath
import re
import socket
import subprocess
import sys
import tarfile

archive, destination, expected = sys.argv[1:]
source = Path(archive).resolve()
target = Path(destination).resolve()
if (not re.fullmatch(r'aiit-persistent\.[A-Za-z0-9]+', target.name) or
    target.parent != Path('/tmp').resolve() or any(target.iterdir()) or target.stat().st_mode & 0o077):
    raise SystemExit('Expected a new private temporary fixture directory')
if source.stat().st_mode & 0o077:
    raise SystemExit('Checkpoint permissions must be private')
with source.open('rb') as stream:
    if hashlib.file_digest(stream, 'sha256').hexdigest() != expected:
        raise SystemExit('Checkpoint digest mismatch')
    stream.seek(0)
    with tarfile.open(fileobj=stream, mode='r:') as checkpoint:
        members = checkpoint.getmembers()
        if any(not (m.isfile() or m.isdir()) or PurePosixPath(m.name).is_absolute() or '..' in PurePosixPath(m.name).parts
               for m in members):
            raise SystemExit('Unsafe archive path or entry type')
        raw = checkpoint.extractfile('database-owner.json')
        assert raw
        owner = json.load(raw)
        original = Path(owner['dir']).parent
        control = original / 'control.sock'
        if control.exists():
            check = subprocess.run(['curl','-fsS','--max-time','3','--unix-socket',str(control),'http://localhost/status'],
                                   capture_output=True,check=False)
            if check.returncode != 0 or json.loads(check.stdout)['bootId'] is not None:
                raise SystemExit('Original gateway cold state could not be verified')
        for port in (13972, owner['port']):
            with socket.socket() as probe:
                if probe.connect_ex(('127.0.0.1',port)) == 0:
                    raise SystemExit('Original fixture or conflicting listener is active')
        checkpoint.extractall(target, filter='data')
# The archive data filter can broaden extracted directory permissions. Preserve owner-only access.
for entry in target.rglob('*'):
    entry.chmod(0o700 if entry.is_dir() else entry.stat().st_mode & 0o700)
fixture = target / Path(owner['dir']).name
if not re.fullmatch(r'aiit-day5-[A-Za-z0-9]+', fixture.name) or (fixture/'pg/postmaster.pid').exists():
    raise SystemExit('Checkpoint database is not cold')
fixture.chmod(0o700)
identity=fixture.stat()
(fixture/'.aiit-fixture-owner').write_text(f'{identity.st_dev}:{identity.st_ino}')
owner['dir']=str(fixture)
(target/'database-owner.json').write_text(json.dumps(owner))
print(json.dumps({'checkpointVerified':True,'restorePath':str(target),'databaseSystemId':owner['id'],'originalGatewayCold':control.exists()}))
