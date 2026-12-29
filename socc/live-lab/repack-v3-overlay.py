#!/usr/bin/env python3
"""Provision a SOCC 3.0 hybrid lab directory offline from verified Milestone 8 native-input
plus the current SOCC 3.0 guest, router, and Employee 01 VM scripts."""
import hashlib
import os
from pathlib import Path
import runpy
import shutil
import subprocess
import sys
from tempfile import TemporaryDirectory


def main():
    if len(sys.argv) < 3:
        sys.stderr.write('Usage: repack-v3-overlay.py <socc_root> <target_lab_dir> [native_input_dir]\n')
        sys.exit(2)
    socc_root = Path(sys.argv[1]).resolve()
    lab_dir = Path(sys.argv[2]).resolve()
    native_input = Path(
        sys.argv[3] if len(sys.argv) >= 4 else
        os.environ.get('NATIVE_IMAGE_SOURCE') or socc_root / 'data' / 'native-input'
    ).resolve()

    if not (native_input / 'kernel').is_file() or not (native_input / 'initramfs.gz').is_file():
        raise RuntimeError(f'Missing verified kernel/initramfs in {native_input}')

    lab_dir.mkdir(mode=0o700, parents=True, exist_ok=True)
    os.chmod(lab_dir, 0o700)

    shutil.copy2(native_input / 'kernel', lab_dir / 'kernel')
    shutil.copy2(native_input / 'initramfs.gz', lab_dir / 'initramfs.gz')
    if (native_input / 'packages.sha256').is_file():
        shutil.copy2(native_input / 'packages.sha256', lab_dir / 'packages.sha256')
    os.chmod(lab_dir / 'kernel', 0o600)
    os.chmod(lab_dir / 'initramfs.gz', 0o600)

    live_lab = socc_root / 'live-lab'
    archive_initramfs = runpy.run_path(str(live_lab / 'prepare.py'))['archive_initramfs']

    with TemporaryDirectory(prefix='socc30-overlay-') as tmp:
        tree = Path(tmp) / 'tree'
        tree.mkdir(mode=0o755)
        init_dst = tree / 'init'
        init_dst.write_bytes((live_lab / 'init').read_bytes())
        init_dst.chmod(0o755)

        mapping = {
            'guest.py': 'socc_agent.py',
            'v3_guest.py': 'socc_v3.py',
            'workstation.py': 'socc_workstation.py',
            'mail.py': 'socc_mail.py',
            'directory.py': 'socc_directory.py',
            'lifecycle.py': 'socc_lifecycle.py',
            'storage.py': 'socc_storage.py',
            'software.py': 'socc_software.py',
            'office-diagnostic.py': 'socc_office_diagnostic.py',
            'vpn.py': 'socc_vpn.py',
        }
        for src_name, dst_name in mapping.items():
            src = live_lab / src_name
            if src.is_file():
                (tree / dst_name).write_bytes(src.read_bytes())

        overlay_gz = Path(tmp) / 'overlay.gz'
        archive_initramfs(tree, overlay_gz)
        with (lab_dir / 'initramfs.gz').open('ab') as target:
            target.write(overlay_gz.read_bytes())

    boot_bin = lab_dir / 'boot'
    subprocess.run(['swiftc', '-O', '-o', str(boot_bin), str(live_lab / 'boot.swift')], check=True)
    subprocess.run([
        'codesign', '--force', '--sign', '-',
        '--entitlements', str(live_lab / 'virtualization.entitlements.plist'),
        str(boot_bin)
    ], check=True, capture_output=True)
    os.chmod(boot_bin, 0o700)

    if os.environ.get('SOCC_ENABLE_EMPLOYEE_VM', '1') == '1':
        (lab_dir / 'enable-employee-vm').write_text('1\n')
        os.chmod(lab_dir / 'enable-employee-vm', 0o600)

    digest = hashlib.file_digest((lab_dir / 'initramfs.gz').open('rb'), 'sha256').hexdigest()
    print(f'Provisioned SOCC 3.0 boot bundle at {lab_dir} (initramfs sha256={digest[:16]}...)')


if __name__ == '__main__':
    main()
