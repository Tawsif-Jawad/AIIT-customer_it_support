# SOCC 3.0 — Usability Completion and Stability Report

Date: 30 November 2026 · Branch: `feature/socc-ui-simplification` (local git in `synthetic-office-control-center`; not merged, not pushed; awaiting integration review). Follows `README.md` (first UI milestone).

## 1. Engineering verdict

**PASS for the scope of this milestone. This is not a production-readiness claim.**

All four priority items are working and were checked against the real virtual office, real Samba, real mail and the real AIIT approval workflow: IT request tracking, stability, My Files, and the launcher test. Limits that remain by design are listed in section 9. No human participant was available, so all usability checks are scripted browser runs.

## 2. Exact test results (latest run)

| Suite | Result |
|---|---|
| `node --test` (SOCC) | **49/49** (3 new bridge request-link safety tests) |
| `scripts/ui/verify-simplified-journey.mjs` (real email outage → Ask AIIT → IT approval → recovery) | **15/15** |
| `scripts/ui/verify-my-files.mjs` (real Samba, permission revoke, file-server outage) | **6/6** |
| `scripts/ui/verify-wizard-catalog-mapping.mjs` (rebuilt VM image) | **21/21** |
| `scripts/ui/verify-vm-interruption.mjs` | **PASS** (detected in 1.3 s) |
| `scripts/ui/verify-language-a11y-responsive.mjs` (now incl. My Files and Office Apps on mobile/tablet) | **6/6** |
| `scripts/verify-launcher-remediation.mjs` | **8/8** (was failing, see section 6) |
| `scripts/verify-all-28-scenarios.mjs`, `verify-security-and-stress.mjs` | PASS |
| `scripts/verify-browser-uat.mjs` | 13/13 |
| `scripts/verify-operator-auth-browser.mjs` | PASS |
| AIIT SOCC tests (`socc-recovery`, `socc-enrollment`, `socc-lifecycle`, `socc-reasoning`, `socc-system-health`, `synthetic-handoff`, `integration`) | **19/19** with `TMPDIR=/tmp`. With the default macOS TMPDIR, one test fails because the PostgreSQL socket path is longer than 103 bytes, which is an environment limit. |

Logs: `evidence/regression/`, `evidence/*.json`.

## 3. Implemented improvements

### 3.1 IT request tracking before approval (SOCC side only, no AIIT change)
AIIT already titles an employee's request `[SOCC:<problem id>] …` and records a `SOCC_LIVE_*_ADMITTED` event naming that problem. The SOCC bridge (`bridge/bridge.mjs`) now publishes a read-only link as soon as AIIT admits the request. Before this change it only did so after IT approval.

Safety rules (tested in `bridge/request-link.test.mjs`):
* The bridge searches only through the **affected employee's own** AIIT session, so it never sees another employee's requests.
* A link needs both the exact title marker and an admitted event whose `metadata.incidentId` equals the problem. A request that does not match is not linked.
* Two requests for one problem, or one request claimed by two problems, are never guessed between. The link is dropped and that problem stops linking.
* Only IDs, status and event timestamps are published. No request text, and nothing is sent to AIIT, so the hidden cause is never disclosed.
* After a bridge restart, links are re-learned from the existing approval receipts.

What people see: Problems shows the request number and its progress (**AIIT is investigating → Waiting for approval → IT Support is handling the problem → Sent to the CTO → Waiting for employee confirmation → Solved by IT Support**). Home shows **Active IT requests** again, now with real numbers. History adds "Employee 01 reported the problem to IT Support", "IT approved the proposed repair", "IT Support checked the repair: working again" and "The IT request was closed", each taken from AIIT event times.

Contract note for the AIIT owner: this relies on the existing title marker, the `SOCC_LIVE_*_ADMITTED` event metadata, and `SOCC_ENTERPRISE_APPROVED` / `ESCALATED_TO_CTO` / `ASSIGNED_TO_IT_QUEUE` / `SOCC_LIVE_*_RECONCILED` / `STATUS_CHANGED_TO_CLOSED` event names. If the AIIT side renames them, tracking stops (it never mislinks). Problems outside the two AIIT-repairable email faults are shown as "Not tracked for this type of problem".

### 3.2 Functional My Files
* Employee 01's VM now has two read-only commands, `files-list` and `files-read`. They run `smbclient` **as the employee** against the real Samba server, so Samba permissions decide access.
* Shares are allow-listed (`dept-1-1` own team, `dept-2-1` another team). File names must match `^[a-z0-9][a-z0-9._-]{0,63}\.(txt|csv)$`. This is checked in SOCC, in the runner and in the guest, so path traversal and host files are impossible. Shares stay read-only.
* Three clearly fictional files are added once to each department share at directory start (`team-notes.txt`, `office-contacts.csv`, `monthly-budget.csv`). They are real files on the Samba server, not a fake list.
* The UI has folders, a file list, an opened document, a spreadsheet table, Download (the real content), Refresh, and plain messages for access denied and unavailable.

### 3.3 Office Apps (feasibility)
The host has 8 GB RAM, and each VM has 768 MiB with roughly 190–380 MB free. A graphical office suite is not feasible without risking stability. Implemented instead: a **Document viewer** and a **Spreadsheet viewer** that open the real shared files. Editing is labelled unavailable because the shares are read-only by design and no writable office storage exists.

### 3.4 Stability
* **Finding (evidence-based):** the infrastructure VM process was not killed by macOS. There is no jetsam or memorystatus kill in the unified log, and the process ended via `proc_exit` at 10:53:56. Just before, the guest agent reported `{"ready":false,"error":"[Errno 11] Resource temporarily unavailable"}`. Errno 11 (EAGAIN) means a temporary resource shortage when starting a helper process or writing to the console. In the guest agent, an `OSError` inside the command loop escaped the loop, and the agent is the VM's main process. Host memory pressure was real (about 60 MB free pages, ~190 MB free inside the guest) and may have contributed, but it is **not proven** to be the root cause. The guest console was discarded, so no kernel or traceback evidence exists for that event.
* **Fixes:** (1) the guest agent now reports an `OSError` for one command and keeps serving; (2) the runner keeps a private, size-capped log of non-protocol guest console lines plus the VM exit code and signal (`vm-lab/guest-console-*.log`), so the next stop leaves evidence; (3) SOCC shows a plain banner ("The virtual office is not responding" / "Employee 01's computer is not responding" / "We can't reach the Office Control Center"), hides the workstation link, blocks Create problem, and never shows stale data as healthy.
* **Verified:** a real `SIGKILL` of Employee 01's VM was detected in 1.3 s; Home showed the banner and "Offline"; the workstation said the computer is not available; the runner logged `exited code=null signal=SIGKILL`. A normal restart recovered it. An active Network-is-slow problem was left running during a full image rebuild and restart: it was reconciled to `EXPIRED (STARTUP_RECONCILIATION)` with a healthy baseline, and mailbox, directory and history data were preserved.
* SOCC stayed responsive throughout, and disk has 38 GB free.

### 3.5 Simple experience kept
No new menus or technical cards. The new text has natural Bangla (≈60 new strings). A copy of SOCC without a virtual office (the old port-7070 instance) now falls back to the practice simulator instead of empty pages.

## 4. Launcher test root cause

`bridge/run.mjs` refuses to start against an AIIT commit that is not on its reviewed list. AIIT moved from the last reviewed commit `187ee3d` to `e5db814` through four terminal-integration commits, so every launcher run stopped with "AIIT commit … is not in the reviewed list". The guard was working as intended; it was not a bug in the launcher. I checked compatibility by running the full launcher test plus the live journey against `e5db814`, then added that one commit to the list with a dated note. The test then exposed one real UI-related break (a Help link inside the collapsed Advanced Tools menu), which was fixed in the test by opening Advanced Tools first. Result: 8/8. **If AIIT's HEAD changes again, the guard will trip again, by design.**

## 5. Test-state cleanup

* Active problems: none, and the office was left healthy (both VMs ready, mail and directory running).
* `REQ-2026-1005` (my earlier test; repair verified) was closed through the employee's normal confirmation.
* `REQ-2026-1007` (my interrupted test) is left **ASSIGNED_TO_IT**. AIIT correctly refuses employee confirmation without a verified repair, and I reverted my own attempted resolve step. An IT user should close it.
* Not touched because their origin is not mine: `REQ-2026-1002/1003/1004` (03:30) and `REQ-2026-1009/1010` (05:30, Outlook). One problem at 11:24 ("Cannot send emails") was also not mine and ended by its time limit.
* A test run had modified one tracked AIIT file (`docs/socc-integration/artifacts/browser-ui-ux-results.json`, written by the legacy UAT). I restored it with `git checkout` and kept a copy in `evidence/regression/`. The AIIT working tree is unchanged.

## 6. Screenshots

`screenshots/journey/13-problems-waiting-for-approval.png` (request linked before approval), `journey/17-history-solved.png`, `screenshots/files/01–07` (folders, document, spreadsheet, access denied, file server down, recovered, Office Apps), `screenshots/stability/01–02` (VM down on Home and workstation), refreshed `screenshots/after/` (desktop, Bangla, mobile, tablet). Before screenshots: `screenshots/before/`.

## 7. Modified files (this milestone)

`bridge/bridge.mjs`, `bridge/run.mjs`, `live-lab/runner.mjs`, `live-lab/guest.py`, `live-lab/workstation.py`, `live-lab/directory.py`, `server.mjs`, `public/app.js`, `public/simple.js`, `public/simple-model.js`, `public/simple-text.js`, `public/style.css`, `public/workstation.js`, `scripts/verify-browser-uat.mjs`, `scripts/verify-launcher-remediation.mjs`, `ui-simple.test.mjs`.
New: `bridge/request-link.test.mjs`, `scripts/ui/verify-my-files.mjs`, `scripts/ui/verify-vm-interruption.mjs`, `scripts/ui/cleanup-disposable-test-tickets.mjs`.
The VM image was rebuilt with `sh scripts/socc-v3-ctl.sh setup` (previous image backed up in `data/v3-runtime/vm-lab-image-backup-20261130/`). Terminal integration code and the AIIT repository were not changed. No Gemini calls.

## 8. Branch and integration status

* SOCC: local repo, branch `feature/socc-ui-simplification`, 9 commits on top of `baseline`. Not pushed (no remote).
* AIIT: unchanged on `feature/secure-terminal-integration` (`e5db814`). Its `socc/` mirror is out of date with this branch and should be updated during integration review. Note that its two files use AIIT-relative paths (`server.mjs` compose path, `verify-operator-auth-browser.mjs`).
* External dependencies: the AIIT event and marker contract in 3.1; the pinned reviewed AIIT commit; the milestone-8 native image at `aiit-socc-milestone-8-a1oi2djs/native-input` (needed by `setup`); Homebrew PostgreSQL 18; 8 GB host memory.

## 9. Known limitations

* Request tracking covers the two AIIT-repairable email problems; other problem types are not linked by AIIT.
* My Files is read-only (by share policy). Only `.txt` and `.csv` files open, up to 64 KB.
* No office editing apps; Sent folder is per browser window; email preview is the first 240 characters.
* The exact trigger of the 10:53 VM stop cannot be proven retroactively. New console capture will record the next one.
* No human usability test; no screen-reader (VoiceOver/NVDA) test.

## 10. Evidence previous functionality is preserved

All earlier suites still pass (section 2). The original email journey still passes and now has an extra step. All 21 problems were re-verified on the rebuilt image. Operator authentication, refresh, lock and the missing/invalid code messages were re-tested. Legacy SOCC 1.0 browser UAT passes (13/13). Advanced Tools and `/#v3-office` are unchanged.
