# Runs strictly in the assigned employee's interactive desktop session (RunLevel Limited).
# Never runs as SYSTEM, LocalService, NetworkService, or an elevated administrator token.
[CmdletBinding()]
param(
  [Parameter(Mandatory)] [ValidatePattern('^https://')] [string] $PortalOrigin,
  [Parameter(Mandatory)] [string] $AssignedUserSid,
  [string] $AlertsFile = "$env:ProgramData\AIIT-Agent-Alerts\alerts.json",
  [string] $LedgerFile = "$env:LOCALAPPDATA\AIIT\desktop-notifier-ledger.json",
  [string] $AppId = 'Windows.SystemToast.AIITSupport'
)
$ErrorActionPreference = 'Stop'

$identity = [Security.Principal.WindowsIdentity]::GetCurrent()
if ($identity.User.Value -ne $AssignedUserSid) { throw 'Interactive Windows user does not match the provisioned SID.' }
$principal = New-Object Security.Principal.WindowsPrincipal($identity)
if ($identity.IsSystem -or $identity.User.Value -in @('S-1-5-18','S-1-5-19','S-1-5-20') -or
    $principal.IsInRole([Security.Principal.WindowsBuiltInRole]::Administrator)) {
  throw 'Desktop toast notifier must run strictly as an unprivileged interactive employee session.'
}

$originUri = [uri]$PortalOrigin
if (!$originUri.IsAbsoluteUri -or $originUri.Scheme -ne 'https' -or $originUri.UserInfo -or
    $originUri.PathAndQuery -ne '/' -or $originUri.Fragment) {
  throw 'PortalOrigin must be a bare HTTPS origin.'
}
$expectedOrigin = $PortalOrigin.TrimEnd('/')

# Respect Group Policy / MDM organizational notification suppression
foreach ($polPath in @(
  'HKCU:\Software\Policies\Microsoft\Windows\CurrentVersion\PushNotifications',
  'HKLM:\Software\Policies\Microsoft\Windows\CurrentVersion\PushNotifications'
)) {
  if (Test-Path -LiteralPath $polPath) {
    $prop = Get-ItemProperty -LiteralPath $polPath -Name 'NoToastApplicationNotification' -ErrorAction SilentlyContinue
    if ($null -ne $prop -and $prop.NoToastApplicationNotification -eq 1) { return }
  }
}

if (!(Test-Path -LiteralPath $AlertsFile)) { return }
$item = Get-Item -LiteralPath $AlertsFile -Force
if ($item.Attributes -band [IO.FileAttributes]::ReparsePoint -or $item.Length -gt 16384) {
  throw 'Rejected untrusted or oversized alerts file.'
}

if ($item.LastWriteTimeUtc -lt [DateTime]::UtcNow.AddMinutes(-5) -or $item.LastWriteTimeUtc -gt [DateTime]::UtcNow.AddSeconds(30)) { return }

$envelope = Get-Content -LiteralPath $AlertsFile -Raw -Encoding UTF8 | ConvertFrom-Json
if ($null -eq $envelope -or $envelope.version -ne 1 -or ($envelope.portalOrigin.TrimEnd('/')) -ne $expectedOrigin -or $null -eq $envelope.alerts) {
  throw 'Rejected invalid desktop alert envelope.'
}

$ledgerDir = Split-Path -Parent $LedgerFile
if (!(Test-Path -LiteralPath $ledgerDir)) {
  New-Item -Path $ledgerDir -ItemType Directory -Force | Out-Null
}
$seen = New-Object 'System.Collections.Generic.HashSet[string]' ([StringComparer]::OrdinalIgnoreCase)
$seenOrdered = New-Object 'System.Collections.Generic.List[string]'
if (Test-Path -LiteralPath $LedgerFile) {
  $ledgerItem = Get-Item -LiteralPath $LedgerFile -Force
  if ($ledgerItem.Attributes -band [IO.FileAttributes]::ReparsePoint) { throw 'Rejected reparse ledger.' }
  $loaded = @(Get-Content -LiteralPath $LedgerFile -Raw -Encoding UTF8 | ConvertFrom-Json)
  foreach ($id in $loaded) {
    if ($id -is [string] -and $seen.Add($id)) { $seenOrdered.Add($id) }
  }
}

[Windows.UI.Notifications.ToastNotificationManager, Windows.UI.Notifications, ContentType = WindowsRuntime] | Out-Null
[Windows.Data.Xml.Dom.XmlDocument, Windows.Data.Xml.Dom.XmlDocument, ContentType = WindowsRuntime] | Out-Null
$notifier = [Windows.UI.Notifications.ToastNotificationManager]::CreateToastNotifier($AppId)
if ($notifier.Setting -ne [Windows.UI.Notifications.NotificationSetting]::Enabled) {
  # Respect OS Focus Assist / policy / user notification settings without updating ledger prematurely
  return
}

$allowedTitles = @(
  'Your computer is running low on storage',
  'Storage issue resolved on your computer'
)
$allowedBodies = @(
  'Low storage can prevent apps from saving files. Open AIIT Device Health to check status or request IT assistance.',
  'Available storage has returned to a healthy level. Open AIIT Device Health if you still need assistance.'
)

$updated = $false
foreach ($alert in @($envelope.alerts)) {
  if ($null -eq $alert) { continue }
  $alertId = [string]$alert.alertId
  $incidentId = [string]$alert.incidentId
  $kind = [string]$alert.kind
  $title = [string]$alert.title
  $body = [string]$alert.body
  $navPath = [string]$alert.navigationPath
  if ($seen.Contains($alertId)) { continue }
  if ($incidentId -notmatch '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$') { continue }
  if ($kind -notin @('INCIDENT_OPENED', 'INCIDENT_RECOVERED')) { continue }
  if ($alertId -ine "$incidentId`:$kind") { continue }
  if ($navPath -ine "/app?incident=$incidentId") { continue }
  if ($title -notin $allowedTitles -or $body -notin $allowedBodies) { continue }

  $launchUrl = "$expectedOrigin/app?incident=$($incidentId.ToLowerInvariant())"
  $escapedLaunch = [Security.SecurityElement]::Escape($launchUrl)
  $escapedTitle = [Security.SecurityElement]::Escape($title)
  $escapedBody = [Security.SecurityElement]::Escape($body)

  $xmlString = "<toast activationType=`"protocol`" launch=`"$escapedLaunch`"><visual><binding template=`"ToastGeneric`"><text>$escapedTitle</text><text>$escapedBody</text></binding></visual></toast>"
  $xmlDoc = New-Object Windows.Data.Xml.Dom.XmlDocument
  $xmlDoc.LoadXml($xmlString)

  $sha = [Security.Cryptography.SHA256]::Create()
  try {
    $hashBytes = $sha.ComputeHash([Text.Encoding]::UTF8.GetBytes($alertId.ToLowerInvariant()))
    $tag = ([BitConverter]::ToString($hashBytes).Replace('-', '').ToLowerInvariant()).Substring(0, 16)
  } finally {
    $sha.Dispose()
  }

  $toast = New-Object Windows.UI.Notifications.ToastNotification($xmlDoc)
  $toast.Tag = $tag
  $toast.Group = 'AIIT-Endpoint'
  $notifier.Show($toast)

  [void]$seen.Add($alertId)
  $seenOrdered.Add($alertId)
  $updated = $true
}

if ($updated) {
  $startIdx = [Math]::Max(0, $seenOrdered.Count - 128)
  $trimmed = @($seenOrdered.GetRange($startIdx, $seenOrdered.Count - $startIdx))
  $tmpLedger = "$LedgerFile.tmp.$([guid]::NewGuid().ToString('N'))"
  Set-Content -LiteralPath $tmpLedger -Value (ConvertTo-Json -InputObject $trimmed -Compress) -Encoding UTF8
  Move-Item -LiteralPath $tmpLedger -Destination $LedgerFile -Force
}
