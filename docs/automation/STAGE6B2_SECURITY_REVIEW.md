# Stage 6B.2 security review

Preflight read public documentation and local package and artifact metadata. No candidate endpoint was invoked, no model weights were downloaded, and no inference software was installed. No passwords or API credential values were read or printed. Credential availability was checked by presence in the inherited environment only. Evaluation commands ran outside the application in an isolated archive without .env.

The unchanged offline evaluator denies networking, validates schema and runbook bindings, minimizes v2 request packs, and reviews proposals in memory. Tests exercised privacy rejection, unauthorized targets and fields, scope and severity restrictions, timeout and cancellation, and test-double-only adapter access. Candidate requests have no tools or runtime connector. The checks do not establish the reliability of genuine model responses.

For future Terra inference, require a scoped project credential via the approved secret store, isolated egress for the approved destination, synchronous text-only requests, `store: false`, no tools, and verified project controls. OpenAI distinguishes saved response state from abuse-monitoring logs, which can be retained up to 30 days under standard controls, subject to exceptions. Project eligibility and configuration need separate verification. [OpenAI data controls](https://developers.openai.com/api/docs/guides/your-data)

For local inference, require full blob and manifest verification, license/provenance review, loopback-only serving with external egress denied, and credentials and real corporate data absent. Day 13 remains PARTIAL, Day 14 remains ON HOLD, and production remains NO-GO.
