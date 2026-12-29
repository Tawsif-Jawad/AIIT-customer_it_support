# Required modifications

| Priority | Sequence and acceptance evidence |
|---|---|
| P0 | No confirmed issue requires stopping safe isolated engineering. Keep formal release checks in force. |
| P1 | Define equivalent API/query/session contract and explicit transactional storage selection. Preserve public response shapes, error/status codes and role/SBU scope. Exercise every real route against both fixtures. |
| P1 | Extract shared ticket-creation policy, including category input validation, severity floor, mock AI/KB logging, human routing and approvals. Test complete commit and injected failure paths for both stores. |
| P1 | Implement active CTO notification intent with durable job and deterministic missing-recipient behavior. Add paired JSON/PG assertions for disabled CTO, concurrent transitions, recipient/channel and rollback. |
| P1 | Wire worker claiming, fencing and idempotent transport boundaries. Add startup/readiness checks, stale-job alerts and recovery proof. Block split-store or silent fallback behavior. |
| P2 | Render category-specific fields and field errors. Test assistant, browser category switches and direct API bypass attempts. Add monotonic ticket allocation with UTC-year display and sparse/legacy regression coverage. |
| P2 | Add trusted-proxy identity handling and dedicated login initiation controls. Bound per-client memory. Test legitimate users during saturation and verify expiry recovery. |
| P2 | Align deployed Keycloak blueprint with approved S256/redirect/grant policy. Rehearse with actual disposable Keycloak and TLS ingress. Enforce CSP and HTTPS HSTS after browser compatibility checks. |
| P2 | Agree privacy and retention controls, test least-privilege DB roles, operational migration rehearsal/rollback and notification observability. Keep corporate connectors disabled pending approval and validated credentials/infrastructure. |
| P3 | Mark structured diagnostic output as simulated. Document deployed ports/runtime revision. Review unused framework declarations and scaffold after dependency impact analysis. |

Use current native HTTP and shared domain policy. Retain existing migration history. Owner decisions govern multi-issuer identity, erasure, raw descriptions, routing defaults, and production deployment.
