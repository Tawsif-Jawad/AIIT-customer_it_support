# 05 — Information architecture

Navigation is arranged per role in `apps/web/public/ui.js` (`LAYOUT`). Every view is still the same `#tab-<name>` panel with the same `#tab-btn-<name>` button. Only the button's place changes: the sidebar, a labelled sidebar group, the account menu, or hidden. The backend still authorizes every request. Hiding a view is a convenience, not a security control.

## Employee (and Customer)

| Place | Views |
| --- | --- |
| Sidebar (4) | **Home**, **My requests** (count of requests waiting for the employee), **Device health**, **Notifications** |
| Account menu | My profile, Help and solutions (knowledge base), Common services (catalog), Reduce motion, Sign out |
| From Home | **Ask AIIT** (the composer, suggestions and "Open conversation") and **New request form** ("Use a form instead"). While either is open, Home stays highlighted. |

Customers get the same layout without Device health. Customer accounts have no managed devices, and the backend does not return device health to them.

### Employee home

1. "How can we help you today?" with "Tell us your IT problem. We'll help you solve it."
2. A composer with the placeholder "Describe your IT problem...". Pressing Enter starts **Ask AIIT** with that text.
3. Four suggestions: *I can't sign in*, *My internet isn't working*, *My computer is slow*, *Something isn't working*.
4. Alternative actions: *Open conversation* and *Use a form instead*. The classic form, with its inference and draft-keeping behaviour, is preserved.
5. **Your device:** the worst current device state first, so a healthy device never hides a problem.
6. **Requests needing attention:** open or waiting requests with plain status chips, or an all-clear message.
7. **Latest updates:** up to three unread notifications. The panel is hidden when there are none.

### Ask AIIT

The existing assistant engine (`assistant.js`) asks one follow-up question at a time with quick replies, and creates or updates a real request. The home composer hands its text to that engine through `window.aiitAssistant.ask(text)`. Employees never see raw logs. Diagnostic evidence goes to IT.

### Request status wording for employees

These labels apply to employees and customers only. Backend states and transitions are unchanged.

| Backend state | Employee label |
| --- | --- |
| NEW, TRIAGED | Request received |
| AI_HANDLING | Checking your problem |
| IN_PROGRESS | Working on a fix |
| RESOLVED_PENDING_CONFIRMATION | Ready for you to check |
| ASSIGNED_TO_IT, FAILED_RETRY | Waiting for IT support |
| CLOSED | Resolved |
| AWAITING_USER | Waiting for your reply *(needed: the employee must act)* |
| AWAITING_APPROVAL | Waiting for approval *(needed: a manager or IT approval is pending)* |
| ESCALATED_TO_CTO | With senior IT review |
| REOPENED | Sent to IT support |

The six labels in the brief cover the main path. The extra rows are states where the employee needs to know something different, for example that they have to reply. They use the same plain style, with Bangla equivalents in `i18n.js`.

### Device health states

| State shown | When | Source |
| --- | --- | --- |
| Everything looks good | API status `HEALTHY` or `RECOVERED`. The API only reports these when the last sample is fresh (≤ 2.5 × the monitoring interval). | `/api/device-health` |
| Needs attention | `WATCHING`, or `ACTIONABLE` without an investigation or repair in progress. Shown as "Your computer is running low on storage". | |
| Checking your device | Investigation is `PENDING`, `DIAGNOSTICS_RUNNING` or `AWAITING_ENDPOINT` | |
| Fix in progress | Repair is `APPROVED`, `QUEUED`, `EXECUTING`, `AWAITING_VERIFICATION`, `PARTIAL_EXECUTION` or `OUTCOME_UNCERTAIN` | |
| IT support is required | Repair or verification failed, the outcome is inconclusive, or the investigation reports `IT_REQUIRED` | |
| Monitoring unavailable | Monitoring is off, the device is revoked, there is no fresh sample (`UNKNOWN`), or the request failed | |
| *Device connection unavailable* | `OFFLINE` | |
| *Fix waiting for IT approval* | Repair is `AWAITING_APPROVAL` | |
| *No managed device yet* | No device is assigned to this employee | |

Employees can ask AIIT or IT support about a device. They cannot start a repair. Repairs stay approval-gated for IT in the existing incident and approval flows.

## IT support (IT_ADMIN)

| Place | Views |
| --- | --- |
| Sidebar | Overview, Requests, Approvals (count), Devices, Automation (terminal), Knowledge base, Notifications |
| Sidebar group "Administration" | Reports & SLAs, Escalations (count), Audit & system |
| Account menu | Ask AIIT, Common services, My profile, Reduce motion, Sign out |

The Overview shows the existing summary metrics, work-queue pills, recent requests, and a requests-by-stage bar list.

## CTO

| Place | Views |
| --- | --- |
| Sidebar | Overview (executive), Escalations, Approvals, Reports & SLAs, Requests, Devices, Notifications |
| Sidebar group "Governance" | Security & audit, Automation, Knowledge base |
| Account menu | Ask AIIT, Common services, My profile, Reduce motion, Sign out |

### Executive overview (real data only)

| Block | Data |
| --- | --- |
| Decision headline | `/api/reports/summary`: escalated tickets, SLA breaches and pending approvals |
| KPI cards (each opens the related view) | Open of total, escalated, past support target, waiting for approval |
| Resolution pipeline | `/api/analytics/summary` → `byStatus` |
| Automation effectiveness | `resolutionAttribution` (AIIT, IT, CTO, unattributed) |
| Employee impact by division | `bySbu` |
| Device health | `/api/device-health`, grouped by the same truthful states |
| Equipment | Assigned, maintenance, retired and total assets |
| Footnote | When the figures were generated. Historical trends are not shown because the reporting service does not store them yet. |
