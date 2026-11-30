# 13 — Mandatory Real Email Acceptance Demonstration Report (Phase F)

**System:** SOCC 3.0 — Real Virtual Office & Fault Injection Environment  
**Verdict:** **PASS (End-to-End Real Infrastructure, Blinded AIIT Diagnosis, Approval-Assisted Repair, Verified Mail Retrieval)**  
**Evidence JSON:** [socc-3.0-acceptance-results.json](evidence/socc-3.0-acceptance-results.json)

---

## 1. End-to-End Execution Timeline & Measured Proof

1. **Dual-VM & Service Startup**:
   - `office-infra-vm` (`PID 76929`, router `socc-gw`, `dnsmasq`, Samba AD DC `directory.office.test`, TLS mail `mail.office.test:1465/1993`) and `employee-001-vm` (`PID 76931`, `workstation-001`, `eth0 = 10.220.17.2/24`, gateway `10.220.17.1`) booted cleanly with `Bridge State: connected`.
   - Observed screenshot: [01-socc3-overview-baseline.png](screenshots/01-socc3-overview-baseline.png).
2. **Healthy Baseline Mail Verification (`PASS`)**:
   - Colleague `employee-003@office.test` sent `<phasef-baseline-1796009402695@office.test>` via TLS SMTPS (`10.220.22.2:1465`).
   - Inside `employee-001-vm` (`workstation-001`), clicking **Check / Sync Inbox (IMAPS)** connected over `eth0 -> socc-gw -> 10.220.22.2:1993` and retrieved `#41 · Healthy Baseline Verification [phasef-baseline-1796009402695]` (`1,304.43 ms`).
   - Observed screenshot: [02-employee01-vm-healthy-inbox.png](screenshots/02-employee01-vm-healthy-inbox.png).
3. **Real Incoming Email Fault Injection & Server vs Client Separation (`PASS`)**:
   - SOCC operator injected `FAULT-MAIL-INCOMING-001` (`e0bc1feb-b031-453e-a508-36e1ceaf9561`) on `employee-001` via UI (`#v3-inject-btn`).
   - `socc-gw` installed `table inet socc_v3_e0bc1febb031` rejecting TCP `1993` from `10.220.17.2` to `10.220.22.2` with TCP RST while leaving SMTPS `1465` and all other employees untouched.
   - Colleague `employee-003@office.test` sent `<phasef-during-fault-1796009408801@office.test>` during the outage:
     - **Server Maildir Witness**: `storedCount: 42`, `messageMatched: true` (email stored on server!).
     - **Employee 01 VM (`workstation-001`) Sync**: `ok: false`, `errorCode: "CONNECTION_REFUSED"`, `errorDetail: "[Errno 111] Connection refused"` (`1.66 ms`).
     - **Unrelated Peer (`employee-005`)**: `imap: true`, `imapAuth: true`, `smtp: true` (100% unaffected).
   - Observed screenshots: [03-socc3-mail-fault-active.png](screenshots/03-socc3-mail-fault-active.png) and [04-employee01-vm-imap-blocked.png](screenshots/04-employee01-vm-imap-blocked.png).
4. **Blinded Ask AIIT Report & IT Admin Approval-Assisted Repair (`PASS`)**:
   - Signed in to Ask AIIT (`http://127.0.0.1:13651/app`) as `employee1@example.test` (`Avery Brook`, `FIC-001`, `OFFICE-ALDER`) and submitted `"I cannot receive emails."`
   - AIIT admitted `REQ-2026-1001` (`AI_HANDLING`, `SOCC_LIVE_EMP_IMAP_ADMITTED`) with **zero** internal SOCC fault ID exposed to the employee view ([05-ask-aiit-employee01-report.png](screenshots/05-ask-aiit-employee01-report.png)).
   - Signed in as `it1@example.test` (`IT_ADMIN`), inspected `REQ-2026-1001`, and clicked **Approve measured repair** (`#btn-approve-live`, [06-aiit-it-admin-approval.png](screenshots/06-aiit-it-admin-approval.png)).
   - The bridge obtained the short-lived HMAC grant, executed scoped `restore-emp-imap` (no emergency-rollback shortcut), verified live mail delivery + IMAPS readback from `employee-001-vm`, transitioned SOCC fault `e0bc1feb-b031-453e-a508-36e1ceaf9561` to `RESOLVED` (`AIIT_APPROVAL_ASSISTED_REPAIR`), and moved `REQ-2026-1001` to `RESOLVED_PENDING_CONFIRMATION`.
5. **Post-Recovery Queued + Fresh Mail Retrieval & Ticket Closure (`PASS`)**:
   - Sent post-recovery message `<phasef-post-recovery-1796009418497@office.test>`.
   - Synced `workstation-001` inbox over TLS IMAPS: confirmed retrieval of **both** `<phasef-during-fault-1796009408801@office.test>` (sent during fault), AIIT's notification emails, **and** `<phasef-post-recovery-1796009418497@office.test>` (`46` messages in INBOX, [07-employee01-vm-recovered-inbox.png](screenshots/07-employee01-vm-recovered-inbox.png)).
   - Employee 01 clicked **Yes, it works now** in Ask AIIT, transitioning `REQ-2026-1001` to **`CLOSED`** ([08-ask-aiit-ticket-closed.png](screenshots/08-ask-aiit-ticket-closed.png)).

---

## 2. Classification Disclosure

Per Section 10 & 11 governance rules, this end-to-end resolution is explicitly classified as **`AIIT_APPROVAL_ASSISTED_REPAIR`** (automated blinded symptom correlation + human `IT_ADMIN` approval + HMAC-scoped `restore-emp-imap` execution + independent IMAPS readback + requester confirmation), **not** zero-touch autonomous repair and **not** operator emergency rollback.
