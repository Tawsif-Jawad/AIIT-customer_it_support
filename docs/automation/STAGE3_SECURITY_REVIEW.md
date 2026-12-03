# Stage 3 security review

- The worker dispatches by pinned runbook ID and version. It requires a live fenced claim and an allowed deterministic decision. Caller-supplied tools, targets and endpoint strings cannot modify dispatch. The Outlook action reads only PostgreSQL fixture knowledge and ticket text.
- Ticket text is redacted before persistence and can choose only a bounded topic. Synthetic automation intake excludes knowledge prose from the legacy triage suggestion. Outlook instructions are emitted only when the approved row matches the exact reviewed content. Unknown, changed or revoked knowledge causes abstention. Rendering uses escaped text or textContent.
- Existing authenticated route, Origin, CSRF, role and SBU checks protect evidence. Disabled identities, high-severity tickets and the existing injection policy block automatic execution. Staff cannot close a pending guidance ticket on behalf of its requester.
- Tests exercised malformed tool/target requests, cross-SBU reads, revocation, injected ticket language, hostile article text, revoked article approval between execution and commit, and finalization fencing. The fixture output includes no endpoint or credential taken from ticket text.

The Outlook path contains no Outlook connector, Autodiscover request, SMTP transport, credential handling, privileged operation or external network lookup. Existing production restrictions, the Grype gate and Day 14 hold continue to apply.
