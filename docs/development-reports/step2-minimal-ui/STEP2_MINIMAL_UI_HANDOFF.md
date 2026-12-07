# Step 2: Minimal UI redesign and full wiring (handoff)

Branch `claude/step2-minimal-ui`, based on `claude/project-thread-cabv1p` @ `cf41ef4` (Step 1 runtime AI).
Only `apps/web/` and UI tests changed. No change to `apps/api/`, `apps/worker/`, `packages/` or backend security logic.

## 1. Goal and file map

Goal: a calmer, simpler `apps/web/` for employees, IT staff and the CTO. Ask AIIT is wired to the Step 1 runtime AI
(`POST /api/ai/ask`) with cited, versioned knowledge and honest abstention. Proactive device health shows up for employees
and IT staff. All existing IDs, flows and invariants still work.

Created

| File | Purpose |
| --- | --- |
| `apps/web/public/insights.js` | Device health banner (employee), fleet health panel with signed evidence drawers and acknowledgement (IT/CTO), CTO reliability and AI advisory card. Per-account response guards and a short cache |
| `tests/e2e/ask-aiit-ui.spec.ts` | 8 browser tests for the new behaviour (own disposable API and web server per test) |
| `docs/development-reports/step2-minimal-ui/screenshots/*.png` | Employee home, Ask AIIT with sources, mobile, IT home, CTO home (device health data mocked in the browser) |

Modified

| File | Change |
| --- | --- |
| `apps/web/public/design.css` | New "AIIT Calm" layer appended: tokens, flat surfaces, pills, drawers, chat bubbles, citations, timeline, KPI cards, trend bars, motion, reduced motion |
| `apps/web/public/assistant.js` | Ask AIIT calls `POST /api/ai/ask` first, renders answer, safe checks, citations, abstention and an advice-only line, then continues the existing request flow. Adds `ask()` and `requestIt()` entry points, thinking indicator and stale-reply guard |
| `apps/web/public/portal.js` | Home composer (Ask AIIT on Enter; "Review request" keeps the form route), compact request timeline, staff priority queue, CTO insight card, AI provenance drawer in request detail (staff), advice note (employees) |
| `apps/web/src/server.ts` | Serves `insights.js`; adds `#device-health-banner` and `#device-health-panel` slots; `apiFetch` accepts `extendDeadlineMs` (capped at 12 s on top of the 8 s default) |

## 2. Design system and motion

Tokens (`:root` in `design.css`): colours `--c-bg`, `--c-surface`, `--c-sunken`, `--c-ink`, `--c-muted`, `--c-line`,
`--c-accent(-ink/-soft)`, `--c-good/-warn/-danger(-soft)`. Radii `--r-sm/md/lg/pill`, shadows `--shadow-1/2`, spacing `--space-1..6`.

The look uses flat white surfaces on a warm grey background, one border weight and no nested boxes. A nested `.card` becomes
a sunken panel. Status uses calm pills: `.calm-pill` with `pill-good/warn/danger/calm/muted`, and the existing `badge-*`
classes are restyled to match. Technical detail moves into `details.drawer` and `.tech-disclosure` accordions with a rotating
chevron. Every interactive element gets a visible focus ring.

Motion tokens: `--dur-1` 120 ms, `--dur-2` 200 ms, `--dur-3` 320 ms, `--dur-4` 480 ms; `--ease-out`, `--ease-in-out`,
`--ease-spring`; `--stagger` 40 ms. These keyframes are used:

| Keyframe | Used for |
| --- | --- |
| `aiit-view-in` | View and tab changes |
| `aiit-rise` | Card and KPI entrance, staggered |
| `aiit-msg-in` and `-user` | New chat messages only |
| `aiit-dot` | Thinking indicator |
| `aiit-banner-in` | Health banner and toasts |
| `aiit-drawer-in` | Drawer reveal |
| `aiit-grow` | Trend bars |
| `aiit-pulse` | Items that need attention |

Buttons also lift on hover and press down slightly when clicked.

Reduced motion: the existing global rule already removes all animation and transition. A new explicit block also removes
the new animations, hover lifts and press scaling, and shows the thinking dots as static dots. A browser test checks that
chat messages and views report `animation-name: none` under `prefers-reduced-motion: reduce`.

## 3. Wiring

**`POST /api/ai/ask`** (`assistant.js` `askAiit`):
- When there is no open request and no required question pending, a sent message goes to `/api/ai/ask` as
  `{ message, history }`. `history` holds the last 12 turns as `user`/`assistant`, each at most 2000 characters. The
  deadline is 15 s.
- The reply is reduced to display fields and saved in the tab's `sessionStorage` with the conversation:
  answer, disposition, escalation, abstained, follow-up, up to 4 safe checks, up to 5 citations, and provider, fallback and
  latency for staff.
- `NEEDS_CLARIFICATION` shows the single AI question and waits. The next reply is combined with the first message.
  Clarification is asked at most once.
- Every other result continues the existing flow: required fields one at a time, then the request is sent. While a required
  field question is pending the AI follow-up is hidden, so only one question shows at a time.
- If the API fails or times out, a plain notice appears and the existing flow continues. In workstation embed mode Ask AIIT
  is skipped, because the API's workstation allowlist denies `/api/ai/*`.
- Stale replies are dropped: `askSeq` changes on New conversation, sign-out or account change, and the reply is ignored
  unless the sequence and account still match. `apiFetch` also rejects responses from an older session.
- Every answer carries a line saying it is advice only and nothing was changed on the device. It says IT or senior IT
  leadership will review when the API escalates. `repairAuthorized` is never shown as anything but false.

**Citations:** a "From approved help guides" list. Each entry shows the title and a version pill (`v·<7 hex>` for content
hashes, full version on hover), and expands to show the excerpt. If the answer abstained, it says no approved guide matched
and AIIT will not guess. Uncited general advice is labelled as general guidance.

**Device health** (`insights.js`):
- Employees see one banner from `GET /api/device-health`, using `healthPosture`, `status` and `proactiveIncidents`. Plain
  states are Healthy, Watching, Needs attention, Recovered and Offline. When something needs attention there are two actions:
  - **Inspect with Ask AIIT** opens Ask AIIT and sends a question about the incident.
  - **Ask IT Support** collects the support details and sends a request.
- IT staff and the CTO get a fleet panel from the same single read: posture counts and open incidents.
- Each incident is a drawer with severity, technical summary, signed sample count, the metrics snapshot as "Signed telemetry
  evidence", suggested read-only diagnostics and recovery state.
- **Acknowledge** calls `POST /api/device-health/incidents/{id}/acknowledge`. "Review approvals" and "Repair approval and
  revocation" open the existing policy-gated approval and revoke controls.

**CTO overview:**
- Existing KPIs remain, with a new card. Its figures come from the latest 100 audit records and up to 100 recent requests:
  on-target rate (`/api/sla/status`), AI conversations, audited AI runs, grounded share, fallback share, live model share,
  average AI time, and a 7-day requests trend.
- Request detail for staff gains an "AI advisory provenance" drawer from the `AI_HANDLING_STARTED` event: provider, model,
  pinned version, prompt, fallback, latency, usage and cited versions.

## 4. Verification (2026-12-06)

- `npm run typecheck`, `npm run lint`, `npm run build`: pass.
- `LC_ALL=C LANG=C TMPDIR=/tmp npm test`: 458 / 458 pass. In one earlier run a PostgreSQL contention test
  (`m9c-persistence-contention`) failed on result ordering. It passed 3/3 alone and in the full rerun. No backend file
  changed.
- `npx playwright test`: 41 passed, 7 skipped (Postgres-only, the same 7 as baseline). Baseline before this step was
  33 passed. The 8 new tests cover:
  - home composer to Ask AIIT, with citations and version pills, and persistence after refresh;
  - one clarifying question, with history roles sent;
  - credential exclusion, and fallback when `/api/ai/ask` returns 503;
  - a slow reply from a signed-out session never reaching the next account;
  - a Bangla conversation under reduced motion;
  - the employee health banner opening Ask AIIT, and IT evidence drawers with acknowledgement;
  - the CTO AI and reliability card;
  - the staff AI provenance drawer, which employees do not see.
- Existing flows are covered by the existing browser tests:
  - Ask AIIT draft persistence, and "Ready for you to check" closure and reopen with the stale 409;
  - English/Bangla toggle with draft kept;
  - mobile 320–1440 px layout and keyboard;
  - role boundaries;
  - stale detail responses.
- Workstation embed mode is covered by `tests/workstation-embed.test.ts`.

## 5. Run and preview locally

```bash
LC_ALL=C TMPDIR=/tmp node scripts/e2e-server.ts
```

That serves a disposable loopback API with the web app at http://127.0.0.1:4173/app (no `.env`, fixture data). Sign in
with `employee@example.test`, `it@example.test` or `cto@example.test`. To use your normal stack instead:

```bash
AIIT_AI_PROVIDER=deterministic npm run start:api
```

```bash
NEXT_PUBLIC_API_URL=http://127.0.0.1:4000 WEB_PORT=3000 npm run start:web
```

## Known limitations

- Workstation embed mode cannot reach `/api/ai/ask` or `/api/device-health` because the API's workstation route allowlist
  denies them. The embed keeps the previous local flow. Allowing them is an API change for a later step.
- Device health on a fresh fixture has no enrolled devices, so the banner and panel stay empty until an agent reports
  telemetry. The screenshots mock that response in the browser.
- Ticket detail does not show citation titles, because `GET /api/tickets/{id}` returns only cited article IDs and versions.
  Staff see those in the provenance drawer.
- CTO AI metrics come from the latest 100 audit records (what `/api/audit-logs` returns), not all-time totals.
- The inline base `<style>` in `server.ts` stays for CSP/test compatibility. The new look is a layer in `design.css`, not a
  rewrite of the older rules.
