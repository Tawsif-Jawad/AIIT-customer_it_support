# Removes the AIIT agent and tray tasks for the current user. Leaves the agent's enrollment credentials untouched.
if (Test-Path "$PSScriptRoot\stop-aiit.ps1") { & "$PSScriptRoot\stop-aiit.ps1" }
foreach ($name in 'AIIT Tray', 'AIIT Agent') { Stop-ScheduledTask $name -ErrorAction SilentlyContinue; Unregister-ScheduledTask $name -Confirm:$false -ErrorAction SilentlyContinue }
$data = "$env:LOCALAPPDATA\AIIT"
Remove-Item "$data\aiit-tray.ps1", "$data\agent-status.json", "$data\agent-status.json.companion" -Force -ErrorAction SilentlyContinue
foreach ($name in 'AIIT_AGENT_STATUS_FILE', 'AIIT_PORTAL_URL', 'AIIT_API_URL', 'AIIT_AGENT_CA_FILE', 'AIIT_AGENT_HOSTNAME', 'AIIT_ALLOW_NON_LOOPBACK_AGENT') { [Environment]::SetEnvironmentVariable($name, $null, 'User') }
Write-Host 'AIIT agent and tray removed.'
