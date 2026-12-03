# 10 & 11 — Owner-Controlled Promotion, Rollback Runbook & Updated Blocker Report

## Deliverable 10 — Owner-Controlled Promotion & Rollback Runbook

### 1. Exact Candidate SHAs & Bundles to Promote
- **SOCC 3.0 Unified Candidate:** **`13e529f`** (`artifacts/unified-socc-13e529f.bundle`, SHA-256 `50585483...`)
  - Merge order: `ffea85c` → `0c7fab9` (`21dac9c`) → `ad1d0cb` → `33c096a` → `f587829` (`13e529f`) — **0 conflicts**.
- **AIIT Unified Candidate:** **`5f005e1`** (`artifacts/unified-aiit-5f005e1.bundle`, SHA-256 `727f3eb9...`)
  - Merge order: `f66d94a` → `e108846` (`5f005e1`) — **0 conflicts** (includes Prisma migration `20261201000100_terminal_autonomous_authorization/migration.sql`).

### 2. Maintenance & Promotion Procedure (Requires Owner Approval)
1. Coordinate safe checkpoints with Codex and Claude; preserve all uncommitted work.
2. Verify cold backup vault (`data/backups/pre-controlled-restart-20261130T101509Z/`).
3. Fast-forward/merge `13e529f` into `synthetic-office-control-center` `development` and `5f005e1` into `Cutomer_IT_Support_System` `development`.
4. Apply Prisma migration `20261201000100_terminal_autonomous_authorization` against PostgreSQL.
5. Rebuild `data/v3-runtime/vm-lab/initramfs.gz` using `13e529f`'s `live-lab/guest.py` (preserving existing `0a52b889...` image as rollback backup).
6. Perform one authorized controlled restart of the shared synthetic office (preserving `services.raw` and PostgreSQL volumes).
7. Run post-promotion smoke tests: `npm test` (`54/54 PASS`), `GET :17650/status` (`200 OK`), `GET :17651/health` (`200 OK`), `GET :13651/api/ready` (`200 OK`, `postgres`).

### 3. Rollback Procedure
1. Restore `data/v3-runtime/vm-lab/initramfs.gz` from preserved backup (`0a52b889...` or `18186970...`).
2. Reset canonical `development` pointers to pre-promotion SHAs (`ffea85c` / `d5161d8`).
3. Restore PostgreSQL dump from `pre-controlled-restart-20261130T101509Z/` if migration rollback is required.

---

## Deliverable 11 — Updated Project Completion & Blocker Report (Target: December 10, 2026)

| ID | Blocker / Remaining Item | Owner | Severity | Status |
|---|---|---|---|---|
| **B-01** | Automatic inbound mailbox-to-ticket ingestion | **Codex** | Medium | `BLOCKED` (Not yet implemented in `f66d94a`) |
| **B-02** | Live unsuccessful autonomous repair + IT escalation run (`cache-run2`) | **Claude** | Low | `PARTIAL` (Unit/integration PASS in `e108846`; live run pending) |
| **D-01** | Owner approval to promote `13e529f` + `5f005e1` to `development` & rebuild live `initramfs.gz` | **Project Owner** | Medium | `PENDING APPROVAL` |
