# Root cause and implementation

The existing bridge repaired SOCC faults and independently checked the result, then recorded a comment and operator report. The AIIT network automation worker used a different fixture for its own decision and could assign that ticket to IT Support. There was no trusted path from the SOCC result into the AIIT request transaction. A support engineer had to record the proposed resolution manually.

The new path admits only the fixed office DNS fixture into an existing `AI_HANDLING` request. The authenticated synthetic employee, requested category, exact incident marker, loopback integration credential and SOCC observation must match. A database unique index restricts admission to one ticket per incident. For these requests the separate network worker is not scheduled. The bridge retains the existing blinded diagnosis and fixed low-risk action policy.

SOCC binds the action to AIIT's ticket ID and writes the attempt receipt and incident change together. A duplicate request for the same ticket reads the existing receipt; a different ticket is rejected. AIIT receives only the incident reference. It independently reads the configured SOCC loopback endpoint, validates the mapped employee, exact target, action, attempt, ticket and timestamps, and requires a live protocol verification result. The readback never accepts user-submitted Boolean evidence.

The existing serializable request transaction updates the ticket, writes the lifecycle event and audit, and enqueues the existing notification job. Success is `RESOLVED_PENDING_CONFIRMATION`; negative protocol readback is `ASSIGNED_TO_IT`. Replays read the stored outcome before any state change. The admitted PostgreSQL ticket version fences the write. A superseded ticket cannot be advanced by an old recovery result, even if its status still reads AI_HANDLING. The stored locale is read from the authenticated requester, with English as the default. Privileged SOCC repairs remain outside this path.

## Files changed

- AIIT schema and migration add the nullable user preference and unique DNS admission index. The shared User type and PostgreSQL persistence carry the preference.
- `apps/api/src/socc-recovery.ts`, `app.ts`, `ticket-workflow.ts` and `postgres-store.ts` implement signed-in admission, independent readback and the atomic lifecycle.
- The existing automation and notification workers gained applicable localized copy. The portal saves the language for the signed-in account and renders readable labels for DNS events.
- SOCC `server.mjs`, `scripts/integration-client.mjs`, `bridge/run.mjs`, `bridge/aiit-session.mjs` and `bridge/bridge.mjs` implement the durable receipt and replayable handoff.
- Focused regressions, isolated executable fixtures and the roadmap document the new path. Earlier handover changes are still present.

[Earlier manual repair record](../codex-handover-final-ux-verification/07_SYNTHETIC_OFFICE_VERIFICATION.md)
