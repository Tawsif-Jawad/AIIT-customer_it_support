# AIIT UI/UX redesign and motion system — executive summary (3 December 2026)

## Outcome

The AIIT workspace (`/app`) has a new role-based interface, a unified design system and a motion system. Every existing workflow, API contract and authorization boundary is unchanged. The public landing page (`/`) was not redesigned in this pass.

| Area | Before | After |
| --- | --- | --- |
| Employee navigation | 9 sidebar items plus a header Sign Out button | 4 items: Home, My requests, Device health, Notifications. Profile, help, services, Reduce motion and Sign out sit in an account menu. |
| Employee home | Metric cards, a form-first problem box, 11 topic cards and five summary panels | "How can we help you today?" with an Ask AIIT composer, four suggestions, a device summary, requests needing attention and unread updates |
| Request statuses (employee wording) | Mixed technical and plain labels | The six labels in the brief, plus three plain variants for states the brief does not cover (see the information architecture doc). Backend states are unchanged. |
| Device health | Shown only inside notifications for incidents | A dedicated view with six truthful states. "Healthy" is never shown without fresh monitoring data. |
| IT support | 9 flat items | Overview, Requests, Approvals, Devices, Automation, Knowledge base and Notifications, plus an Administration group: Reports & SLAs, Escalations, Audit & system |
| CTO | Same layout as IT | An executive overview built only from live report, analytics and device-health APIs, plus a Governance group |
| Visual system | design.css shared with the landing page; inline colours | app.css tokens (colour, type, spacing, radius, elevation), components and per-view styles |
| Motion | Ad-hoc transitions | Token-based motion, an animation inventory, OS reduced-motion support and an in-app Reduce motion setting that persists |
| Accessibility sweep (4 roles × 5 widths × every view) | 13 view states with page overflow or unlabeled fields | 0 issues in English and Bangla |

## Evidence

- Browser suite: 37 passed, 7 skipped. The 7 skips are the Postgres and OIDC specs, the same as the baseline.
- Unit and integration suite: 322 passed, 4 failed, 25 skipped. All 4 failures depend on the environment (local PostgreSQL, authenticated SMTP, and two terminal-execution scenarios). They fail the same way on the unchanged release-candidate commit.
- `npm run lint` and `npm run build` (typecheck plus module verification) pass.
- Screenshots: 18 before, 18 after, 18 side-by-side comparisons, plus flows, Bangla and workstation-embed captures in `screenshots/`.
- Screen recordings in `recordings/`:
  - employee Ask AIIT
  - device health and Reduce motion
  - IT workspace
  - CTO overview
  - mobile employee

## Where to read more

1. [02 Audit report](02_AUDIT_REPORT.md): branches, release candidate, concurrent work and baseline.
2. [03 Design system](03_DESIGN_SYSTEM.md)
3. [04 Motion system and animation inventory](04_MOTION_SYSTEM.md)
4. [05 Information architecture](05_INFORMATION_ARCHITECTURE.md)
5. [06 Feature preservation matrix](06_FEATURE_PRESERVATION_MATRIX.md)
6. [07 Accessibility and reduced-motion assessment](07_ACCESSIBILITY_ASSESSMENT.md)
7. [08 Regression and test report](08_REGRESSION_AND_TEST_REPORT.md), including blocked journeys
8. [09 Performance assessment](09_PERFORMANCE_ASSESSMENT.md)
9. [10 Known limitations](10_KNOWN_LIMITATIONS.md), including pending usability testing
10. [11 Preview and startup instructions](11_PREVIEW_AND_STARTUP.md)
11. [12 Dependency fix, integration and release-readiness report](12_INTEGRATION_AND_RELEASE_REPORT.md): latest results, commits and verdict

## Branch

- Work branch: `claude/project-thread-lqt1vk`, created from the release-candidate line `feature/secure-terminal-integration` at `64e546f`.
- Nothing was merged into `main`, no other branch or worktree was modified, and nothing was deployed.
