# Native repair acceptance checklist

Every item must be satisfied before the single dispatch. Any open item prevents execution. Status as of 2 December 2026, 09:00 UTC.

| # | Requirement | Status |
|---|---|---|
| 1 | Reviewed integrated source | **Open.** `d461658` needs owner review |
| 2 | Verified isolated endpoint identity | Done: `device-7ea477dd-…`, boot-bound certificate |
| 3 | Verified image integrity | Done: attestation signature verified; kernel, initramfs and bundle hashes match |
| 4 | Approved runbook 1.3.0 | Done: owner approved it for scoped use (2D.2B) |
| 5 | Verified scoped activation | Done: this device and this image only; 1.0.0, 1.1.0 and 1.2.0 cannot be activated |
| 6 | Genuine OS fault | Done: tmpfs full, 4,096 bytes free, `ENOSPC` |
| 7 | Fresh signed diagnostic evidence | **At trial time** (sealed results expire after 15 minutes) |
| 8 | Age-eligible files | **Open until 2026-12-03 08:51:38 UTC (14:51:38 BST)** |
| 9 | Valid bounded manifest | **At trial time** (`MANIFEST_READY`, at most 10 files and 1 MiB) |
| 10 | Sufficient expected recovery | **At trial time** (projection; 25.1% expected) |
| 11 | Protected-file integrity | Baseline recorded (control file hash `d8bd3972…`) |
| 12 | Organizational allowlist | **Open:** the owner adds `…@1.3.0` to the lab policy file |
| 13 | Valid independent human approval | **Open:** same-unit CTO held by a second person |
| 14 | No self-approval | Enforced: decision time and dispatch time |
| 15 | Valid signed execution contract | Enforced at dispatch: envelope signature, nonce, binding digest |
| 16 | Independent verification readiness | Ready: automatic sealed read-only checks plus the SOCC observer |
| 17 | Complete audit recording | Ready: request, approval, revocation, lifecycle and dispatch audit events |
| 18 | Separate owner authorization for one dispatch | **Open** |
