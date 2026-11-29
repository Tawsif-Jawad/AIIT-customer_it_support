#!/bin/bash
set -euo pipefail
umask 077

root="${AIIT_TC2R_UBUNTU_DIR:-$HOME/Library/Application Support/AIIT/TC2R/ubuntu}"
# QEMU parses commas in option values. Use short local socket names regardless of storage path.
cd "$root"
root="$(pwd -P)"
image="$root/ubuntu-24.04-minimal-cloudimg-arm64.img"
disk="$root/guest.qcow2"
seed="$root/seed.iso"
qemu_share="$(brew --prefix qemu)/share/qemu"
monitor=monitor.sock
serial=serial.sock

running() {
  [[ -f "$disk" ]] && lsof -t "$disk" >/dev/null 2>&1
}

offline() {
  if running; then
    echo "Shut down the guest before editing its disk." >&2
    exit 1
  fi
  # A daemonized QEMU may leave its sockets after guest poweroff.
  for socket in "$monitor" "$serial"; do
    if [[ -S "$socket" ]]; then rm -- "$socket"; fi
  done
}

case "${1:-}" in
  init)
    offline
    [[ -f "$image" && ! -e "$disk" ]]
    checksum="$(awk '$NF ~ /(^|[*])ubuntu-24[.]04-minimal-cloudimg-arm64[.]img$/ { print $1 }' minimal-SHA256SUMS)"
    [[ "$checksum" =~ ^[a-f0-9]{64}$ ]]
    printf '%s  %s\n' "$checksum" "$image" | shasum -a 256 -c
    qemu-img create -f qcow2 -F qcow2 -b "$image" "$disk"
    qemu-img resize "$disk" 6G
    ;;
  start)
    offline
    [[ -f "$disk" && -f "$seed" && -f "$qemu_share/edk2-aarch64-code.fd" ]]
    qemu-system-aarch64 -machine virt,accel=hvf -cpu host -smp 2 -m 2048 \
      -bios "$qemu_share/edk2-aarch64-code.fd" \
      -drive if=virtio,format=qcow2,file=guest.qcow2 \
      -drive if=virtio,format=raw,readonly=on,file=seed.iso \
      -netdev 'user,id=staging,restrict=on,guestfwd=tcp:10.0.2.100:4443-cmd:/usr/bin/nc 127.0.0.1 4443' \
      -device virtio-net-pci,netdev=staging \
      -display none -monitor "unix:$monitor,server=on,wait=off" \
      -chardev "socket,id=console,path=$serial,server=on,wait=off,logfile=serial.log,logappend=on" \
      -serial chardev:console -daemonize
    ;;
  status)
    if running; then
      if [[ ! -S "$monitor" ]]; then
        echo 'VM disk is in use and the monitor socket is unavailable.' >&2
        exit 1
      fi
      printf 'info status\n' | nc -w 2 -U "$monitor"
    else
      echo 'VM status: stopped'
    fi
    ;;
  console)
    exec nc -U "$serial"
    ;;
  shutdown)
    running
    printf 'system_powerdown\n' | nc -w 2 -U "$monitor"
    ;;
  snapshot|restore)
    offline
    [[ "${2:-}" =~ ^[a-zA-Z0-9_-]+$ ]]
    if [[ "$1" == snapshot ]]; then
      snapshots="$(qemu-img snapshot -l "$disk")"
      if awk -v tag="$2" '$2 == tag { found = 1 } END { exit !found }' <<< "$snapshots"; then
        echo "A snapshot with that name already exists." >&2
        exit 1
      fi
      qemu-img snapshot -c "$2" "$disk"
    else
      qemu-img snapshot -a "$2" "$disk"
    fi
    ;;
  *)
    echo "Usage: $0 {init|start|status|console|shutdown|snapshot NAME|restore NAME}" >&2
    exit 2
    ;;
esac
