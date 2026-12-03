# 06 — Feature preservation matrix

Rules followed:
- No feature was removed.
- No API route, request body, response shape, authorization rule, CSRF or Origin requirement, or session behaviour was changed.
- Every panel and control ID used by the scripts and tests is kept.

"Browser test" means a Playwright spec under `tests/e2e/`. All of them pass, apart from the 7 that need Postgres or OIDC and are skipped, as they were before.

| Feature | Before | After | Verified by |
| --- | --- | --- | --- |
| Development sign-in, identity picker, retry after API outage | Sign-in card | Same controls, restyled card. "Retry health" is renamed "Retry connection" and only shown when needed. | `portal.spec` sign-in tests, `audit.spec` "retries authentication after a temporary API outage" |
| Enterprise (OIDC) sign-in, cookie session, CSRF, expiry | Sign-in card | Unchanged behaviour | `oidc.spec` (skipped here: needs an OIDC provider), `tests/oidc-security.test.ts` |
| Workstation identity block and SOCC embed | `workstation-embed.js/.css` | Embed CSS updated for the new shell. The embed's three views show as a row and are never inert. | `tests/workstation-embed.test.ts`, manual capture in `screenshots/embed/` |
| Sign out, including the logout-failure retry | Header button | Account menu → Sign out (same `#logout-btn` handler) | `audit.spec` AU08 and every spec via `signOut()` |
| Language switch (English/Bangla) and per-user notification language | Header | Header (globe and select). All new text has Bangla. | `portal.spec` draft-keeping test (switches language), sweep in [07](07_ACCESSIBILITY_ASSESSMENT.md) |
| Health status and retry | Banner pill | Connection chip in the top bar | `audit.spec` outage test |
| Employee home overview metrics and summary panels | Home | Replaced by Ask-first home with device, requests and updates panels. Request counts still appear: a nav badge, the My requests list and filters. | `portal.spec` "home composer starts an Ask AIIT conversation" |
| Home problem box → classic form, with inference and draft keeping | Home box | "Use a form instead" link. The same inference (`openFormFromText`) and draft preservation | `portal.spec` "home composer keeps the employee's draft…" |
| Ask AIIT (guided questions, quick replies, request creation, office review) | Separate nav item | Started from the Home composer, suggestions or "Open conversation". Staff open it from the account menu. | `portal.spec` Ask test, `audit.spec` assistant test, automation specs |
| Create request form (catalog fields, attachments, validation) | Nav item "Get IT Help" | "New request" button (staff) or "Use a form instead" (employees) | `portal.spec` M1 catalog tests at all widths, `audit.spec` form tests |
| Common services catalog | Nav item | Account menu | `portal.spec` view loop, `audit.spec` catalog test |
| My requests or Requests: list, search, status, severity, assigned-to-me, pagination, keyboard rows | Tickets view | Same view. Filters always visible in a filter bar. | `audit.spec` "ticket filters, pagination, keyboard activation…" |
| Request detail: lifecycle, AI guidance, evidence, comments, internal notes, attachments, confirm or reject resolution, reopen | Detail pane | Same, restyled. Status chips use the plain wording. | `portal.spec` full lifecycle, `audit.spec` AU09 and the stale-detail tests, automation specs |
| IT assignment, reassignment, transitions, propose resolution | Detail pane | Same | `audit.spec` "IT can reassign…", synthetic specs |
| CTO escalation and review | Escalations view | Same view: CTO sidebar and IT "Administration" group. The CTO executive summary is reduced to three decision cards because the overview now carries the full picture. | `audit.spec` "IT approval/internal note/escalation and CTO review" |
| Approvals with written justification | Approvals view | Same, plus a pending count badge | `audit.spec`, `synthetic-mailbox.spec`, `synthetic-unlock.spec` |
| Equipment (assets): list, acknowledge, register, lifecycle actions | "My Equipment" or "Assets" | "Device health" (employees) or "Devices" (staff). The equipment card sits below device health. Form fields gain accessible names. | `portal.spec` full lifecycle (assets) |
| Device-health incidents, evidence advisory, acknowledge, repair request and approval (IT) | Notifications | Unchanged in Notifications. The new Device health view adds read-only status. | `unlock-reconciliation.spec`, `tests/endpoint-health*.test.ts` |
| Terminal and automation (enroll, run allow-listed diagnostics, output, audit) | Terminal view, staff only | "Automation" (IT sidebar, CTO Governance group). Still hidden from employees. | `terminal.spec` |
| SLA status and review; reports | SLA view | "Reports & SLAs" | `audit.spec` |
| Audit log and system details | Audit view | "Audit & system" (IT) or "Security & audit" (CTO). The details panel is collapsed by default. | `audit.spec` |
| Knowledge base search | Nav item | IT sidebar, CTO Governance group, or the employee account menu ("Help and solutions") | `portal.spec` view loop |
| Notifications: list, mark read, retry | Nav item | Sidebar for every role, plus unread items on the employee Home | `portal.spec` full lifecycle |
| Profile | Nav item | Account menu | `portal.spec` view loop |
| Mobile drawer, collapse, inert hidden navigation, Escape to close | Sidebar | Same behaviour (`syncNavigation`), with a scrim and an animated indicator | `oidc.spec` mobile test (skipped here), manual capture `screenshots/flows/drawer.jpg` |
| Session isolation (stale responses discarded, private views cleared) | Inline script | Unchanged. The new overview read cache is keyed by user and session and cleared on sign-out. | `audit.spec` AU09, `tests/ui.test.ts` |
| CSP nonce and asset allowlist | `server.ts` | Unchanged policy. Two allowlisted assets added (`app.css`, `ui.js`). | `portal.spec` CSP test, `tests/ui.test.ts` |
