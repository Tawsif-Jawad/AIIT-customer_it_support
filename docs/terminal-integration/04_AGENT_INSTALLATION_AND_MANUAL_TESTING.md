# Device Agent Installation, Terminal User Guide & Manual Testing Guide

## Quick setup with a Setup Code (Windows and macOS)

1. In **Terminal & Automation → Enroll New Managed Device Agent**, issue a token and click **Copy Setup Code**. Send the code only to the person who uses that computer. It works once and expires with the token.
2. On that computer, open AIIT and click **Paste & Connect**.

The code is `AIIT-CONNECT:v1:<base64url JSON>` with the server address, one-time token, device name and, for a private CA, the public CA certificate. It is never stored. The server address is `AIIT_PUBLIC_API_URL`, else the running local-network share (with its CA), else this computer only. With `AIIT_PUBLIC_API_URL` and a private CA, set `AIIT_PUBLIC_CA_FILE` to the public CA certificate.

If the server moves, use **Change Server Address** in the AIIT tray or menu bar. The device keeps its enrollment.

## Opening AIIT without signing in

On a connected computer, the AIIT app (menu bar, tray, AIIT shortcut, and right after connecting) opens the portal already signed in as the person the device is assigned to, with that person's own role. Ask AIIT and Device Health then use that computer, even when the person has others.

- The device agent makes the link: `node apps/worker/src/agent-cli.ts --launch-url [--hash dashboard]`. It changes nothing on the computer. Without a server, or for a revoked device, it prints the plain portal address and the person signs in as usual.
- A link works once, for 30 seconds. Revoking or reassigning the device ends the sessions it opened.
- Anyone who can use the computer account can open the portal as its owner. Do not assign a shared computer to an IT Administrator or the CTO.
- Links are kept in the memory of one API process. With several API replicas, route `/api/agent/portal-launch` and `/api/auth/device-launch` to the same one.
- With PostgreSQL, apply the migration `20261217120000_device_launch_sessions` before starting this version.

## Plug-and-play: computers that join by themselves

An installer built with the server's address connects each new Mac or Windows PC by itself the first time AIIT opens. There is no Setup Code and no sign-in. The computer opens in Ask AIIT and waits for the CTO, who names its user, picks the department and gives the role in **CTO Review & Critical Issues > Connected & Pending Devices (Assign Role)**.

**On the server** (off unless set):

- `AIIT_AUTO_JOIN_ENABLED=true` turns on `POST /api/agent/auto-enroll`. Without it the endpoint answers 403 `AUTO_JOIN_DISABLED`.
- `AIIT_AUTO_JOIN_SECRET` (optional): when set, a computer must send the same secret, and its network does not matter. When unset, only loopback and private (10/8, 172.16/12, 192.168/16) addresses may join. Behind a reverse proxy, set `API_TRUSTED_PROXY_IPS` and `API_PROXY_TOKEN` so the API sees real client addresses; without them every request looks local, so set a secret.
- `AIIT_AUTO_JOIN_MAX_PENDING` (default 50) caps computers waiting for the CTO. Each address may try 5 times a minute.
- `AIIT_AUTO_JOIN_SBU` (optional business-unit code) places new computers; the default is the first business unit by code.
- With PostgreSQL, apply the migration `20261218120000_plug_and_play_devices` before starting this version.

**Building the installers**: set these before `npm run desktop:build:macos:dmg -- --fetch-node`, `bash scripts/build-windows-agent-zip.sh` or `scripts\build-windows-exe.ps1`. They write `server-defaults.json` into the agent; without `AIIT_DEFAULT_SERVER_URL` the apps ask for a Setup Code as before.

- `AIIT_DEFAULT_SERVER_URL` (https; http only for this computer), `AIIT_DEFAULT_PORTAL_URL` (optional), `AIIT_DEFAULT_JOIN_SECRET` (optional, same as the server's), `AIIT_DEFAULT_CA_FILE` (optional public CA certificate in PEM).
- Anyone with the installer can read the join secret. It keeps out computers that never got the installer, nothing more.

**What a waiting computer can do**: see its own device health, use Ask AIIT, and open and follow its own help requests. Everything else answers 403 `DEVICE_PENDING_APPROVAL` (or the usual role refusal): other people and devices, IT queues, Terminal & Automation, Server Ops and the CTO tab.

**Assigning and revoking** (CTO only; others get 403):

- `GET /api/admin/devices/plug-and-play` lists computers, waiting ones first.
- `PATCH /api/admin/devices/:deviceId/assign` with `{ displayName, sbuCode, roleName }` approves the computer. A new role or department signs out the old sessions; the next open of AIIT on that computer has the new rights. The last active CTO keeps the CTO role (409 `LAST_CTO_PROTECTED`). A user with help requests or equipment stays in their department (409 `OWNER_HAS_RECORDS`).
- `POST /api/admin/devices/:deviceId/revoke` stops the agent and signs out everyone using AIIT from it at once. The user made for a waiting computer is deactivated.
- Audit: `DEVICE_AUTO_ENROLLED`, `DEVICE_AUTO_ENROLL_REJECTED`, `CTO_DEVICE_ROLE_ASSIGNED`, `CTO_DEVICE_REVOKED`.

**By hand**: `AIIT_API_URL=https://aiit.company.com AIIT_AUTO_JOIN_SECRET=... node apps/worker/src/agent-cli.ts --auto-enroll` joins the computer, saves `.data/local-device-agent.json` (never the secret) and prints `{ launchUrl, hostname, deviceId, ... }`. It refuses when the computer is already connected. With `AUTH_MODE=oidc` the join works, but `launchUrl` is the plain portal address, because a user made for a computer has no identity-provider account.

## 1. Device Agent Installation & Least-Privilege Setup

The AIIT Device Agent (`apps/worker/src/agent-cli.ts`) runs on Node.js 26.8.1 using standard built-in modules (zero native addons required).

### macOS / Linux (Local Test or Workstation Setup)
1. Create a dedicated unprivileged user account (recommended for multi-user hosts) or run under your standard non-root user account. **Do not run the agent as `root`.**
2. Issue a one-time enrollment token from **IT Admin Dashboard → Terminal & Automation → Enroll New Managed Device Agent**.
3. Run first-time enrollment (stores credentials with `0600` owner-only permissions in `.data/local-device-agent.json`):
   ```bash
   AIIT_API_URL=http://127.0.0.1:4000 \
   AIIT_AGENT_HOSTNAME="$(hostname)" \
   AIIT_ENROLLMENT_TOKEN="enr_<paste_token_here>" \
   npm run start:agent
   ```
4. Subsequent startups reuse the persisted credential file without needing an enrollment token:
   ```bash
   AIIT_API_URL=http://127.0.0.1:4000 npm run start:agent
   ```

### Windows (PowerShell Setup — Unverified on macOS Dev Host)
1. Install Node.js 26.8.x as a standard service account.
2. Issue a `windows` platform enrollment token in **Terminal & Automation**.
3. Run in PowerShell:
   ```powershell
   $env:AIIT_API_URL = "http://127.0.0.1:4000"
   $env:AIIT_AGENT_HOSTNAME = $env:COMPUTERNAME
   $env:AIIT_ENROLLMENT_TOKEN = "enr_<paste_token_here>"
   npm run start:agent
   ```

---

## 2. Step-by-Step Manual Testing Guide (14 Verified Steps)

All startup commands below are derived directly from `package.json` in `/Users/tawsifjawad/Documents/Work/Cutomer_IT_Support_System`.

### Step 1: Start the AIIT Backend API
Open **Terminal 1**:
```bash
cd /Users/tawsifjawad/Documents/Work/Cutomer_IT_Support_System
NODE_ENV=development AUTH_MODE=dev_oidc MAIL_PROVIDER=mock npm run start:api
```
Wait for `"event":"SERVER_LISTENING","port":4000`.

### Step 2: Start the AIIT Frontend Portal
Open **Terminal 2**:
```bash
cd /Users/tawsifjawad/Documents/Work/Cutomer_IT_Support_System
npm run start:web
```
Wait for `"event":"WEB_SERVER_LISTENING","url":"http://localhost:3000"`.

### Step 3: Start Required Workers
- **JSON Mode (Default above):** Do **not** start `npm run start:worker` in JSON mode; notifications run transactionally inside the API process.
- **PostgreSQL Mode (Optional):** If running with `STORAGE_MODE=postgres DATABASE_URL=postgresql://aiit_test@127.0.0.1:<port>/aiit_test`, start the durable notification/SLA worker in a separate terminal:
  ```bash
  NODE_ENV=development STORAGE_MODE=postgres MAIL_PROVIDER=mock DATABASE_URL="postgresql://aiit_test@127.0.0.1:<port>/aiit_test" npm run start:worker
  ```

### Step 4 & Step 5: Log In as IT Admin & Register Local Test Device Agent
1. Open `http://localhost:3000/app` in your browser.
2. Select **`Synthetic IT Administrator (Lead IT Administrator) (IT_ADMIN - SBU-CORP)`** (`it@example.test`) and click **Sign in (Test Mode)**.
3. Click the **Terminal & Automation** tab in the navigation bar.
4. Expand **Enroll New Managed Device Agent** under `1. Managed Target Device`.
5. Enter `local-mac-test.local` as **Expected Device Hostname**, choose **macOS (Zsh / Darwin)**, and click **Generate One-Time Enrollment Token**.
6. Copy the generated command. It is PowerShell on Windows and a POSIX shell command on macOS and Linux. Run it from the project directory on that device:
   ```bash
   cd /path/to/AI-Based-Customer-IT-Support
   AIIT_API_URL='http://127.0.0.1:4000' \
   AIIT_AGENT_HOSTNAME='local-mac-test.local' \
   AIIT_ENROLLMENT_TOKEN='enr_...' \
   npm run start:agent
   ```
   For a device that is not this computer, set `AIIT_PUBLIC_API_URL` to an address that device can reach before issuing the token. Linux login startup is `apps/desktop/linux/install-aiit.sh`. Windows logon startup is `apps/desktop/windows/install-aiit.ps1`.
7. Wait for `"event":"DEVICE_AGENT_RUNNING"`.

### Step 6 & Step 7: Verify Device Online in Terminal & Automation
1. In the browser (**Terminal & Automation** tab), click **Refresh Devices & Jobs**.
2. Confirm `local-mac-test.local · MACOS · ONLINE` is selected and **Status** displays `ONLINE` with a live heartbeat timestamp.

### Step 8 & Step 9: Execute a Permitted Diagnostic Command & View Genuine Output
1. Under `2. Approved Command & Runbook Execution`, keep **Execution Mode** on `Mode B — IT Controlled Execution`.
2. Select `[SYSTEM · LOW] Operating System & Kernel Information` (or `[SYSTEM · LOW] Disk Capacity & Available Storage`).
3. Click **Execute Approved Command**.
4. Observe the dark **AIIT Secure Terminal Viewport** stream real output from `/usr/bin/sw_vers` (or `/bin/df -h /`), transition to `SUCCEEDED`, and display `Exit Code: 0` and `Verification: VERIFIED PASS`.

### Step 10: Test Approval-Based Repair Execution
1. Change **Catalogue Filter** to `Automated Repair Runbooks (Medium Risk)`.
2. Select `[REPAIR · MEDIUM] Flush Local DNS Resolver Cache (Approval Required)` or `Approved Temporary Cache Directory Cleanup (Approval Required)`.
3. Click **Execute Approved Command**.
4. Notice the job status enters `AWAITING_APPROVAL` and does **not** run on the agent yet.
5. Open the **Waiting for Approval** tab, enter a decision reason (e.g., `Approved local cache cleanup on test Mac`), and click **Approve**.
6. Return to **Terminal & Automation** — the agent automatically claims the newly released job, runs the pre-check, executes the repair, runs post-repair verification, and marks it `SUCCEEDED`.

### Step 11: Test AI-Assisted Troubleshooting
1. Under `2. Approved Command & Runbook Execution`, choose an open ticket in **Associate Support Ticket**.
2. Under `3. AI-Assisted Ticket Troubleshooting`, click **Preview AI Runbook Plan** to inspect the matched device and selected runbook, then click **Run AI Autonomous Diagnostic** to dispatch and verify the diagnostic automatically.

### Step 12: Test Execution Cancellation & Emergency Stop
1. Select `[NETWORK · LOW] Loopback / Approved Gateway Connectivity Check`, click **Execute Approved Command**, and immediately click **Cancel Execution** (or click **Emergency Execution Stop** in the top-right header).
2. Confirm the job transitions to `CANCELLED` and new executions are blocked while **EMERGENCY STOP ACTIVE** is displayed. Click **Clear Emergency Stop** to restore normal operation.

### Step 13: Review Audit Logs
1. Scroll to **Terminal Security & Execution Audit Records** at the bottom-right of **Terminal & Automation** (or open the **Activity History & System Status** tab).
2. Verify recorded events: `DEVICE_ENROLLMENT_TOKEN_ISSUED`, `DEVICE_ENROLLED`, `TERMINAL_JOB_DISPATCHED_TO_AGENT`, `TERMINAL_EXECUTION_SUCCEEDED`, `APPROVAL_APPROVED`, and `TERMINAL_EMERGENCY_STOP_ACTIVATED`.

### Step 14: Stop All Test Processes Safely
Press `Ctrl+C` (`SIGINT`) in **Terminal 3** (Device Agent), **Terminal 2** (Web Server), and **Terminal 1** (API Server). Each process closes its HTTP/poll handles cleanly without corrupting `.data/enterprise-db.json`.

## Staying connected

- **Access renewal.** Device access lasts 30 days. The agent renews it by itself once fewer than 20 days remain, and finishes a renewal whose answer was lost. A computer that was off for longer than its access lasts must be connected again.
- **Reconnecting.** While the server cannot be reached the agent waits longer between attempts, up to 20 seconds, and returns to its normal pace after the first answer. Health readings are kept and sent later.
- **One agent per enrollment.** `<state file>.lock` stops a second copy. A copy started by mistake waits, then ends with `DEVICE_AGENT_ALREADY_RUNNING`. The lock of an agent that crashed is taken over.
- **Refused by the server.** After three refusals in a row the log shows `DEVICE_AGENT_REJECTED` and the person sees one notice asking them to connect the computer again.
