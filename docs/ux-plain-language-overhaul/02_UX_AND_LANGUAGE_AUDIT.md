# AIIT — UX and Plain-Language Audit Report

**Date:** 25 November 2026  
**Repository:** `/Users/tawsifjawad/Documents/Work/Cutomer_IT_Support_System` (`development` branch)  
**Baseline Commit Inspected:** `5f8e16aac733f69ac15d493580841a35ab5adc5f`  
**Audit Scope:** Public landing page (`/`), Portal Sign-In (`/app`), Employee workspace (`EMPLOYEE`), Customer workspace (`CUSTOMER`), IT Support workspace (`IT_ADMIN`), CTO workspace (`CTO`), AI orchestrator responses (`packages/connectors/src/index.ts`), notification/email templates (`apps/api/src/ticket-workflow.ts`, `apps/api/src/app.ts`, `apps/worker/src/notification-worker.ts`), and responsive layouts (`390×844`, `768×1024`, `1440×900`).

---

## 1. Audit Summary

Manual inspection and automated Playwright walkthroughs across all four roles confirmed the project owner's core observation: while AIIT's security, database, workflow, and synthetic office engineering were thorough, its user-facing language exposed internal software and ITIL terminology directly to non-technical employees and customers.

Baseline screenshots captured prior to any UX code changes are archived in [screenshots/before/](file:///Users/tawsifjawad/Documents/Work/Cutomer_IT_Support_System/docs/ux-plain-language-overhaul/screenshots/before/).

---

## 2. Role-by-Role Usability & Jargon Findings

### 2.1 Sign-In & Global Chrome (`apps/web/src/server.ts`)
| Location | Baseline Text / Behavior | Usability Problem for Non-Technical Users | Remediation Implemented |
| :--- | :--- | :--- | :--- |
| Top system banner | `Milestone 1 Local Safe Mode — AI, AD, and Email writes run in policy-gated mock/dry-run mode. Never enter production credentials.` | Exposes internal milestone labels, `AD`, and `mock/dry-run mode` to ordinary office staff. | Replaced with friendly reassurance (`Office IT Support Assistant — Clear step-by-step help, with our IT Support team ready whenever you need a person.`). |
| Health pill | `MOCK MODE` / `ALIVE` / `API UNREACHABLE` | Technical runtime state codes look alarming or meaningless to non-IT staff. | Replaced with `Support System Online`, `Support Partially Available`, and `Support Connection Issue — Try Again`. |
| Header user badge | `Synthetic Employee 1 (EMPLOYEE • OFFICE-ALDER)` | Raw database enum `EMPLOYEE`, `IT_ADMIN`, `CUSTOMER` displayed visibly. | Displays friendly role (`Employee`, `Customer`, `IT Support Specialist`, `Chief Technology Officer (CTO)`) while retaining `.sr-only` semantic role tokens for test compatibility. |
| Language support | English only (`<html lang="en">`), no selector | Bangla-speaking office employees and customers had no বাংলা interface or bilingual input guidance. | Added persistent `English` / `বাংলা` selector in the top header and in `My Profile`, updating `<html lang>` dynamically. |

### 2.2 Employee & Customer Experience (`EMPLOYEE` / `CUSTOMER`)
| Location | Baseline Text / Behavior | Usability Problem for Non-Technical Users | Remediation Implemented |
| :--- | :--- | :--- | :--- |
| Dashboard greeting & KPI cards | Generic `Overview` with 4 admin-oriented metric cards (`Total Accessible Tickets`, `AI Resolved (Awaiting Confirm)`, `Assigned to IT Queue`, `Escalated to CTO`) | Employees and customers saw `Escalated to CTO` and `Assigned to IT Queue` counters and status distribution meters instead of a clear way to ask for help. | Replaced with `How can we help you today?` + `Tell us your IT problem. We'll help you solve it.`, a prominent free-text problem bar + `Get Help` button, **10 one-click problem shortcuts**, and 3 human buckets (`Needs Your Reply`, `Being Handled Now`, `Recently Solved`). |
| Navigation labels | `Overview`, `AI Assistant`, `Service Catalog`, `Tickets`, `Create Request`, `Assets & Custody`, `Knowledge Base` | Uses ITIL terms (`Service Catalog`, `Tickets`, `Assets & Custody`, `Knowledge Base`). Missing `My Profile`. | Renamed to `Home`, `Get IT Help`, `My Requests`, `My Equipment` (or `Assigned Equipment` for Customers), `Help and Solutions`, `Notifications`, `Ask AIIT`, `Common Services`, and `My Profile`. |
| Customer equipment visibility | Customers saw the same `Overview` layout and generic empty states | Customers should never be confused by internal employee laptop handover or return shortcuts. | Hid `Request Equipment` / `Return Equipment` shortcuts and employee equipment summary card for `CUSTOMER` while preserving backend RBAC. |
| Ticket creation form | Raw category names (`Active Directory Account / Access`, `Official Email Account Provisioning`), raw severity enums (`LOW — Informational`, `CRITICAL — SBU-wide outage`), no field hints | Non-technical users do not know what `Active Directory`, `Provisioning`, `SBU-wide`, or `IMAP STARTTLS` mean. | Mapped all 9 categories to everyday names + plain descriptions, added contextual hints under every custom field, and rewrote urgency options around work impact. |
| Ticket status & detail view | Displayed raw status `RESOLVED_PENDING_CONFIRMATION`, `AI Triage & Policy Evaluation` with `Confidence: 93%` and `LOW_RISK_OUTLOOK_CONFIGURATION`, raw event codes (`TICKET_TRIAGED`, `AI_PROPOSED_RESOLUTION`), and buttons `Confirm Resolved & Close` / `Not Fixed — Reopen to IT` | Exposes AI confidence percentages, internal classification enums, and raw state-machine names; lacks a "what happens next" explanation or an "I don't understand" option. | Added a **4-stage visual progress bar** (`1. Received` → `2. Checking` → `3. Working on Fix` → `4. Solved`), a 4-part status guide (`What is happening?`, `Who is handling this?`, `Do you need to do anything?`, `What happens next?`), hid AI confidence scores from ordinary users, and added all 4 clear response buttons (`Yes, it works now`, `No, I still need help`, `I don't understand`, `Contact IT Support`). |
| Equipment (`Assets & Custody`) | Table showing `HANDOVER_PENDING_ACK`, `PENDING_EMPLOYEE_ACK`, and button `Acknowledge Custody` | Legalistic/technical custody jargon; no obvious button for an employee to request or return equipment from `My Equipment`. | Added top action bar (`Request New Equipment`, `Return Equipment`, `Report Damaged Equipment`), clear status badges (`Confirmed` / `Waiting for Your Confirmation`), and `Confirm Equipment Received` button. |

### 2.3 IT Support Dashboard (`IT_ADMIN`)
| Location | Baseline Text / Behavior | Usability Problem | Remediation Implemented |
| :--- | :--- | :--- | :--- |
| Queue navigation | Single flat ticket list with raw dropdown filters | Hard to immediately separate newly assigned requests, personal workload, urgent items, and pending approvals. | Added `Quick Work Views` on `Support Overview` and quick filter pills (`All Requests`, `New Requests`, `Requests Assigned to Me`, `Requests Needing Attention`, `Completed Requests`). |
| Request detail layout | Mixed raw JSON logs, AI summary, and requester metadata without structured triage questions | IT staff had to scan multiple blocks to see waiting time, approval status, and recommended next action. | Added structured **Essential IT Context Grid** (`Who Needs Help`, `How Urgent`, `Waiting Time`, `Approval Required?`, `Recommended Next Step for IT`) at the top, plus expandable `<details class="tech-disclosure">` (`Show Technical & Diagnostic Details`) preserving raw status, SBU, SLA timestamp, AI confidence, and full `AIActionLog` JSON. |
| Equipment lifecycle form | Always-expanded raw form (`handover`, `takeover`, `Assignee employee ID`) | Cluttered the inventory table with raw action slugs. | Placed inside an expandable IT disclosure section with descriptive labels (`Assign to Employee`, `Prepare Equipment Handover`, `Start Equipment Return`, `Complete Return to Stock`). |

### 2.4 CTO Dashboard (`CTO`)
| Location | Baseline Text / Behavior | Usability Problem | Remediation Implemented |
| :--- | :--- | :--- | :--- |
| CTO Escalation tab | Only showed a 5-column table of `ESCALATED_TO_CTO` tickets (`Ticket`, `SBU`, `Severity`, `Title`, `Escalation Reason`) | Lacked executive summary metrics, equipment/SLA overview, division (`SBU`) breakdown, and plain business-impact framing. | Added **Executive Support Overview** with 6 management KPIs (`Total Support Requests`, `Requiring CTO Attention`, `Waiting for Approval`, `Delayed Requests`, `Equipment Assigned`, `Solved / Guided by AIIT`), division breakdown badges (`bySbu`), quick jump pills, and explicit **Business Impact & Reason** column on escalated issues. |

### 2.5 AI Communication, Notifications & Error Messages
| Area | Baseline Text / Behavior | Usability Problem | Remediation Implemented |
| :--- | :--- | :--- | :--- |
| `DeterministicMockAIOrchestrator` (`packages/connectors/src/index.ts`) | Used phrases like `Autodiscover / IMAP (993 SSL/TLS) and SMTP (587 STARTTLS)`, `Diagnostic check completed in safe read-only mode`, `AD write action ... dry-run`, and English-only keyword matching | Too technical for non-IT users; did not understand Bangla or Banglish descriptions. | Rewrote all AI responses into short, friendly, numbered Grade 6–8 troubleshooting steps, added Bangla + Banglish comprehension and Bangla response generation when the user writes in বাংলা, preserved credential safety warnings, and improved the AI-unavailable fallback message. |
| Notifications (`ticket-workflow.ts`, `app.ts`, `notification-worker.ts`) | `[REQ-2026-1001] Ticket update: RESOLVED_PENDING_CONFIRMATION` and `Status: ASSIGNED_TO_IT` | Sent raw uppercase database enum strings in email/in-app notification subjects and bodies. | Replaced with human-readable subjects and bodies explaining what happened and whether user confirmation is needed, plus added `Mark as Read` buttons in the UI while preserving internal contract hooks. |
| Error messages (`server.ts`, `i18n.js`) | `API unavailable or invalid response. Check the API service and retry.`, `Request failed with status 403`, `Description must be between 10 and 5000 characters` | Blamed the user or instructed them to "Check the API service". | Centralized `friendlyError()` explains what happened, what to try next, and how to reach IT Support in both English and বাংলা without exposing stack traces or changing HTTP status codes. |

---

## 3. Accessibility & Mobile Audit Findings

1. **Color Contrast**: Baseline `--muted: #696a75` on `--paper: #f5f4f0` yielded ~`4.78:1` (borderline on tinted cards), and `--violet: #7051db` on white yielded `4.36:1` (slightly below WCAG 2.2 AA `4.5:1` for normal-sized button text). **Fixed**: Darkened `--ink` to `#1d1e24` (`15.1:1`), `--muted` to `#50515c` (`7.0:1`), and `--violet` to `#5d3ec9` (`5.95:1` with white text).
2. **Status Indicators**: Previously relied primarily on badge background color plus uppercase code. **Fixed**: Every status badge now includes a distinct non-color symbol (`●`, `◐`, `!`, `⧗`, `▲`, `✓`, `↻`) alongside plain text and the 4-step progress bar.
3. **Bangla Typography & `<html lang>`**: Added Noto Sans Bengali / Kohinoor Bangla / Bangla Sangam MN fallback font stack, `1.72` line-height for `html[lang="bn"]`, and automatic `document.documentElement.lang` synchronization (`en` / `bn`).
4. **Touch Targets & Mobile Drawer (`390×844`)**: Increased button and input `min-height` to `42px–44px`, ensured responsive single-column stacking at `390×844` and `768×1024` with zero horizontal page overflow, and preserved `Escape` key closing + `inert` background focus management on the mobile navigation drawer.
