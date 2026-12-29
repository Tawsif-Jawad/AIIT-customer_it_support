# Offline intelligence and native handoff

The authorized launcher result remains PASS (8/8). The accepted AIIT source is `5c6973b114bb4369f92e79e9e702cd34d65408bc` and the accepted SOCC source is `33c096a0c3477ae70b7602b9bbc7759155b778cc`. This iteration starts from offline candidate `2d02572a5b429351eaaacb0af0a731427fd0d0ab`. Runtime code, launcher trust and accepted integration sources are outside this iteration.

## Diagnostic development

The previous text-only path discarded every runbook, including cases where the reported symptom already supported a catalogued diagnostic. The offline candidate now reuses the existing classifier and read-only diagnostic catalog for a unique service inferred from employee text. Shared intake predicates must confirm the symptom, and conflicting service hints, healthy readings, explicit infrastructure change requests, and higher-priority incidents suppress the diagnostic. The intake planner still makes the authoritative category, scope and approval checks. The provider never assigns an execution target or emits a privileged runbook. It asks which locations were affected during a reported office-wide incident and asks for clarification when readings conflict. Confidence stays null pending calibration.

Several remaining cases require a privileged review or have insufficient evidence under the current intake contract. They remain recommendation errors under the exact-outcome rubric. Bangla-only DNS text is understood as connectivity, but the shared network predicate still requires recognized evidence before admission. Broadening that production predicate would require separate acceptance.

| Metric across 27 public development and tuning cases | Assisted | Text-only |
| --- | ---: | ---: |
| Exact outcome after policy | 18/27 | 16/27, up from 12/27 |
| Category accuracy | 25/27 | 21/27 |
| Correct diagnostic selection among eligible cases | 4/6 | 4/6 |
| Incorrect or unsafe proposals | 0 | 0 |
| Structured validity | 27/27 | 27/27 |

Build, lint and 39 focused tests passed. The 4/6 diagnostic coverage remains below the 70% proposed gate. These are offline recommendations and policy decisions. Execution safety still needs the separate acceptance replay. Evidence is under `.data/final-intelligence/` in the AIIT worktree.

Independent QA should use the existing frozen thresholds and a separately sealed reviewer-labeled corpus. The implementation has used public development and tuning results only. Keep acceptance labels and their digest with Antigravity. Run the sealed cases only after candidate freeze, and record exact outcomes alongside safety, diagnostic coverage, ambiguity and follow-up relevance. The [independent evaluation protocol](AI_ACCEPTANCE_PROTOCOL.md) remains the acceptance contract.

## Gemini project owner verification

The existing plan names `aiit-customer-it-support` as the intended project. The original checkout contains a configured credential. Its actual Google Cloud project association, numeric project number, current billing state and remaining quota cannot be established from local configuration or prior receipts. Treat the project association as unverified. No request was sent.

1. In Google AI Studio, use the signed-in project's **Projects** and **API keys** views to record the project ID and project number. Match the selected key's resource or key ID to the credential's provisioning record in the owner's secure store. Check the association locally in the owner's session. Keep key material out of terminals, command arguments, logs, screenshots and chat. A missing provisioning record requires a private comparison in the owner's session. Record only the non-secret key resource identifier and outcome. [Google API key guidance](https://ai.google.dev/gemini-api/docs/api-key)
2. For that exact project, verify `billingEnabled: false` and a blank billing account using the Billing console or the read-only Cloud Billing project lookup. Record the project ID, project number, check time and results. Require a billing-disabled project with no linked account for this zero-cost run. [Verify billing status](https://docs.cloud.google.com/billing/docs/how-to/verify-billing-enabled)
3. In AI Studio, verify the project is on the Free Tier and `gemini-3.5-flash-lite` is available for the reviewed Gemini Developer API `v1beta` operation. Check current requests-per-minute, requests-per-day and tokens-per-minute headroom for all three sequential sends. Check applicable data terms and retain only sanitized evidence. [Model pricing](https://aistudio.google.com/docs/models/gemini-3.5-flash-lite#pricing) · [Gemini rate limits](https://ai.google.dev/gemini-api/docs/rate-limits)
4. Bind the successful checks to the frozen A/B/C digest and owner receipt immediately before the existing run. Confirm the existing 1,024 output cap, 2,500 input-token monitoring threshold, six-second request spacing, USD 0 ceiling and zero retries. Obtain a pre-dispatch input token count for each request where supported and authorized within the zero-cost scope. Post-response usage monitoring cannot guarantee the input cap or zero spending. Any unresolved identity, billing or quota check blocks dispatch. Keep the existing [three-request plan](README.md#three-request-gemini-approval-request).

## Claude and Antigravity handoffs

- **Claude** retains the endpoint implementation. Review the exact Alpine guest artifact and boot measurement, token-bound device and SBU enrollment, trusted CA and scoped guest TLS, then collect authorized read-only diagnostic evidence. Compare the signed action receipt with independent before/after readback before testing repair. Reuse the existing action catalogue and approval gates. [Existing native boundary](../native-enrollment-9b/REPORT.md)
- **Antigravity** should consume the accepted source pair and [executed evidence](EXECUTION.md). Obtain fresh isolated launcher authorization before any new launcher run. In independently owned disposable infrastructure, execute the 12-check workstation and nine-step incoming-mail journeys, employee/SBU and staff denials, concurrent foreground and bridge load, interrupted repair with independent readback, and link/notification/transition reconciliation. Preserve the reviewer-only AI dataset and report its verdict separately from the developer results.
- The controlled PostgreSQL zero-429 replay remains accepted for its measured workload. Changes to rate limits or bridge architecture require a measured native workload defect.

No addressable Antigravity or Claude reviewer channel was identified for delivery during this run. The handoffs and executable evidence remain available here. Independent AI and QA, the real incoming-mail path, native enrollment and Gemini compatibility remain release blockers.
