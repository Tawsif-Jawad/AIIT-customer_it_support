# 11 — Preview and startup instructions

There is no hosted preview. Nothing in this work was deployed, so all previews are local.

## Quick local preview (disposable synthetic data)

```bash
git fetch origin claude/project-thread-lqt1vk
git switch claude/project-thread-lqt1vk      # or: git worktree add ../aiit-ui-redesign claude/project-thread-lqt1vk
pnpm install --frozen-lockfile               # Node 26.8.1, pnpm 9.15.0
AIIT_E2E_PORT=4190 node scripts/e2e-server.ts
```

Open http://127.0.0.1:4190/app and sign in with a synthetic identity:

| Email | Role |
| --- | --- |
| `employee@example.test` | Employee |
| `customer@example.test` | Customer |
| `it@example.test` | IT support |
| `cto@example.test` | CTO |

The harness uses a temporary JSON store and mock mail. It never loads `.env` or real data.

## Normal development servers

Start the API and the web app the usual way (see `docs/DEPLOYMENT.md` and the README):

```bash
npm run dev:api
npm run dev:web
```

## Things to try

1. **Employee:**
   - Type a problem on Home and press Enter: Ask AIIT asks one question at a time.
   - Try a suggestion chip.
   - Open Device health.
   - Open the account menu, then turn on **Reduce motion**.
   - Switch to বাংলা.
2. **IT:** use the Overview queue pills, Requests, Approvals, Devices and Automation, and the Administration group.
3. **CTO:** use the executive Overview. Click a KPI card to jump to its view.
4. **Narrow screens:** resize to 390 px and use the menu button for the drawer.

## Verification commands

```bash
npm run lint
npm run db:generate && npm run build
npm test
npx playwright test --trace off
```
