# Device Agent Installation, Terminal User Guide & Manual Testing Guide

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

## 2. Owner Manual Testing Guide

Use the isolated startup instructions in [TC-1 verification](07_TC1_LOCAL_VALIDATION.md). Run commands from the TC-1 worktree and use fixture accounts and a dedicated agent state file.

### Steps 1–3: Start the disposable PostgreSQL application

Follow the TC-1 verification guide to start the API, frontend and worker. Use the URLs and ports assigned to that run.

### Step 4 & Step 5: Log In as IT Admin & Register Local Test Device Agent
1. Open the isolated portal at `http://127.0.0.1:43000/app` in your browser.
2. Select **`Synthetic IT Administrator (Lead IT Administrator) (IT_ADMIN - SBU-CORP)`** (`it@example.test`) and click **Sign in (Test Mode)**.
3. Click the **Terminal & Automation** tab in the navigation bar.
4. Expand **Enroll New Managed Device Agent** under `1. Managed Target Device`.
5. Enter `local-mac-test.local` as **Expected Device Hostname**, choose **macOS (Zsh / Darwin)**, and click **Generate One-Time Enrollment Token**.
6. Launch the agent with the one-time token using the private state and temporary fixture directory in the TC-1 guide.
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
2. Select **Approved Temporary Cache Directory Cleanup (Approval Required)** only after starting the agent with `TMPDIR` pointed at a unique disposable fixture directory containing an `aiit-agent-cache` subdirectory. Use the private fixture described in the TC-1 verification guide.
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
Stop the fixture agent, frontend, API and worker with Ctrl+C, then stop the disposable PostgreSQL cluster with `pg_ctl -D "$TC1_DIR/pg" -m fast -w stop`.

## Ubuntu ARM64 guest

Use the [TC-2R QEMU guide](10_TC2R_VIRTUAL_MACHINES.md) for verified ARM64 image preparation, offline Node dependencies, TLS relay and enrollment under the standard guest account. The [TC-2 guide](08_TC2_NATIVE_VALIDATION.md) retains the proposed Windows credential DACL and native test steps.
