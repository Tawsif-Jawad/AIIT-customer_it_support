# Integrated acceptance and AI intelligence handover

1 December 2026, Asia/Dhaka. See the [subsequent isolated execution results](EXECUTION.md). Workstation identity, local integration and tested browser regression are accepted as **engineering PASS**. Release and production remain **BLOCKED**.

## Source pair for owner review

| Source | Commit | Git tree |
| --- | --- | --- |
| AIIT tested launcher candidate | `5c6973b114bb4369f92e79e9e702cd34d65408bc` | `7551520eddd7f85971836dbba41294fe581dad9e` |
| SOCC tested launcher candidate | `33c096a0c3477ae70b7602b9bbc7759155b778cc` | `eeecc68136a2d000130945a21c053d7bf6f2216d` |
| Historical final AIIT branch head | `d79d2e6c75a7aca4596ea3e0bfadd07e18dc8a82` | `c2c1228bb7fff58c83a4956333e505676e9978ae` |

The historical final head has the tested AIIT source as its only parent. Its seven changed paths cover the roadmap, four handover documents and two evidence files. Source, launcher, lockfile and runtime configuration match the tested commit. Local review patches are under `.data/integrated-acceptance/`.

| Review patch | SHA-256 |
| --- | --- |
| AIIT from `d5161d8` to `5c6973b` | `a720997c99c3c082f0a58afa09012f21c5a83f0b06c4131bc6214375b9f4d325` |
| SOCC from `7fb5f507` to `33c096a` | `95bf278ecd0d95b5d7adfbce17838aa493a51a77bcc36bc1d13b3931b197a372` |
| AIIT handover from `5c6973b` to `d79d2e6` | `7542904654ae6a4ddd241909e900a68622960f62e1a2bf38e65a036de5975f8f` |

An ancestry check and diff whitespace checks passed. Repository-wide connectivity inspection reported a pre-existing detached worktree with no valid HEAD. The three exact candidate trees resolve locally and all review diffs were generated from those objects. Leave the unrelated worktree alone.

The reviewed AIIT delta signs a short-lived lab launch, binds the session to the assigned employee and SBU, restricts frame ancestry and API scope, and preserves the existing OIDC, CSRF and ticket authorization paths. The SOCC delta uses the authenticated server launch and paces ticket synchronization. The lab context has process-local session binding and covers one seat. Native enrollment depends on the existing terminal architecture. [Security implications and scope](../aiit-final-core-closure/WORKSTATION_IDENTITY.md)

**Rollback for an isolated run.** Stop the test-owned launcher and its child services, retain logs and disposable state, and verify the original office is still healthy. Start a fresh isolated instance using the previously approved source pair and separate ports and state, or leave it stopped. Rotate the test launch key, which invalidates outstanding lab grants. If the owner later approves a trust-list change, revert that specific change through the same review process. Keep the running office, retained database and eight open requests intact.

## Three-request Gemini approval request

Authorize a new receipt only for `gemini-3.5-flash-lite` on Gemini REST `v1beta :generateContent`. Bind the existing A/B/C pack digest `3ad382b624879c58e099ab21681e3aa08e4410a3255a0f00dcb7a08bb9836df9` and the verified billing-disabled Free Tier project. Maximum expected spend **USD 0**. Require verified quota and current applicable retention terms before dispatch.

| Variant | Prompt | Wire schema | Body |
| --- | --- | --- | ---: |
| A | Original triage prompt | Original | 2,392 bytes |
| B | Escalation-aware prompt | Original | 3,151 bytes |
| C | Escalation-aware prompt | Experimental ID and version enums | 3,361 bytes |

Use one candidate, minimal thinking, 4,096 maximum request bytes and 1,024 output tokens per request. The collector checks the 2,500 input-token monitoring threshold after usage returns. Send at most three sequential requests, each with a 30-second deadline and at least six seconds between starts. Zero retries. Require explicit approval of the existing continuation mode if A's HTTP 200 response fails local validation. That mode also permits moving to the next distinct variant after a timeout. The default stops after any compatibility failure. Stop on authentication, billing, quota, transport or server failure, token-limit breach, invalid approval or a digest mismatch.

Use only the frozen fictional inputs. Exclude real tickets, identities, credentials, mailbox contents, production data and native terminal output. Capture the exact payload and schema digests, outcome per variant, HTTP and finish status, model version, latency, token usage, bounded local validator paths and cross-field errors, and a policy handoff for invalid responses. Keep any valid response recording in a private approved directory and publish only sanitized metadata. The earlier run established A's HTTP 200 and local category/runbook failure. B and C remain pending. **Live requests this milestone** 0. [Exact payloads](../../ai/GEMINI_COMPATIBILITY_PAYLOADS.json) · [Prior evidence](../../ai/GEMINI_COMPATIBILITY_RECOVERY.md)

## Connected workload and independent QA

The PostgreSQL replay remains the baseline evidence. Under 28 incident links and 60 foreground reads, the paced candidate reduced bridge 429s from 332 to zero and foreground 429s from 44 to zero. All links remained unique. Deliberate abuse still received 429. The native workload below awaits owner approval of the exact pair, launcher run and isolated environment. [Preserved HTTP replay](../aiit-final-core-closure/evidence/api-budget-replay.json)

1. Start the reviewed pair on test-owned loopback ports and a fresh private PostgreSQL database, runner, VM volumes and mail sink. Record hashes, environment identifiers and current request policy. Launcher preflight, readiness, port collision and orderly shutdown must pass. Use the existing [isolated startup instructions](../aiit-final-core-closure/README.md#antigravity-replay).
2. Run the workstation security and incoming-mail verification scripts from the exact SOCC source, pointed explicitly at the isolated endpoints and operator token path. Couple the mail journey to concurrent employee reads, one IT approval and its requester notification, and bridge refresh with both active and completed incidents. Capture HTTP method, route template, status, duration and request correlation without recording credentials or message content.
3. During an isolated service interruption after ticket creation, verify bridge reconnect and replay of the pending observation. Repeat where the repair or notification delivery response is lost and use independent readback before resuming. Reconcile ticket events, approval state, repair receipts, notification intents and sink delivery counts before and after recovery.
4. Require zero unexpected 429s and 5xx outside the interruption window, zero duplicate links, lost or repeated transitions, duplicate delivery or repair, and zero unverified successes. Use a p95 foreground HTTP ceiling of 500 ms for healthy exercised read routes and require recovery within 60 seconds after readiness returns, subject to owner agreement before the run. Finish the representative case before the deliberate over-budget probe and confirm 429 with Retry-After.
5. Record separate PASS, FAIL or BLOCKED decisions for workstation identity, framing and CSRF, the full incoming-email journey, connected reliability and data integrity. Retain counts, traces, latency percentiles, receipt comparisons and a short reproduction for any failure. Independent Antigravity sign-off is pending.

**Claude handoff.** Use the existing AIIT managed-device enrollment and agent. Review the reproducible Alpine AArch64 agent artifact, measured boot binding, unprivileged credential ownership and scoped guest-to-host HTTPS with the expected CA and endpoint name. Verify the assigned employee/device/SBU at enrollment and heartbeat, then one authorized read-only diagnostic with signed receipt. The passing browser fixture establishes the browser path. The native gate remains open. [Native readiness evidence](../native-enrollment-9b/REPORT.md)

[Updated offline evaluation](AI_EVALUATION.md) · [Frozen independent acceptance protocol](AI_ACCEPTANCE_PROTOCOL.md)
