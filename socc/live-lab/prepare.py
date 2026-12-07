#!/usr/bin/env python3
"""Prepare an offline Alpine arm64 initramfs without an installer or host mounts."""
import hashlib
import io
import os
from pathlib import Path
import stat
import struct
import subprocess
import sys
import tarfile
import tempfile
from concurrent.futures import ThreadPoolExecutor
import gzip

BASE = 'https://dl-cdn.alpinelinux.org/alpine'
BRANCH = 'v3.23'
RELEASE = '3.23.8'
SOURCE = Path(__file__).resolve().parent
WANTED = ('linux-virt', 'iproute2', 'iproute2-tc', 'nftables', 'curl', 'dnsmasq', 'kmod', 'python3','wireguard-tools-wg')


def download(url):
    return subprocess.check_output(['/usr/bin/curl', '--fail', '--silent', '--show-error',
                                    '--location', '--proto', '=https', '--max-time', '90',
                                    '--max-filesize', '134217728', url])


def extract(archive, root):
    subprocess.run(['/usr/bin/tar', '-xf', '-', '-C', str(root), '--exclude', 'var/run/samba', '--exclude', 'var/run/samba/*'], input=archive, check=True, umask=0o022)


def catalog(index):
    packages, provides = {}, {}
    for item in index.split('\n\n'):
        fields = dict(line.split(':', 1) for line in item.splitlines() if ':' in line)
        if 'P' not in fields:
            continue
        packages[fields['P']] = fields
        for service in fields.get('p', '').split():
            provides.setdefault(service.split('=', 1)[0], fields['P'])
    return packages, provides


def dependency_name(value):
    return value.split('=', 1)[0].split('>', 1)[0].split('<', 1)[0].split('~', 1)[0]


def archive_initramfs(root, out):
    with gzip.open(out, 'wb', compresslevel=4) as stream:
        def entry(name, mode, content, ino):
            raw = name.encode() + b'\0'
            fields = [ino, mode, 0, 0, 1, 0, len(content), 0, 0, 0, 0, len(raw), 0]
            stream.write(b'070701' + b''.join(f'{value:08x}'.encode() for value in fields) + raw)
            stream.write(bytes((-(110 + len(raw))) % 4))
            stream.write(content)
            stream.write(bytes((-len(content)) % 4))

        def add_tree(folder):
            for file in sorted(folder.iterdir()):
                yield file
                if file.is_dir() and not file.is_symlink():
                    yield from add_tree(file)

        for i, path in enumerate(add_tree(root), 1):
            mode = path.lstat().st_mode
            if stat.S_ISLNK(mode):
                content = os.readlink(path).encode()
            elif stat.S_ISREG(mode):
                content = path.read_bytes()
            elif stat.S_ISDIR(mode):
                content = b''
            else:
                raise RuntimeError(f'Unsupported archive entry: {path.name}')
            entry(str(path.relative_to(root)), mode, content, i)
        entry('TRAILER!!!', 0, b'', 0)


def main(destination):
    destination.mkdir(parents=True, exist_ok=True)
    repo = f'{BASE}/{BRANCH}/main/aarch64'
    release_url = f'{BASE}/{BRANCH}/releases/aarch64/alpine-minirootfs-{RELEASE}-aarch64.tar.gz'
    base = download(release_url)
    if hashlib.sha256(base).hexdigest() != download(release_url + '.sha256').decode().split()[0]:
        raise RuntimeError('Alpine minirootfs digest mismatch')
    with tarfile.open(fileobj=io.BytesIO(download(repo + '/APKINDEX.tar.gz'))) as archive:
        index = archive.extractfile('APKINDEX').read().decode()
    packages, provides = catalog(index)
    directory_enabled = os.environ.get('SOCC_LAB_DIRECTORY') == '1'
    mail_enabled = os.environ.get('SOCC_LAB_MAIL') == '1'
    selected = {}
    with tempfile.TemporaryDirectory(prefix='socc20-root-') as temporary:
        root = Path(temporary)
        extract(base, root)
        installed, installed_provides = catalog((root / 'lib/apk/db/installed').read_text())
        def visit(dependency):
            key = dependency_name(dependency)
            if key.startswith('!') or key in ('/bin/sh', 'initramfs-generator'):
                return
            if key in installed or key in installed_provides:
                return
            package = key if key in packages else provides[key]
            if package in selected:
                return
            meta = selected[package] = packages[package]
            for dep in meta.get('D', '').split():
                visit(dep)

        wanted = WANTED
        if os.environ.get('SOCC_LAB_PERSISTENT') == '1':
            wanted += ('e2fsprogs',)
        if directory_enabled:
            wanted += ('samba-dc','samba-client')
        if mail_enabled:
            wanted += ('openssl',)
        for package in wanted:
            visit(package)
        checksums = []
        names = [f"{package}-{meta['V']}.apk" for package, meta in sorted(selected.items())]
        with ThreadPoolExecutor(max_workers=6) as pool:
            for name, data in zip(names, pool.map(lambda name: download(f'{repo}/{name}'), names)):
                extract(data, root)
                checksums.append(f'{hashlib.sha256(data).hexdigest()}  {name}')
        image = (root / 'boot/vmlinuz-virt').read_bytes()
        if image[4:8] == b'zimg' and image[24:28] == b'gzip':
            offset, length = struct.unpack_from('<II', image, 8)
            image = gzip.decompress(image[offset:offset + length])
        if image[56:60] != b'ARMd':
            raise RuntimeError('The guest kernel is not an arm64 Linux Image')
        (destination / 'kernel').write_bytes(image)
        (root / 'boot/vmlinuz-virt').unlink()
        (root / 'init').write_bytes((SOURCE / 'init').read_bytes())
        (root / 'init').chmod(0o755)
        (root / 'socc_lifecycle.py').write_bytes((SOURCE / 'lifecycle.py').read_bytes())
        (root / 'socc_software.py').write_bytes((SOURCE / 'software.py').read_bytes())
        (root / 'socc_office_diagnostic.py').write_bytes((SOURCE / 'office-diagnostic.py').read_bytes())
        (root / 'socc_vpn.py').write_bytes((SOURCE / 'vpn.py').read_bytes())
        (root / 'socc_storage.py').write_bytes((SOURCE / 'storage.py').read_bytes())
        (root / 'socc_agent.py').write_bytes((SOURCE / 'guest.py').read_bytes())
        if (SOURCE / 'v3_guest.py').is_file():
            (root / 'socc_v3.py').write_bytes((SOURCE / 'v3_guest.py').read_bytes())
        if (SOURCE / 'workstation.py').is_file():
            (root / 'socc_workstation.py').write_bytes((SOURCE / 'workstation.py').read_bytes())
        if directory_enabled:
            (root / 'socc_directory.py').write_bytes((SOURCE / 'directory.py').read_bytes())
        if mail_enabled:
            (root / 'socc_mail.py').write_bytes((SOURCE / 'mail.py').read_bytes())
        archive_initramfs(root, destination / 'initramfs.gz')
        (destination / 'packages.sha256').write_text('\n'.join(checksums) + '\n')


if __name__ == '__main__':
    main(Path(sys.argv[1]).resolve())
