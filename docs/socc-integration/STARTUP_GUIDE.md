# 11. STARTUP_GUIDE — Reliable Local Startup & Operator Procedure

- **Date:** 2026-11-24
- **SOCC Directory:** `/Users/tawsifjawad/Documents/Work/synthetic-office-control-center`
- **AIIT Directory:** `/Users/tawsifjawad/Documents/Work/Cutomer_IT_Support_System`
- **SOCC URL:** `http://127.0.0.1:7070`
- **Connected AIIT URL:** `http://127.0.0.1:3120/app`

---

## 1. One-Command Unified Launcher (Recommended — Phase 10)

A unified local control script (`bridge/socc-aiit-ctl.sh`) is included in SOCC so the operator never needs to remember multiple terminal commands:

```bash
cd /Users/tawsifjawad/Documents/Work/synthetic-office-control-center

# 1. Start both SOCC (127.0.0.1:7070), Connected AIIT (127.0.0.1:3120/app), and the Integration Bridge:
sh bridge/socc-aiit-ctl.sh start

# 2. Check live connection status, PIDs, health endpoints, and operator token path:
sh bridge/socc-aiit-ctl.sh status

# 3. Open SOCC or AIIT in your default macOS browser:
sh bridge/socc-aiit-ctl.sh open-socc
sh bridge/socc-aiit-ctl.sh open-aiit

# 4. View integration bridge logs and the latest correlation report:
sh bridge/socc-aiit-ctl.sh logs

# 5. Reset all active synthetic faults in SOCC while preserving history:
sh bridge/socc-aiit-ctl.sh reset

# 6. Stop both applications and clean up the disposable AIIT PostgreSQL cluster:
sh bridge/socc-aiit-ctl.sh stop
```

Equivalent `npm` scripts are also available in `/Users/tawsifjawad/Documents/Work/synthetic-office-control-center/package.json`:
- `npm run ctl:start`
- `npm run ctl:status`
- `npm run ctl:logs`
- `npm run ctl:reset`
- `npm run ctl:stop`

---

## 2. Two-Terminal Manual Startup Procedure

If you prefer running each service in its own foreground terminal:

### Terminal 1 — Start SOCC (`http://127.0.0.1:7070`)
```bash
cd /Users/tawsifjawad/Documents/Work/synthetic-office-control-center
npm start
```
- View the operator login code in another shell:
  ```bash
  cat /Users/tawsifjawad/Documents/Work/synthetic-office-control-center/data/operator-token
  ```

### Terminal 2 — Start Connected AIIT (`http://127.0.0.1:3120/app`) + Integration Bridge
```bash
cd /Users/tawsifjawad/Documents/Work/synthetic-office-control-center
SOCC_AUTONOMOUS_REPAIR=1 sh bridge/start-connected.sh /Users/tawsifjawad/Documents/Work/Cutomer_IT_Support_System
```
-*(Set `SOCC_AUTONOMOUS_REPAIR=0` if you want ticket intake, false-proposal rejection, and verification only without automatic low-risk repair execution.)*

---

## 3. Fictional Synthetic Credentials for AIIT (`http://127.0.0.1:3120/app`)

Click **Enterprise sign-in** on `http://127.0.0.1:3120/app` and sign in at the local loopback OIDC provider using password **`fictional-office-demo`**:
- **Employee (`OFFICE-ALDER`):** `employee1@example.test` (or `employee2@example.test`..`employee117@example.test`)
- **IT Administrator (`OFFICE-ALDER`):** `it1@example.test` (or `it7@example.test` for separation-of-duties reconciliation; `it2@example.test`..`it8@example.test` across other SBUs)
- **CTO (Global):** `cto@example.test`

---

## 4. How to Confirm You Are on the Connected Synthetic Office (Not the Dev Seed)

When connected to `http://127.0.0.1:3120/app`, verify:
1. The top banner displays **`SYNTHETIC ENVIRONMENT — FICTIONAL DATA`**.
2. Sign-in uses the **Enterprise sign-in (OIDC)** button (`employee1@example.test` / `fictional-office-demo`), not the development identity dropdown.
3. The SBUs are **`OFFICE-ALDER`** through **`OFFICE-WILLOW`** (`240` seeded tickets `FIC-2026-1001`..`1240` + newly imported `[SOCC:<UUID>]` tickets), **not** `SBU-CORP` / `REQ-2026-1004 — Net problem`.
