# Registers the AIIT agent and tray companion for the current user (no admin rights, no credentials stored here).
param([Parameter(Mandatory=$true)][string]$AiitDir, [string]$PortalUrl = 'http://127.0.0.1:3000/app', [string]$Node = (Get-Command node).Source)
$ErrorActionPreference = 'Stop'
$data = "$env:LOCALAPPDATA\AIIT"; New-Item $data -ItemType Directory -Force | Out-Null
Copy-Item "$PSScriptRoot\aiit-tray.ps1" "$data\aiit-tray.ps1" -Force
$status = "$data\agent-status.json"
[Environment]::SetEnvironmentVariable('AIIT_AGENT_STATUS_FILE', $status, 'User')
[Environment]::SetEnvironmentVariable('AIIT_PORTAL_URL', $PortalUrl, 'User')
$logon = New-ScheduledTaskTrigger -AtLogOn -User $env:USERNAME
$settings = New-ScheduledTaskSettingsSet -RestartCount 999 -RestartInterval (New-TimeSpan -Minutes 1) -ExecutionTimeLimit ([TimeSpan]::Zero)
$agent = New-ScheduledTaskAction -Execute $Node -Argument "`"$AiitDir\apps\worker\src\agent-cli.ts`"" -WorkingDirectory $AiitDir
Register-ScheduledTask -TaskName 'AIIT Agent' -Action $agent -Trigger $logon -Settings $settings -Force | Out-Null
$tray = New-ScheduledTaskAction -Execute 'powershell.exe' -Argument "-NoProfile -WindowStyle Hidden -ExecutionPolicy Bypass -File `"$data\aiit-tray.ps1`" -StatusFile `"$status`" -PortalUrl `"$PortalUrl`""
Register-ScheduledTask -TaskName 'AIIT Tray' -Action $tray -Trigger $logon -Settings $settings -Force | Out-Null
Start-ScheduledTask 'AIIT Agent'; Start-ScheduledTask 'AIIT Tray'
Write-Host "AIIT agent and tray registered. Status file: $status"
