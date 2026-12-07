# Single-owner security verification

23 November 2026, Asia/Dhaka. Repository [Tawsif-Jawad/AIIT-customer_it_support](https://github.com/Tawsif-Jawad/AIIT-customer_it_support), verified at `development` commit `ebc0ca1de7405cc3cc6ee8374ba804105750711e`. Remote and local development matched. The only remote branches were `main` and `development`. Remote default `main` was `b6fae621ad52d3fc6b633ad923db6df1a8de1fb8`.

**END-TO-END AUTHORIZATION: BLOCKED.** Day 13 remains **PARTIAL / BLOCKED**, `AIIT-SYNTH-EXC-001` **PENDING APPROVAL**, Production **NO-GO**, and Day 14 **ON HOLD**. This review used authenticated GitHub GET requests and harmless local tests. No hosted settings, refs, credentials, or approvals were changed.

## GitHub repository and privilege verification

| Control | Classification | Authenticated API observation |
|---|---|---|
| Ownership, administrator access and default branch | VERIFIED PASS | `/user` identified `Tawsif-Jawad`. Repository metadata reported the same personal owner, `permissions.admin: true`, public visibility, and default branch `main`. |
| Human and deploy-key inventory | VERIFIED PASS | The collaborator response listed only `Tawsif-Jawad`, role `admin`. The deploy-key list was empty. These endpoints cover their respective inventories. |
| GitHub Apps and other privileged integrations | UNVERIFIED — ACCESS RESTRICTED | The installation endpoints returned HTTP 401 and 403. Review installed GitHub Apps, OAuth grants, webhooks, runners, tokens and automation identities separately. |
| Branch protection, force pushes and deletion | VERIFIED PASS | Both branch endpoints reported protection and their protection records disabled force push and deletion. Admin enforcement is enabled on `main` and disabled on `development`, so the development restrictions cannot be relied on against an administrator. |
| Review and bypass for security-critical changes | VERIFIED FAIL | `main` requires strict quality, tests, database and browser checks, with zero approving reviews required and no required code-owner or last-push review. No explicit pull-request bypass allowance was returned. `development` has no required checks or pull-request review rule in its protection record and admin enforcement is disabled. The API returned no rulesets or active branch rules from the ruleset endpoints. No tracked CODEOWNERS file was found. |
| Actions policy | VERIFIED PASS for the read-only baseline | Actions enabled, default token permissions read-only, Actions cannot approve pull-request reviews. All actions are allowed and SHA pinning is not required. Fork execution approval settings and the complete set of effective credentials or workflow privilege overrides are UNVERIFIED — ACCESS RESTRICTED. [Day 14 workflow](../../../../.github/workflows/day14-synthetic-simulation.yml) requests only contents read. |

## GitHub Environment and single-owner governance

The authenticated GET for `day14-synthetic-exception` returned HTTP 200. It resolves the earlier public HTTP 404 without treating that public response as evidence of absence.

| Control | Classification | Observation |
|---|---|---|
| Environment existence | VERIFIED PASS | Present in both the Environment detail and list. |
| Required reviewer, owner reviewer membership and self-review prevention | NOT CONFIGURED | `protection_rules` is empty. There is no required-review gate and no self-review prevention rule to rely on. |
| Administrator bypass restriction | VERIFIED FAIL | `can_admins_bypass` is true. |
| Deployment ref restriction | VERIFIED FAIL | `deployment_branch_policy` is null. The branch-policy endpoint returned 404, while the successful Environment detail independently shows the restriction is unset. |
| Environment credentials | NOT CONFIGURED | Environment secret and variable lists are both empty. The repository Actions secret list is also empty. These observations do not establish the absence of credentials in other systems or storage. |
| Supported controls | VERIFIED PASS | GitHub documents required reviewers, prevention of self-review, deployment branch restrictions, and administrator bypass restrictions for public repositories. Availability does not establish that a rule has been enabled. [GitHub deployment protections](https://docs.github.com/en/actions/reference/workflows-and-actions/deployments-and-environments) |

A sole owner can be the listed reviewer and technically approve an execution they initiated when self-review is permitted. That is **owner self-authorization**. It does not satisfy the current independent-review requirement. Preserve that requirement by adding a qualified reviewer who needs only repository read access, with self-review prevention and administrator bypass disabled. If the owner chooses a single-person model instead, the owner must first explicitly approve and document a narrowly scoped governance amendment that replaces independent review with owner self-authorization for this synthetic-only exception. Record the residual separation-of-duties risk, scope, expiry, and compensating controls. A governance amendment, an Environment setting change, signed risk acceptance, and signed execution authorization are separate decisions. None was performed here.

## Code verification and operational status

| Control | Classification | Evidence and limitations |
|---|---|---|
| Separate Ed25519 decisions and signed scope | VERIFIED PASS at code level | The verifier requires separate signed exception and subsequent start records. Start is bound to the approver, canonical exception hash, activity, commit and execution ID. The live gate does not consume Markdown approval or caller-controlled trust settings. [Verifier](../../../../scripts/synthetic/day14-preflight.ts) |
| Owner key provenance and custody | NOT CONFIGURED for the live path. External custody UNVERIFIED — ACCESS RESTRICTED | No production identity-to-key binding is wired. A filename and private-key-marker check of tracked HEAD and a focused marker-history check of the authorization and workflow paths found no owner private-key artifact. The signature tests generate ephemeral test keys. The review cannot prove absence from other workspace files, agent-accessible storage, GitHub integrations or external systems. No signing credential was requested or inspected. |
| Authenticated owner service, trusted UTC and authoritative revocation | NOT CONFIGURED | `OwnerAuthority` is an interface. Tracked uses of `superviseDay14` occur only in its declaration and tests. No live service client, trust endpoint, time source or authoritative revocation reader is wired. Missing injected dependencies deny execution. [Supervisor](../../../../scripts/synthetic/day14-supervisor.ts) |
| Expiry, revocation and cancellation | VERIFIED PASS in tests | UTC parsing and the exclusive 336-hour maximum window are enforced in the verifier. The supervisor tests exercised fail-closed missing dependencies, revocation and expiry during an isolated harmless child process, and teardown failure recording. Production cancellation and whole-environment cleanup remain NOT CONFIGURED. |
| Durable registry and single use | VERIFIED PASS in disposable PostgreSQL. Live registry NOT CONFIGURED | The guarded atomic UPDATE, execution primary key and exception revocation row blocked concurrency, replay, expiry and revocation in tests. The schema can persist claim and revocation state. Live durability, operator-only enrollment, role separation, state recovery and external append-only decision audit remain unverified operationally. [Schema](../../../../infra/synthetic-authorization/registry.sql) · [Query](../../../../scripts/synthetic/day14-registry.ts) |
| Runtime isolation | VERIFIED PASS for mocked observations. Live Day 14 integration NOT CONFIGURED | The collector evaluates Docker container identities and actual-inspection fields for network, port, privilege and image identity. Fixture bytes, expected environment and mounts, target endpoints, three probe verdicts and teardown readiness depend on the trusted provider. No live Day 14 Docker inspection, mounted-fixture verification, credential exclusion, probe result or teardown was demonstrated. [Collector](../../../../scripts/synthetic/day14-runtime-evidence.ts) |
| Live denial | VERIFIED PASS | The npm, CLI and direct TypeScript entry points each returned `allowed: false` and exited 1 at 15:54 Asia/Dhaka. |

## Manual workflow dispatch

**VERIFIED FAIL for readiness.** The workflow is present on `development` and absent on `main`. GitHub requires a workflow file on the default branch for manual dispatch. The current workflow is dispatch-only, tests exact repository/event/workflow/ref identity, checks out the dispatched SHA, and invokes denial-only preflight. [GitHub workflow dispatch](https://docs.github.com/en/actions/reference/workflows-and-actions/events-that-trigger-workflows#workflow_dispatch)

**REQUIRES OWNER ACTION.** Separately approve and review a minimal workflow at the same path on `main`, with `workflow_dispatch` and no privileged execution on `main`. Explicitly dispatch to `development`; enforce the exact ref in the Environment and job, pin checkout to the dispatched SHA, and have the authenticated authority verify that SHA against the signed start record and reviewed code. Keep authority credentials scoped to the reviewed job. Require a reviewed trust-boundary design before enabling any real workload. See the [existing dispatcher proposal](OWNER_AUTHORIZATION_INFRASTRUCTURE.md). No default-branch modification was made.

## Tests and vulnerability gate

TypeScript typecheck, ESLint and build passed on Node 26.8.1. The authorization suite passed **34/34** with `DB_REQUIRED=true` and the security suite passed **55/55**. The disposable registry and harmless cancellation tests were included in the authorization run. [Authorization cases](../../../../tests/day14-preflight.test.ts)

The verified commit's [image security evidence](https://github.com/Tawsif-Jawad/AIIT-customer_it_support/actions/runs/45147437974/artifacts/14805875527) reported Keycloak **1 Critical / 5 High** and Samba **5 Critical / 115 High**. The hosted selected-image scan failed, and the scanner source retains `grype --fail-on high`. This verification reused hosted scan evidence. [Scan source](../../../../infra/synthetic-enterprise/scan-images.sh) · [Hosted image scan job](https://github.com/Tawsif-Jawad/AIIT-customer_it_support/actions/runs/45147437974/job/137600118130)

## Owner actions

1. Review installed integrations and their effective write and bypass privileges. Strengthen protection for security-critical changes, including admin enforcement and required checks on `development`.
2. Configure the Environment for the approved governance model. Under current governance, require an independent reviewer, prevent self-review, disable administrator bypass, and allow only the `development` branch. A single-owner policy decision requires explicit documentation before any relaxation.
3. Establish and independently verify owner-key provenance and custody. Deploy the authenticated authority, segregated registry, trusted UTC and revocation sources, audit storage, and runtime probe and teardown integration. Verify effective privileges and fail-closed behavior with a harmless reviewed run.
4. Review and explicitly approve the default-branch workflow proposal separately. Keep the live path denial-only until authority and isolation dependencies are independently verified and both signed decisions are explicitly issued.
