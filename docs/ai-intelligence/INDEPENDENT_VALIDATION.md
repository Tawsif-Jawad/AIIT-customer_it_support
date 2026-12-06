# Independent validation handover

Use source commit 5deaff609ea1879fb1a91f482bf70ced2b184241, based on PR 20 at 06a3d43b713da6a065e30f1614b903ca3127ce32. The documentation commit adds evidence and does not alter runtime source. Install with the repository's Node version and lockfile, generate Prisma, run npm run build and npm run lint. Use a disposable loopback PostgreSQL fixture and separate browser port. No existing office service is needed.

| Interface | Independent checks |
| --- | --- |
| POST /api/tickets/:id/evidence-advisory | Use the injected transport. Test out-of-unit access, policy-restricted candidates, missing serving version, stale and contradictory sealed jobs. Assert no repair job is created. |
| Staff diagnosticShadow | Enable AIIT_DIAGNOSTIC_SHADOW=1 in test. Score suggestions, clarification and escalation on independently labelled English, Bangla and mixed-language requests. Assert evidence provenance and the step ceiling. |
| GET /api/kb | Compare approved global, own-unit, foreign-unit and revoked content in PostgreSQL and JSON. Check source audit digests on ticket creation. |
| Resource-pressure CLI | Supply independent timelines on stdin with expected transitions kept in the evaluator's workspace. Include transient pressure, gaps, reorder, recovery and simultaneous signals. |
| GET /api/reports/summary | Verify staff data scope, distinct requester decisions and per-SBU provider metrics using synthetic records. |

Keep ground truth outside the implementation branch. Use the Claude audit's documents 18, 19 and 24 to define denominators, thresholds and holdout policy before running. Developer-labelled fixtures can verify contracts. Independent holdout results, official provider evaluation, native endpoint behavior and corporate acceptance require their own evidence. The home-network procedure remains on hold pending explicit owner authorization.

## Final integration handover

Use integrated runtime source 0f4bfe9da5a0e717dc69fca0672d6a2c00e834f7 for qualification. The later evaluation commit adds the development fixtures and runner. Use the frozen scoring instructions in [AI intelligence evaluation](AI_INTELLIGENCE_EVALUATION_REPORT.md). Before starting, record the independently held test inputs and labels outside the implementation worktree. Production and home-network acceptance remain separately gated.
