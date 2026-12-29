# Localization and accessibility

The public page uses English by default and offers বাংলা. Its language, examples, accessible labels and workspace previews switch with the saved portal preference. Translations for the three built-in help guides are applied only when their approved source text matches. Updated or custom guides use their authored text. New intake notices use the requester's browser selection. Existing notices and audit entries stay in their stored language. New notifications from other events, including workflow/approval and worker events, still require localization.

All new Bangla in the landing page, preview interactions, help guides and new intake notification templates requires native-speaker review. Prior Bangla portal and mock troubleshooting text still requires the review listed in the original coverage report. Deterministic tests cover English, Bangla and Banglish input. Live-provider behavior is unverified.

Chromium sampled keyboard focus and navigation, contrast and form validation. The separate responsive run covered the landing page and four role workspaces at 390 × 844, 768 × 1024 and 1440 × 900 in both languages. Detailed evidence and screenshots are in this report directory. Automated checks cover sampled elements and flows. Screen readers, touch usability and full WCAG conformance require human testing.

Reproduce the isolated browser sample from the AIIT workspace. Start the preview in one terminal, then run the second line in another terminal.

```sh
env -i PATH="$PATH" HOME="$HOME" LC_ALL=C TMPDIR=/tmp AIIT_E2E_PORT=14173 API_PUBLIC_ORIGIN=http://127.0.0.1:14173 node scripts/e2e-server.ts
node docs/development-reports/codex-handover-final-ux-verification/evidence/verify-responsive.mjs "$(mktemp -d /tmp/aiit-responsive.XXXXXX)"
```

[Machine-readable viewport results](evidence/responsive.json) · [Bangla public mobile](screenshots/landing-bangla-390.png) · [Bangla employee tablet](screenshots/employee-bangla-768.png) · [Bangla CTO desktop](screenshots/cto-bangla-1440.png)
