# Stops the AIIT agent and tray for the current user, for example before an update. Removes nothing.
# Ending a scheduled task can leave its child process running, so the agent and tray processes are also matched by script path.
param([string]$AiitDir = (Split-Path (Split-Path (Split-Path $PSScriptRoot))))
foreach ($name in 'AIIT Tray', 'AIIT Agent') { Stop-ScheduledTask $name -ErrorAction SilentlyContinue }
$scripts = "$AiitDir\apps\worker\src\agent-cli.ts", "$env:LOCALAPPDATA\AIIT\aiit-tray.ps1"
Get-CimInstance Win32_Process -Filter "Name = 'node.exe' OR Name = 'powershell.exe'" -ErrorAction SilentlyContinue |
  Where-Object { $line = $_.CommandLine; $_.ProcessId -ne $PID -and $line -and ($scripts | Where-Object { $line.IndexOf($_, [StringComparison]::OrdinalIgnoreCase) -ge 0 }) } |
  ForEach-Object { Stop-Process -Id $_.ProcessId -Force -ErrorAction SilentlyContinue }
