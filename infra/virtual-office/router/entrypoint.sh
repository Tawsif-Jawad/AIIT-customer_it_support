#!/bin/sh
# Isolated Linux Virtual Router & nftables Firewall Entrypoint
set -eu
apk add --no-cache iproute2 iproute2-tc nftables >/dev/null 2>&1 || true
sysctl -w net.ipv4.ip_forward=1
ip route del default 2>/dev/null || true
nft -f /etc/socc-router/firewall.nft
exec sleep infinity
