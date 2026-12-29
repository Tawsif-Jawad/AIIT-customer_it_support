# 09 — Demonstration Guide, 10 — Known Limitations, and 11 — Final Integration Readiness Report

**Date:** 2026-12-01  
**Target Completion Date:** 2026-12-10  
**Manual System Testing Guide:** [10_MANUAL_EMPLOYEE_TESTING_GUIDE.md](../socc-3.0/10_MANUAL_EMPLOYEE_TESTING_GUIDE.md) & [socc/docs/socc-3.0/ui-simplification/MANUAL_TESTING_GUIDE.md](../../../socc/docs/socc-3.0/ui-simplification/MANUAL_TESTING_GUIDE.md)  
**Operational Startup, Shutdown, Backup & Recovery Runbook:** [09_INSTALLATION_AND_STARTUP_GUIDE.md](../socc-3.0/09_INSTALLATION_AND_STARTUP_GUIDE.md) & [14_RECOVERY_PROCEDURE.md](../socc-3.0/14_RECOVERY_PROCEDURE.md)

---

## 1. Reproducible End-to-End Demonstration Guide

### Demo A — Successful Approval-Assisted Recovery (Incoming Email Outage)
1. **Verify Healthy Office**: Confirm `sh scripts/socc-v3-ctl.sh status` shows SOCC (`:17651`), AIIT (`:13651`), Bridge (`connected`), both VMs (`READY`), Mail (`RUNNING`), Samba AD (`RUNNING`), and `Active V3 Faults: 0`.
2. **Baseline**: Open `http://127.0.0.1:17651/workstation#email` and verify Employee 01's inbox syncs cleanly.
3. **Inject Fault**: Sign in to `http://127.0.0.1:17651/` (`#home`) with the operator token (`data/v3-runtime/operator-token`) → **Create an IT problem** → **Employee 01** → **Cannot receive emails** → **Create problem**. Wait for verified **Problem is happening**.
4. **Experience Real Outage & Blinded Report**: On Employee 01's workstation, click **Refresh inbox** (shows plain-language failure while server queues colleague mail) → click **Get IT Support** → sign in via popup (`employee1@example.test` / `fictional-office-demo`) → review blinded prefilled symptom → click **Send**.
5. **Pre-Approval Tracking & IT Approval**: In SOCC **Problems**, observe the linked `REQ-2026-XXXX` showing **Waiting for approval**. In a private window at `http://127.0.0.1:13651/app`, sign in as `it1@example.test` → open the request → click **Approve repair**.
6. **Verified Recovery & Closure**: Within ~5 seconds, SOCC verifies IMAPS recovery; Employee 01's workstation inbox retrieves queued + fresh + AIIT notification emails; Employee 01 clicks **Yes, it works now** (`CLOSED`); SOCC **History** records `AIIT_APPROVAL_ASSISTED_REPAIR`.

### Demo B — Unsuccessful Repair & Safe IT Support Escalation
1. **Shared Outage Escalation (Live)**: In SOCC **Create an IT problem** → **Whole office** → **Email service is unavailable** (`FAULT-MAIL-SERVER-003`) or **Employee 01** → **Access to the shared folder is denied** (`FAULT-SVC-SHARE-PERM-002`).
2. **Observe Safe Handoff**: Employee 01 reports the symptom in Ask AIIT. Because no autonomous repair is authorized for shared outages or unapproved categories, AIIT retains the diagnostic evidence, prevents unsafe retries, and routes the ticket to `ASSIGNED_TO_IT` / `ESCALATED_TO_CTO` for human IT Support investigation.
3. **Operator Recovery**: Restore via SOCC **Problems → Restore normal operation** (attributed separately as `SOCC_OPERATOR_RECOVERY`).

---

## 2. Known Limitations, Defects & Remaining Work

1. **Intermittent `office-infra-vm` `GET /status` `HTTP 409` Under Sustained Load**: Observed during extended sessions (while direct mail/AD probes remain `200 OK`). Needs stage-specific error telemetry in `guest.py` during stabilization.
2. **Branch Reconciliation Pending**: `feature/socc-ui-simplification` (`0c7fab9`, including Claude's bridge rate-limit throttling `969a417`/`a198b36`) and `codex/socc-core-stabilization` (`ffea85c`) are on separate local branches and need coordinated merge + mirror into `Cutomer_IT_Support_System/socc/`.
3. **Mailbox-to-Ticket Ingestion (`BLOCKED` on Codex)**: SOCC TLS mail fixtures are verified; AIIT inbound mailbox ingestion is pending Codex implementation.
4. **Native Alpine Terminal Enrollment (`PARTIAL` / Gated on Claude Milestone 9B)**: Server-side terminal registry/fencing/envelopes pass; Alpine Node bundle, guest-to-AIIT mTLS route, boot attestation, and cache workload remain open.
5. **Host Hardware & Licensing Boundaries**: Windows 11 ARM VM / Outlook (`FAULT-WIN-OUTLOOK-001`) and live Docker Compose mode remain `UNSUPPORTED` / `UNAVAILABLE` on this `8 GiB` RAM Mac.

---

## 3. Final Separate Readiness Verdicts

| Readiness Dimension | Verdict | Basis |
|---|---|---|
| **SOCC 3.0 Engineering** | **PASS** | Dual-VM architecture, 21-fault engine, Samba AD/SMB, TLS Mail, simplified operator/workstation UI, `50/50` unit/stress tests, and recovery runbooks complete and in stabilization mode. |
| **AIIT–SOCC Integration** | **PASS** *(Mailbox-to-ticket ingestion `BLOCKED` on Codex)* | Blinded bridge, pre-approval request linking, HMAC-scoped approval-assisted repair (`REQ-2026-1014`), independent readback, and `24/24` AIIT SOCC/terminal tests pass. |
| **Native Workstation Integration** | **PARTIAL** | Dedicated `employee-001-vm` (`workstation-001`) + embedded `/app/workstation` (`12/12`) pass; native Alpine Node terminal agent enrollment remains gated on Milestone 9B. |
| **Synthetic Office Acceptance** | **PASS** | `20/20` supported Linux/router/service faults (`21/21` incl. `UNSUPPORTED` Windows), full email journey, My Files (`6/6`), accessibility (`6/6`), visual (`5/5`), and zero-duplicate PostgreSQL integrity verified. |
| **End-to-End Demonstration** | **PASS** | Both Demo A (successful approval-assisted recovery) and Demo B (safe IT Support escalation & separate operator recovery) are reproducible with preserved evidence and screenshots. |
| **Release Readiness** | **PARTIAL / NO-GO** | Local branch reconciliation (`feature/socc-ui-simplification` + `codex/socc-core-stabilization` + `feature/workstation-aiit-embed`), `guest.py` `409` diagnostics, and Day 13 Grype container scan remain open. |
| **Real Enterprise Deployment** | **NO-GO** | Synthetic/loopback lab only; corporate AD, Exchange/M365, HA PostgreSQL, external IdP, and stakeholder security sign-off remain off-limits and unapproved. |
