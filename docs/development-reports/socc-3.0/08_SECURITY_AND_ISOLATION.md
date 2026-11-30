# 08 — Security and Isolation Report

**System:** SOCC 3.0 — Real Virtual Office & Fault Injection Environment  
**Date:** 2026-11-29

---

## 1. Threat Model & Non-Negotiable Boundaries

SOCC 3.0 deliberately introduces real network, mail, directory, and endpoint failures inside a controlled lab. To prevent accidental host impact, privilege escalation, credential exposure, or cheating in AIIT support evaluations, eight security boundaries are enforced in code.

---

## 2. Enforced Security Controls

| Control Domain | Enforcement Implementation | Verification |
|---|---|---|
| **Loopback-Only Listeners** | `runner.mjs` (`127.0.0.1:17650`), `server.mjs` (`127.0.0.1:17651`), AIIT (`127.0.0.1:13651`), and PostgreSQL (`unix_socket_directories` + `127.0.0.1`) bind strictly to loopback and reject non-loopback `Host` headers (`403 Loopback host required`). | Verified by `server.test.mjs` and Phase G acceptance checks. |
| **Four-Tier Credential Separation** | 1) `operator-token` (`0600`) + same-origin `Origin` + `X-SOCC-Operator: 1` required for `/api/v3/*` mutations.<br>2) `integration-token` (`0600`) allows read/match/inspect for AIIT bridge — **cannot** inject V3 faults (`403`).<br>3) `runner-repair-token` + HMAC-SHA256 `SOCC_LIVE_REPAIR_GRANT_TOKEN` (`<= 45s` TTL, bound to `{incidentId, ticketId, target, action, runbookVersion}`) required for approved AIIT repairs.<br>4) Employee `/workstation` plane has **zero** tokens and restricts actions to `['status', 'mail-sync', 'mail-send', 'web-browse']`. | Phase G `Unauthorized Fault Injection Rejection` confirms `403` for anonymous, integration-token, and workstation-plane mutation attempts. |
| **Blinded AIIT Diagnosis & Zero Secret Leakage** | `/api/employee-workstation` strips `activeEndpointFaults` from status responses. Employee-created tickets in Ask AIIT retain only the employee's plain-language symptom (`"I cannot receive emails."`) and validated guest protocol probes (`SOCC_LIVE_EMP_IMAP_ADMITTED`), never internal SOCC fault IDs or nftables rules. | Verified in Phase F (`mailTicket.title === 'I cannot receive emails.'`) and `socc-enterprise.ts` Zod schema validation. |
| **No Emergency-Rollback Shortcut for AIIT** | AIIT repairs execute scoped runbooks (`restore-emp-imap`, `restore-emp-smtp`, etc.) only after human `IT_ADMIN` approval (`POST /api/tickets/:id/socc-approve`) mints a short-lived HMAC grant. AIIT has no route or credential to call `/api/v3/emergency-restore`. | Verified by `recoveryAttribution === 'AIIT_APPROVAL_ASSISTED_REPAIR'` vs `'EMERGENCY_OPERATOR_RESTORE'`. |
| **No Unrestricted Command Execution (`shell: false`)** | Every host and guest adapter (`v3/adapters.mjs`, `runner.mjs`, `v3_guest.py`, `workstation.py`) dispatches fixed verbs validated against strict regex allowlists (`uuidRegex`, `employee-00[13-8]`, integer bounds) using `execFile` / `subprocess.run([...], shell=False)`. | Zero `exec(..., { shell: true })` or arbitrary shell string interpolation in V3 adapters. |
| **No Raw Docker Socket or Privileged Containers** | SOCC does not mount `/var/run/docker.sock`. `docker-compose.office.yml` sets `privileged: false` (omitted) on all containers; only `office-router` requests `cap_add: [NET_ADMIN]` on `internal: true` networks. | Inspected in [docker-compose.office.yml](file:///Users/tawsifjawad/Documents/Work/Cutomer_IT_Support_System/infra/virtual-office/docker-compose.office.yml). |
| **Host Mac Network, RAM & Disk Protection** | Guest VMs connect solely via UNIX domain datagram sockets (`/tmp/socc3-<hex>/{gw,emp}.sock`, `0700`) with zero bridge/NAT attachment to macOS `en0`. Endpoint faults cap CPU to 1 `nice 19` process (`<= 120s`), RAM to `32 MiB`, and disk fill to a `2 MiB` guest `tmpfs`. | Phase G SHA-256 comparison of `scutil --dns` and `netstat -rn -f inet` before and after full fault suite confirms **zero** host change. |
| **Synthetic Identities & Redacted Logs** | Only `@example.test` and `@office.test` synthetic domains and randomly generated per-lab passwords are used. `socc-v3-ctl.sh` creates secrets with `umask 077` (`0600`) and never prints token values to `stdout`/`stderr`. | Verified via secret-pattern scan across logs, CLI output, and reports. |
