# 02 — Audit report

## Repository state at the start (3 December 2026)

| Branch | Role | Notes |
| --- | --- | --- |
| `feature/secure-terminal-integration` | **Current release-candidate line** | Head `64e546f`, "Record Milestone 10 acceptance, corporate pilot gates and deployment rehearsal". Contains the RC validation commit `66aef9d` and already includes `development` and the M9D integration work. |
| `development` | Integration branch | Already merged into the RC line |
| `main` | Original scaffold | 3 commits. Not touched. |
| `claude/m9d-2d2a-integration` | Earlier integration thread | Not touched |
| `claude/project-thread-e0ozs6` | Phase 2D endpoint-repair work | Blocked on owner approvals. This is the branch checked out on the owner's computer. Not touched. |
| `claude/project-thread-qcakyy` | DW-2A work | Not touched |

There are no remote tags. The redesign branch `claude/project-thread-lqt1vk` starts at `64e546f`.

### Concurrent work

- The owner's computer holds several worktrees (`aiit-m9b-native`, `aiit-m9c-integration` and others) for the Codex and Antigravity milestones. They were listed and read only. Nothing was written, checked out or removed.
- The owner's VM had too little free disk to run commands there. All builds and tests ran in an isolated cloud container instead.
- The Phase 2D branch conflicts with 9C in six files, but none of those files are workspace UI files changed here. Expect a merge conflict only where `apps/web/src/server.ts` and `apps/web/public/portal.js` overlap with other UI work on those branches.

## What the workspace is built on

- `apps/web/src/server.ts` serves the portal HTML from `getPortalHtml`, including a nonce-bound inline script with the session, `apiFetch`, `switchTab` and `refreshAllData`.
- The workspace logic is in vanilla browser scripts under `apps/web/public`: `portal.js`, `assistant.js`, `terminal.js`, `i18n.js` and `workstation-embed.js`. The Next.js app is an unused scaffold.
- The CSP is nonce-based, so static assets must be allowlisted in `server.ts`. This pass adds two: `app.css` and `ui.js`.

The redesign keeps this stack and adds no dependencies.

## Baseline captured before any change

- Screenshots: sign-in, plus the employee, IT and CTO views at 1440 px and dashboards at 390 px. Stored in `screenshots/before/`.
- Browser suite on the unchanged commit: 34 passed, 7 skipped (Postgres and OIDC).
- Unit and integration suite on the unchanged commit: 351 tests. Failures depend on the environment: local PostgreSQL mailbox and startup, authenticated SMTP, and two terminal-execution scenarios. See [08](08_REGRESSION_AND_TEST_REPORT.md) for the like-for-like comparison.
- Automated accessibility and responsive sweep of the unchanged commit (4 roles × 5 widths × every view):
  - 8 view states overflowed the page at 320–768 px (the equipment table and request detail).
  - 5 view states had unlabeled equipment form fields.

## UX findings that shaped the redesign

1. **Employees met staff concepts first.** Nine navigation items, four metric cards and eleven topic cards competed with the one action most people need: describing a problem.
2. **Ask AIIT was hidden behind the form path.** The home problem box opened a classic request form. Ask AIIT, the guided path that asks one question at a time, was a separate menu item.
3. **Status language was inconsistent.** Some labels were technical (for example "AI handling") and others plain, which mixed staff and employee vocabulary.
4. **Device health had no home.** Device monitoring data only appeared inside notifications for incidents, so an employee could not check how their computer was doing.
5. **The CTO saw the IT dashboard.** It showed no decision summary, no automation effectiveness and no division impact.
6. **There was no shared visual or motion system.** Colours were inline, the landing-page stylesheet was reused for an operational tool, and motion was ad hoc, with no in-app way to reduce it.
7. **Narrow screens overflowed.** Some tables and the request detail scrolled the whole page sideways at phone widths.
