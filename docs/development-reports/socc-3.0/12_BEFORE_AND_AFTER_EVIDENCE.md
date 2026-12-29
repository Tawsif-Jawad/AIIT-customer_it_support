# 12 — Before, Active-Fault, and After Recovery Evidence

**System:** SOCC 3.0 — Real Virtual Office & Fault Injection Environment  
**Machine-Readable Evidence Bundle:** [socc-3.0-acceptance-results.json](evidence/socc-3.0-acceptance-results.json)  
**Run Window:** `2026-11-30T03:29:57.243Z` → `2026-11-30T03:33:12.054Z`

---

## 1. Host macOS Isolation Proof (Before vs After Full Fault Suite)

| Metric | Before Suite (`hostBefore`) | After Suite (`hostAfter`) | Verdict |
|---|---|---|---|
| `scutil --dns` SHA-256 | `ae8211e21e9589370a1603ca6f24b2aa6738fd9d6e1526dde4a6a4a0b9f83be9` | `ae8211e21e9589370a1603ca6f24b2aa6738fd9d6e1526dde4a6a4a0b9f83be9` | **100% UNCHANGED** |
| Default IPv4 Route (`netstat -rn -f inet`) | `default 192.168.69.1 UGScg en0` | `default 192.168.69.1 UGScg en0` | **100% UNCHANGED** |

---

## 2. Measured Baseline → Active Fault → Recovered Telemetry Across All 21 Scenarios

| Fault ID & Scenario | Target | Healthy Baseline Observation | Active Fault External Observation (Plus Unaffected Control) | Post-Rollback Recovery Observation | Attribution & Elapsed |
|---|---|---|---|---|---|
| `FAULT-MAIL-INCOMING-001` Incoming Email Failure | `employee-001` (`workstation-001`) | `smtp: true`, `imap: true`, `imapAuth: true`; `mail-sync` retrieved `<phasef-baseline-1796009402695@office.test>` (`1,304 ms`) | Server stored `<phasef-during-fault-1796009408801@office.test>` (`storedCount: 42`, `messageMatched: true`), client `mail-sync` failed `CONNECTION_REFUSED` (`1.66 ms`); peer `employee-005` `imap: true`, `imapAuth: true` | `mail-sync` retrieved queued + fresh `<phasef-post-recovery-1796009418497@office.test>` (`46` msgs); ticket `REQ-2026-1001` `CLOSED` | `AIIT_APPROVAL_ASSISTED_REPAIR` (`8,623 ms`) |
| `FAULT-MAIL-OUTGOING-002` Outgoing Email Failure | `employee-001` | `smtp: true`, `imap: true`, `smtpAuth: true` | `smtp: false`, `imap: true`, `imapAuth: true`; peer `employee-005` `smtp: true` | `smtp: true`, `smtpAuth: true`, `imap: true` | `SOCC_OPERATOR_RECOVERY` (`2,362 ms`) |
| `FAULT-MAIL-SERVER-003` Mail Server Unavailable | `office-mail` | `employee-003` `smtp: true`, `imap: true` | `employee-003` & `employee-005` both `smtp: false`, `imap: false` while `dnsResolvedMail: true`; AIIT `REQ-2026-1002` escalated `IT -> ESCALATED_TO_CTO` | `smtp: true`, `imap: true`, `smtpAuth: true`, `imapAuth: true` | `SOCC_OPERATOR_RECOVERY` (`1,634 ms`) |
| `FAULT-MAIL-AUTH-004` Mail Auth Failure | `employee-001` | `smtp: true`, `imap: true`, `smtpAuth: true`, `imapAuth: true` | `smtp: true`, `imap: true`, `smtpAuth: false`, `imapAuth: false`; peer `employee-005` `imapAuth: true`; AIIT `REQ-2026-1003` -> `ASSIGNED_TO_IT` | `smtpAuth: true`, `imapAuth: true` | `SOCC_OPERATOR_RECOVERY` (`1,940 ms`) |
| `FAULT-MAIL-CLIENT-CFG-005` Bad Client Port (`2993`) | `employee-001` | `mail-sync` `ok: true` (`mail.office.test:1993`, `48` msgs) | `mail-sync` `ok: false` (`CONNECTION_REFUSED` on `mail.office.test:2993`); server control `employee-003` `imap: true`; AIIT `REQ-2026-1004` -> `ASSIGNED_TO_IT` | `mail-sync` `ok: true` (`mail.office.test:1993`) | `SOCC_OPERATOR_RECOVERY` (`3,174 ms`) |
| `FAULT-NET-DNS-DEV-001` Per-Device DNS Failure | `employee-001` | `dnsResolvedMail: true`, `ipReachable: true` | `dnsResolvedMail: false`, `ipReachable: true`; peer `employee-005` `dnsResolvedMail: true` | `dnsResolvedMail: true`, `httpReachable: true` | `SOCC_OPERATOR_RECOVERY` (`1,984 ms`) |
| `FAULT-NET-DNS-DEPT-002` SBU 1 DNS Failure | `sbu-1` | `employee-007` `dnsResolvedMail: true` | `employee-007` (`sbu-1`) `dnsResolvedMail: false`; `employee-005` (`sbu-3`) `dnsResolvedMail: true` | `employee-007` `dnsResolvedMail: true` | `SOCC_OPERATOR_RECOVERY` (`2,418 ms`) |
| `FAULT-NET-DISCONNECT-003` Device Network Disconnect | `employee-001` | `gatewayReachable: true`, `avgRttMs: 0.31 ms`, `packetLossPercent: 0` | `gatewayReachable: false`, `packetLossPercent: 100`, `dnsResolvedMail: false`; peer `employee-005` `gatewayReachable: true` (`0.08 ms`) | `gatewayReachable: true`, `packetLossPercent: 0`, `dnsResolvedMail: true` | `SOCC_OPERATOR_RECOVERY` (`8,412 ms`) |
| `FAULT-NET-LATENCY-004` High Network Latency (`180 ms`) | `employee-001` | `avgRttMs: 0.25 ms` | `avgRttMs: ~181 ms` (`> +180 ms` router `tc netem` shaping) | `avgRttMs: 0.23 ms` | `SOCC_OPERATOR_RECOVERY` (`7,153 ms`) |
| `FAULT-NET-PKTLOSS-005` Network Packet Loss (`60%`) | `employee-001` | `packetLossPercent: 0` (`avgRttMs: 0.27 ms`) | `packetLossPercent: 56%`; peer `employee-005` `packetLossPercent: 0%` | `packetLossPercent: 0%` (`avgRttMs: 0.35 ms`) | `SOCC_OPERATOR_RECOVERY` (`23,194 ms`) |
| `FAULT-NET-SVC-UNREACH-006` Intranet Service Blocked | `employee-001` | `httpReachable: true`, `dnsResolvedMail: true` | `httpReachable: false`, `dnsResolvedMail: true`, `mail.imap: true`; peer `employee-005` `httpReachable: true` | `httpReachable: true` | `SOCC_OPERATOR_RECOVERY` (`2,013 ms`) |
| `FAULT-NET-FW-RESTRICT-007` Firewall Restriction (SMB/AD) | `employee-001` | `files.ownAccess: "readable"`, `httpReachable: true` | `files.ownAccess: "unavailable"`, `httpReachable: true`, `mail.imap: true`; peer `employee-005` `files.ownAccess: "readable"` | `files.ownAccess: "readable"`, `otherAccess: "denied"` | `SOCC_OPERATOR_RECOVERY` (`2,695 ms`) |
| `FAULT-SVC-FILESERVER-001` File Server Unavailable | `office-files` | `files.ownAccess: "readable"`, `directory.available: true` | `files.ownAccess: "unavailable"` while `directory.available: true` (LDAP `:389` unaffected) | `files.ownAccess: "readable"`, `otherAccess: "denied"` | `SOCC_OPERATOR_RECOVERY` (`2,390 ms`) |
| `FAULT-SVC-SHARE-PERM-002` Shared Folder Permission Denied | `employee-001` | `files.ownAccess: "readable"`, `otherAccess: "denied"` | `files.ownAccess: "denied"` (`NT_STATUS_ACCESS_DENIED`); peer `employee-005` `ownAccess: "readable"` | `files.ownAccess: "readable"`, `otherAccess: "denied"` | `SOCC_OPERATOR_RECOVERY` (`3,090 ms`) |
| `FAULT-SVC-WEB-003` Intranet Web Server Down | `office-http` | `httpReachable: true`, `dnsResolvedMail: true` | `httpReachable: false`, `dnsResolvedMail: true`, `mail.imap: true` | `httpReachable: true` | `SOCC_OPERATOR_RECOVERY` (`7,318 ms`) |
| `FAULT-SVC-ACCT-LOCK-004` Synthetic AD Account Locked | `employee-003` | `locked: false`, `authenticated: true` | `locked: true`, `authenticated: false`, `identityVerified: true` | `locked: false`, `authenticated: true` | `SOCC_OPERATOR_RECOVERY` (`3,059 ms`) |
| `FAULT-ENDP-CPU-001` High Endpoint CPU (Bounded) | `employee-001` | `cpuBusyPercent: 0%` | `cpuBusyPercent: 100%` (guest 1-vCPU worker, host unaffected) | `cpuBusyPercent: 0%` | `SOCC_OPERATOR_RECOVERY` (`1,965 ms`) |
| `FAULT-ENDP-MEM-002` High Endpoint Memory (`32 MiB`) | `employee-001` | `memoryAvailableKiB: 386,580`, `memoryPinnedBytes: 0` | `memoryAvailableKiB: 353,596` (`dropKiB: 32,984`), `memoryPinnedBytes: 33,554,432` | `memoryAvailableKiB: 384,192`, `memoryPinnedBytes: 0` | `SOCC_OPERATOR_RECOVERY` (`1,512 ms`) |
| `FAULT-ENDP-APP-003` Companion App Unavailable | `employee-001` | `companionAppRunning: true` | `companionAppRunning: false` | `companionAppRunning: true` | `SOCC_OPERATOR_RECOVERY` (`1,843 ms`) |
| `FAULT-ENDP-DISK-004` Disposable `2 MiB tmpfs` Full | `employee-001` | `testDiskFreeBytes: 2,097,152` | `testDiskFreeBytes: 0` (`100%` full on `/run/workstation-disk-test`) | `testDiskFreeBytes: 2,097,152` | `SOCC_OPERATOR_RECOVERY` (`1,546 ms`) |
| `FAULT-WIN-OUTLOOK-001` Windows Desktop Outlook | `windows-workstation-01` | Unprovisioned (`arm64` 8 GiB host, no Windows license) | Transitioned honestly to `UNSUPPORTED` (`HTTP 422`); zero Linux substitution | N/A (`UNSUPPORTED`) | `24 ms` |

---

## 3. Resilience, Security & Edge-Case Evidence Summary

- **Unreachable Adapter Safety (`G.0`)**: Fault transitioned `DRAFT -> FAILED` (`HTTP 409`), **never** `ACTIVE`.
- **Unauthorized Injection Rejection (`G.1`)**: Anonymous (`403`), AIIT Integration Bearer Token (`403`), and Employee `/workstation` Plane (`403`) all rejected.
- **Idempotency & Conflict Detection (`G.2`)**: Duplicate `idempotencyKey` returned `200` (`idempotentReplay: true`, `9e028a01-db95-4098-99fb-cbc8bd45bffb`); conflicting `FAULT-NET-DISCONNECT-003` on `employee-001` rejected (`409`).
- **Multi-Device Isolation & Emergency Restore (`G.2`)**: Simultaneous `employee-001` (`FAULT-MAIL-INCOMING-001`) + `employee-003` (`FAULT-NET-LATENCY-004`) left `employee-005` healthy (`imap: true`, `smtp: true`), and `POST /api/v3/emergency-restore` restored both (`unresolvedFailures: []`).
- **Automatic TTL Expiry (`G.3`)**: `6f309203-e257-401e-aa42-0d4a542616df` (`15s` TTL) auto-rolled back to `EXPIRED` (`AUTOMATIC_TTL_EXPIRY`) with verified `dnsResolvedMail: true`.
- **Bridge `SIGHUP` Reload & PostgreSQL Interruption (`G.4`)**: Bridge reloaded cleanly (`bd262361c5fa8f20 -> f77d8e94eb943436`, `state: "connected"`); stopping PostgreSQL caused `/api/ready` non-200 (`dbDownObserved: true`) and restarting PostgreSQL restored `/api/auth/me` (`200`) without losing active fault tracking.
- **SOCC & AIIT Worker Restart During Active Fault (`G.5`)**: `6aa73aff-f847-449c-af24-0043098a9c00` survived full daemon restart as `ACTIVE` via `reconcileOnStartup()` and rolled back cleanly to `RESOLVED`.
