# SOCC architecture (release candidate)

Independent local application, dedicated JSON data directory, own lifecycle and separate credentials. No AIIT repo modifications. No remote Git operations. Operator browser -> loopback Node HTTP API -> office model/fault engine -> atomic JSON store; integration clients have access to a smaller redacted API. Local DNS UDP and SMTP TCP fixtures read the active fault state. The integration-facing probe performs real DNS resolution / TCP greeting. All other health is virtual. The frontend is dependency-free HTML/CSS/ES modules, with original bilingual catalog plus new bilingual operator screens. The source has no external network dependencies.

- `server.mjs`: authenticated API, operator controls, persistence, automation scheduler and fixture lifecycle.
- `office.mjs`: office generation, scope validation, fault creation, deterministic bounded generation, metrics.
- `lab.mjs`: isolated loopback protocol fixtures.
- `scenarios.mjs`: 28 private fault definitions and allowed repair vocabulary.
- `public/`: existing dashboard plus new workspace screens and translations.
- `scripts/`: integration client, read-only demo and optional browser acceptance test.
- `*.test.mjs`: dependency-free automated regression and stress coverage.

Trust boundaries: operator knows ground truth; integration receives redacted observations and allowed actions only. Both are trusted local processes, not a hostile multi-tenant sandbox. Real office traffic is prohibited. Verification is independent of AIIT's claim but based on SOCC's model, with real probes only for limited protocols. The model is deliberately extendable: add catalog entries and translations, compatible target types, service fixture behavior and tests; keep production adapters out of SOCC. Future enterprise services should run on a dedicated isolated host/network and be independently security-reviewed.
