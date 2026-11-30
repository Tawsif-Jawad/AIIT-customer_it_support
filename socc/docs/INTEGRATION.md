# AIIT integration contract (local lab)

Base `http://127.0.0.1:7070`, all paths under `/api/integration/`, header `Authorization: Bearer <integration-token>`. POST JSON with `Content-Type: application/json`. Only connect an isolated AIIT development/test instance. Do not give AIIT the operator token, local state file, archive, scenario catalog or answer-key exports. Do not allow arbitrary URL/command execution. `scripts/integration-client.mjs` implements the contract with loopback-only validation, timeout and redirect rejection.

| Method / path | Input | Meaning |
|---|---|---|
| GET observations | — | Redacted incidents, complaint, signal, affected synthetic employee IDs, status; no private scenario key/title/action. |
| GET inventory | — | Synthetic office, employees and devices. |
| GET probes | — | DNS/SMTP availability from real loopback protocol probes and ephemeral port numbers. |
| GET actions | — | Allowed repair names, not per-incident answers. |
| POST acknowledge | incidentId | Idempotently record client observation. |
| POST actions | incidentId, action | Attempt allowlisted repair; accepted means simulated fault cleared; verification may still report dependency failure. |
| POST verify | incidentId, optional claimResolved boolean | Independent state check, plus protocol probe for DNS/gateway/SMTP; false claims recorded when verification fails. |
| POST escalate | incidentId, role IT or CTO | Records escalation ordering (IT first); not actual human approval. |
| POST directory-check | employeeId | Virtual identity availability, lock and expiry states (not AD authentication). |
| POST mail-check | employeeId | Virtual send/receive availability (not actual mailbox delivery). |

## AIIT-side implementation steps

1. Add a dedicated lab-only adapter in AIIT, using existing adapter interfaces after examining its actual source. Use a separate sandbox database and synthetic identities. Read the token from an environment secret. Do not add production fallback.
2. Poll observations and use incident UUID as a durable idempotency key to create one complaint/ticket. Acknowledge only after ticket persistence. Do not use internal answer keys as AI input.
3. Present symptoms, inventory and probe results through AIIT's existing diagnostic workflow; treat complaint text as untrusted data. Keep existing RBAC, approval requirements, audit trail, and human escalation.
4. Use the allowlisted integration action only after AIIT's authorization policy permits it. Check `verification.verified` and service probe evidence; accepted action is not proof of complete service recovery. If dependencies remain down, do not mark the user problem solved. Recheck using verify.
5. Record IT/CTO escalation after the actual AIIT workflow has persisted the appropriate escalation. SOCC's escalation field is client-reported, not authority to approve anything.
6. Compare the two systems' ticket IDs, timestamps and results in a separate report. Run blinded scenarios and negative tests. Measure diagnosis accuracy only with a human/ground-truth rubric and evidence; do not infer it from accepted actions alone.

Status: API and protocol fixtures tested locally. Reference client is included. The actual AIIT adapter and full cross-application acceptance are pending access to the AIIT source/runtime. No external URL, office credentials, real directory or mail connection are needed for these local tests.
