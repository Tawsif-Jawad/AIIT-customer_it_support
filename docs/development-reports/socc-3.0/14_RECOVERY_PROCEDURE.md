# 14 — Recovery and Rollback Procedure

**System:** SOCC 3.0 — Real Virtual Office & Fault Injection Environment

---

## 1. Five Recovery Mechanisms & Attribution Semantics

SOCC 3.0 distinguishes every recovery path in `v3-recovery-journal.jsonl` and `/api/v3/overview` (`recoveryAttribution`):

| Recovery Mechanism | Trigger | Attribution Tag | Verification Gate |
|---|---|---|---|
| **AIIT Approval-Assisted Scoped Repair** | `IT_ADMIN` clicks `#btn-approve-live` in AIIT → mints 45s HMAC grant → bridge dispatches scoped `restore-emp-imap` / `restore-emp-smtp` / `unlock-live-account` / `restore-live-share` | `AIIT_APPROVAL_ASSISTED_REPAIR` | Requires post-repair mail delivery + IMAPS/LDAP/SMB readback before transitioning to `RESOLVED` |
| **Per-Fault Operator Rollback** | SOCC operator clicks **Rollback & Verify Recovery** on a specific active fault (`POST /api/v3/faults/rollback`) | `SOCC_OPERATOR_RECOVERY` | Deletes specific `table inet socc_v3_<id>`, `tc qdisc`, AD lock, or endpoint worker, then runs `verifyHealthyAfterRollback` |
| **Automatic TTL Expiry** | Fault `durationSeconds` elapses (`15s`–`600s` max); enforced both by `fault-engine.mjs` background timer and guest-side watchdog (`v3_guest.py` / `workstation.py`) | `AUTOMATIC_TTL_EXPIRY` | Auto-removes rule/process and transitions fault to `EXPIRED` after external probe verification |
| **One-Click / CLI Emergency Restore** | SOCC operator clicks **Emergency Restore All** in UI or runs `sh scripts/socc-v3-ctl.sh emergency-recover` | `EMERGENCY_OPERATOR_RESTORE` | Flushes all `socc_v3_*` nftables tables, clears all `tc netem` qdiscs, unlocks all synthetic AD & mail accounts, kills bounded endpoint workers, clears `2 MiB` test tmpfs, restarts companion app, and verifies connectivity |
| **Crash / Restart Reconciliation** | SOCC `server.mjs` restarts while faults are `INJECTING`, `ACTIVE`, or `RECOVERING` | `STARTUP_RECONCILIATION_ROLLBACK` *(if expired/orphaned)* | `reconcileOnStartup()` inspects live guest router & workstation active fault tables; keeps still-live unexpired faults `ACTIVE` and rolls back orphaned/expired entries |

---

## 2. Out-of-Band Recovery Guarantee

Even if an operator injects `FAULT-NET-DISCONNECT-003` (dropping 100% of `employee-001`'s IP packets at `socc-gw`) or `FAULT-MAIL-SERVER-003` (blocking the shared mail subnet):
1. `runner.mjs` communicates with `office-infra-vm` and `employee-001-vm` over **Virtio `/dev/hvc0` host serial pipes**, completely independent of guest IP routing and `nftables`.
2. SOCC (`127.0.0.1:17651`) and AIIT (`127.0.0.1:13651`) communicate over macOS loopback, completely independent of the `10.220.0.0/16` virtual office network.

---

## 3. Emergency Recovery Commands

### Standard One-Command Emergency Recovery (Non-Destructive to Data)
```sh
sh /Users/tawsifjawad/Documents/Work/synthetic-office-control-center/scripts/socc-v3-ctl.sh emergency-recover
```

### Full Daemon Stop & Clean Restart
```sh
sh /Users/tawsifjawad/Documents/Work/synthetic-office-control-center/scripts/socc-v3-ctl.sh stop
sh /Users/tawsifjawad/Documents/Work/synthetic-office-control-center/scripts/socc-v3-ctl.sh start
```

### Independent VM Runner Recovery Following macOS Host Sleep / Wake (No Full Office Restart Required)
When a macOS host enters sleep, Apple `Virtualization.framework` may send `SIGTERM` to `boot` VM processes (`logged in data/v3-runtime/vm-lab/guest-console-*.log`), causing SOCC to report `Office Infra VM: OFFLINE` upon wake while SOCC (`:17651`), PostgreSQL (`:55772`), AIIT (`:13651`), and the bridge remain continuously online. Recover only the detached VM runner without restarting AIIT, PostgreSQL, or SOCC:
```sh
SOCC_LAB_DIR=/Users/tawsifjawad/Documents/Work/synthetic-office-control-center/data/v3-runtime/vm-lab \
SOCC_LAB_PORT=17650 \
sh /Users/tawsifjawad/Documents/Work/synthetic-office-control-center/live-lab/ctl.sh stop

SOCC_LAB_DIR=/Users/tawsifjawad/Documents/Work/synthetic-office-control-center/data/v3-runtime/vm-lab \
SOCC_LAB_PORT=17650 SOCC_ENABLE_EMPLOYEE_VM=1 \
sh /Users/tawsifjawad/Documents/Work/synthetic-office-control-center/live-lab/ctl.sh start
```
*(Wait ~10–15 seconds for Samba AD DC and TLS Mail inside `office-infra-vm` plus DHCP/credential provisioning on `employee-001-vm` to reach measured readiness, then verify via `sh scripts/socc-v3-ctl.sh status`.)*

### Last-Resort Archive & Fresh Provisioning (Destructive Reset — Confirmation Required)
```sh
sh /Users/tawsifjawad/Documents/Work/synthetic-office-control-center/scripts/socc-v3-ctl.sh reset --confirm-destructive-reset
```
