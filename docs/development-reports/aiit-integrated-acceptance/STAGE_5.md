# Stage 5 native integration and independent acceptance

The local AIIT Stage 5 candidate adds MIME normalization and reply threading on top of Stage 4. The [consolidated completion matrix](STAGE_2.md#consolidated-completion-matrix) carries the remaining gates. The already authorized 8/8 launcher result applies to the historical accepted pair.

## Source and configuration manifest

| Component | Exact source or evidence |
| --- | --- |
| Stage 5 AIIT | `b10d3e865040c8fdebd132055e3e5bc7601f853f`. Branch: `codex/aiit-stage5-mime`. |
| Stage 4 AIIT parent | `ade7333f54e8a8d192011f85a76d5b5a9a3a771f` |
| Stage 3 mailbox | `d03c1f2f5a1ef4e1b347a4b76239b964863c0b93` |
| Frozen AI review target | `f66d94aff6e4edf6d0a26dc9c59cea6fd4b03af9`, tree `69aa05cccbed1155ff91d47db204fe1a229f1a55` |
| Accepted launcher pair | AIIT `5c6973b114bb4369f92e79e9e702cd34d65408bc`; SOCC `33c096a0c3477ae70b7602b9bbc7759155b778cc` |
| Claude native source reviewed | `e10884675cb4f54259254bf80b5e65eb597f28b6`. Stage 4 carried forward the signed envelope and machine-route changes. The full native repair pilot remains gated. |
| Antigravity source review | AIIT `5f005e176321d141b589a1af9bdd75fdda743d24`; SOCC `13e529fe0825f7be84fe4248a54cfe9a5b6f5ff7`. Both local bundles passed `git bundle verify`. SHA-256: AIIT `727f3eb94b969f1c4c65126c4625793ebe001fdc902068983eaf1b622c02c718`; SOCC `505854837635bbac84b5f6cd06b5681c0d6a5d2048b7b177bbdbbbf1b54d1626`. |
| Guest and runtime configuration | Candidate-specific guest digest, current boot measurement, enrollment ID, launcher and SOCC settings, CA fingerprint and runtime config digests are pending. Record SHA-256 of reviewed artifacts and nonsecret configuration. Record secret references by version only. |
| Checked-in input digests | SHA-256 of example settings `bb847ead1271075168386f229e20439fe4bd787d1a326f3137cedf71987e465b`, dependency lock `7b40605c5b3071e12d53b92756e9707f262a03d58f7e5f0f5245796d4c730c71`, and Prisma schema `0cf1d86303b42614f68600d240e6b45346ea196f68c283c85fa5ec06172f7160`. |
| Database | Stage 3 `20261201090000_inbound_mail`, Stage 5 `20261201100000_inbound_mail_thread_key`, with their full preceding migration chain. Use only the disposable database. Existing receipts remain readable and their delivery deduplication keeps the existing digest for messages without references. |
| Runtime tested locally | Node 26.8.1, pnpm 9.15.0 and PostgreSQL 18.6. Use the committed lockfile, regenerate Prisma with `npm run db:generate`, and use installed Playwright Chromium. |
| Proposed native scope | `workstation-001`, employee `FIC-001` / `employee1@example.test`, SBU `OFFICE-ALDER`. Verify the exact enrollment, asset, endpoint, boot and CA before asking for authority to execute. |

## Mailbox behavior and regression

Authenticated synthetic SMTP now preserves raw bytes and stages the message before returning success. MailParser handles transfer encodings and MIME headers. HTML-only bodies go through bounded text conversion with image, script, embedded object and link-target suppression. The adapter never loads remote content. The existing attachment gate permits up to three UTF-8 plain-text files, each at most 64 KiB. Ticket creation retains attachment metadata and durable deduplication. The raw message limit is 320 KiB. Malformed envelopes without a usable transport identity are rejected. Identifiable invalid messages enter durable quarantine. Vendor or corporate mailbox connection is pending owner approval.

Provider delivery identity stays separate from RFC Message-ID. Threading uses In-Reply-To and References, receipt matches scoped by source, and synthetic acknowledgement IDs scoped to sent jobs and recipients. The existing requester, SBU and closed-ticket checks still apply. Ambiguous or unmatched threads quarantine. The rollout is additive. In a disposable rollback, stop its worker, restore the exact Stage 4 checkout and regenerate its Prisma client. Recreate from the pre-test snapshot if schema and fixture state must also rewind. Preserve evidence and leave shared state alone.

The first runs exposed an SMTP fixture mismatch and an HTML-only multipart conversion gap. The SMTP test now uses the existing authenticated outbound transport and HTML conversion handles multipart bodies explicitly. Regression covers pre-ack staging interruption and replay, spoofing, Bangla, transfer encodings, safe attachment intake, reply-to-acknowledgement, opaque provider IDs and cross-SBU reply quarantine. Build, lint and Prisma validation passed. The focused Node suite passed 118 checks, with a final replay of all three MIME/SMTP checks after raw-byte support and an additional encoding fixture. The OIDC machine-route contract passed separately, and two Chromium checks passed for the employee lifecycle and assistant. Raw outputs are in the integration worktree under `.data/stage5/`.

## Independent and native verdicts

Antigravity's benchmark artifact for its own pair reports 60/60 connected requests, zero unexpected HTTP 429s or 5xx, 107 deliberate 429s in a separate 280-request burst, 165.07 ms p95 and bridge recovery in 828.6 ms. Its JSON records zero directly observed and restored tickets, so its HTTP results cannot establish persistence of those 12 created tickets. Its pair also has a larger endpoint overlay and includes generated bytecode. Keep the accepted SOCC as the working baseline until source review and evidence reconcile topology, enrollment, fault/reset, observations, API and event contract parity, durable PostgreSQL state, and the native workstation and mail journeys. [Stage 4 source review](STAGE_4.md#reviewed-source-selection)

Antigravity confirmed that the sealed evaluation results were unavailable. The pre-scoring digest, independent logs, aggregate metrics and verdict are pending. Stage 5 leaves scoring, the diagnostic candidate and thresholds unchanged. The added path is MIME intake; the existing unified changes relative to the frozen candidate include mailbox entry points, machine routes and the signed-envelope foundation. Independent replay must verify equivalent diagnostic outcomes against the frozen target and the exact proposed unified source without disclosing expected labels. Public or browser results cannot stand in for the sealed evaluation. [Acceptance protocol](AI_ACCEPTANCE_PROTOCOL.md)

Claude received the Stage 5 request through the verified handoff chat. Prior successful repair remains reported, with no attributable signed boot, enrollment, TLS, authorization, receipt, readback and closure chain supplied for this candidate. Failed repair separately remains unverified. Cookie-less machine calls still require their agent identity, and browser Origin and CSRF checks remain exercised locally. Native execution requires fresh owner approval.

## Owner authorization and independent execution

Request isolated launcher authorization after the manifest is complete. Bind approval to the exact AIIT/SOCC/native refs, artifacts, isolated PostgreSQL identity, config digests and workstation scope. Request separate approvals for the successful and failed repair cases. Each needs the exact boot and enrollment, synthetic ticket or scenario, approved operation and version, bounded inputs, attempt limit, expiry and emergency stop. Stop on any stale or changed enrollment, digest, boot, scope, approval or failed baseline probe.

- Successful run. Capture the enrolled device and healthy baseline, controlled fault, employee intake, AIIT classification, signed scoped observations, selected runbook, explicit approval, one execution and its signed receipt. Capture SOCC post-repair verification, AIIT resolution display, employee confirmation, closure and CTO reconciliation. Match job, receipt and ticket IDs and compare notifications and transitions.
- Failed run. Use the reviewed stalled-writer fixture only after authorization. Capture the baseline, failed readback, safe stop within the manifest limits, preserved evidence, human IT handoff, employee update and CTO escalation. Assert bounded retries and zero unauthorized actions, duplicate repairs or success transitions. Independently verify the post-run controlled state.
- Antigravity reruns the 12-check workstation and nine-step incoming-email journeys. Include identity denials, deliberate rate-limit enforcement, representative concurrent employee and IT traffic, bridge sync, active and closed tickets, approval-assisted repair, interruption, reconciliation and foreground latency. Preserve pre/post database and notification counts. Obtain the independent sealed AI verdict separately.

## Gemini

Offline regeneration reproduced SHA-256 `3ad382b624879c58e099ab21681e3aa08e4410a3255a0f00dcb7a08bb9836df9`. The unchanged plan uses Gemini Developer API `v1beta` and `gemini-3.5-flash-lite`, exactly three synthetic A/B/C submissions, 1,024 output tokens per call, a 2,500 input-token monitoring threshold, six-second spacing, USD 0 and zero retries. The owner verifies the intended project and key association privately in AI Studio, billing disabled, Free Tier eligibility, model access, quota headroom and the frozen digest. Follow the existing stop and local fallback rules when a prerequisite fails. The project association remains unverified and Stage 5 sent zero requests. [Existing owner procedure](FINAL_INTELLIGENCE.md#gemini-project-owner-verification) · [Request variants and handling](README.md#three-request-gemini-approval-request)

The offline MIME demonstration is ready. Native unified demonstration, independent AI acceptance, enterprise deployment and release stay blocked. The next priority is Claude's attributable current-boot artifact and identity chain, then exact isolated run authorization. The sealed AI verdict can proceed independently.
