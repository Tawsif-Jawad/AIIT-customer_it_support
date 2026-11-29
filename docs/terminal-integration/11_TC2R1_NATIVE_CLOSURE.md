# TC-2R.1 native closure and Windows readiness

Baseline is `aed51a2ccb5c161448a2025508e9a70ef042f166` on `codex/aiit-tc1`. The Ubuntu 24.04.5 ARM64 guest booted from the existing `ready` snapshot. The host's disposable PostgreSQL staging instance and restricted TLS relay were reused.

## Native execution and reliability

- The local fixture forked a harmless Node parent and child under the Ubuntu standard user. The same process-group termination routine used by the agent stopped both processes on cancellation and timeout. The fixture observed both processes before triggering termination and confirmed neither remained runnable afterward.
- The native agent accepted an actual PostgreSQL job. A test transport deliberately dropped streamed output. The final completion request still committed, and loading the saved credential state into a fresh agent instance rejected the original signed envelope before a second execution. Posting the same idempotency key twice returned one job.
- The server recorded `RUNNING → CANCELLED` for an approved loopback diagnostic during graceful agent restart, emergency stop and in-flight device revocation. The process-tree evidence is collected separately from these server status receipts.
- The agent now continues heartbeat checks while an approved command runs, without making additional claims. Authentication denials and stop signals abort active commands. Graceful CLI shutdown drains outstanding work so it can report cancellation.
- Concurrent PostgreSQL submissions use serializable snapshots. A 409 with code `PERSISTENCE_FAILURE` indicates the conflicting write was rolled back. Retry that submission with the original idempotency key. The existing API maps both busy and serialization conflicts to this response. A separate acceptance run verified that macOS and Linux each produced their own OS output.
- The PostgreSQL terminal regression includes creating the first repair anchor in an SBU, replaying the same repair submission, reusing the existing SBU anchor, concurrent approval consumption, and restart without automatically replaying interrupted repairs. Terminal-specific notification completeness was not verified separately.

See the [native evidence](evidence/tc2r1-linux.jsonl) and [command matrix](09_TC2_COMMAND_MATRIX.md). Privileged recovery remains a TC-4 dependency. Owner manual acceptance is pending.

## Windows read-only assessment

The Mac has approximately 7.4 GiB free. Only the internal Macintosh HD was mounted. QEMU/HVF can instantiate ARM64 guests and advertises a TPM emulator interface and TIS devices. EDK II ARM64 code and an ARM variables image are available. A TPM 2.0 backend and Windows Secure Boot key configuration were not established. No authorized Windows endpoint was provided. TC-2R previously recorded the official requirements and media source. [VM provisioning reference](10_TC2R_VIRTUAL_MACHINES.md)

### Path A · Existing licensed isolated Windows endpoint

Provide a Windows 11 test endpoint and console access, state whether it is ARM64 or x64, and name a standard dedicated user. Confirm the endpoint is licensed and isolated from office resources. Supply the approved staging agent HTTPS URL, trust chain, and separately authorized fixture operator API access. The existing Mac relay is loopback-only, so a physical endpoint needs an authorized private staging path. No public port forwarding is required. Verify the endpoint has enough free storage for the repository and pinned matching-architecture Node runtime. Create an ordinary recovery point or VM checkpoint before enrollment.

Install the locked dependencies in the disposable checkout, launch PowerShell as the standard user, and use the acceptance script below. Verify the DACL after enrollment and after a nonce-ledger write. Under a second standard account, verify opening the state file returns access denied. Check read-only PowerShell service status for the Spooler and never restart production services. Run the descendant and duplicate-delivery fixtures and record the actual native architecture and exit codes.

### Path B · Windows 11 ARM64 VM on external storage

Provide the absolute path of an approved external volume with room for the Windows ISO, an at-least-64-GB guest disk, disk growth and snapshots. About 80 GiB of free physical storage is a planning allocation. Supply legitimate Windows ARM64 media and licensing. Authorize any missing TPM backend or virtualization components separately, or provide a QEMU configuration with verified TPM 2.0, guest UEFI Secure Boot keys and compatible storage/network drivers. Run Windows sequentially with Ubuntu on the 8 GiB host. Allocate at least 4 GiB RAM and 2 vCPUs to the Windows guest. Record the selected ISO byte count before downloading and check the official language-specific SHA-256.

Boot the official installer, complete ordinary Windows setup and activation, confirm Secure Boot and TPM 2.0 in the guest, then snapshot a clean standard-account baseline. Use restricted VM networking and expose only the approved guest-to-staging TLS path. Run Path A's native tests. Restore the clean checkpoint and revoke the discarded device identity after testing.

### Reusable acceptance commands

The scripts are prepared for execution on Windows. Windows results remain unverified.

```powershell
.\scripts\terminal-integration\windows-acceptance.ps1 -AgentApi $ApprovedAgentUrl `
    -OperatorApi $ApprovedOperatorUrl -Hostname tc2r-win-fixture -CaFile $FixtureCaFile
node .\scripts\terminal-integration\process-tree-fixture.mjs
node .\scripts\terminal-integration\agent-replay-fixture.mjs heartbeat
node .\scripts\terminal-integration\agent-replay-fixture.mjs
```

The PowerShell script prompts for an IT fixture bearer token, enrolls the standard user's agent, tests PowerShell-backed diagnostics, tests open and refused TCP, rejects an invalid destination, verifies an approval-gated private cache cleanup and revokes its own device. Run the replay fixture **on a separate disposable enrollment before revoking it**. Set `AIIT_AGENT_STATE`, `AIIT_AGENT_CA_FILE` and, for a private HTTPS endpoint, `AIIT_ALLOW_NON_LOOPBACK_AGENT=true`. Stop the ordinary agent on that enrollment, send the fixture heartbeat, queue one approved read-only job in the portal, then run the replay fixture. It drops only the fixture's streamed output and verifies the final receipt and persisted rejection. Run the process-tree fixture separately so it reports a native failure even if other checks are blocked. The Windows implementation still targets only the tracked child when terminating; native descendant termination is a known open capability.

## Regression and handoff

Build, typecheck and lint passed. The serial Node suite passed 332 tests, including the terminal cases. Dedicated runs passed 13 terminal, 55 security, 59 PostgreSQL and 23 PostgreSQL Playwright tests. The terminal regression also verifies the repair anchor requester and a single approval-request audit record for the original and duplicate submission. Original and reused repair anchors committed as expected.

Ubuntu was powered off after acceptance. The original `ready` snapshot remains available. Fixture device identities were revoked and the guest relay was stopped. The host staging application remains available for a later authorized run. Windows media, VM and native execution remain pending. SOCC and its bridge were preserved. TC-2 remains partial and TC-3 remains blocked.
