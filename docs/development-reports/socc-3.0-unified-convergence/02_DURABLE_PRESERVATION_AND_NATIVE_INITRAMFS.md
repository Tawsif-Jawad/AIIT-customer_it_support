# 02 & 03 — Durable Candidate Preservation & Native Infrastructure Runtime Validation

## Deliverable 2 — Durable Candidate Preservation Evidence

All integration candidates are preserved outside `/tmp` as verified complete Git bundles under `docs/development-reports/socc-3.0-unified-convergence/artifacts/`:

| Bundle Artifact | Ref / Commit | SHA-256 | Verification |
|---|---|---|---|
| `socc-candidate-ad1d0cb.bundle` | `integration/socc3-stabilization-candidate` (`ad1d0cb`) | `3acd489339f09402c718df8d823fb74e7c0b57b99aaeeaf129c54624bbb671ef` | `git bundle verify` → **OK** |
| `unified-socc-13e529f.bundle` | `unified-socc-13e529f` (`13e529f`) | `505854837635bbac84b5f6cd06b5681c0d6a5d2048b7b177bbdbbbf1b54d1626` | Created cleanly from `13e529f` |
| `unified-aiit-5f005e1.bundle` | `unified-aiit-5f005e1` (`5f005e1`) | `727f3eb94b969f1c4c65126c4625793ebe001fdc902068983eaf1b622c02c718` | Created cleanly from `5f005e1` |

---

## Deliverable 3 — Native Infrastructure `initramfs.gz` Validation & Hashes

- **Source Hashes (`live-lab/guest.py`):**
  - Live shared office (`ffea85c`): `11bcce452bbf2540dc7b36168c1ba6927265a38056896b4e128778346cebdbb6`
  - Fixed unified candidate (`ad1d0cb` / `13e529f`): `8240c4c6bab8c6069a1ed5d16769f269f59d399e84ea7129717358f65868a5bc`
- **Existing Bootable `initramfs.gz` Hashes (Preserved Untouched):**
  - Active live VM image (`data/v3-runtime/vm-lab/initramfs.gz`): `0a52b8895f39bf896635bfa1f93303f39e5f7ae57c69d5281ae772e55833f3f0`
  - Backup VM image (`data/v3-runtime/vm-lab-image-backup-20261130/initramfs.gz`): `1818697033571fc3dc10cac47db46cae48dbd03f551c5c08063e42daed6aa2fb`
- **Runtime Validation Status:**
  - **Source & Regression Level (`guest.py`):** **PASS** (`54/54 PASS` on `13e529f`, verifying per-endpoint timeout isolation and stage-specific `409` diagnostics).
  - **Live `office-infra-vm` `initramfs.gz` Replacement:** **BLOCKED (Awaiting Owner Maintenance Authorization)** — per operational restrictions, the active shared `office-infra-vm` (`PID 72228`) was not rebuilt or restarted. Exact maintenance and rollback steps are documented in [06_OWNER_PROMOTION_ROLLBACK_AND_BLOCKERS.md](./06_OWNER_PROMOTION_ROLLBACK_AND_BLOCKERS.md).
