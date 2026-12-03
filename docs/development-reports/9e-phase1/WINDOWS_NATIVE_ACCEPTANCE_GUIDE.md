# Windows native acceptance guide

Use an owner-authorized managed Windows 11 host, or an organization-supported Windows 10 host. Provide a dedicated isolated HTTPS AIIT deployment with SOCC automation and integrations disabled, an enterprise-trusted TLS chain, approved Node 26 runtime and PowerShell, isolated test employee and IT identities, and an approved bounded virtual fixed volume. Confirm that the source and runtime directories are administrator-owned and writable only by deployment administrators. Review scripts and record their hashes before running.

1. Issue a short-lived Windows enrollment token for the exact hostname, employee and business unit. Open an elevated PowerShell session. Use the following commands with the approved paths and service origin. Enter the token only at the secure prompt.
   ```powershell
   $config = @{
     ApiUrl = 'https://aiit-test.example'
     NodeExe = 'C:\Program Files\nodejs\node.exe'
     AgentEntry = 'C:\Program Files\AIIT\apps\worker\src\agent-cli.ts'
   }
   .\scripts\windows\Initialize-AgentState.ps1 @config
   icacls "$env:ProgramData\AIIT-Agent"
   .\scripts\windows\Register-AgentTask.ps1 @config
   Get-ScheduledTask -TaskName 'AIIT Endpoint Agent'
   ```
2. Verify the ACL on state and credential files. Confirm authorized LocalService access and denial to ordinary users. Compare enrollment, identity, HTTPS and heartbeat audit. Confirm reboot/reconnect uses the same device identity. Test token replay rejection, wrong endpoint binding and TLS trust failure in the isolated test scope.
3. On the approved SBU, enable endpoint health and proactive diagnostics. Observe a healthy baseline, close the portal, then stage bounded pressure on the approved virtual fixed volume. Verify sustained detection and that the signed fixed-volume readout matches OS readback, one incident and one portal notice are created, and the same-unit IT recipient receives findings. Check recovery and reconnect under the approved fixture procedure. No Windows repair is part of this acceptance.
4. Confirm no duplicates or unauthorized access. Verify audit timestamps and measured browser-closed cadence. Test OS-specific diagnostics individually and observe process timeout cleanup. Record native notification acceptance only after observing a toast in the employee session.
5. To remove the agent, have IT revoke that exact device and confirm the API prevents further claims. Then run `Stop-ScheduledTask -TaskName 'AIIT Endpoint Agent'` and `Unregister-ScheduledTask -TaskName 'AIIT Endpoint Agent' -Confirm`. Retain or dispose of the protected state according to the organization’s credential retention policy. Remove the reviewed distribution through the managed deployment process.

No native Windows installation or execution occurred in Phase 1.
