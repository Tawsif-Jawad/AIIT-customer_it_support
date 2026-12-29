# SOCC 3.0 and Virtual Employee Workstation — UI/UX Simplification Report

Date: 30 November 2026 · Branch: `feature/socc-ui-simplification` (local git in `synthetic-office-control-center`, baseline commit on branch `baseline`)

## 1. Engineering verdict

**PARTIAL — the redesign is implemented and verified end to end against the real virtual office, with documented gaps.**

What passed (all against the running dual-VM office, real mail, real fault engine and real AIIT approval):

| Check | Result |
|---|---|
| Unit tests (`node --test`) | 46/46 (baseline was 39/39; 7 new UI-model tests) |
| Real email outage → Ask AIIT → IT approval → recovery, through the new UI | 14/14 steps PASS |
| Every wizard problem against the real fault engine (inject → verified ACTIVE → restore → verified RESOLVED) | 21/21 PASS (20 real + Windows correctly UNSUPPORTED) |
| Bangla, keyboard, labels, contrast, mobile 390 px, tablet 820 px | PASS |
| Legacy regression: 28 scenarios, security/stress, legacy browser UAT (13/13), operator-auth browser test | PASS |
| Legacy regression: `verify-launcher-remediation.mjs` | FAIL — also fails on the untouched baseline copy (pre-existing, bridge start-up check, not UI) |

Why not PASS:

* "Active IT requests" cannot be shown honestly. SOCC only learns which AIIT ticket belongs to a problem when IT approves the repair (the bridge links them in `executeLiveRepair`). The Home card therefore shows **Current problems**, and the Problems page says "No IT request linked yet" until approval. Showing real open-request counts needs a small read-only bridge/AIIT addition, which this UI-only task did not add.
* My Files can only check folder access (the guest only exposes an access probe). Office Apps has no real applications, so it is shown as "Not available yet".
* No usability test with real participants was run. The "first-time user" walkthrough below is a scripted browser walkthrough, not user research.
* Not production ready: this is a local practice environment.

## 2. Existing interface audit (before)

Screenshots: `screenshots/before/`.

* 11 items in the main menu, mixing SOCC 1.0 simulator pages (Office builder, Automatic testing, Scenario builder, Evaluation, Training) with the real SOCC 3.0 office.
* The real fault form was section 3 of a long technical page, after Docker, PIDs, IP addresses, nftables, VLAN and topology cards. Choices were "SBU / Plane", device labels with IPs, and 21 entries like `[P1 · Email] Incoming Email Connectivity Failure (IMAPS Blocked)` plus a TTL in seconds.
* Status used internal states (`ACTIVE`, `ROLLBACK_FAILED`, `EXPIRED · Automatic TTL Rollback`) and raw JSON evidence.
* The workstation was a monitoring dashboard: raw VM telemetry JSON, `ERROR [CONNECTION_REFUSED]` messages, `IMAPS (mail.office.test:1993)` labels and a single link to AIIT.
* Login asked for "the operator access code from the local file" with the path always visible.

## 3. New navigation and information architecture

Main menu (always visible): **Home · Employees · Problems · History · Settings**.
**Advanced Tools** (collapsed group, opens automatically when you are on one of its pages): Infrastructure console (`#v3-office`, unchanged), Practice simulator, Simulator: create a problem, Incident monitor, Technical activity log, Office builder, Automatic testing, Scenario builder, Evaluation, Training, Help & integration. No route or capability was removed.

Routes: `/#home` (default), `/#employees`, `/#problems`, `/#activity` (History), `/#settings`, `/#new-problem` (wizard). The old `/#v3-office` link still works and opens the technical console.

## 4. Design decisions

* Neutral background, blue for actions, green normal, amber attention, red serious, grey unavailable. Every status chip has an icon and a word, so colour is never the only signal. All text colour pairs are ≥ 4.5:1.
* Everything shown comes from `/api/v3/overview` (measured VM telemetry, guest probes, the fault records). Nothing is computed from what the user asked for: the wizard says "Problem is happening" only when the backend returns a verified `ACTIVE` record; during the request it polls the real record to move from "Creating problem" to "Checking that the problem is happening".
* Plain-language mapping (`public/simple-model.js`) covers all 21 catalog faults, each with a scope that mirrors the backend target type. Effects are worded to the real blast radius (for example "the office website", not "the internet"; "a small test drive", not "the disk"). A unit test fails if the mapping and the catalog drift apart.
* Problems the current choice cannot support stay visible but greyed, with the reason (for example "Only Employee 01 has their own virtual computer", "Needs a Windows computer, which this office does not have").
* Operator restore, emergency recovery, automatic time limit and IT Support repair are always labelled differently.
* Technical detail is kept, not deleted: every problem has a collapsed **Technical details** panel with fault ID, instance, plane, attribution, lifecycle and verification evidence; the workstation has **Technical details (for IT staff)** on every error and on My Computer.
* Only one backend change: the existing guest `files-probe` (read-only folder access check, already allowed by the VM runner without operator rights) was added to the workstation allow-list in `server.mjs`, plus the three new static files.

## 5. Before and after

| Task | Before | After |
|---|---|---|
| Find how to create a problem | Navigate to "Real Virtual Office", scroll past 2 technical sections | Big **Create an IT problem** button on Home, Employees and Problems |
| Create "Employee 01 cannot receive emails" | 7 interactions (code + sign in, menu, 3 dropdowns of technical IDs, inject) — 4 if the defaults happen to match | 8 interactions (code + sign in, Create, Employee 01, Next, Cannot receive emails, Next, Create problem), no technical choices |
| See the employee's failure | Open workstation, click "Check / Sync Inbox (IMAPS)", read `ERROR [CONNECTION_REFUSED] …` | Open workstation, click **Email**; reads "We couldn't connect to your email service." with Try again and Get IT Support |
| Report to IT | One link to the portal | **Get IT Support** on every screen; pre-written symptom description to copy; which account to use; what happens next |
| Tell AIIT repair from operator restore | Badge text in a ledger | "Solved by IT Support" vs "Restored by an operator" in Problems and History |

Click counts are counted from the scripted walkthrough; the number of clicks is about the same, the difference is that no infrastructure knowledge is needed.

## 6. Features preserved

Dual-VM office, real mail, DNS/DHCP, Samba AD, file services, the fault engine and all 21 definitions and 6 scenarios, SOCC–AIIT bridge, independent verification, automatic rollback, emergency recovery, state and history, operator authentication with the instance-specific token (`data/v3-runtime/operator-token`), missing vs invalid code messages, refresh and lock, AIIT approval and escalation, English and Bangla, the employee plane boundary (the workstation has no operator token and cannot run operator actions), and the full SOCC 1.0 simulator. Terminal integration code was not touched. The AIIT repository was not modified.

## 7. Actual supported workstation applications

| App | Status | What it really does |
|---|---|---|
| Email | Working | Inbox (last 25 messages), open message (first 240 characters, as returned by the VM), write/reply, send, refresh. Real IMAPS/SMTPS from inside the VM. "Sent" lists messages sent from this window only; the server keeps no Sent folder. |
| Office Website | Working | Opens `intranet.office.test` from inside the VM. Only that site; no free browsing or proxy. |
| My Files | Partly | Checks real access to your team folder and another team's folder (expected: "Access denied"). Cannot list, open or edit files. |
| Office Apps | Not available | Shows the background office helper process state; no office applications exist. |
| My Computer | Working | Network, speed, free memory, test storage, email account, from live VM telemetry. |
| IT Support | Working | Symptom description to copy, sign-in account, link to Ask AIIT (follows the chosen language). No login bypass. |

Only Employee 01 has a virtual computer. Employees 03–08 are network test devices and SOCC says so.

## 8. Real fault injection and AIIT integration verification

`scripts/ui/verify-simplified-journey.mjs` (evidence `evidence/simplified-journey.json`, screenshots `screenshots/journey/`):

1. Missing code → "Operator access code required"; code from another instance → "Invalid operator access code for this SOCC instance"; valid code opens Home; refresh keeps the session; token never in the page.
2. Real baseline email from Employee 03 appears in the workstation inbox.
3. Wizard: Employee 01 → Cannot receive emails → Create problem. Windows/Outlook and whole-office problems are greyed. Backend confirmed `FAULT-MAIL-INCOMING-001` ACTIVE (about 2.7 s).
4. Problems and Home show it.
5. A message sent during the outage is stored on the mail server (server witness), while the workstation shows "We couldn't connect to your email service." Earlier messages stay visible. `CONNECTION_REFUSED` only appears under Technical details.
6. Get IT Support pre-fills symptoms only. Checked absent: fault ID, instance ID, `IMAPS`, `nftables`, `1993`.
7. Employee 01 reports "I cannot receive emails." in Ask AIIT; the employee page never shows the SOCC fault ID.
8. IT admin approves in AIIT; ticket reaches "resolved, pending confirmation".
9. The queued message and a fresh message both arrive in the workstation.
10. Employee clicks "Yes, it works now"; ticket CLOSED; SOCC record RESOLVED with `AIIT_APPROVAL_ASSISTED_REPAIR`; History reads "IT Support repaired the problem after IT approval. Confirmed working again."; Problems shows "Solved by IT Support".
11. Operator path: Cannot send emails → workstation send shows "Your email couldn't be sent…" with no false success → Restore normal operation (confirm dialog) → "Restored by an operator" (`SOCC_OPERATOR_RECOVERY`) → sending works.

`scripts/ui/verify-wizard-catalog-mapping.mjs`: 21/21 (`evidence/wizard-catalog-mapping.json`).

## 9. Security verification

* `/api/v3/overview` without a token → 401. Workstation `fault-apply` → 403. Cross-origin workstation call → 403.
* Workstation page contains no operator controls or token.
* Token not rendered in the page, URLs, screenshots or logs (all evidence files scanned for the operator, grant and mail secrets: no match).
* No authentication shortcut was added. The token-location help is behind "Where do I find my access code?".
* Raw diagnostics remain only in collapsed panels.

## 10. Accessibility and responsive verification

`scripts/ui/verify-language-a11y-responsive.mjs` (`evidence/language-a11y-responsive.json`):
every visible input labelled; every button/link named; buttons ≥ 32 px (most 44 px); contrast ≥ 4.5:1 for every status and button colour; first Tab reaches the skip link; wizard usable with Tab/Space/Enter with a visible focus ring; `lang` attribute switches to `bn`; no horizontal overflow at 390 px and 820 px for Home, Problems, wizard and workstation Desktop/Email/IT Support. Live regions announce wizard progress and results. Polling no longer redraws pages unless shown data changed, and focus is restored after a redraw.

Findings fixed during testing: unlabelled IT Support description box; Chromium moved the first Tab past the skip link after re-rendering (also present in the old UI).

Not covered: screen-reader testing with VoiceOver/NVDA, and a formal WCAG 2.2 AA audit.

## 11. Exact test commands and results

```sh
node --test                                             # 46/46 pass
node scripts/ui/verify-simplified-journey.mjs           # 14/14 PASS (real office + AIIT)
node scripts/ui/verify-wizard-catalog-mapping.mjs       # 21/21 PASS (real fault engine)
node scripts/ui/verify-language-a11y-responsive.mjs     # 6/6 PASS
node scripts/verify-all-28-scenarios.mjs                # PASS
node scripts/verify-security-and-stress.mjs             # PASS (chaos 9/9)
node scripts/verify-browser-uat.mjs                     # 13/13 PASS (after opening Advanced Tools)
node scripts/verify-operator-auth-browser.mjs           # PASS
node scripts/verify-launcher-remediation.mjs            # FAIL, same failure on baseline (pre-existing)
```

The legacy scripts were run from temporary copies whose output went to `evidence/regression/` so the AIIT repository's report files were not overwritten. `scripts/verify-socc-3.0-acceptance.mjs` still targets the old workstation element IDs and was replaced for this UI by `verify-simplified-journey.mjs`.

## 12. Modified files

`public/index.html`, `public/app.js`, `public/workspace.js` (insert legacy links into the Advanced Tools group), `public/i18n.js` (loads the new Bangla text), `public/style.css` (new layer appended), `public/workstation.html`, `public/workstation.js` (rewritten), `server.mjs` (static allow-list + `files-probe`), `scripts/verify-browser-uat.mjs` (opens Advanced Tools).
New: `public/simple.js`, `public/simple-model.js`, `public/simple-text.js`, `ui-simple.test.mjs`, `scripts/ui/*`, this folder.
Backup of the pre-change folder: `../synthetic-office-control-center-pre-ui-simplification-20261130.tar.gz`.

## 13. Application URLs

* SOCC: http://127.0.0.1:17651/ (opens Home) · technical console: http://127.0.0.1:17651/#v3-office
* Employee workstation: http://127.0.0.1:17651/workstation
* Ask AIIT: http://127.0.0.1:13651/app

## 14. Known limitations and notes

* Open IT request counts are not available to SOCC before repair approval (see verdict).
* Files: access check only. Office Apps: none. Sent folder: this window only. Email preview: first 240 characters.
* Department health uses the same measured probes as before; Employees 03–08 have no desktop.
* The `socc/` mirror inside the AIIT repository (branch `feature/secure-terminal-integration`) was not updated, because that branch belongs to the terminal-integration work. Copy the changed files listed above when you want them there.
* During this work the infrastructure VM stopped once (the Mac has 8 GB RAM and was under memory pressure while a browser ran). It was restarted with `sh scripts/socc-v3-ctl.sh stop && sh scripts/socc-v3-ctl.sh start`; persistent data was kept.
* Test runs left a few AIIT test tickets (for example REQ-2026-1005 "resolved, pending confirmation" and one ticket from an interrupted run) that were not closed by an employee.
* Live Gemini was not used; no Gemini calls exist in the AIIT code paths exercised here.

See `MANUAL_TESTING_GUIDE.md` for the simplified manual test and user guide.
