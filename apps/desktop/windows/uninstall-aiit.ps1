# Removes the AIIT agent and tray tasks for the current user. Leaves the agent's enrollment credentials untouched.
foreach ($name in 'AIIT Tray', 'AIIT Agent') { Stop-ScheduledTask $name -ErrorAction SilentlyContinue; Unregister-ScheduledTask $name -Confirm:$false -ErrorAction SilentlyContinue }
$data = "$env:LOCALAPPDATA\AIIT"
Remove-Item "$data\aiit-tray.ps1", "$data\agent-status.json", "$data\agent-status.json.companion" -Force -ErrorAction SilentlyContinue
[Environment]::SetEnvironmentVariable('AIIT_AGENT_STATUS_FILE', $null, 'User'); [Environment]::SetEnvironmentVariable('AIIT_PORTAL_URL', $null, 'User')
Write-Host 'AIIT agent and tray removed.'
