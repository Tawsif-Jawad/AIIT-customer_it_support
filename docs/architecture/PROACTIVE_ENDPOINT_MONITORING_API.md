# Proactive endpoint health monitoring: API and event contracts

Source of types: `packages/shared/src/terminal-contracts.ts` (health types) and `packages/shared/src/agent-envelope.ts` (signing).
Server logic: `apps/api/src/proactive-monitoring.ts`. Agent collectors: `apps/worker/src/telemetry/`.

## Agent → API
`POST /api/terminal/agent/heartbeat` (existing) now also accepts optional `heartbeatTelemetry: AgentHeartbeatTelemetrySummary`
and returns `telemetryIntervalMs` (null when monitoring is disabled or emergency stop is active).

`POST /api/terminal/agent/telemetry` — device-credential authenticated, body `{ envelopes: SignedAgentTelemetryEnvelope[1..32] }`
(or `{ envelope }`). Response `200 { acceptedCount, lastSequenceNumber, openedIncidents[], recoveredIncidents[], suppressedByCooldown[] }`.
Errors: `401 INVALID_TELEMETRY_ENVELOPE`, `409 TELEMETRY_REPLAY_DETECTED`, `409 OUT_OF_ORDER_TELEMETRY`, `403 MONITORING_DISABLED|DEVICE_REVOKED`, `409 EMERGENCY_STOP_ACTIVE`.
The batch is verified atomically before any state changes. Signature: HMAC-SHA256, domain `aiit-telemetry-v1`, device-bound key, 5 min TTL, 30 s future skew.
Signals (`cpu|memory|storage|network|services`) carry only technical metadata; runaway processes are executable basenames only.

## Portal/AI-facing (SBU scoped; employee = own device only; IT/CTO = own unit)
- `GET /api/device-health` — legacy fields kept (`status`, `incident`); added `connectivity`, `healthPosture` (`HEALTHY|WATCHING|UNHEALTHY|RECOVERED|OFFLINE|UNKNOWN|REVOKED`), `signals`, `proactiveIncidents: ProactiveHealthIncidentView[]`.
- `GET /api/device-health/incidents?status=OPEN|RECOVERED&signal=cpu|…&deviceId=` → `{ items, counts }`.
- `GET /api/device-health/summary` → fleet posture counts and open incidents by signal.
- `POST /api/device-health/incidents/{pinc-…}/acknowledge` (IT_ADMIN/CTO, same unit).
Employees never receive `technicalSummary`, `metricsSnapshot`, or diagnostic ids.

## Detection rules (deterministic, no LLM)
N consecutive breaches confirm (cpu/memory 3, storage/network/services 2); separate recovery thresholds with M recovery samples;
hysteresis deadband never recovers or accumulates; one open incident per device+signal (severity only escalates); cooldown (default 900 s)
suppresses re-alert unless CRITICAL. Env knobs: `AIIT_PROACTIVE_MONITORING`, `AIIT_PROACTIVE_TELEMETRY_INTERVAL_SECONDS`, `AIIT_PROACTIVE_COOLDOWN_SECONDS`,
`AIIT_*_TRIGGER/RECOVER_PERCENT`, `AIIT_*_BREACH/RECOVERY_SAMPLES`, `AIIT_PROACTIVE_NOTIFICATION_CHANNEL`, `AIIT_PROACTIVE_DIAGNOSTIC_SBUS`.
Monitoring may queue at most one enabled LOW-risk, approval-free read-only DIAGNOSTIC (Mode A, opted-in units only); it never creates repairs.
