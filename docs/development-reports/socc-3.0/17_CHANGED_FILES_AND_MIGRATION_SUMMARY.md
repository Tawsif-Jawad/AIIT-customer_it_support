# 17 — Changed Files and Migration Summary

**System:** SOCC 3.0 — Real Virtual Office & Fault Injection Environment  
**Date:** 2026-11-29  
**Pre-Change Backup:** `/Users/tawsifjawad/Documents/Work/synthetic-office-control-center/data/backups/pre-socc-3.0-20261129T070252Z.tar.gz`

---

## 1. Backward Compatibility & Zero-Destruction Guarantees

- **Milestone 8 Evidence Preserved Untouched**:
  - `/Users/tawsifjawad/Documents/Work/aiit-socc-milestone-8c`
  - `/Users/tawsifjawad/Documents/Work/aiit-socc-milestone-8c-tested.tar.gz`
  - `/Users/tawsifjawad/Documents/Work/synthetic-office-control-center/docs/socc-2.0/milestone-8*`
- **Database Schema & State Migration**:
  - **AIIT Prisma/PostgreSQL**: Zero destructive schema migrations required. Clean manual office startup (`bridge/clean-aiit.mjs`) idempotently ensures `cat-socc-*` categories exist while preserving all 129 synthetic users, 180 assets, KB articles, and append-only audit triggers.
  - **SOCC `state.json`**: Additive `state.v3Faults` map + append-only `dataDir/v3-recovery-journal.jsonl` (`0600`). Classic SOCC 1.0 logical simulations (`state.faults`) and SOCC 2.0 Live Lab (`state.liveIncidents`) continue to pass `38/38` unit/integration tests unchanged.

---

## 2. Repository 1 — AIIT Support System (`Cutomer_IT_Support_System`)

### Modified Files
- [socc-enterprise.ts](file:///Users/tawsifjawad/Documents/Work/Cutomer_IT_Support_System/apps/api/src/socc-enterprise.ts) — Added `'live-emp-smtp'` and `'live-emp-imap'` enterprise repair kinds and `FIC-001` (`employee1@example.test` ↔ `employee-001`) scope validation.
- [socc-recovery.ts](file:///Users/tawsifjawad/Documents/Work/Cutomer_IT_Support_System/apps/api/src/socc-recovery.ts) — Added `restore-emp-smtp` / `restore-emp-imap` runbooks and `admissibleEnterpriseEmployees` (`employee-001`, `employee-003..008`).
- [app.ts](file:///Users/tawsifjawad/Documents/Work/Cutomer_IT_Support_System/apps/api/src/app.ts) — Admitted `FIC-001` (`employee-001`) into blinded enterprise recovery matching (`match` + `inspect`).
- [portal.js](file:///Users/tawsifjawad/Documents/Work/Cutomer_IT_Support_System/apps/web/public/portal.js) — Rendered `SOCC_LIVE_EMP_IMAP_*` / `SOCC_LIVE_EMP_SMTP_*` timeline labels and `#btn-approve-live` button for `IT_ADMIN`.
- [assistant.js](file:///Users/tawsifjawad/Documents/Work/Cutomer_IT_Support_System/apps/web/public/assistant.js) — Recognized `SOCC_LIVE_EMP_IMAP_RECONCILED` and `SOCC_LIVE_EMP_SMTP_RECONCILED` as verified repairs prompting employee confirmation (`Yes, it works now`).
- [ROADMAP.md](file:///Users/tawsifjawad/Documents/Work/Cutomer_IT_Support_System/docs/ROADMAP.md) — Appended SOCC 3.0 completion status and December 10, 2026 final milestones (`Production readiness: NO-GO` preserved).

### Added Files
- [docker-compose.office.yml](file:///Users/tawsifjawad/Documents/Work/Cutomer_IT_Support_System/infra/virtual-office/docker-compose.office.yml)
- [start-postfix-dovecot.sh](file:///Users/tawsifjawad/Documents/Work/Cutomer_IT_Support_System/infra/virtual-office/mail/start-postfix-dovecot.sh)
- [entrypoint.sh](file:///Users/tawsifjawad/Documents/Work/Cutomer_IT_Support_System/infra/virtual-office/router/entrypoint.sh) & [firewall.nft](file:///Users/tawsifjawad/Documents/Work/Cutomer_IT_Support_System/infra/virtual-office/router/firewall.nft)
- [aiit_pg_password.example](file:///Users/tawsifjawad/Documents/Work/Cutomer_IT_Support_System/infra/virtual-office/secrets/aiit_pg_password.example)
- `docs/development-reports/socc-3.0/01_*.md` through `17_*.md`, `README.md`, `screenshots/*.png`, and `evidence/socc-3.0-acceptance-results.json`.

---

## 3. Repository 2 — SOCC Control Center (`synthetic-office-control-center`)

### Added Files
- [adapters.mjs](file:///Users/tawsifjawad/Documents/Work/synthetic-office-control-center/v3/adapters.mjs) — Scoped `DockerServiceAdapter`, `NativeVirtualizationAdapter`, and `LinuxRouterAdapter`.
- [fault-catalog.mjs](file:///Users/tawsifjawad/Documents/Work/synthetic-office-control-center/v3/fault-catalog.mjs) — 21 fault definitions (Priorities 1–4 + Windows `UNSUPPORTED`) and 6 reusable scenarios.
- [fault-engine.mjs](file:///Users/tawsifjawad/Documents/Work/synthetic-office-control-center/v3/fault-engine.mjs) — Durable fault state machine, external verification gates, conflict detection, idempotency, TTL auto-rollback, and startup reconciliation.
- [fault-engine.test.mjs](file:///Users/tawsifjawad/Documents/Work/synthetic-office-control-center/v3/fault-engine.test.mjs) — Automated unit tests for V3 fault lifecycle, unverified rollback, idempotency, conflict checks, and Windows `UNSUPPORTED`.
- [workstation.py](file:///Users/tawsifjawad/Documents/Work/synthetic-office-control-center/live-lab/workstation.py) — Dedicated `employee-001-vm` Linux guest agent & real TLS mail/web client.
- [v3_guest.py](file:///Users/tawsifjawad/Documents/Work/synthetic-office-control-center/live-lab/v3_guest.py) — Virtual router `nftables`, `tc netem`, DHCP, AD, and mailbox witness controller inside `office-infra-vm`.
- [repack-v3-overlay.py](file:///Users/tawsifjawad/Documents/Work/synthetic-office-control-center/live-lab/repack-v3-overlay.py) — Offline deterministic CPIO initramfs overlay builder.
- [v3-office.js](file:///Users/tawsifjawad/Documents/Work/synthetic-office-control-center/public/v3-office.js), [workstation.html](file:///Users/tawsifjawad/Documents/Work/synthetic-office-control-center/public/workstation.html), [workstation.js](file:///Users/tawsifjawad/Documents/Work/synthetic-office-control-center/public/workstation.js) — Real Virtual Office UI & Employee 01 Workstation UI.
- [socc-v3-ctl.sh](file:///Users/tawsifjawad/Documents/Work/synthetic-office-control-center/scripts/socc-v3-ctl.sh) — Idempotent operational lifecycle CLI.
- [verify-socc-3.0-acceptance.mjs](file:///Users/tawsifjawad/Documents/Work/synthetic-office-control-center/scripts/verify-socc-3.0-acceptance.mjs) — Live Phase F + Phase G browser & infrastructure acceptance runner.
- [README.md](file:///Users/tawsifjawad/Documents/Work/synthetic-office-control-center/docs/socc-3.0/README.md) — Cross-repository documentation index.

### Modified Files
- [boot.swift](file:///Users/tawsifjawad/Documents/Work/synthetic-office-control-center/live-lab/boot.swift), [init](file:///Users/tawsifjawad/Documents/Work/synthetic-office-control-center/live-lab/init), [guest.py](file:///Users/tawsifjawad/Documents/Work/synthetic-office-control-center/live-lab/guest.py), [mail.py](file:///Users/tawsifjawad/Documents/Work/synthetic-office-control-center/live-lab/mail.py), [directory.py](file:///Users/tawsifjawad/Documents/Work/synthetic-office-control-center/live-lab/directory.py), [prepare.py](file:///Users/tawsifjawad/Documents/Work/synthetic-office-control-center/live-lab/prepare.py), [runner.mjs](file:///Users/tawsifjawad/Documents/Work/synthetic-office-control-center/live-lab/runner.mjs) — Dual-VM peer link, multi-host DNS, SAN TLS certs, `employee-001` provisioning, and `/v3/*` endpoints.
- [enterprise.mjs](file:///Users/tawsifjawad/Documents/Work/synthetic-office-control-center/live-lab/enterprise.mjs), [diagnosis.mjs](file:///Users/tawsifjawad/Documents/Work/synthetic-office-control-center/live-lab/diagnosis.mjs), [client.mjs](file:///Users/tawsifjawad/Documents/Work/synthetic-office-control-center/live-lab/client.mjs), [recovery.mjs](file:///Users/tawsifjawad/Documents/Work/synthetic-office-control-center/live-lab/recovery.mjs), [connected-preview.mjs](file:///Users/tawsifjawad/Documents/Work/synthetic-office-control-center/live-lab/connected-preview.mjs), [bridge.mjs](file:///Users/tawsifjawad/Documents/Work/synthetic-office-control-center/bridge/bridge.mjs) — V3 incident registration, `employee-001` mail transport, and blinded approval-assisted repair callback (`onV3Repaired`).
- [server.mjs](file:///Users/tawsifjawad/Documents/Work/synthetic-office-control-center/server.mjs), [index.html](file:///Users/tawsifjawad/Documents/Work/synthetic-office-control-center/public/index.html), [app.js](file:///Users/tawsifjawad/Documents/Work/synthetic-office-control-center/public/app.js), [i18n.js](file:///Users/tawsifjawad/Documents/Work/synthetic-office-control-center/public/i18n.js), [style.css](file:///Users/tawsifjawad/Documents/Work/synthetic-office-control-center/public/style.css) — `/api/v3/*` & `/workstation` routes and bilingual UI integration.
