# AIIT source-of-truth audit

**November 11, 2026** · `codex/day4-enterprise-auth-security` · `5d42b59ce0484512c851ee78c0ee24f0b77c3ad8`

**Local baseline PASS. Isolated development GO. PostgreSQL runtime integration and production cutover NO-GO. Hosted acceptance blocked.**

AIIT runs native Node HTTP, TypeScript, server-rendered HTML, vanilla browser JavaScript and JSON storage. PostgreSQL/Prisma and the durable outbox are deliberately isolated. The source matches the live remote Day 4 head. No post-audit tracked source change or named remediation branch was found in local or advertised origin refs. [Architecture and Git evidence](02_ACTUAL_REPOSITORY_ARCHITECTURE.md)

The November 11 recheck gives an incorrect account of the executing architecture, workflow states, paths, test suites, and four original defect definitions. Some conclusions were independently confirmed, including the absence of PostgreSQL runtime integration and requester-only escalation intent. Its own bundled probe output contradicts several narrative claims. Available evidence does not establish the origin of the incorrect descriptions. [Discrepancy analysis](03_ANTIGRAVITY_AUDIT_DISCREPANCIES.md)

The two highest-impact workflow differences were reproduced against a disposable PostgreSQL cluster and paired JSON fixture. PostgreSQL ticket creation produced NEW/LOW without an AI decision or approval, whereas JSON produced ASSIGNED_TO_IT/MEDIUM with both. PostgreSQL CTO escalation committed a requester-only job. A separate new finding shows JSON can generate a CTO intent for a disabled account. OIDC capacity exhaustion, shared proxy limits, required-field bypass and sparse-number collision were also reproduced. [Original 13 and evidence](04_ORIGINAL_13_DEFECTS_REVALIDATION.md)

All ten pinned commands exited zero. Counts were 134 native Node tests, with 46 security and 29 DB cases rerun as overlapping subsets, plus 20 separate Playwright cases. The dependency audit reported no known vulnerabilities. Initial supplemental probe failures were retained and resolved. The operational JSON, .env, tracked tree and source refs, and both input reports passed before/after integrity checks. Current live default-port app inspection was unavailable. [Test execution and preservation](09_TEST_EXECUTION_AND_EVIDENCE.md)

Prioritize route/session parity, creation policy, CTO routing and durable worker wiring. Keep identity uniqueness, description retention, erasure and rollout scope with the owner. GitHub current-head diagnostics show a pre-execution billing lock on PRs #2–#5. December 10 remains a readiness target. [Engineering gates](12_FINAL_GO_NO_GO.md)
