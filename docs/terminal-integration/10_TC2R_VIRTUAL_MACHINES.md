# TC-2R virtual machines

## Host and allocation

The development host is an Apple M3 Mac (`Mac15,3`, arm64) with 8 GiB physical memory. The data volume had 8.4 GiB available at discovery. QEMU 11.1.3 supports HVF and TCG on this host. A disposable ARM64 machine initialized and reported running with HVF, and serial logged EDK II startup. Run one guest at a time on this host.

| Guest | Architecture and firmware | Allocation | Official media |
|---|---|---|---|
| Ubuntu 24.04 LTS Minimal | ARM64, HVF, EDK II | 2 vCPU, 2 GiB RAM, sparse 6 GiB overlay | 209,649,664 bytes, plus 32,709,132 bytes for the pinned Linux ARM64 Node archive |
| Windows 11 | ARM64 with UEFI Secure Boot and TPM 2.0 | Plan for 2 vCPU, 4 GiB RAM and at least a 64 GB virtual disk | Microsoft ARM64 multi-edition ISO. Exact ISO size must be recorded for the selected release/language before transfer |

The Windows path is gated on sufficient physical storage, legitimate media and licensing, a verified Secure Boot firmware setup, and a TPM 2.0 backend. The installed QEMU advertises an emulator backend and no `swtpm` executable was found. Provide an already compliant isolated Windows 11 ARM64 VM or specify an external volume and separately authorize any additional virtualization components. Allow enough available storage for the ISO, sparse guest growth and snapshots. The Windows installer should run through its ordinary setup and activation procedure, then hand off a separate standard test account. [Microsoft ARM64 media and verification](https://www.microsoft.com/en-us/software-download/windows11arm64) · [Windows minimum requirements](https://www.microsoft.com/en-us/windows/windows-11-specifications)

The official Ubuntu release publishes a SHA-256 manifest and detached signature. This installation verifies the disk image against the manifest fetched from Canonical over HTTPS. No detached-signature verification was performed on the Mac. The Node ARM64 archive is checked against the official SHA-256 manifest. [Canonical Ubuntu Minimal images](https://cloud-images.ubuntu.com/minimal/releases/noble/release/) · [Node 26.8.1 manifest](https://nodejs.org/dist/v26.8.1/SHASUMS256.txt)

## Storage and lifecycle

The default runtime location is `~/Library/Application Support/AIIT/TC2R/ubuntu`. Override with an absolute `AIIT_TC2R_UBUNTU_DIR` if an external volume is used. The directory contains the official base image and checksum, `guest.qcow2`, a read-only cloud-init `seed.iso`, Unix sockets, serial log and local TLS material. Console credentials and the relay private key remain in this private directory. Remove these artifacts only after shutting down and revoking the disposable agents. Never remove the host AIIT database or the accepted SOCC workspace.

Run from the worktree:

```sh
scripts/terminal-integration/tc2r-ubuntu.sh init
scripts/terminal-integration/tc2r-ubuntu.sh start
scripts/terminal-integration/tc2r-ubuntu.sh status
scripts/terminal-integration/tc2r-ubuntu.sh console
scripts/terminal-integration/tc2r-ubuntu.sh shutdown
scripts/terminal-integration/tc2r-ubuntu.sh snapshot baseline
scripts/terminal-integration/tc2r-ubuntu.sh restore baseline
```

Initialize only once per guest overlay. For a clean baseline, wait for first boot and cloud-init to finish, then power down and snapshot before enrollment. After restoring a baseline, revoke any agent identity associated with the discarded state and enroll again. Snapshot operations require the guest to be shut down. To clean up, revoke the device, stop the relay and guest, confirm the monitor is no longer active, and archive or remove only that fixture directory.

## Isolation and staging

The existing disposable PostgreSQL API remains on host loopback port 44000 and the portal on port 43000. The QEMU NIC uses restricted user networking and one explicit guest destination, `10.0.2.100:4443`. Its per-connection relay targets `127.0.0.1:4443` on the Mac. No bridge or inbound host-port forwarding is configured. Guest console and monitor use local UNIX sockets. The TLS relay serves only the agent route namespace and enrollment endpoint, and the upstream application continues to authenticate agent requests. Host-side tests returned 404 for the portal path and 401 for an unauthenticated claim over verified TLS. [QEMU user-mode network options](https://www.qemu.org/docs/master/system/invocation.html)

Run the relay with a fresh fixture certificate whose IP SAN is `10.0.2.100`. Keep the key on the Mac and transfer only the certificate into the guest.

```sh
vm="$HOME/Library/Application Support/AIIT/TC2R/ubuntu"
node scripts/terminal-integration/tc2r-staging-relay.mjs "$vm/relay.crt" "$vm/relay.key"
```

For a fresh run, prepare the worktree's locked Node dependencies and create the private VM directory. Stage the exact artifacts as follows:

```sh
umask 077
vm="$HOME/Library/Application Support/AIIT/TC2R/ubuntu"
mkdir -p "$vm"
ubuntu=https://cloud-images.ubuntu.com/minimal/releases/noble/release
curl -fL "$ubuntu/SHA256SUMS" -o "$vm/minimal-SHA256SUMS"
curl -fL "$ubuntu/ubuntu-24.04-minimal-cloudimg-arm64.img" \
  -o "$vm/ubuntu-24.04-minimal-cloudimg-arm64.img"
node_release=https://nodejs.org/dist/v26.8.1
curl -fL "$node_release/SHASUMS256.txt" -o "$vm/node-shasums.txt"
curl -fL "$node_release/node-v26.8.1-linux-arm64.tar.xz" \
  -o "$vm/node-v26.8.1-linux-arm64.tar.xz"
ports=https://ports.ubuntu.com/ubuntu-ports/pool/main
curl -fL "$ports/g/gcc-14/libatomic1_14.2.0-4ubuntu2~24.04.1_arm64.deb" \
  -o "$vm/libatomic1.deb"
curl -fL "$ports/i/iputils/iputils-ping_20240117-1ubuntu0.1_arm64.deb" \
  -o "$vm/ping.deb"
openssl req -new -newkey rsa:2048 -x509 -nodes -days 7 \
  -subj '/CN=AIIT TC2R disposable relay' -addext 'subjectAltName=IP:10.0.2.100' \
  -keyout "$vm/relay.key" -out "$vm/relay.crt"
```

The seed helper verifies the package hashes observed in the Ubuntu index and the Node archive hash before writing the ISO. The VM helper verifies the cloud image at initialization. The relay certificate expires after seven days and the guest needs the replacement certificate when it is renewed.

```sh
scripts/terminal-integration/tc2r-ubuntu-seed.sh
```

The NoCloud seed uses `cidata` and carries `meta-data`, `user-data`, the checked ARM64 Node tarball, the matching AIIT source with its three runtime OIDC packages, and the relay certificate. Cloud-init creates the standard account `aiittest` and copies the payload into `/opt/aiit-tc2r`. Use the console password file from the private VM directory. The guest does not need package-download egress to start the bundled agent. On the guest, set a private temporary root for repair fixtures before enrollment:

```sh
umask 077
mkdir -p "$HOME/aiit-tc2r-tmp/aiit-agent-cache"
printf 'test fixture\n' > "$HOME/aiit-tc2r-tmp/aiit-agent-cache/disposable.txt"
read -rs -p 'Enrollment token: ' AIIT_ENROLLMENT_TOKEN
printf '\n'
env AIIT_API_URL=https://10.0.2.100:4443 AIIT_ALLOW_NON_LOOPBACK_AGENT=true \
  AIIT_AGENT_CA_FILE=/opt/aiit-tc2r/relay.crt AIIT_AGENT_HOSTNAME=tc2r-ubuntu24 \
  AIIT_AGENT_STATE="$HOME/agent.json" AIIT_ENROLLMENT_TOKEN="$AIIT_ENROLLMENT_TOKEN" \
  TMPDIR="$HOME/aiit-tc2r-tmp" /opt/aiit-tc2r/node-v26.8.1-linux-arm64/bin/node \
  /opt/aiit-tc2r/aiit/apps/worker/src/agent-cli.ts
unset AIIT_ENROLLMENT_TOKEN
```

Generate the one-time token in the host portal as the fixture IT admin for Linux and alias `tc2r-ubuntu24`. For subsequent restarts omit the token and keep the state file, then verify the heartbeat and the same enrolled identity. Use the [TC-2 acceptance sequence](08_TC2_NATIVE_VALIDATION.md) for read-only commands, the disposable repair, timeout, revocation, audit and role checks. Never expose the test API to the office network.

For a future SOCC milestone, use a clean pre-enrollment snapshot as the starting point, then issue new identities against a separately authorized fixture. This plan leaves SOCC and its bridge untouched.

## Acceptance results

The Linux guest booted Ubuntu 24.04.5 LTS with systemd and ran Node 26.8.1. Two provisioning issues surfaced. ISO9660 did not preserve the multi-dot archive filename; the seed now uses short archive names and extracts the application from a tarball. Ubuntu Minimal lacked `libatomic1` and `iputils-ping`. The seed verifies and installs both from the Ubuntu ARM64 packages inside the guest. [Ubuntu libatomic1](https://packages.ubuntu.com/noble-updates/arm64/libatomic1) · [Ubuntu iputils-ping](https://packages.ubuntu.com/noble-updates/arm64/iputils-ping)

The Linux agent enrolled as an unprivileged user with mode 0600 on its state file. Twelve approved diagnostics returned exit 0. A listening loopback fixture returned `TCP_CONNECTED`, a refused connection returned exit 1 and `TCP_UNREACHABLE`, and an unapproved destination returned HTTP 400 before dispatch. The hostname came from the guest and its enrolled alias. The uptime adapter supplied load averages, and `free` supplied memory statistics. External DNS and per-core CPU measurements remain outside this evidence.

A native standalone repair request initially returned HTTP 500 in PostgreSQL because its SBU had no usable ticket and the terminal execution transaction had loaded neither the service catalogue nor the ticket counter. The corrected transaction loads both and refuses sequence exhaustion. The focused regression covers automatic ticket creation and approval binding in an SBU without an existing ticket. In the live Ubuntu rerun, the fixture file remained present before approval and was removed afterward. The job reported verified success and its maintenance ticket awaited requester confirmation.

The Linux executor terminated a native loopback ping with SIGKILL on both timeout and cancellation. This covers the guest process-group path with a single process. A native descendant fixture remains outstanding. A stopped agent became offline and new execution returned HTTP 409 with `DEVICE_OFFLINE`. Restart reestablished the same device identity. Revocation denied subsequent execution with HTTP 403. The host staged both macOS and Linux agents. Concurrent submissions needed a same-idempotency-key retry after a PostgreSQL contention response, then both jobs returned independently attributable output. Windows and a three-OS run remain blocked.

Evidence includes the [sanitized Ubuntu run](evidence/tc2r-ubuntu-results.jsonl) and [native dashboard capture](evidence/tc2r-ubuntu-terminal.png). PostgreSQL test coverage also exercised claim, approval and restart behavior. Native service status passed for `systemd-resolved`. Privileged service recovery remains pending TC-4.

| Gate | Verdict | Basis |
|---|---|---|
| Virtual infrastructure | PARTIAL | Ubuntu boot, relay and snapshots exercised. Windows prerequisites open |
| Windows agent | NOT VERIFIED | No compliant guest |
| Windows native execution | BLOCKED | Storage, firmware and TPM 2.0 backend |
| Linux agent | PASS | Enrolled, heartbeated, restarted with same identity and revoked |
| Linux native execution | PARTIAL | Twelve diagnostics, TCP faults and approval-gated cleanup verified. Descendant fixture and privileged recovery remain |
| Cross-platform command registry | PARTIAL | Ubuntu and macOS evidence. Windows contracts only |
| Device security | PARTIAL | Linux state mode, invalid parameters, offline and revocation verified. Windows ACL and process tree open |
| Multi-device execution | PARTIAL | Ubuntu and macOS succeeded after a contention retry. Windows and three-device isolation open |
| TC-2 completion | PARTIAL | Linux acceptance advanced. Windows remains blocked |
| TC-3 entry readiness | BLOCKED | Complete Windows and remaining native evidence first |

The Ubuntu guest was shut down for handoff. Snapshot restoration was exercised and the restored guest booted with Node installed and no enrolled credential file. The final `ready` snapshot records that pre-enrollment state. Use `restore ready` for the next unattended boot and enroll with a new one-time token.

| Regression gate | Result |
|---|---:|
| Build, typecheck, lint | Passed |
| Serial Node suite | 331 passed |
| Terminal suite | 12 passed |
| Dedicated security suite | 55 passed |
| Serial PostgreSQL suite | 59 passed |
| Playwright browser suite | 33 passed, 7 skipped |
| Native Ubuntu dashboard walkthrough | Passed |
