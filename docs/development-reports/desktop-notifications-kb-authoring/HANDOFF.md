# Desktop notifications and help-guide authoring (handoff)

Branch `feat/desktop-notifications-kb-authoring`, based on `feat/real-device-automation` @ `fe5f16d`.
There were no live Gemini calls. Tests never show a real notification. `main`, PR #20, Draft PR #24, `.env` and the lab ports are untouched.

## 1. File map

| File | Change |
| --- | --- |
| `apps/worker/src/desktop-notifier.ts` | New: macOS, Linux and Windows notifier using `execFile` with argument arrays only, plus cooldown, quiet hours and text sanitising |
| `apps/worker/src/device-agent.ts` | Shows a notification for each confirmed alert in the telemetry reply. The notifier is on by default; pass `notifier: null` to turn it off |
| `apps/api/src/device-alerts.ts` | New: reduces confirmed opened or recovered incidents of the agent's own device to notification fields (signal, %, top process) |
| `apps/api/src/app.ts` | The telemetry reply adds `alerts`. New routes `GET /api/kb/manage`, `POST /api/kb` and `PATCH /api/kb/{id}`. `GET /api/kb` now only returns approved guides in the reader's business unit |
| `apps/api/src/kb-authoring.ts` | New: roles, business-unit rules, status transitions, version conflicts and validation |
| `packages/connectors/src/ai-runtime.ts` | `invalidateKnowledge()` clears the Gemini advisory cache |
| `apps/api/src/postgres-store.ts` | Reads every guide on the authoring routes and writes created or updated guides |
| `apps/api/prisma/schema.prisma`, migration `20261206120000_knowledge_article_status` | Adds `status` (DRAFT/APPROVED/ARCHIVED, default APPROVED) and `authorId`. Existing rows with `isApproved=false` become DRAFT |
| `apps/api/src/persistence-schema.ts` | Optional `status` and `authorId` |
| `apps/web/public/kb-manage.js`, `apps/web/src/server.ts`, `apps/web/public/design.css` | The Manage Help Guides drawer (IT and CTO only), the `#kb-manage` slot and its asset, and the styles |
| `tests/desktop-notifier.test.ts`, `tests/kb-authoring.test.ts`, `tests/e2e/ask-aiit-ui.spec.ts` | New tests |

## 2. Native desktop notifications

**When it fires:** the server confirms an incident only after a sustained breach. The agent notifies only for the `alerts` the server returns from `POST /api/terminal/agent/telemetry`, so a single-sample blip never produces a notification. A recovery produces a calm "AIIT: back to normal" message.

**Example:**

```
AIIT: High CPU usage (84%) — Chrome Helper
Open AIIT to inspect: http://127.0.0.1:3000/app
```

**Configuration** (agent environment):

| Variable | Effect |
| --- | --- |
| `AIIT_DESKTOP_NOTIFICATIONS=0` | Turns notifications off. They are on by default, and always off under `NODE_ENV=test` |
| `AIIT_NOTIFY_COOLDOWN_MINUTES` | Default 10. Applies per incident and per kind (opened or recovered) |
| `AIIT_QUIET_HOURS=22:00-07:00` | Local time. Ranges past midnight work |
| `AIIT_PORTAL_URL` | Default `http://127.0.0.1:3000/app` |

**Injection safety:**
- No shell is ever used, and no script is built from text. All text is stripped of control and bidi characters and truncated.
- **macOS:** a fixed AppleScript (`on run argv`) gets the title and body as `argv` items.
- **Linux:** `notify-send --app-name=AIIT -- <title> <body>`. If `notify-send` is missing, nothing happens.
- **Windows:** a fixed PowerShell script reads base64 text from environment variables and escapes it with `SecurityElement.Escape`.

## 3. Help-guide authoring

**Roles:** only IT_ADMIN and CTO can manage guides. Employees and customers get 403 on every authoring route, and they read approved, in-scope guides only.

**Business units:**
- An IT_ADMIN can create or edit only guides scoped exactly to their own business unit. They can see organisation-wide guides but cannot change them.
- The CTO can manage organisation-wide (`sbuScope: []`) and any business-unit guide.
- Scope accepts SBU codes or ids and is stored as codes. Legacy `sbu:` tags still count toward scope.

**Status:**
- Allowed moves: DRAFT → APPROVED or ARCHIVED, APPROVED → ARCHIVED or DRAFT, and ARCHIVED → DRAFT. An archived guide must go back to draft before it can be approved again.
- `isApproved` mirrors APPROVED.

**Versions:** each guide has a `sha256:<16 hex>` content hash, recomputed on every edit. The UI shows it as `v·<7 hex>`. Sending `expectedVersion` gets a 409 if the guide changed in the meantime.

**Audit:** each change writes one of `KB_ARTICLE_CREATED`, `KB_ARTICLE_UPDATED`, `KB_ARTICLE_APPROVED`, `KB_ARTICLE_ARCHIVED` or `KB_ARTICLE_RETURNED_TO_DRAFT`.

**Ask AIIT:** every change clears the AI advisory cache. Ask AIIT reads approved knowledge on each question, so a newly approved guide is cited on the next one and an archived guide stops being cited.

**UI:** a "Manage Help Guides" drawer in Help and Solutions, shown only to IT and the CTO, with English and Bangla labels.
- Create or edit a guide, and choose who can see it ("Organization-wide" is offered to the CTO only).
- Draft, Approved and Archived pills, with Approve, Archive and Back to draft buttons.
- A version badge on each guide.
- It uses the AIIT Calm tokens and respects reduced motion.

**Fix included:** `GET /api/kb` used to return every approved guide to everyone. It now applies the business-unit filter.

## 4. Verification (2026-12-06)

| Check | Result |
| --- | --- |
| `npm run typecheck`, `npm run lint`, `npm run build`, `npx prisma validate` | Pass |
| `LC_ALL=C LANG=C TMPDIR=/tmp npm test` | 506 of 506 pass, including 6 notifier tests and the authoring scenario on both JSON and a disposable PostgreSQL cluster |
| `AIIT_E2E_PORT=4183 npx playwright test` | 45 passed and 7 skipped (Postgres-only, as before). The new test: the CTO creates and approves a guide, an employee's Ask AIIT cites it, and the employee sees no management controls |

## 5. Owner manual test

1. `npm run dev:live` is already restarted. Open http://127.0.0.1:3000/app.
2. **Notification:** restart your agent so it picks up the new code (`npm run agent:dev`). On the first notification, macOS may ask you to allow notifications for "Script Editor" (the sender for `osascript`). Allow it in System Settings > Notifications. The next confirmed CPU or memory alert then shows a banner, and a recovery shows "AIIT: back to normal".
3. **Help guide:**
   1. Sign in as the CTO and open Help and Solutions.
   2. Open "Manage Help Guides", choose New guide, write a guide, keep "Organization-wide", choose Create guide, then Approve.
   3. Sign in as an employee and ask Ask AIIT about it. The guide appears under "From approved help guides".
