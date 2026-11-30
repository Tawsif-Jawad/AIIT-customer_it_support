"""Offline package catalog. Each endpoint has one fixed, isolated package location."""
import hashlib
import os
from pathlib import Path
import subprocess
import sys

IDENTIFIER = 'socc-office-diagnostic'
VERSION = '1.0.0'
DIGEST = '20e7c0727c52c0938994cf03d86d30af1757c91b20b7091f985400a4e321ae64'
SOURCE = Path('/socc_office_diagnostic.py')


def location(employee):
    return Path(os.environ['SOCC_GUEST_STATE']) / 'software-v1' / employee / 'office-diagnostic.py'


def verify(employee):
    target = location(employee)
    present = target.is_file()
    integrity = present and hashlib.sha256(target.read_bytes()).hexdigest() == DIGEST
    functional = False
    if integrity:
        result = subprocess.run([sys.executable, '-I', str(target), '--version'],
                                capture_output=True, text=True, timeout=3, check=False)
        functional = result.returncode == 0 and result.stdout.strip() == f'{IDENTIFIER} {VERSION}'
    return {'packageId': IDENTIFIER, 'version': VERSION if integrity else None,
            'present': present, 'functional': functional}


def apply(action, employee):
    target = location(employee)
    if target.is_symlink():
        raise RuntimeError('Unexpected package path')
    if action == 'software-install':
        if target.exists() and not verify(employee)['functional']:
            raise RuntimeError('Unrecognized package at the managed path')
        payload = SOURCE.read_bytes()
        if hashlib.sha256(payload).hexdigest() != DIGEST:
            raise RuntimeError('Untrusted local package')
        target.parent.mkdir(parents=True, mode=0o700, exist_ok=True)
        with target.with_suffix('.new').open('wb') as output:
            output.write(payload)
            output.flush()
            os.fsync(output.fileno())
        target.with_suffix('.new').replace(target)
    elif action == 'software-remove':
        if target.exists() and not verify(employee)['functional']:
            raise RuntimeError('Unrecognized package at the managed path')
        target.unlink(missing_ok=True)
    else:
        raise RuntimeError('Unregistered software operation')
    os.sync()
    return verify(employee)
