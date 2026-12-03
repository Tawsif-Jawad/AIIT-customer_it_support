# PostgreSQL durability and recovery evidence

**3 December 2026.** The drill used PostgreSQL 18.6 in a newly owned loopback cluster with isolated test identities and the candidate source identified in [release readiness](RELEASE_CANDIDATE_READINESS.md).

| Drill stage | Observed result |
| --- | --- |
| Protected backup | Custom-format dump in a private fixture directory with mode 0600. SHA-256 and archive catalog verified in 136 ms including dump creation. |
| Separate restore | `pg_restore --exit-on-error --single-transaction --no-owner` restored into another database in 384 ms. Prisma reported no pending migrations on the restore. |
| Data comparison | Deterministic per-table row digests and counts matched across all 37 tables. Nonempty data included 3 business units, 5 roles, 5 users, 3 tickets, 3 assets, 2 approvals, 1 audit row and 24 migration rows. The seed-only timed drill had no native incident. The exercised HTTP, notification and repair lifecycle tests provide additional fixture coverage. |
| Operation and restart | On the restore, API liveness and readiness and the portal returned 200 and the worker emitted `WORKER_READY`. API and worker exited cleanly on SIGTERM. The portal used process termination after intake stopped. After a clean PostgreSQL stop/start, all row digests matched their pre-restart values and all three application processes started again. |

The durations are measurements from a small local dataset. Production RPO, RTO, archive retention, infrastructure loss and production transport reconciliation require separate operational evidence. The isolated archive and temporary database were removed through the owned fixture lifecycle. The native Linux checkpoint is a separate preserved artifact and was excluded from this drill.

## Operator procedure for the isolated profile

1. Stop new intake and agent dispatch, drain or classify outstanding jobs, then stop worker and API writers. Check the target database and record its identity and migration level. Keep PostgreSQL online for `pg_dump`.
2. Create a custom-format dump using `pg_dump --format=custom --no-owner --file` with the approved service file or credential injection. Restrict access from creation, record a SHA-256 digest, and verify the archive catalog with `pg_restore --list`. Encrypt retained archives, restrict restores to the operators and use a separate lifecycle and retention policy.
3. Restore into a newly created, independently identified database with `pg_restore --exit-on-error --single-transaction --no-owner --dbname`. Confirm schema compatibility and compare units, users, tickets, incidents, approvals, audits, devices, notification jobs and authorization state. Treat restored sessions, enrollment tokens and credentials as sensitive. Revoke or reconcile them according to the recovery scope before any operational reopen.
4. Start the pinned API, portal and worker against the restored database. Check readiness, authorization and role workflows. Compare incident and outbox records. Route uncertain mail or repair states to review before resuming. Keep the restore isolated from outbound services.
5. For application rollback, pause writers and pair the prior release with a separately verified compatible snapshot. Preserve the current database for reconciliation. Validate the prior application against the restored copy, account for the lost-write interval and seek data-owner sign-off before switching traffic.

[Deployment procedures](PRODUCTION_DEPLOYMENT_GUIDE.md)
