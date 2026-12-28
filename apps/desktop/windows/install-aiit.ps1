# Registers the AIIT agent and tray companion for the current user (no admin rights, no credentials stored here).
# For a computer that is not the AIIT server, pass -ApiUrl https://<server>:<port> -AllowRemote, and -CaFile for a private CA.
param(
  [Parameter(Mandatory=$true)][string]$AiitDir,
  [string]$PortalUrl = 'http://127.0.0.1:3000/app',
  [string]$Node = (Get-Command node).Source,
  [string]$ApiUrl,
  [string]$CaFile,
  [string]$Hostname,
  [switch]$AllowRemote
)
$ErrorActionPreference = 'Stop'
# Check everything before anything is saved: the background task has no window to show an error in.
if ($ApiUrl) {
  $api = $null
  if (-not [Uri]::TryCreate($ApiUrl, [UriKind]::Absolute, [ref]$api) -or $api.Scheme -notin 'http', 'https') { throw "-ApiUrl must be an http or https address: $ApiUrl" }
  if ($api.Host -notin '127.0.0.1', 'localhost', '[::1]') {
    if (-not $AllowRemote) { throw "-ApiUrl $ApiUrl is another computer. Add -AllowRemote to let the agent connect to it." }
    if ($api.Scheme -ne 'https') { throw "The agent connects to another computer only over https: $ApiUrl" }
  }
}
if ($CaFile) { $CaFile = (Resolve-Path -LiteralPath $CaFile).ProviderPath } # absolute: the task starts in $AiitDir
$data = "$env:LOCALAPPDATA\AIIT"; New-Item $data -ItemType Directory -Force | Out-Null
Copy-Item "$PSScriptRoot\aiit-tray.ps1" "$data\aiit-tray.ps1" -Force
$status = "$data\agent-status.json"
[Environment]::SetEnvironmentVariable('AIIT_AGENT_STATUS_FILE', $status, 'User')
[Environment]::SetEnvironmentVariable('AIIT_PORTAL_URL', $PortalUrl, 'User')
# The scheduled task reads these at start; without AIIT_API_URL the agent uses http://127.0.0.1:4000.
if ($ApiUrl) { [Environment]::SetEnvironmentVariable('AIIT_API_URL', $ApiUrl, 'User') }
if ($CaFile) { [Environment]::SetEnvironmentVariable('AIIT_AGENT_CA_FILE', $CaFile, 'User') }
if ($Hostname) { [Environment]::SetEnvironmentVariable('AIIT_AGENT_HOSTNAME', $Hostname, 'User') }
if ($AllowRemote) { [Environment]::SetEnvironmentVariable('AIIT_ALLOW_NON_LOOPBACK_AGENT', 'true', 'User') }
$logon = New-ScheduledTaskTrigger -AtLogOn -User $env:USERNAME
# Laptops: by default a task neither starts nor keeps running on battery power.
$settings = New-ScheduledTaskSettingsSet -AllowStartIfOnBatteries -DontStopIfGoingOnBatteries -RestartCount 999 -RestartInterval (New-TimeSpan -Minutes 1) -ExecutionTimeLimit ([TimeSpan]::Zero)
# Through a hidden PowerShell: node.exe alone would open a console window that people close, which ends the agent.
$quote = { param($value) "'" + $value.Replace("'", "''") + "'" }
# Task Scheduler can hand a task the environment from logon, so the task reads the saved settings itself. Then a changed
# server address works after a task restart, without signing out.
$names = 'AIIT_AGENT_STATUS_FILE', 'AIIT_PORTAL_URL', 'AIIT_API_URL', 'AIIT_AGENT_CA_FILE', 'AIIT_AGENT_HOSTNAME', 'AIIT_ALLOW_NON_LOOPBACK_AGENT'
$load = "foreach (`$n in '$($names -join "','")') { [Environment]::SetEnvironmentVariable(`$n, [Environment]::GetEnvironmentVariable(`$n, 'User')) }"
$run = "$load; & $(& $quote $Node) $(& $quote "$AiitDir\apps\worker\src\agent-cli.ts"); exit `$LASTEXITCODE"
$agent = New-ScheduledTaskAction -Execute 'powershell.exe' -Argument "-NoProfile -WindowStyle Hidden -ExecutionPolicy Bypass -Command `"$run`"" -WorkingDirectory $AiitDir
Register-ScheduledTask -TaskName 'AIIT Agent' -Action $agent -Trigger $logon -Settings $settings -Force | Out-Null
$tray = New-ScheduledTaskAction -Execute 'powershell.exe' -Argument "-NoProfile -WindowStyle Hidden -ExecutionPolicy Bypass -File `"$data\aiit-tray.ps1`" -StatusFile `"$status`" -PortalUrl `"$PortalUrl`""
Register-ScheduledTask -TaskName 'AIIT Tray' -Action $tray -Trigger $logon -Settings $settings -Force | Out-Null
Start-ScheduledTask 'AIIT Agent'; Start-ScheduledTask 'AIIT Tray'
Write-Host "AIIT agent and tray registered. Status file: $status"
