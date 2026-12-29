#!/bin/sh
set -eu
export TMPDIR=/tmp NODE_ENV=test AUTH_MODE=dev_oidc MAIL_PROVIDER=mock
# Phase 2D.1 suites
node --test --test-concurrency=1 tests/repair-authorization.test.ts tests/repair-approval-http.test.ts tests/bounded-cleanup.test.ts
# Phase 2C.2 bounded suite (unchanged selection)
node --test --test-concurrency=1 tests/proactive-investigation.test.ts tests/endpoint-health.test.ts tests/storage-advisory.test.ts \
  tests/security.test.ts tests/oidc-security.test.ts tests/office-diagnostic-queue.test.ts
# Full terminal, approval and remediation suites (includes PostgreSQL persistence and restart recovery)
node --test --test-concurrency=1 tests/terminal-execution.test.ts tests/terminal-hardening.test.ts tests/audit.test.ts \
  tests/functional-completion.test.ts tests/day2.test.ts tests/day3-remediation.test.ts
