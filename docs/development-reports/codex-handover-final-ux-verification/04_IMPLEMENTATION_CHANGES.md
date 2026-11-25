# Implementation changes

| Files | Change |
| --- | --- |
| `tests/integrity.test.ts` | Exercises the real verifier in a disposable directory. Checks the active-config refusal, child launch failure and evidence preservation. |
| `tests/e2e/portal.spec.ts` | Waits for the exact support-request creation response and the application-driven navigation. |
| `apps/web/src/landing.ts`, `apps/web/public/public.js`, `apps/web/src/server.ts`, `apps/web/public/design.css` | Public and workspace English/Bangla improvements, translated examples and accessible labels, shared language preference and plainer landing copy. |
| `apps/api/src/knowledge-localization.ts`, `apps/api/src/app.ts`, `apps/web/src/server.ts`, `apps/web/public/portal.js` | Built-in help translations tied to the exact source version, localized search and refresh on language change. |
| `apps/api/src/app.ts`, `apps/api/src/ticket-workflow.ts` | New requester intake notices use the submitting portal's language preference. |
| `tests/ux-plain-language.test.ts`, `tests/ui.test.ts` | Covers landing language response, approved help version fallback and Bangla intake copy. |
| SOCC `bridge/bridge.mjs` and `bridge/bridge.test.mjs` | A generic approval cannot trigger a privileged SOCC repair. The bridge posts a plain-language recovery or verification-failure comment after checking SOCC. |
