# 02 — HTTP 409 Root Cause Analysis, Fix Details & Regression Evidence

**Defect:** Intermittent `office-infra-vm` `GET /status` HTTP `409 Conflict` under sustained load.  
**Fix Commit:** `ad1d0cb` on isolated candidate branch `integration/socc3-stabilization-candidate` (`/tmp/socc3-integration-candidate/socc`).  
**Verdict:** **PASS** (Root cause isolated, fixed in `live-lab/guest.py`, verified by automated regression tests `52/52 PASS`; live `initramfs.gz` deployment awaits owner-approved maintenance window).

---

## 1. Controlled Reproduction & Exact Root Cause

1. **Before-Fix Observation (Live Shared Office):**
   - `GET http://127.0.0.1:17650/enterprise/mail/employee-001` → `200 OK`
   - `GET http://127.0.0.1:17650/enterprise/directory/employee-003` → `200 OK`
   - `GET http://127.0.0.1:17650/status` → **`409 Conflict`** (`{"ok": false, "error": "Operation unavailable or resource conflict"}`)
2. **Code-Level Root Cause (`live-lab/guest.py`):**
   - `measure()` executes `probe(identity)` concurrently across all 6 simulated employee network namespaces (`employee-003` through `employee-008`) using `ThreadPoolExecutor(max_workers=6)`.
   - Inside `probe(identity)`, individual namespace commands (`run(..., timeout=8)` or `ip -j link show` with `check=True`) can raise `subprocess.TimeoutExpired`, `subprocess.CalledProcessError`, `OSError`, or `ValueError` under sustained CPU/I/O load.
   - Previously, any single namespace probe exception propagated unhandled out of `pool.map(probe, ...)` into the top-level `except (RuntimeError, subprocess.SubprocessError):` handler in `guest.py`, which returned `{'ok': False, 'error': 'Operation unavailable or resource conflict'}`.
   - `runner.mjs` maps `ok: false` to **HTTP 409**, which caused SOCC's `infraSnap` to become `null` and falsely classified healthy enterprise services (Dovecot/Postfix Mail and Samba Active Directory) as `UNAVAILABLE`.

---

## 2. Implemented Fix (`live-lab/guest.py` at `ad1d0cb`)

1. **Per-Endpoint Fault Isolation inside `probe(identity)`:**
   - Wrapped `probe(identity)` in `try / except (subprocess.SubprocessError, OSError, ValueError)` with explicit stage tracking (`dns`, `http`, `application`, `link`, `gateway`).
   - When one namespace probe times out or fails transiently, `probe()` returns a structured degraded endpoint payload (`probeDegraded: True`, `probeFailureStage`, `probeFailureType`) instead of aborting `measure()`.
   - Healthy endpoints and overall `office-infra-vm` infrastructure status remain intact (`HTTP 200`).
2. **Stage-Specific Top-Level Error Reporting:**
   - Enhanced the top-level `except (RuntimeError, subprocess.SubprocessError)` handler in `guest.py` to emit `failureStage` and `failureType` without suppressing legitimate HTTP `409` resource conflicts.
3. **API Contract Preserved:**
   - All existing `GET /status` fields are preserved; degraded-probe metadata is additive.

---

## 3. Regression Test Evidence (`live-lab/stabilization.test.mjs`)

Executed `npm --prefix /tmp/socc3-integration-candidate/socc test` on commit `ad1d0cb`:
- **Result:** **`52/52 PASS`** in `5,861 ms` (including `300`-fault concurrent stress test in `2,014 ms`).
- **New Regression Assertions Verified:**
  1. Simulated transient namespace probe timeout in `guest.py` returns `HTTP 200` with `probeDegraded: true`, `probeFailureStage`, and `probeFailureType` while keeping healthy namespaces and enterprise services `UP`.
  2. Legitimate top-level `409` conflict path still returns `ok: false` with stage-specific diagnostic fields.
