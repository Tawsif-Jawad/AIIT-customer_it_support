# Milestone 9A — cleanup pilot review

## Decision

**Autonomous activation is blocked. Actual autonomous repair was not attempted.** The proposed command version is reserved in the existing terminal registry as disabled and has no execution adapter. Version 1.0.0 remains the default and still requires IT approval. There is no runtime setting that can activate this candidate.

## Implemented

- An offline reviewer validates Ed25519-signed manifest and observation documents using keys supplied by the reviewing host. It checks the registered generator identifier, a pinned device and employee, reviewed guest digest, expected enrollment and boot, exact mount observations, manifest digest, and evidence age.
- The reviewer validates the entire candidate set before producing a proposal. It checks file name, inode, owner, size and content digest, single-link regular-file evidence, trusted reported file age, uniqueness, total size and whether eligible bytes could address the reported space deficit. It returns a **blocked** proposal with evidence and manifest digests. It emits no dispatch envelope.
- Separate synthetic fixture tests cover manifest tampering, unexpected file properties, wrong employee and device context, changed mount attributes, links, traversal, stale and young evidence, file count and byte limits. The real agent entry point refuses the exact disabled version and an unknown version before adapter selection. The test controls remain unchanged.

## Reviewed activation request

| Field | Result |
|---|---|
| Baseline | AIIT `69b2285`, SOCC `ffea85c`. The independent terminal branch `9b44bb5` was clean and was not merged. |
| Candidate command | `repair.system.cleanup_approved_temp@1.1.0`, fixed parameter `tempScope=aiit-agent-cache`. |
| Target | Live SOCC read confirms `workstation-001` mapped to `FIC-001`, with zero active faults. The retained PostgreSQL registry has **0** matching Linux managed-device enrollments. No live enrollment or boot attestation was established. |
| Guest image | Host SHA-256 of the runner's on-disk initramfs matches the decision document. The runner uses that path when starting the employee VM. The disk measurement is insufficient to attest the bytes of the current boot. |
| Directory and mount | Intended `/tmp/aiit-agent-cache` on the existing verified guest-local `/tmp` tmpfs. Actual pinned mount identity, exclusive ownership and writer isolation are unverified. |
| Manifest and evidence | Synthetic signed documents exercised the review. An authenticated live generator, host-bound boot context and native observation are absent, so no live manifest digest, file count or byte count are available. |
| Proposed ceilings | Three dispatches, 30 files and 3 MiB cumulative. At most 10 files and 1 MiB for one operation. The implementation defines proposal values only. Durable reservation and consumption are open. |
| Proposed window | No activation time scheduled. New approval must specify the start and an expiry within 24 hours and no later than December 10, 2026 at 18:00 Asia/Dhaka. |
| Activation and deactivation | Leave registry version 1.1.0 disabled. No configuration can enable it. Existing terminal emergency stop remains available for the terminal engine. A future pilot needs immediate pre-mutation checking plus a durable revocation path. Revocation cannot reverse an already completed deletion. |

## Remaining implementation gates

1. Establish exclusive control before implementing deletion. Put the exact directory under a dedicated fixture authority. All writers and the cleanup agent must use its single kernel-enforced access boundary and one exclusive lease. Only that authority may modify directory entries while it holds the lease. Require a reviewed Linux descriptor-relative resolver using beneath, no-symlink and no-cross-mount restrictions and compare mount and inode identity. Adversarial same-owner access, rename and writer replacement must fail in a separate disposable fixture. A reported mount or inode equality is insufficient.
2. Establish a trusted host-managed generator and observer. Use separate protected signing credentials and sign lifecycle timestamps at fixture creation. Capture guest image and boot context from a trusted launcher, then bind that context to the managed device credential. Use actual elapsed time for the 24-hour age gate.
3. Implement an atomic, durable per-pilot reservation keyed by immutable enrollment and authorization generation. Reserve the entire operation's budget before dispatch and fence duplicate claims or interrupted workers. Retain reservations when outcomes are partial or unknown. Bind approved manifest, fresh evidence, boot and revocation generation to the existing signed envelope. The current reviewer has no job or envelope side effects.
4. Collect independent before and after readback of the exact mount, sealed entries, protected control digest and available bytes. Keep unverified outcomes out of the ticket success path. The stock SOCC disk-full fixture uses a separate 2 MiB tmpfs at `/run/workstation-disk-test`. The proposed operation targets `/tmp/aiit-agent-cache` and cannot repair that scenario under its scope and cap. A separately reviewed read-only cache fixture is needed.

Device and mount substitution cases in the review tests are input comparisons. They establish neither kernel race isolation nor live attestation. Awaiting the implementable gates above before returning actionable activation instructions. SOCC stayed at `ffea85c`, and no live Gemini requests or fault injections were made.

## Revisions and regression

Implementation commit `e1fe1c2` on `codex/aiit-cleanup-pilot-preflight`. The corresponding SOCC source is `ffea85c`. The tracked shared files in both local Claude worktrees had no pending edits.

Build and lint passed. The full serial AIIT regression, including terminal authorization and the four new review tests, passed. The native read checked the existing target's reported mapping and the retained registry's enrollment count. No native mutation, fixture seeding, or pilot enrollment took place.

```sh
npm run build
npm run lint
TMPDIR=/tmp PG_BINDIR=/opt/homebrew/opt/postgresql@18/bin NODE_ENV=test AUTH_MODE=dev_oidc MAIL_PROVIDER=mock node --test --test-concurrency=1 tests/*.test.ts
npm --prefix ../synthetic-office-control-center run v3:status
shasum -a 256 ../synthetic-office-control-center/data/v3-runtime/vm-lab/initramfs.gz
```
