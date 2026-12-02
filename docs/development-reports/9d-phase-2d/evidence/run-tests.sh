#!/bin/sh
set -eu
export TMPDIR=/tmp NODE_ENV=test AUTH_MODE=dev_oidc MAIL_PROVIDER=mock
node --test --test-concurrency=1 tests/proactive-investigation.test.ts tests/endpoint-health.test.ts tests/storage-advisory.test.ts \
  tests/security.test.ts tests/oidc-security.test.ts tests/office-diagnostic-queue.test.ts
node --test --test-concurrency=1 \
  --test-name-pattern='^(Command Registry|Sanitization|Scenario 4 & Security|Scenario 5 & Live SSE|enrollment rechecks|Phase 5 HTTPS|Phase 6 Adversarial)' \
  tests/terminal-execution.test.ts tests/terminal-hardening.test.ts
