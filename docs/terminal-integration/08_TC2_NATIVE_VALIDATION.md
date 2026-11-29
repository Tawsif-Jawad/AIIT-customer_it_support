# TC-2 Windows and Linux validation

## Environment and result

The starting commit was `7e77e5cde13c5b3afdd2456e53ad992d273ee548` on `codex/aiit-tc1`. The development host is an arm64 Mac with 8 GiB RAM and about 8.5 GiB free on its data volume at discovery. Homebrew QEMU is installed. No usable Windows/Linux guest or authorized endpoint was found. The repository configures Ubuntu 24.04 hosted jobs. No Windows runner or permission to dispatch new remote jobs was established. TC-2 did not run a Windows or Linux guest.

The Windows TCP adapter previously used a PowerShell report whose boolean result did not set the process exit code. The registry now reuses the fixed Node TCP check on all three platforms. Destination and port remain validated independently, and the script exits nonzero on refusal or timeout. The shared implementation was exercised on macOS against an open and a closed loopback port. Windows and Linux argument and executable resolution were checked as contracts. Deploy the matching application and agent source together.

| Gate | Verdict | Outstanding evidence |
|---|---|---|
| Windows agent | NOT VERIFIED | Startup, enrollment, heartbeat, DACL, restart, revocation and process-tree termination |
| Windows native execution | BLOCKED | Authorized Windows 11 runtime |
| Linux agent | NOT VERIFIED | Startup, enrollment, heartbeat, restart and revocation |
| Linux native execution | BLOCKED | Authorized Ubuntu 24.04 system with systemd |
| Cross-platform command registry | PARTIAL | Source matrix and contract coverage complete. Windows and Linux exit codes and output pending |
| TC-2 readiness | BLOCKED | Native acceptance is still required |

Windows currently applies a POSIX-style mode when writing credentials and skips the mode check when loading them. A Windows DACL has to be provisioned and inspected separately. Windows cancellation currently terminates the tracked child. Descendant termination is unverified and remains a release blocker. Linux system-service restart is declared as elevated. The agent has no verified service-scoped authorization setup. The registry has no Command Prompt adapter, no per-core CPU measurement, and the Windows DNS diagnostic currently inspects configured resolvers. The directory/mail adapter is a simulation. Print spooler repair, DNS flushing and network recovery were excluded from TC-2 live testing.

## Owner action to unblock

Provide access to an existing isolated Windows 11 test VM first and an Ubuntu 24.04 LTS VM with systemd second. Each needs a standard disposable test account, console access, permission to run the AIIT agent and local PostgreSQL fixtures, and enough disk for the checkout and dependencies. Keep both isolated from office DNS, AD, SMTP and services. Supply the console access method and confirm authorization for the two fixture endpoints. If no such guests exist, authorize provisioning on a host or external volume with adequate free space and specify the authorized Windows installation media and Ubuntu image. The current Mac has limited room for guest disks.

## Guest installation and startup

The following Windows and Linux steps are proposed procedures and await native verification. Use the repository’s pinned Node version and package manager, install the locked dependencies and generate the Prisma client. On Ubuntu install the fixture dependencies `iproute2`, `iputils-ping`, `procps` and PostgreSQL. Confirm `systemd` is PID 1 for the service cases. On Windows use a same-architecture Node build and verify Windows PowerShell, local CIM, service control and the built-in command executables on the VM. A Windows installation with a system directory other than `C:\Windows` needs separate validation because the registry currently pins that path.

For the first browser slice, run the approved disposable backend and portal inside each guest using the [TC-1 environment values and fixture import](07_TC1_LOCAL_VALIDATION.md). Use the same loopback API, frontend proxy and mock mail settings. Enter synthetic identities only. For a later cross-host slice, expose an authorized TLS ingress on an isolated test network, trust its test CA, and verify the server name. The agent polls outbound to that ingress. Its non-loopback mode requires `AIIT_ALLOW_NON_LOOPBACK_AGENT=true` and HTTPS. API and PostgreSQL ports should stay private. Use the optional agent CA and client certificate settings where the ingress requires them.

Start each agent under a dedicated standard account. In the portal sign in as `it@example.test`, open **Terminal & Automation**, and generate a one-time token for the matching fixture alias and platform. Set these values in the agent shell before invoking `npm run start:agent`.

| Variable | Windows fixture | Ubuntu fixture |
|---|---|---|
| `AIIT_API_URL` | `http://127.0.0.1:43000` | `http://127.0.0.1:43000` |
| `AIIT_AGENT_HOSTNAME` | `tc2-win11.local` | `tc2-ubuntu2404.local` |
| `AIIT_AGENT_STATE` | A new private directory under `%LOCALAPPDATA%\AIIT\TC2`, then `agent.json` | `$HOME/.local/state/aiit-tc2/agent.json` |
| `AIIT_ENROLLMENT_TOKEN` | Enter the token for this alias in the current shell | Enter the token for this alias in the current shell |

On Windows create the credential directory before enrollment. Inspect its DACL with `icacls <directory>`. For a new empty fixture directory, grant the dedicated account and SYSTEM inheritable full control before removing inherited grants, then verify the resulting DACL:

```powershell
$state = Join-Path $env:LOCALAPPDATA 'AIIT\TC2'
if (Test-Path $state) { throw 'Choose a new empty credential directory for this fixture' }
New-Item -ItemType Directory -Path $state -Force | Out-Null
$sid = [System.Security.Principal.WindowsIdentity]::GetCurrent().User.Value
icacls $state /grant:r "*${sid}:(OI)(CI)F" '*S-1-5-18:(OI)(CI)F'
if ($LASTEXITCODE -ne 0) { throw 'Credential directory ACL grant failed' }
icacls $state /inheritance:r
if ($LASTEXITCODE -ne 0) { throw 'Credential directory ACL inheritance change failed' }
icacls $state
$env:AIIT_AGENT_STATE = Join-Path $state 'agent.json'
```

Check both the directory and the created file with `icacls` after enrollment and after a replay-state write. Verify a separate standard VM account cannot read the file. On Ubuntu use `umask 077` and `install -d -m 700 "$HOME/.local/state/aiit-tc2"`; verify the created state file is mode 600. Clear the enrollment token from the shell before reuse. For restart and update, stop the process with Ctrl+C, keep its restricted state file, update to the approved commit and locked dependencies, and start again without a fresh token. Verify the same device identity and new heartbeat. To uninstall, revoke the device in the dashboard, stop the process, confirm claim requests fail, then remove only the fixture checkout and its private agent state. Destroy the disposable VM or restore its snapshot if appropriate.

## Native acceptance sequence

1. Record OS version, architecture, Node version, agent version, alias and heartbeat without including credentials.
2. Follow the [command matrix](09_TC2_COMMAND_MATRIX.md) in IT Admin. Capture OS-native output, actual executable, exit code, verification status, history and audit entry. Start with IP, routes, DNS, memory, disk, uptime and a read-only service status check. On Windows include a read-only Spooler status check. Confirm incompatible entries are unavailable and rejected at the API.
3. Run the loopback TCP check against an open and a closed fixture port. Verify the unsuccessful check records a failure. On both platforms run only the approval-gated cache cleanup in a unique disposable temp directory containing `aiit-agent-cache`. Set `TEMP` on Windows or `TMPDIR` on Ubuntu before starting the fixture agent. Verify the file survives until approval and is removed afterward. Use a disposable service with a separately reviewed scoped ACL or policy for any native restart case. Leave system services and network configuration untouched.
4. Use a separate backend host for the cross-host pass. Register both guests with different device credentials and run concurrent jobs. Verify each result is linked to its intended guest. Stop one agent and confirm its work fails closed when offline while the other keeps processing. Check cancellation, timeout, emergency stop, restart persistence and revocation.
5. For Windows cancellation, record parent and child process IDs of a reviewed local fixture and confirm both are gone. For Linux, verify the fixture process group exits. Include dashboard screenshots with the enrollment disclosure closed. Preserve sanitized evidence and record skips explicitly.

## Executed verification

| Gate | Result on the development Mac |
|---|---:|
| Build, typecheck, lint | Passed |
| Serial Node suite | 331 passed |
| Terminal suite | 12 passed |
| Security suite | 55 passed |
| Terminal browser slice | 1 passed |

The serial suite included PostgreSQL, local TLS/mTLS, parameter validation, cross-device and cross-SBU guards, signed replay rejection, competing claims, timeout, cancellation, offline handling, emergency stop and restart recovery. The [dashboard screenshot](evidence/tc2-macos-terminal.png) shows a genuine macOS command from the TC-2 browser run. The tested repair remained scoped to a private cache fixture. SOCC and its bridge were unchanged. There is no Windows or Linux dashboard capture.

## TC-2R update

An isolated Ubuntu 24.04.5 LTS ARM64 guest ran on QEMU/HVF and connected to host PostgreSQL staging through a loopback-only TLS relay. See the [VM and network guide](10_TC2R_VIRTUAL_MACHINES.md), [native Linux evidence](evidence/tc2r-ubuntu-results.jsonl) and [dashboard capture](evidence/tc2r-ubuntu-terminal.png). Windows remains blocked by compliant VM availability. Ubuntu system-service recovery still lacks a scoped approval-to-privilege mechanism and remains pending TC-4. Native Linux results now appear in the command matrix.

The [TC-2R.1 closure guide](11_TC2R1_NATIVE_CLOSURE.md) records the subsequent Linux process-tree and signed replay checks, PostgreSQL browser results, and two Windows handoff paths with reusable acceptance fixtures.
