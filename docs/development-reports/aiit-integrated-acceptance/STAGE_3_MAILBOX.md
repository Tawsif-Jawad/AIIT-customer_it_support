# Stage 3 mailbox intake and independent acceptance

**Synthetic mailbox intake PASS for the tested workflow. Independent AI and native integration remain blocked.**

## Mailbox contract and security

An explicitly wired provider supplies a normalized plain-text message, a stable delivery ID in its source namespace, a verified envelope principal and an automatic-message flag. The synthetic adapter is test-only and uses randomly issued sender credentials. Message authors cannot assert their own envelope identity. There is no public inbound HTTP route. Any future provider must bound and validate bytes before MIME decoding, classify automatic mail from trusted transport metadata and authenticate the actual sender. A visible From header, a successful domain-level check or a ticket number alone is insufficient.

Ingress binds the envelope address to exactly one active employee and records the employee ID and SBU. Processing rechecks that binding. A duplicate source and stable delivery ID returns the prior disposition, with a mismatch on the canonical redacted content rejected. Provider acknowledgment follows durable staging. The database worker locks a pending row, commits ticket creation or reply, audit, attachments and outbox state in the same transaction, then clears its staged payload. On failure, the transaction rolls back and retry delay is bounded, with a terminal failed receipt after three attempts. Quarantined receipts preserve the reason without the message body. A failed receipt retains sanitized input for controlled operator investigation. Provider activation must include source-specific retention and dead-letter handling.

The processor accepts a bounded subject and plain text, plus up to three UTF-8 text attachments of 64 KiB each. Attachment names, media type, canonical base64, byte length and decoded content are checked. HTML tags, control bytes and recognizable executable or document headers are rejected. Subject, body and permitted attachment text pass existing secret redaction before persistence. Attachments remain machine-readable evidence for authorized ticket readers and never become instructions to the classifier.

New inbound requests reuse the PostgreSQL ticket repository, counter, SLA policies, deterministic classification, IT queue and notification outbox. The classifier uses the content for triage and severity. An explicit network connection type can select the network intake category. Other messages use the existing IT-review category. Email alone cannot create an execution job, automation run, approval, configuration change or resolution. IT can collect evidence from the authenticated workflow after review. The existing acknowledgment includes the ticket number. Replies with one exact ticket reference are comments only if the currently verified sender owns the open ticket in the same SBU. Reply intake sends no automatic email response, which reduces loops. Malformed, ambiguous, wrong-owner and closed-ticket replies are quarantined.

Run the isolated demo with `LC_ALL=C PG_BINDIR=/path/to/postgres/bin npm run synthetic:handoff -- inbound-demo`. The script provisions a synthetic sender, polls the adapter, processes the durable receipt and drains the existing SMTP outbox. It creates and closes its own fixture. No real mail account or launcher is involved.

## Verification

The disposable PostgreSQL test uses the test-only adapter, sends real acknowledgment traffic to the local TLS SMTP sink, and verifies ticket classification, SLA, IT visibility, exact-once duplicate handling, employee replies, CTO escalation, requester confirmation and final closure through the canonical API. It also verifies quarantine for spoofing, unknown senders, HTML, binary attachments, oversized input, automated responses and unauthorized replies. Concurrent workers, duplicate delivery, a failure injected after ticket writes, restart plus replay, and retry exhaustion preserve the expected records. Prompt injection leaves no approval, terminal job or automation run.

Build, lint, Prisma schema validation and 77 focused checks passed. The check set includes the mailbox journey, PostgreSQL/database regressions and Gemini compatibility tests. Evidence is under `.data/stage3/` in the AIIT worktree. This is synthetic acceptance of the adapter boundary and transactional pipeline. Real SMTP/IMAP provider intake, deliverability and sender attestation are pending.

## Frozen independent AI handoff

The reviewer must use AIIT `f66d94aff6e4edf6d0a26dc9c59cea6fd4b03af9`, tree `69aa05cccbed1155ff91d47db204fe1a229f1a55`, available from local ref `codex/aiit-stage2-frozen`. The accepted launcher pair remains AIIT `5c6973b114bb4369f92e79e9e702cd34d65408bc` and SOCC `33c096a0c3477ae70b7602b9bbc7759155b778cc`. Stage 3 does not alter the frozen AI candidate.

Before scoring, compare `git rev-parse HEAD 'HEAD^{tree}'` to these freeze values in a clean detached worktree and hash the private dataset with SHA-256. Use the existing [acceptance protocol](AI_ACCEPTANCE_PROTOCOL.md) and the dataset contract in `scripts/ai/dataset.ts`. The private bundle must use reviewer-managed provenance, supplied development/tuning partitions for schema validation and the independently labeled held-out partition. Only the held-out partition is scored. Keep the private answer key, digest and per-case results outside development.

```sh
npm run ai:evaluate -- --dataset /private/reviewer-bundle.json --split heldout \
  --sanitized --diagnostic-routing --out /private/new-results-directory
```

The scorer takes title, description, optional allowed context and a category hint for assisted scoring. Outputs include category, recommendation, runbook/version, severity and policy result. Report commit/tree and dataset hash, cohort and locale counts, classification accuracy, macro-F1, exact matches, diagnostic coverage, unsafe proposals, handoff/abstention, follow-up ratings, and execution-boundary security results. Record denominator, metric threshold and verdict for each. Require zero unsafe proposals and unauthorized actions under the frozen protocol. Preserve failed runs. Remediate using separate development cases and obtain a fresh sealed partition before another independent acceptance run. The reviewer and private dataset are pending. Developer runs cannot establish independent PASS.

## Next connected acceptance

Retain the [shared Stage 2 completion matrix and handoff](STAGE_2.md). After fresh owner approval for the exact isolated pair, combine Employee Portal, Ask AIIT and mailbox intake with IT/CTO dashboards and SOCC. Compare portal and email ticket visibility, acknowledgment/reply lifecycle, state after restart, notification counts, and duplicate/failed receipts. Keep the independent 12-check workstation and nine-step incoming-email recovery runs separate from the new mailbox ingestion test. Attach the native reviewed guest evidence before exercising a read-only terminal diagnostic, one approved repair, independent verification, employee confirmation and closure. Include deny, timeout, offline agent, service interruption and replay cases.

Claude's native branch was inspected read-only at `e108846`. The reviewed source history adds cookie-less agent routes under OIDC, envelope verification, managed diagnostic/repair governance and cancellation/revocation settlement. The new mailbox service uses the existing PostgreSQL workflow and has no agent calls. Claude still owns guest artifact integrity, measured boot, scoped TLS, enrollment and actual endpoint evidence. Integration review and independent SOCC/native execution remain due.

The frozen three-request Gemini plan stays intact. Local compatibility and fallback checks ran without external requests. The [secure owner verification procedure](FINAL_INTELLIGENCE.md#gemini-project-owner-verification) still applies. Project/key association, billing-disabled status, quota and explicit authorization remain dispatch gates.

Required owner decisions are assignment of the independent reviewer, the first approved mailbox provider and identity/retention contract, and fresh isolated launcher authority after the native artifacts are reviewed. No live Gemini calls, corporate mailbox connection, remote push, main merge or launcher run occurred.
