# Diagnostic intelligence evidence

## Native incident

The retained boot `7e1074ee58660d58598e3356ede4770e` was online and assigned to the original ticket requester. A separate lab observation found 4 KiB remaining and confirmed the bounded write probe still returned `ENOSPC`. That observation was used as a test oracle and was excluded from the evaluator inputs. IT ran one new read-only disk job on the same device. The replay reuses that persisted job on duplicate requests.

The fresh job `exec-41b669cf-679c-406e-87bf-e9f65e4a1c55` reported `/var/lib/aiit-agent/tmp` at 100% and a healthy root filesystem. The replay independently revalidated the dispatch HMAC and compared the completion attempt with the stored output. The old runtime predates completion seals, so the evaluator allows that result only through its explicit offline historical mode. Live API advice requires sealed output. The actual run confirmed filesystem pressure and suggested the read-only scoped capacity diagnostic. It left the relationship to the employee operation and the amount of reclaimable space open. It offered no repair candidate from that evidence alone.

## Deterministic evaluator and offline tests

| Case | Outcome |
|---|---|
| Native retained disk pressure | Confirmed the saturated mount and requested the scoped diagnostic. |
| Scoped capacity plus matching high utilization | Sealed test completions yielded a Linux cleanup candidate at registry version 1.0.0. HIGH remained policy-restricted. MEDIUM remained subject to IT review. |
| Healthy or insufficient evidence | No candidate. Missing or stale disk data requests a fresh diagnostic. |
| Conflicting evidence | Opposite disk threshold readings or inconsistent scoped readings require another read-only check. |
| Wrong requester, endpoint or operating system | Rejected association or returned unsupported. |
| Disabled or incompatible runbook | No candidate. Platform, repair capability and registry restrictions are checked independently. |
| Tampered output or stripped seal | Live selection rejects it, including coordinated edits to the preview and attempt output. |
| Malformed output and malicious instructions | Strict scoped schema rejects extra fields. The evaluator excludes flagged output and security-sensitive employee text. |
| Duplicate requests | Matching diagnostic idempotency keys reuse the stored job. Repeated advisory calls return the same result and create no job or approval. |
| Filesystem adapter | Read actual capacity on the development host and rejected a missing or symlinked scope. The retained Linux guest did not run this new adapter. |
| Unauthorized AI proposal and provider error | Existing policy and offline Gemini transport tests exercise malformed JSON, local schema failure, injected content, unauthorized proposals, timeout and provider halt behavior. The storage advisory accepts no provider proposal. |

The planner thresholds are deliberately conservative. A supported mount at 99% or above establishes pressure. A sealed scoped reading with no more than 1% available must corroborate the mount before it can support a candidate. Evidence expires after 15 minutes. Unsupported formats, mount paths the parser cannot safely interpret, and ambiguous device association require IT review. The candidate requires IT to verify the affected operation and sufficient reclaimable data. It contains an exact registry ID and version, scope, risk, required approval, and verification steps. It contains no executable parameters or authorization.

## Provider execution mode

The retained incident’s original terminal response identifies `CONFIGURED_MOCK_AI_WITH_REGISTRY_MAP` and `deterministic-mock-ai-provider`. The new advisory identifies `DETERMINISTIC_EVIDENCE`. It uses the ticket text to decide whether to assess storage and the endpoint observations to decide the outcome.

Historical Gemini checks were for a separate triage evaluation. Stage 6B.2R.1 reached HTTP 200 with the original wire schema and failed local validation because the proposal paired the wrong category with a runbook. In Stage 6B.2R.2 the improved prompt yielded valid outputs in 6 and 3 requests respectively before each run halted on provider HTTP 503. The original Phase 2B escalation was unrelated to those failures. This phase exercised provider behavior with offline fixtures and sent zero external AI requests. Live-provider validation for this feature remains open and requires separate authorization.
