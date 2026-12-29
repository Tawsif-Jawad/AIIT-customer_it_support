# AIIT — Complete Terminology & Status Mapping Inventory

This document records the centralized plain-language mappings implemented in [i18n.js](file:///Users/tawsifjawad/Documents/Work/Cutomer_IT_Support_System/apps/web/public/i18n.js), [portal.js](file:///Users/tawsifjawad/Documents/Work/Cutomer_IT_Support_System/apps/web/public/portal.js), and [server.ts](file:///Users/tawsifjawad/Documents/Work/Cutomer_IT_Support_System/apps/web/src/server.ts).

> **Architectural Rule Enforced:** Zero internal API fields, database table/column names, TypeScript enums (`TicketStatus`, `TicketSeverity`, `RoleName`, `AssetStatus`), audit event codes, or SOCC bridge contracts were renamed. All simplifications occur strictly in the presentation, notification, and AI communication layers.

---

## 1. Core Interface Terminology Mapping

| Previous Technical Term | New Plain-Language English Term | Bangla (`বাংলা`) Term | Where Applied |
| :--- | :--- | :--- | :--- |
| `Overview` (Employee/Customer) | `Home` | `হোম` | Navigation & Workspace header |
| `Overview` (IT/CTO) | `Support Overview` / `Executive Support Overview` | `সাপোর্ট সারসংক্ষেপ` / `নির্বাহী সাপোর্ট সারসংক্ষেপ` | IT & CTO workspaces |
| `Create Request` / `Create Support Ticket` | `Get IT Help` | `আইটি সহায়তা নিন` | Header CTA, Navigation, Form heading |
| `Submit Request ↗` | `Send Request & Get Help` | `অনুরোধ পাঠান ও সাহায্য নিন` | Ticket creation form |
| `Tickets` | `My Requests` (User) / `Support Requests` (IT) / `All Support Requests` (CTO) | `আমার অনুরোধসমূহ` / `সাপোর্ট অনুরোধসমূহ` / `সকল সাপোর্ট অনুরোধ` | Navigation & list headings |
| `Ticket ID` / `#REQ-...` | `Request Number` | `অনুরোধ নম্বর` | Request detail & tables |
| `AI Assistant` | `Ask AIIT` | `AIIT-কে জিজ্ঞাসা করুন` | Navigation & assistant view |
| `Service Catalog` | `Common Services` | `সাধারণ সেবাসমূহ` | Navigation & catalog cards |
| `Knowledge Base` | `Help and Solutions` | `সহায়তা ও সমাধান` | Navigation, search & assistant sidebar |
| `Assets & Custody` | `My Equipment` (Employee) / `Equipment Management` (IT/CTO) / `Assigned Equipment` (Customer) | `আমার সরঞ্জাম` / `সরঞ্জাম ব্যবস্থাপনা` / `বরাদ্দকৃত সরঞ্জাম` | Navigation & equipment views |
| `Acknowledge Custody` | `Confirm Equipment Received` | `সরঞ্জাম বুঝে পেয়েছি নিশ্চিত করুন` | Employee equipment table |
| `Approvals` | `Waiting for Approval` | `অনুমোদনের অপেক্ষায়` | IT & CTO navigation and queue |
| `SLA & Reports` | `Reports & Support Targets` | `প্রতিবেদন ও সময় লক্ষ্যমাত্রা` | IT & CTO navigation and reports |
| `SLA Breached` | `Support Taking Longer Than Expected` | `সমাধানে নির্ধারিত সময়ের বেশি লাগছে` | Reports, IT context grid, notifications |
| `CTO Escalations` | `CTO Review & Critical Issues` | `সিটিও পর্যালোচনা ও জরুরি সমস্যা` | CTO navigation & dashboard |
| `Escalate to CTO` | `Send to CTO for Review` | `সিটিওর পর্যালোচনায় পাঠান` | IT & CTO request action |
| `Audit & Connectors` | `Activity History & System Status` | `কার্যক্রম ইতিহাস ও সিস্টেম অবস্থা` | IT & CTO navigation & audit view |
| `Confirm Resolved & Close` | `Yes, it works now` | `হ্যাঁ, সমস্যার সমাধান হয়েছে` | User confirmation button |
| `Not Fixed — Reopen to IT` | `No, I still need help` | `না, আমার আরও সাহায্য দরকার` | User reopen button |
| *(Not previously present)* | `I don't understand` | `আমি বুঝতে পারছি না` | Requests simpler human help & reopens |
| *(Not previously present)* | `Contact IT Support` | `আইটি সাপোর্টে যোগাযোগ করুন` | Direct human support handoff / message |
| `AI Triage & Policy Evaluation (Confidence: X%)` | `Suggested Steps from AIIT` *(Confidence hidden from ordinary users; kept in IT expandable details)* | `AIIT-এর প্রস্তাবিত সমাধান ধাপ` | Request detail |
| `MOCK MODE` / `ALIVE` | `Support System Online` | `সাপোর্ট সিস্টেম সচল আছে` | Top status pill |
| `Retry` | `Try again` | `আবার চেষ্টা করুন` | Error panels |

---

## 2. Internal Request Lifecycle (`TicketStatus`) Mapping

All 12 internal status values verified from `packages/shared/src/index.ts` and database check constraints are mapped to plain-language labels, non-color icons, 4-step progress positions (`1..4`), and 4 explicit answers:

| Internal `TicketStatus` | Step | Icon | User-Facing Status (English) | User-Facing Status (`বাংলা`) | Who is Responsible | User Action Needed? |
| :--- | :---: | :---: | :--- | :--- | :--- | :--- |
| `NEW` | 1 | `●` | `Request Received` | `অনুরোধ গৃহীত হয়েছে` | AIIT Support Assistant | Nothing right now |
| `TRIAGED` | 1 | `●` | `Request Organized` | `অনুরোধ যাচাইকৃত` | AIIT Support Assistant | Nothing right now |
| `AI_HANDLING` | 2 | `◐` | `AIIT is Checking Your Problem` | `AIIT আপনার সমস্যা পরীক্ষা করছে` | AIIT Support Assistant | Wait a moment or refresh |
| `AWAITING_USER` | 3 | `!` | `Waiting for Your Response` | `আপনার উত্তরের অপেক্ষায়` | Waiting on You (with IT) | Reply in Messages below |
| `ASSIGNED_TO_IT` | 2 | `◐` | `IT Support Will Help You` | `আইটি সাপোর্ট আপনাকে সাহায্য করবে` | IT Support Team | None unless adding details |
| `IN_PROGRESS` | 3 | `◐` | `IT Support is Working on It` | `আইটি সাপোর্ট এটি নিয়ে কাজ করছে` | IT Support Specialist | None unless IT asks a question |
| `AWAITING_APPROVAL` | 2 | `⧗` | `Waiting for Approval` | `অনুমোদনের অপেক্ষায়` | IT Support / Approving Manager | Nothing — approval already requested |
| `ESCALATED_TO_CTO` | 3 | `▲` | `Sent to the CTO for Review` | `সিটিওর পর্যালোচনায় পাঠানো হয়েছে` | CTO & Senior IT | No action needed |
| `RESOLVED_PENDING_CONFIRMATION` | 4 | `✓` | `Problem Solved — Please Confirm` | `সমাধান প্রস্তুত — অনুগ্রহ করে নিশ্চিত করুন` | Waiting for Your Confirmation | Click `Yes, it works now` or `No, I still need help` |
| `CLOSED` | 4 | `✓` | `Request Completed` | `অনুরোধ সম্পন্ন হয়েছে` | Completed | Nothing needed |
| `REOPENED` | 2 | `↻` | `Reopened — Sent to IT Support` | `পুনরায় খোলা হয়েছে — আইটি সাপোর্টে পাঠানো হয়েছে` | IT Support Team | Optional extra details in Messages |
| `FAILED_RETRY` | 2 | `!` | `Automated Check Paused — IT Support Will Help` | `স্বয়ংক্রিয় পরীক্ষা থেমেছে — আইটি সাপোর্ট দেখবে` | IT Support Team | No action needed |

---

## 3. Service Category Mapping (`CATEGORY_FRIENDLY`)

| Internal Category ID | Original Technical Name | New Plain-Language Name (English) | Bangla (`বাংলা`) Name |
| :--- | :--- | :--- | :--- |
| `cat-internet-conn` | `Internet / Wi-Fi / VPN Connectivity` | `Internet, Wi-Fi & VPN` | `ইন্টারনেট, ওয়াই-ফাই ও ভিপিএন` |
| `cat-outlook-config` | `Outlook Configuration & Setup` | `Email & Outlook Setup` | `ইমেইল ও আউটলুক সহায়তা` |
| `cat-equipment-handover` | `Equipment Handover / Takeover` | `Request or Return Equipment` | `সরঞ্জাম গ্রহণ বা ফেরত` |
| `cat-email-provisioning` | `Official Email Account Provisioning` | `New Office Email Account` | `নতুন অফিস ইমেইল অ্যাকাউন্ট` |
| `cat-ad-account` | `Active Directory Account / Access` | `Account, Password & Folder Access` | `অ্যাকাউন্ট, পাসওয়ার্ড ও ফোল্ডার অ্যাক্সেস` |
| `cat-hardware-incident` | `Hardware / Critical IT Incident` | `Computer, Printer or Software Issue` | `কম্পিউটার, প্রিন্টার বা সফটওয়্যার সমস্যা` |
| `cat-synthetic-printer-queue` | `Synthetic Printer Queue Diagnostic` | `Office Printer Problem` | `অফিস প্রিন্টার সমস্যা` |
| `cat-synthetic-self-unlock` | `Fictional Self-Account Unlock` | `Unlock My Account` | `আমার অ্যাকাউন্ট আনলক করুন` |
| `cat-synthetic-mailbox` | `Fictional Self-Mailbox Provisioning` | `Set Up My Office Mailbox` | `আমার অফিস মেইলবক্স চালু করুন` |

---

## 4. Error Message Simplification (`friendlyError`)

| HTTP / Failure Condition | Previous Raw Error | New Plain-Language Message (English) |
| :--- | :--- | :--- |
| `401` / Session expired | `Session expired or invalid. Sign in again.` | `For your security, you have been signed out (Session expired or invalid). Please sign in again.` |
| `403` / Forbidden | `FORBIDDEN_RESOURCE` / `You do not have permission...` | `You don't have permission to perform that action. If you need access, please submit a request to IT Support.` |
| `409` / Concurrent edit | `Ticket changed` | `This request was just updated by someone else (Ticket changed). We refreshed the latest details — please review and try again.` |
| `429` / Rate limit | `Too many requests` | `A lot of requests were sent at once. Please wait a few seconds and try again.` |
| `502` / Network down | `API unavailable or invalid response. Check the API service and retry.` | `Support is temporarily unreachable right now. Please wait a few seconds and try again.` |
| `503` / AI or Auth down | `HTTP 503: Provider UNAVAILABLE` | `... — This service is temporarily unavailable. Please try again shortly, or send your request to IT Support.` |
| `400` / Short description | `Description must be between 10 and 5000 characters` | `Please describe your problem in a bit more detail (at least 10 characters) before continuing.` |
