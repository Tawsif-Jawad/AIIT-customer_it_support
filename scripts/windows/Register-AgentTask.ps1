# Run as an authorized administrator after successful Initialize-AgentState.ps1.
[CmdletBinding()]
param(
  [Parameter(Mandatory)] [ValidatePattern('^https://')] [string] $ApiUrl,
  [Parameter(Mandatory)] [string] $NodeExe,
  [Parameter(Mandatory)] [string] $AgentEntry,
  [string] $StateDirectory = "$env:ProgramData\AIIT-Agent",
  [string] $AlertsDirectory = ''
)
$ErrorActionPreference = 'Stop'
$task = 'AIIT Endpoint Agent'
if (Get-ScheduledTask -TaskName $task -ErrorAction SilentlyContinue) { throw 'AIIT task already exists.' }
$uri = [uri]$ApiUrl
if (!$uri.IsAbsoluteUri -or $uri.UserInfo -or $uri.Query -or $uri.Fragment) { throw 'Use an HTTPS service origin.' }
function Quote-Literal([string] $value) { "'" + $value.Replace("'", "''") + "'" }
$state = (Resolve-Path -LiteralPath (Join-Path $StateDirectory 'device.json')).Path
$node = (Resolve-Path -LiteralPath $NodeExe).Path
$entry = (Resolve-Path -LiteralPath $AgentEntry).Path
$lines = @(
  '$env:AIIT_API_URL = ' + (Quote-Literal $ApiUrl)
  '$env:AIIT_AGENT_STATE = ' + (Quote-Literal $state)
)
if ($AlertsDirectory) {
  $alertsPath = (Resolve-Path -LiteralPath $AlertsDirectory).Path
  $lines += '$env:AIIT_AGENT_SESSION_ALERTS = ' + (Quote-Literal $alertsPath)
}
$lines += @(
  '& ' + (Quote-Literal $node) + ' --use-system-ca ' + (Quote-Literal $entry)
  'exit $LASTEXITCODE'
)
$code = $lines -join [Environment]::NewLine
$encoded = [Convert]::ToBase64String([Text.Encoding]::Unicode.GetBytes($code))
$action = New-ScheduledTaskAction -Execute "$env:SystemRoot\System32\WindowsPowerShell\v1.0\powershell.exe" -Argument "-NoProfile -NonInteractive -EncodedCommand $encoded"
$principal = New-ScheduledTaskPrincipal -UserId 'S-1-5-19' -LogonType ServiceAccount -RunLevel Limited
$trigger = New-ScheduledTaskTrigger -AtStartup
$settings = New-ScheduledTaskSettingsSet -MultipleInstances IgnoreNew -ExecutionTimeLimit ([TimeSpan]::Zero) -RestartCount 3 -RestartInterval (New-TimeSpan -Minutes 1) -AllowStartIfOnBatteries -DontStopIfGoingOnBatteries
Register-ScheduledTask -TaskName $task -Action $action -Principal $principal -Trigger $trigger -Settings $settings | Out-Null
Start-ScheduledTask -TaskName $task
