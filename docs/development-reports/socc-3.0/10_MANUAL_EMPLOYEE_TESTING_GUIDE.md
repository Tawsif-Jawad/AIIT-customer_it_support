# 10 — Manual Employee, Operator, and IT Admin Testing Guide

**System:** SOCC 3.0 — Real Virtual Office & Fault Injection Environment

---

## 1. Local Endpoints & Synthetic Test Personas

Start the office with `sh scripts/socc-v3-ctl.sh start`.

| Portal / View | URL | Credential / Sign-In Method | Role & Scope |
|---|---|---|---|
| **SOCC 3.0 Simplified Operator Home & Wizard** | `http://127.0.0.1:17651/` (`#home`, `#problems`, `#activity`) | Run `sh scripts/socc-v3-ctl.sh copy-token` (reads `data/v3-runtime/operator-token`) and paste into Operator Access Code | Plain-language problem wizard, pre-approval AIIT request tracking (`Waiting for approval`), history timeline, operator restore |
| **SOCC 3.0 Technical Infrastructure Console** | `http://127.0.0.1:17651/#v3-office` | Same operator session (under **Settings → Advanced Tools**) | Raw Dual-VM status, L2 topology, technical fault catalog, Mail/AD witness probes |
| **Employee 01 Linux Computer (`workstation-001`)** | `http://127.0.0.1:17651/workstation` | No operator token exposed (employee plane); embedded **IT Support** app uses Employee 01 popup SSO | Navy 3×2 desktop & dock: live TLS IMAPS/SMTPS **Email**, **Office Website**, real Samba **My Files** (`dept-1-1`), **Office Apps** viewers, **My Computer**, and persistent **IT Support** (`Ask AIIT` window) |
| **Ask AIIT — Employee 01** | `http://127.0.0.1:13651/app` (or inside `/workstation#support`) | Click **Sign in with Office Account** → `employee1@example.test` / `fictional-office-demo` | SBU 1 (`OFFICE-ALDER`), paired with `employee-001` (`workstation-001`) |
| **Ask AIIT — Colleague (Employee 03 / 05)** | `http://127.0.0.1:13651/app` | `employee3@example.test` or `employee5@example.test` / `fictional-office-demo` | Verify unaffected peer isolation during per-employee faults |
| **AIIT — IT Administrator** | `http://127.0.0.1:13651/app` *(use a separate/incognito window; staff sessions are blocked inside `/workstation#support`)* | `it1@example.test` / `fictional-office-demo` | Reviews blinded diagnostic evidence, clicks **Approve repair**, or escalates to CTO |
| **AIIT — Chief Technology Officer (CTO)** | `http://127.0.0.1:13651/app` | `cto@example.test` / `fictional-office-demo` | Reviews `ESCALATED_TO_CTO` shared infrastructure incidents and audit trail |

---

## 2. Walkthrough: Real Incoming Email Outage & Blinded AIIT Repair

1. **Verify Healthy Baseline**:
   - Open `http://127.0.0.1:17651/#v3-office`, sign in as SOCC Operator, and click **Send Test Email to Employee 01** in *Section 5 (Mail & Directory Live Witness)*.
   - Open `http://127.0.0.1:17651/workstation` and click **Check / Sync Inbox (IMAPS)**. Confirm `employee-001-vm` connects via TLS to `mail.office.test:1993` (`10.220.22.2`) and displays the message.
2. **Inject Real Incoming Email Failure**:
   - In SOCC `#v3-office` (*Section 3*), select **SBU 1**, target **Employee 01 (`employee-001`)**, fault **`FAULT-MAIL-INCOMING-001` (Incoming Email Connectivity Failure — IMAPS Blocked)**, and click **Inject & Verify Real Fault**.
   - Observe the lifecycle progress `DRAFT → VALIDATED → INJECTING → ACTIVE` once external probes verify IMAPS `:1993` is rejected while SMTPS `:1465` remains open.
3. **Experience Real Client Failure While Server Stores Mail**:
   - In SOCC *Section 5*, send another test email to `employee-001` and click **Inspect Server Maildir Count** — confirm the server stored the new email.
   - Switch to `http://127.0.0.1:17651/workstation` and click **Check / Sync Inbox (IMAPS)** — confirm `ERROR [CONNECTION_REFUSED]` (`Cannot retrieve emails from mail.office.test`).
4. **Report Problem in Ask AIIT (Blinded Workflow)**:
   - Open `http://127.0.0.1:13651/app`, sign in as `employee1@example.test`, open **Ask AIIT**, and send: `"I cannot receive emails."`
   - Observe AIIT admits the request (`AI_HANDLING`) using live protocol probes without revealing SOCC's internal fault ID.
5. **Approve Scoped Repair as IT Admin**:
   - In an incognito window at `http://127.0.0.1:13651/app`, sign in as `it1@example.test`, open **Support Requests**, select Employee 01's ticket, and click **Approve repair**.
   - Within ~4 seconds, the bridge executes the HMAC-authorized `restore-emp-imap` operation, re-verifies IMAPS delivery + readback, and moves the ticket to **Solved — Please Confirm**.
6. **Confirm Inbox Recovery & Close Request**:
   - Return to `http://127.0.0.1:17651/workstation` and click **Check / Sync Inbox (IMAPS)** — confirm the email queued during the outage is now retrieved!
   - In Employee 01's **Ask AIIT** tab, click **Check for an update** → **Yes, it works now** to close the ticket (`CLOSED`).
