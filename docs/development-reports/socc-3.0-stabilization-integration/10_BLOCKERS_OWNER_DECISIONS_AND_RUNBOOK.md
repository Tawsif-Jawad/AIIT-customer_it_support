# 10 & 11 — Updated Blocker Register, Owner Decisions & Pre-December-10 Runbook

**Date:** 2026-12-01  
**Target Completion Date:** December 10, 2026

---

## Deliverable 10 — Updated Blocker Register & Owner Decisions Required

| ID | Blocker / Decision | Severity | Owner | Status | Required Action |
|---|---|---|---|---|---|
| **B-01** | Automatic inbound mailbox-to-ticket ingestion not implemented in AIIT | Medium | **Codex** | `BLOCKED` | Implement inbound IMAP/SMTP poller or webhook in AIIT, then run end-to-end inbound email acceptance against SOCC Dovecot/Postfix. |
| **B-02** | Native workstation terminal enrollment & autonomous repair (Milestone 9B) | High | **Claude** | `BLOCKED` | Deliver Alpine Node runtime, guest-to-AIIT mTLS enrollment, and boot attestation inside `employee-001-vm`. |
| **D-01** | Approve promotion of reconciled SOCC candidate (`ad1d0cb`) into `development` | Medium | **Project Owner** | `PENDING DECISION` | Review `ffea85c..ad1d0cb` diff and authorize fast-forward/merge after Codex & Claude checkpoint their uncommitted work. |
| **D-02** | Approve single maintenance window to rebuild `initramfs.gz` with `ad1d0cb` `guest.py` fix | Medium | **Project Owner** | `PENDING DECISION` | Authorizes deploying the verified HTTP `409` fix into the live shared `office-infra-vm` without wiping persistent volumes. |
| **D-03** | Approve promotion of `feature/workstation-aiit-embed` (`fd004ec`) into `development` | Low | **Project Owner** | `PENDING DECISION` | Brings reload-to-clean-sign-in fix into canonical `development`. |

---

## Deliverable 11 — Final Demo / Pre-December-10 Stabilization Runbook

### 1. Pre-Demo Health Checklist (Zero-Destruction)
1. Verify SOCC (`127.0.0.1:17651/health` → `200 OK`), AIIT (`127.0.0.1:13651/api/ready` → `200 OK`, `postgres`), and Runner (`127.0.0.1:17650/enterprise/mail/employee-001` & `/enterprise/directory/employee-003` → `200 OK`).
2. Confirm `activeFaults: 0` in SOCC before starting the demo.
3. Confirm cold backup vault `/Users/tawsifjawad/Documents/Work/synthetic-office-control-center/data/backups/pre-controlled-restart-20261130T101509Z/` is intact.

### 2. Controlled Promotion Procedure (Once Owner Approves D-01 / D-02 / D-03)
1. Coordinate safe checkpoints with Codex and Claude (preserve all uncommitted edits).
2. Merge `integration/socc3-stabilization-candidate` (`ad1d0cb`) into `synthetic-office-control-center` `development` and `fd004ec` into `Cutomer_IT_Support_System` `development`.
3. Rebuild `office-infra-vm` `initramfs.gz` with the `ad1d0cb` `guest.py` fix and perform one authorized controlled restart (preserving `services.raw` and PostgreSQL volumes).
4. Re-verify `GET http://127.0.0.1:17650/status` returns `200 OK` under sustained load and re-run `npm test` (`52/52 PASS`).
5. Once Codex delivers **B-01** and Claude delivers **B-02**, execute the final inbound-email and Milestone 9B native-terminal acceptance checks prior to December 10, 2026.
