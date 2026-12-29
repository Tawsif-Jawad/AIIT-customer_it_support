# Run as an authorized administrator to register the per-user interactive desktop toast notifier task.
# Executes strictly in the assigned employee's interactive desktop session with RunLevel Limited.
[CmdletBinding()]
param(
  [Parameter(Mandatory)] [ValidatePattern('^https://')] [string] $PortalOrigin,
  [Parameter(Mandatory)] [string] $AssignedUserSid,
  [Parameter(Mandatory)] [string] $NotifierScriptPath,
  [string] $AlertsFile = "$env:ProgramData\AIIT-Agent-Alerts\alerts.json"
)
$ErrorActionPreference = 'Stop'
$taskName = 'AIIT Desktop Notifier'
if (Get-ScheduledTask -TaskName $taskName -ErrorAction SilentlyContinue) {
  throw 'AIIT Desktop Notifier task already exists.'
}
$uri = [uri]$PortalOrigin
if (!$uri.IsAbsoluteUri -or $uri.Scheme -ne 'https' -or $uri.UserInfo -or $uri.PathAndQuery -ne '/' -or $uri.Fragment) {
  throw 'Use a bare HTTPS portal origin.'
}
if ($AssignedUserSid -notmatch '^S-1-(12-1(-\d{1,12}){4}|5-21(-\d{1,12}){3,}-([1-9]\d{3,}))$') {
  throw 'AssignedUserSid must be an individual Windows or Entra user SID (RID >= 1000).'
}
$scriptResolved = (Resolve-Path -LiteralPath $NotifierScriptPath).Path
function Quote-Literal([string] $value) { "'" + $value.Replace("'", "''") + "'" }

$code = @(
  '& ' + (Quote-Literal $scriptResolved) +
    ' -PortalOrigin ' + (Quote-Literal $PortalOrigin.TrimEnd('/')) +
    ' -AlertsFile ' + (Quote-Literal $AlertsFile) +
    ' -AssignedUserSid ' + (Quote-Literal $AssignedUserSid)
  'exit $LASTEXITCODE'
) -join [Environment]::NewLine
$encoded = [Convert]::ToBase64String([Text.Encoding]::Unicode.GetBytes($code))

$action = New-ScheduledTaskAction -Execute "$env:SystemRoot\System32\WindowsPowerShell\v1.0\powershell.exe" -Argument "-NoProfile -NonInteractive -WindowStyle Hidden -EncodedCommand $encoded"
$principal = New-ScheduledTaskPrincipal -UserId $AssignedUserSid -LogonType Interactive -RunLevel Limited
$userAccount = (New-Object System.Security.Principal.SecurityIdentifier($AssignedUserSid)).Translate([System.Security.Principal.NTAccount]).Value
$trigger = New-ScheduledTaskTrigger -AtLogOn -User $userAccount
$trigger.Repetition = (New-ScheduledTaskTrigger -Once -At (Get-Date) -RepetitionInterval (New-TimeSpan -Minutes 1)).Repetition
$settings = New-ScheduledTaskSettingsSet -MultipleInstances IgnoreNew -ExecutionTimeLimit (New-TimeSpan -Seconds 30) -AllowStartIfOnBatteries -DontStopIfGoingOnBatteries

Register-ScheduledTask -TaskName $taskName -Action $action -Principal $principal -Trigger $trigger -Settings $settings | Out-Null
