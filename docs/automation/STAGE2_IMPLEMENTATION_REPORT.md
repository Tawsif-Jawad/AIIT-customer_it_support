# Stage 2 implementation report

Stage 2 implements the first read-only, fixture-backed network diagnostic. `synthetic:up` enables it in the local synthetic office. A normal JSON or PostgreSQL application startup retains the existing ticket workflow. The feature is injected by the harness alongside the exact fixture, rather than enabled by an environment variable or an endpoint supplied by a user.

## Workflow

Eligible employee ticket intake invokes deterministic triage. When the proposed tool and category match the network runbook and the existing severity and approval policy permit it, intake holds the ticket in AI_HANDLING and queues one run. PostgresRequestStore writes the ticket and existing history, then calls the direct automation repository on the same transaction. The composite foreign key and unique ticket key prevent orphan, cross-scope and duplicate runs. If admission fails, the ticket, run and associated writes roll back.

The worker claims due rows with SKIP LOCKED, a fresh token and a 10-second lease. Each claim persists one attempt, and dispatch and finalization recheck the ticket version, active employee, SBU, category, severity and exact enabled runbook and fixture. A two-second adapter deadline, a one-second reobservation delay, a two-attempt budget and a 30-second overall deadline bound the work. Expired claims are abandoned and receive a fresh attempt if budget remains. Result persistence, guarded ticket update, event, in-app notification intent and terminal audit commit together. A stale token or repeat finalization cannot emit another ticket effect.

The harness injects the same per-SBU network instance into the API and worker. Gateway and DNS fault controls mutate that instance with a monotonic segment revision. Each observation carries its target, fixture epoch, revision, timestamp and component states. Policies and result validation reject mismatched targets, stale or incomplete evidence, and unknown runbook versions. The former mock planning hint no longer reports healthy component results.

An initial healthy observation routes the ticket to IT. A sustained DNS or gateway fault is preserved with guidance and handed to IT. A fresh healthy observation can offer confirmation only after a prior, matching fault with an older revision in the same run. The existing ticket API handles closure, rejection, and CTO escalation.

## API and UI

- `GET /api/tickets/:id/automation-runs` lists up to the single run for that ticket.
- `POST /api/tickets/:id/automation-runs` validates an empty body and an idempotency key, then returns the existing intake run for the employee owner. All valid keys converge on the immutable ticket singleton. A previously ineligible or pre-Stage-2 ticket returns 409.
- `GET /api/automation-runs/:id` uses the parent ticket ACL and returns scoped evidence.
- `POST /api/automation-runs/:id/cancel` cancels queued or retry-pending work transactionally and routes the ticket to IT. A running or completed run returns 409; repeating a cancellation is safe.
- Ticket detail includes the current run, message, and attempts when the feature is enabled. The portal renders evidence and a refresh action and reuses the existing employee feedback controls.

## Stage 1 decisions refined

Stage 2 has one admission per ticket lifetime. Intake is the only creation path, and the request endpoint is a replay surface. A cursor, stored request-key digest, and additional generations can wait for a distinct rerun use case. Admission states appear in transaction history; the first persisted run state is QUEUED. The migration adds AutomationRun, AutomationStepAttempt and AutomationPolicyDecision. No privileged action is registered, so the execution receipt and approval changes remain reserved for a separately reviewed milestone. NEEDS_RECONCILIATION remains a reserved, nonclaimable state. The existing Ticket.version implements the ticket guard. No scope expansion or owner authorization is needed for these refinements within the approved read-only harness.

See [test evidence](STAGE2_TEST_EVIDENCE.md), [security review](STAGE2_SECURITY_REVIEW.md), and [remaining gaps](STAGE2_REMAINING_GAPS.md).
