# Architectural Dependencies for Claude's Milestone 9B Native Terminal Integration

**Date:** 2026-12-01  
**Current Milestone Verdict:** **PARTIAL** *(Server-side registry, SBU/duplicate-hostname fencing, signed envelopes, and PostgreSQL replay/audit verified; native guest enrollment and target cleanup execution gated on the dependencies below)*  
**Reference Report:** [docs/development-reports/native-enrollment-9b/REPORT.md](../native-enrollment-9b/REPORT.md)

---

## 1. Current Verified Baseline (`PASS` Scope)

On AIIT `codex/aiit-native-enrollment-readiness` (`d5161d8` / implementation `581d251`):
- **Device Enrollment & Token Scoping**: `POST /api/terminal/devices/enrollment-tokens` enforces that the assigned employee (`FIC-001`) is active in the target SBU (`office-sbu-0` / `OFFICE-ALDER`), any linked asset belongs to that SBU, and duplicate live hostnames (`workstation-001`, case-insensitive) are rejected at both issuance and redemption.
- **Cryptographic Execution Engine**: Per-device credential issuance, job verification keys, signed command envelopes, replay nonce persistence, expired/tampered envelope denial, and serializable PostgreSQL transactions pass all unit, PostgreSQL, and security suites (`7/7` in `tests/terminal-execution.test.ts`).
- **Isolated Virtio/Network Boundary**: `employee-001-vm` (`workstation-001`, `10.220.17.2/24`) has zero host NAT/bridged NICs; its only interfaces are `lo` and the L2 Virtio-Net socketpair (`eth0 -> socc-gw gw-vm01`) plus the fixed-operation `/dev/hvc0` virtio-console protocol.

---

## 2. Remaining Architectural Dependencies for Full Native Terminal Acceptance

To transition native terminal integration from **PARTIAL** to **PASS** on `employee-001-vm` (`workstation-001`) without weakening SOCC 3.0's isolation guarantees, the following dependencies must be resolved in order:

### Dependency 1: Reproducible Alpine AArch64 Guest Bundle (`Node.js` + Unprivileged AIIT Agent)
- **Current Gap**: `vm-lab/initramfs.gz` (`SHA-256: 0a52b8895f39bf896635bfa1f93303f39e5f7ae57c69d5281ae772e55833f3f0`, `79.4 MiB`) contains Alpine 3.23 Python 3.12 (`workstation.py`) and network/SMB/TLS utilities, but **no Node.js runtime** and **no AIIT device agent entrypoint**.
- **Requirement**:
  - Package a compatible musl `arm64` Node.js runtime (or standalone compiled agent artifact) and the existing AIIT terminal agent into a dedicated, reproducible guest overlay or read-only Virtio block artifact.
  - Run the AIIT agent under a dedicated unprivileged Linux user/group inside `employee-001-vm` (separate from root `workstation.py` control operations), storing redeemed device credentials with `0600` owner-only permissions.
  - Record and submit the new `initramfs.gz` (or immutable agent volume) SHA-256 digest for owner review prior to replacing the pinned boot image.
  - **Memory Budget Constraint**: `employee-001-vm` runs with `768 MiB` RAM on an `8 GiB` host; Node's V8 heap should be bounded (`--max-old-space-size=128`) so guest memory pressure faults (`FAULT-ENDP-MEM-002`) remain safe.

### Dependency 2: Scoped Guest-to-AIIT mTLS / HTTPS Transport Route
- **Current Gap**: AIIT listens on host loopback (`127.0.0.1:13651`), whereas `employee-001-vm` has no route to host loopback (`socc-gw` drops all traffic outside `10.220.0.0/16` and has no default route). Moreover, the AIIT terminal agent enforces HTTPS with strict server certificate verification for non-loopback endpoints.
- **Requirement**:
  - Provision a dedicated, point-to-point transport for **only** the terminal agent endpoints (`/api/terminal/devices/enroll`, heartbeat, job poll/result) — e.g., either a second restricted `VZVirtioConsole` / `vsock` TLS proxy on `runner.mjs` or a tightly scoped `nftables` rule to a dedicated internal proxy IP/port with a local CA certificate (`SAN` matching the exact terminal endpoint) — **without** exposing the general AIIT operator/staff API to the `10.220.0.0/16` office network and **without** adding a generic shell channel to `runner.mjs`.

### Dependency 3: Boot Identity & Enrollment Binding
- **Current Gap**: Host-side `shasum` checks verify the file on disk before `boot` starts, but do not cryptographically bind the running VM instance's boot nonce and image digest to the redeemed AIIT `ManagedDevice` enrollment record.
- **Requirement**:
  - Have the trusted host launcher (`runner.mjs` / `boot.swift`) measure `kernel` + `initramfs.gz` + boot nonce at VM launch and bind that attestation to the one-time enrollment token (`expectedHostname=workstation-001`, `platform=linux`, `sbuId=office-sbu-0`, `assignedUserId=FIC-001`, `ttlMinutes=10`) delivered via a reviewed provisioning verb.

### Dependency 4: Compatible Scoped Synthetic Cache Workload (For Milestone 9A/9B Cleanup Dry Run)
- **Current Gap**: `FAULT-ENDP-DISK-004` fills `/run/workstation-disk-test` (`2 MiB` tmpfs), whereas the Milestone 9A cleanup policy targets an approved synthetic cache directory with expired cache entries (`<= 1 MiB` eviction) and independent control-file preservation.
- **Requirement**:
  - Implement a reviewed synthetic cache consumer on an isolated, bounded tmpfs mount owned by the unprivileged workload, with host-signed/trusted age metadata, kernel `O_NOFOLLOW`/`openat2` symlink-race defenses, and cumulative dispatch caps (`3` dispatches, `30` files, `3 MiB`) before requesting owner activation of any autonomous cleanup pilot.

### Dependency 5: Compatibility Review of Alternate Terminal Branch (`codex/aiit-tc3r1`)
- **Current Gap**: Worktree `/Users/tawsifjawad/.codex/worktrees/aiit-tc1/Cutomer_IT_Support_System` (`9b44bb5` on `codex/aiit-tc3r1`) contains provider-driven troubleshooting runtime changes (`d183f58`) that touch API intake alongside terminal adapters.
- **Requirement**: Keep `codex/aiit-tc3r1` separate until a dedicated compatibility test verifies simultaneous durable post-commit diagnostics, scoped mail approvals, and terminal job verification without regressing deterministic intake safety.
