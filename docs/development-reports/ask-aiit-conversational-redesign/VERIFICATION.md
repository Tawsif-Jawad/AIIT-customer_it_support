# Verification

Tested the local working tree on `development` at `187ee3d`. Built and tested with Node 26.8.1, Chromium and disposable PostgreSQL 18. The previous uncommitted work remains in place. No candidate commit, deployment, real office connection or Gemini request was made.

The [preview browser script](evidence/conversation-browser.mjs) visits the actual app and records the [results](evidence/conversation-browser.json). It exercises empty state, ordinary text with no dropdown, one-question replies, reload in the same conversation, Shift+Enter, draft persistence, no duplicate requests, file upload, Contact IT Support, a distinct equipment request and mixed-language input. It also verifies that the DNS repair notice leads to a real requester confirmation in Ask AIIT.

The browser regression also exercises a stale confirmation after the request was reopened elsewhere. The quick reply receives HTTP 409 and the assistant displays the newer IT Support state. Existing access, approval, notification and equipment checks remain enabled.

```sh
verify() {
  env -i PATH="$PATH" HOME="$HOME" TMPDIR=/tmp LC_ALL=C PG_BINDIR=/opt/homebrew/opt/postgresql@18/bin "$@"
}
verify npm run build
verify npm run lint
verify npm test
verify npm run test:security
verify npm run test:staging
verify env AIIT_E2E_PORT=4184 DB_REQUIRED=true npm run test:e2e -- --output=/tmp/aiit-chat-e2e
verify env AIIT_E2E_PORT=4185 npm run test:e2e:postgres -- --output=/tmp/aiit-chat-pg
```

| Check | Result |
| --- | --- |
| Build, type check and lint | PASS |
| Full Node suite | 319 passed |
| Security suite | 55 passed |
| Standard Chromium with disposable PostgreSQL automation cases enabled | 37 passed, 1 mode-specific skip |
| PostgreSQL Chromium | 22 passed, including the mode-specific skip |
| Staging rehearsal | 1 passed |
| Focused assistant retest after final interaction refinements | Passed in both JSON and PostgreSQL browser modes |
| Final isolated preview walkthrough | Passed, including real synthetic DNS recovery and requester closure |

The final evidence capture used the updated preview and desktop, tablet and mobile viewport checks. The regression suites exercise the unchanged request, approval, equipment and access boundaries alongside the new conditional status action.
