# Fictional account unlock

Stage 4B persists the fictional directory across [retained harness restart](HARNESS_LOSS_RECOVERY.md).

`synthetic.ad.account.unlock` v1.0.0 is a PRIVILEGED_WRITE, SYNTHETIC_ONLY runbook. It has the approval-only selector `synthetic_account_unlock` and the isolated catalog entry `cat-synthetic-self-unlock`. The normal start path leaves it disabled. A disposable local synthetic harness can opt in with `pnpm synthetic:up --enable-synthetic-unlock`. The feature requires the matching fixture instance and test-mode runtime.

An active employee can request an unlock of their own locked, enabled fictional account. The server selects the target from the authenticated requester and fixture SBU. The request accepts no action parameters or target address. Already unlocked or unavailable accounts enter ordinary IT handling without an executable approval. High and critical cases retain human handling.

Only an active IT administrator with the harness's explicit same-SBU reviewer grant can decide the exact synthetic approval. The requester cannot review their own action. The 15-minute approval binds the fictional target, fixture epoch, required role and scope, action and runbook version, expected locked state and revision, and the ticket, run and approval identifiers. The existing decide endpoint receives the reviewed binding digest, expected decision version, decision, and justification. The server computes the canonical SHA-256 digest from the stored approved action and compares it with the execution entitlement. A human decision queues or rejects the run and leaves the existing legacy approval semantics intact.

The worker obtains a durable, one-time dispatch claim and revalidates approval, requester, reviewer, target and lease before the synchronous fixture write. The fixture records the exact operation key and revision and updates the locked flag. Separate journal lookup and state inspection prove an observed unlock. The ticket remains with IT for follow-up and receives a verified or unresolved status update. [Recovery contract](PRIVILEGED_EXECUTION_RECOVERY.md)
