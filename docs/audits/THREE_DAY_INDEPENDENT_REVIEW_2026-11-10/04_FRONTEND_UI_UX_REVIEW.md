# 04 — Frontend, UI/UX, Responsiveness & Accessibility Review

**Audit Date:** November 10, 2026  
**Audited Code Revision:** `codex/day4-enterprise-auth-security` (`5d42b59`)  
**Inspected Targets:** Live `http://127.0.0.1:3000/` and `http://127.0.0.1:3000/app` (read-only) + Isolated Chromium E2E Suite (`20/20` passed across `portal.spec.ts`, `audit.spec.ts`, and `oidc.spec.ts`)  

---

## 1. Frontend Architecture & Surface Separation

The web application is served by a lightweight native Node `http` server (`apps/web/src/server.ts`) that exposes two distinct user-facing surfaces and a same-origin `/api/*` reverse proxy:

1. **Public Editorial Landing Page (`GET /`, `apps/web/src/landing.ts` + `apps/web/public/public.js`):**
   - Warm editorial aesthetic (`--paper: #f5f4f0`, `--ink: #22232a`, `--violet: #7051db`) with skip-link (`Skip to content`), interactive 3-stage workflow preview (`01 Request`, `02 Intelligence`, `03 Resolution`), 6 capability cards, 7-step service journey, role-preview tabs with keyboard arrow-key support (`ArrowRight`/`ArrowLeft`), honest `<details>` security disclosures, and the signature glass-and-dot-matrix AIIT footer (`#dot-wordmark` `<canvas>` with CSS `.wordmark-fallback`).
   - Canvas dot-matrix renderer (`apps/web/public/public.js:48-125`) caps `devicePixelRatio` at `2`, groups drawing operations by fill style, suspends animation via `IntersectionObserver` and `visibilitychange` when offscreen/hidden, respects `prefers-reduced-motion: reduce`, and cleans up observers on `pagehide`.
2. **Operational Workspace Portal (`GET /app`, `apps/web/src/server.ts:210-870` + `apps/web/public/portal.js`):**
   - Provides role-tailored navigation and views for `EMPLOYEE`, `CUSTOMER`, `IT_ADMIN`, and `CTO`:
     - **Workspace Overview (`#tab-overview`):** Authorized summary metrics, status distribution meters, and quick-action shortcuts.
     - **AI Assistant (`#tab-assistant`):** Interactive prompt composer that creates a real tracked ticket via `POST /api/tickets` and displays the deterministic mock AI recommendation with explicit simulation labeling.
     - **Service Catalog (`#tab-catalog`):** Displays the 6 service categories with SLA targets and "Request this service" buttons that prefill `#tc-category` in `#tab-create`.
     - **My Tickets / All SBU Queue (`#tab-tickets`):** Filterable (search, status, severity), paginated ticket list + split-pane ticket detail view (`#ticket-detail-container`) with AI triage box, status transition controls, CTO escalation form, approval history, public/internal comment composer, and immutable event timeline.
     - **Submit Request (`#tab-create`):** Ticket creation form (`#create-ticket-form`).
     - **CTO Escalations (`#tab-cto-escalations`):** Dedicated executive view for `ESCALATED_TO_CTO` tickets (`IT_ADMIN` and `CTO`).
     - **Approvals (`#tab-approvals`):** Pending/decided approval table with client-side + server-side mandatory justification notes (`IT_ADMIN` cannot see decision buttons for `CTO`-required approvals).
     - **Equipment & Custody (`#tab-assets`):** Assigned SBU assets with one-click `Acknowledge Custody` for `ASSIGNED` items awaiting acknowledgment.
     - **Notifications (`#tab-notifications`):** In-app notification feed with delivery status badges and error recovery retry button.
     - **Knowledge Base (`#tab-kb`):** Searchable approved KB articles.
     - **Audit & System Health (`#tab-audit`):** Live component health JSON viewer + `CTO`-only security/governance audit log table.

---

## 2. Live Localhost vs. `5d42b59` Codebase Discrepancy (`DEF-009`)

During our read-only HTTP inspection of the running processes on `http://127.0.0.1:3000` (PID `31631`) and `http://127.0.0.1:4000` (PID `31630`), we confirmed a significant operational discrepancy:

- **`GET http://127.0.0.1:3000/api/auth/config` returned `401 UNAUTHORIZED`** on the live running port, whereas in the current codebase (`apps/api/src/app.ts:305-322`), `/api/auth/config` is a **public unauthenticated endpoint** introduced in Day 4 that returns `{ mode: "dev_oidc", developmentLoginAllowed: true, enterpriseLoginAllowed: false }`.
- **`GET http://127.0.0.1:3000/app` on the live running port** served an older inline `<style>` block (`--bg-primary: #0b0f19`), whereas `apps/web/src/server.ts` on `5d42b59` links `<link rel="stylesheet" href="/assets/design.css">` and `<script src="/assets/portal.js" defer></script>`.
- **Root Cause:** The background `node` processes on ports `3000` and `4000` were started on November 8 and never restarted after the Day 2, Day 3, and Day 4 commits. In accordance with the audit preservation rules, we did **not** kill or restart those live processes, and we verified the current `5d42b59` UI using isolated disposable loopback servers (`scripts/e2e-server.ts` / Playwright Chromium).

---

## 3. Responsiveness, Accessibility & Session Hygiene Verification

| Check | Tested Viewports / Conditions | Result | Evidence |
|---|---|---|---|
| **Responsive Layout & Zero Horizontal Overflow** | `320px`, `390px`, `768px`, `1024px`, `1440px`, `1920px` CSS widths | **PASS** (`scrollWidth <= innerWidth` across all 6 widths) | `tests/e2e/audit.spec.ts:69-76`, `09-test-e2e.log`, `evidence/screenshots/` |
| **Mobile Navigation & Keyboard Drawer Control** | `< 768px` mobile drawer (`#app-menu-toggle`), `Escape` key close, `inert` attribute when hidden | **PASS** | `apps/web/public/portal.js:18-45`, `tests/e2e/audit.spec.ts:69-76` |
| **Color Contrast & Focus Visibility** | Sampled primary text, muted text, badges, and `:focus-visible` `3px solid #a38be8` outline | **PASS** (Sampled text contrast meets WCAG AA $\ge 4.5:1$) | `apps/web/public/design.css:3`, `tests/e2e/audit.spec.ts:100-112` |
| **Stale Async Response Protection** | Rapid ticket switching (`AU09`), slow initial data load during early navigation, and cross-session user switching | **PASS** (Generation counters `sessionEpoch` & `detailRequestId` discard stale responses) | `apps/web/src/server.ts:375-420`, `tests/ui.test.ts:45-75`, `tests/e2e/audit.spec.ts:77-87`, `tests/e2e/portal.spec.ts:44-65` |
| **Truthful Simulation & Outage Banners** | Header status badge (`MOCK MODE`), AI recommendation box, and upstream API 502 outage | **PASS** | `apps/web/src/server.ts:245-260`, `tests/ui.test.ts:8-35` |

---

## 4. Confirmed Frontend & UI/UX Defects

1. **`DEF-006` (MEDIUM / P2) — Service Catalog Custom Form Schema Fields (`formSchema`) Not Rendered in `#create-ticket-form`:**
   - **Location:** `apps/web/src/server.ts:292-315` and `apps/web/public/portal.js:95-125`.
   - **Evidence:** Every `ServiceCategory` in `/api/catalog` defines structured `formSchema` fields (e.g., `cat-outlook-config` defines `osPlatform` and `outlookVersion`; `cat-ad-account` defines `targetAdGroup` and `businessJustification`; `cat-hardware-incident` defines `impactedSystems` and `sbuWideImpact`). However, `#create-ticket-form` only renders `#tc-title`, `#tc-category`, `#tc-severity`, and `#tc-description`, and submits `customFormPayload: {}`.
2. **`DEF-010` (LOW / P3) — Large Inline `<script>` in `apps/web/src/server.ts` & Missing `Content-Security-Policy` (CSP) Header:**
   - **Location:** `apps/web/src/server.ts:13-35, 368-866`.
   - **Evidence:** `getPortalHtml()` embeds ~500 lines of inline JavaScript (`<script>...`) and inline `style="..."` attributes, and `apps/web/src/server.ts` sets `X-Frame-Options: DENY` and `X-Content-Type-Options: nosniff` but no `Content-Security-Policy` header. Moving the remaining inline script into `apps/web/public/portal.js` will allow enforcing `script-src 'self'`.
3. **`DEF-011` (LOW / P3) —Unused Next.js / React / Tailwind Scaffolding in `apps/web/app/page.tsx` and `package.json`:**
   - **Location:** `apps/web/app/page.tsx`, `package.json:25-48`.
   - **Evidence:** `apps/web/app/page.tsx` is an unreferenced Next.js placeholder while `apps/web/src/server.ts` is the actual web server.
