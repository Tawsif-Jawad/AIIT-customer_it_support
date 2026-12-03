# 16 — Updated Project Roadmap (Target: December 10, 2026)

**System:** AIIT Support System & SOCC 3.0 Real Virtual Office  
**Updated:** 2026-11-29  
**Current Engineering Gate:** SOCC 3.0 Hybrid Virtual Office & Real Fault Injection Acceptance Passed  
**Production Readiness Verdict:** **`NO-GO`** *(Controlled virtual office & synthetic environment only)*

---

## 1. Completed Milestones Preserved

- **Days 1–9 (AIIT Core Platform)**: RBAC, SBU isolation, append-only PostgreSQL audit/event triggers, SLA escalation, CTO executive review, bilingual (English / বাংলা) portal, and Playwright E2E verification — **COMPLETED & PRESERVED**.
- **SOCC 2.0 Milestones 1–8C**: Loopback SOCC–AIIT bridge, blinded diagnostic probes, HMAC-scoped live repair grants, clean manual-testing mode, and native Apple `Virtualization.framework` guest harness — **COMPLETED & PRESERVED** (`aiit-socc-milestone-8c` untouched).
- **SOCC 3.0 (2026-11-29)**:
  - Hybrid Dual-VM Virtual Office (`office-infra-vm` + dedicated `employee-001-vm` `workstation-001` over isolated L2 socketpair) + portable non-privileged `docker-compose.office.yml` blueprint.
  - Real `nftables` router/firewall, `tc netem` latency/packet-loss, `dnsmasq` DHCP/DNS, Samba AD DC (`directory.office.test`), SMB shares (`files.office.test`), and TLS SMTPS/IMAPS mail (`mail.office.test`).
  - Durable 21-fault injection & independent verification engine (`DRAFT → VALIDATED → INJECTING → ACTIVE → RECOVERING → RESOLVED`, plus `FAILED`, `EXPIRED`, `ROLLBACK_FAILED`, `UNSUPPORTED`).
  - End-to-end real incoming email outage, Employee 01 Ask AIIT submission, blinded diagnosis, IT Admin approval, scoped router recovery, inbox retrieval verification, and ticket closure.

- **SOCC 3.0 Synthetic Office Integration Milestone Closure (2026-12-01 — `PASS`; Native Terminal Integration `PARTIAL`)**:
  - Controlled Employee 01 synthetic mailbox maintenance (`100 → 0` `@office.test` messages audited & cleared; peer mailboxes & PostgreSQL records preserved) and single dependency-ordered synthetic office restart verified against pre-restart baseline.
  - Full email journey (`REQ-2026-1014` `CLOSED`, `AIIT_APPROVAL_ASSISTED_REPAIR`, `3/3` `SENT` email notifications), embedded AIIT workstation (`12/12`), My Files Samba integration (`6/6`), accessibility/Bangla/responsive (`6/6`), desktop visual (`5/5`), 21-fault wizard mapping (`21/21`), and standalone/vendored SOCC unit suites (`50/50` + `50/50`) passed.
  - **SOCC 3.0 has entered stabilization and maintenance mode.** Further work focuses strictly on confirmed defects and remaining AIIT integration requirements (Milestone 9B native terminal enrollment dependencies and loopback API rate-limiting investigation). See [SOCC_3.0_HANDOVER_REPORT.md](../socc-3.0-milestone-closure/SOCC_3.0_HANDOVER_REPORT.md).

---

## 2. Remaining Schedule to December 10, 2026 Completion Target

| Window | Milestone / Workstream | Deliverable & Exit Criteria | Gate Impact |
|---|---|---|---|
| **Nov 30 – Dec 2, 2026** | **M9 — Multi-Host Container & Windows ARM Lab Expansion** | Provision secondary `>= 24 GiB` RAM staging host with OrbStack/Docker Engine (`docker-compose.office.yml` live run) and licensed Windows 11 ARM VM + Thunderbird/Outlook desktop verification. | Clears `UNSUPPORTED` Windows desktop boundary without faking results. |
| **Dec 3 – Dec 5, 2026** | **M10 — Expanded Approval-Gated Runbook Coverage** | Add IT-approved scoped runbooks in AIIT for `FAULT-MAIL-CLIENT-CFG-005` (guided/automated client port reset) and `FAULT-NET-SVC-UNREACH-006`, keeping zero raw shell access. | Increases safe approval-assisted resolution coverage. |
| **Dec 6 – Dec 8, 2026** | **M11 — Non-Corporate Staging Rehearsal & DR Drill** | Execute Day 10 PostgreSQL backup/PITR drill, notification dead-letter recovery, TLS ingress proxy verification, and 24-hour soak test under concurrent multi-employee load. | Prerequisite evidence for staging sign-off. |
| **Dec 9 – Dec 10, 2026** | **M12 — Final Stakeholder Acceptance & Handover Package** | Independent security review, integrated `main` regression sign-off, operator runbook handover, and formal Go/No-Go executive review. | Project completion target (**Dec 10, 2026**). |

> **Governance Note:** Until M11 staging rehearsal, external enterprise IdP integration, and production change-control sign-off are completed, **Production Readiness remains `NO-GO`**. Paused interactive terminal features remain frozen unless explicitly re-authorized.
