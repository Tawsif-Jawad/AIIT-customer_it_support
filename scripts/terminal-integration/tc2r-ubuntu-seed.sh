#!/bin/bash
set -euo pipefail
umask 077

root="${AIIT_TC2R_UBUNTU_DIR:-$HOME/Library/Application Support/AIIT/TC2R/ubuntu}"
repo="$(git rev-parse --show-toplevel)"
node_archive=node-v26.8.1-linux-arm64.tar.xz
[[ ! -S "$root/monitor.sock" && ! -e "$root/seed.iso" ]]
[[ -f "$root/relay.crt" && -f "$root/node-shasums.txt" ]]

checksum="$(awk -v archive="$node_archive" '$2 == archive {print $1}' "$root/node-shasums.txt")"
[[ "$checksum" =~ ^[a-f0-9]{64}$ ]]
printf '%s  %s\n' "$checksum" "$root/$node_archive" | shasum -a 256 -c
(
  cd "$root"
  shasum -a 256 -c <<'PACKAGES'
fdeab74e7ad8572cf69c7024e8040c7ac851f6e667d35f0d429e7a0352840f73  libatomic1.deb
c62751ced1480c92fcfef4ad6bc3834864b3b953bd6bdc10bc7460446473845a  ping.deb
PACKAGES
)

seed="$(mktemp -d "$root/seed-files.XXXXXX")"
payload="$(mktemp -d "$root/agent-payload.XXXXXX")"
mkdir -p "$payload/node_modules"
git -C "$repo" archive HEAD apps/worker/src apps/api/src packages/shared/src package.json |
  tar -xf - -C "$payload"
# Resolve the dependency slots through the package link, also supporting a flat install.
oidc_dir="$(node -p 'require("node:path").dirname(require("node:fs").realpathSync(process.argv[1]))' "$repo/node_modules/openid-client")"
for package in openid-client oauth4webapi jose; do
  cp -RL "$oidc_dir/$package" "$payload/node_modules/$package"
done
tar --no-xattrs --no-mac-metadata -cf "$seed/agent.tar" -C "$payload" .
cp "$root/$node_archive" "$seed/node.txz"
cp "$root/relay.crt" "$seed/relay.crt"
cp "$root/libatomic1.deb" "$seed/atomic.deb"
cp "$root/ping.deb" "$seed/ping.deb"
if [[ ! -s "$root/console-password" ]]; then
  openssl rand -hex 16 > "$root/console-password"
fi
password_hash="$(openssl passwd -6 -stdin < "$root/console-password")"

cat > "$seed/meta-data" <<'METADATA'
instance-id: aiit-tc2r-ubuntu-v3
local-hostname: tc2r-ubuntu24
METADATA
cat > "$seed/user-data" <<CLOUD_CONFIG
#cloud-config
users:
  - name: aiittest
    passwd: '${password_hash}'
    lock_passwd: false
    shell: /bin/bash
disable_root: true
ssh_pwauth: false
package_update: false
package_upgrade: false
runcmd:
  - |
    set -eu
    mkdir -p /mnt/tc2r-seed /opt/aiit-tc2r/aiit
    mount -o ro /dev/disk/by-label/cidata /mnt/tc2r-seed
    dpkg -i /mnt/tc2r-seed/atomic.deb /mnt/tc2r-seed/ping.deb
    tar -xf /mnt/tc2r-seed/agent.tar -C /opt/aiit-tc2r/aiit
    tar -xJf /mnt/tc2r-seed/node.txz -C /opt/aiit-tc2r
    cp /mnt/tc2r-seed/relay.crt /opt/aiit-tc2r/relay.crt
    chmod -R a+rX /opt/aiit-tc2r
    printf 'TC2R_NATIVE_BOOT '
    grep PRETTY_NAME /etc/os-release
    uname -m
    ps -p 1 -o comm=
    /opt/aiit-tc2r/node-v26.8.1-linux-arm64/bin/node --version
output:
  all: '| tee -a /var/log/cloud-init-output.log /dev/ttyAMA0'
CLOUD_CONFIG
hdiutil makehybrid -iso -joliet -default-volume-name cidata -o "$root/seed.iso" "$seed"
