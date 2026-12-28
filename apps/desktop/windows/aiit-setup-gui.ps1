# The "AIIT" shortcut on Windows. On a computer that is already connected it starts the agent if needed and opens AIIT in
# the browser. An installer built with server defaults first connects a new computer by itself (plug-and-play). Otherwise
# (or with -Reconfigure, or when the server refuses) it shows a setup window: one Setup Code from the AIIT portal, or the server
# URL, one-time enrollment token, device name and optional CA certificate as separate fields. It enrolls, registers the background tasks with install-aiit.ps1 and opens AIIT.
# No administrator rights. The Setup Code and the token stay in memory; the agent gets the token in its environment only.
param([switch]$Reconfigure)
$ErrorActionPreference = 'Stop'
Add-Type -AssemblyName System.Windows.Forms, System.Drawing
[System.Windows.Forms.Application]::EnableVisualStyles()

$aiitDir = Split-Path (Split-Path (Split-Path $PSScriptRoot))
$data = "$env:LOCALAPPDATA\AIIT"
$stateFile = "$aiitDir\.data\local-device-agent.json"   # written by agent-cli.ts, which runs in $aiitDir
$settingsFile = "$data\setup.json"                      # addresses only, no token and no credential
$caTarget = "$data\server-ca.pem"
$bundledNode = "$aiitDir\node\node.exe"
$loopback = '127.0.0.1', 'localhost', '[::1]'

function Show-Message([string]$text, [string]$icon = 'Warning') {
  [System.Windows.Forms.MessageBox]::Show($text, 'AIIT', 'OK', $icon) | Out-Null
}

function Get-Node {
  if (Test-Path -LiteralPath $bundledNode) { return $bundledNode }
  $found = Get-Command node.exe -ErrorAction SilentlyContinue
  if ($found -and (& $found.Source --version) -match '^v26\.') { return $found.Source }
  throw 'Node.js 26 was not found. Install AIIT with AIIT-Setup.exe, which includes it.'
}

# Returns the checked server address, or throws a message for the person.
function Get-ServerOrigin([string]$text) {
  $uri = $null
  if (-not [Uri]::TryCreate($text.Trim(), [UriKind]::Absolute, [ref]$uri) -or $uri.Scheme -notin 'http', 'https' -or
      $uri.UserInfo -or $uri.Query -or $uri.Fragment -or $uri.AbsolutePath -notin '/', '/app') {
    throw 'Enter the server address like https://aiit.company.com or https://192.168.1.20:8443.'
  }
  if ($uri.Scheme -ne 'https' -and $uri.Host -notin $loopback) {
    throw 'The server address must start with https://. AIIT only uses http on this computer itself.'
  }
  $uri.GetLeftPart([UriPartial]::Authority)
}

# Reads AIIT-CONNECT:v1:<base64url JSON>. Same rules as packages\shared\src\device-onboarding.ts. Messages never repeat a value.
function ConvertFrom-SetupCode([string]$text) {
  $prefix = 'AIIT-CONNECT:v1:'
  $incomplete = 'The Setup Code is incomplete. Copy it again from AIIT.'
  $compact = $text -replace '\s+', ''   # chat and mail programs wrap long lines
  if (-not $compact.StartsWith($prefix, [StringComparison]::Ordinal)) { throw "This is not an AIIT Setup Code. It starts with $prefix" }
  $body = $compact.Substring($prefix.Length)
  if ($compact.Length -gt 32000 -or $body -cnotmatch '^[A-Za-z0-9_-]+\z' -or $body.Length % 4 -eq 1) { throw $incomplete }
  $base64 = $body.Replace('-', '+').Replace('_', '/')
  $base64 = $base64.PadRight($base64.Length + (4 - $base64.Length % 4) % 4, '=')
  try {
    $utf8 = New-Object System.Text.UTF8Encoding $false, $true   # throws on invalid bytes
    $bundle = $utf8.GetString([Convert]::FromBase64String($base64)) | ConvertFrom-Json
  } catch { throw $incomplete }
  if ($bundle -isnot [System.Management.Automation.PSCustomObject]) { throw $incomplete }
  if ($bundle.v -is [string] -or [string]$bundle.v -cne '1') { throw 'This Setup Code was made for another version of AIIT.' }
  if ($bundle.server -isnot [string] -or $bundle.server -cnotmatch '^https?://[^/?#@\s]+/?\z') { throw 'The Setup Code has no valid server address.' }
  $origin = Get-ServerOrigin $bundle.server
  if ($bundle.token -isnot [string] -or $bundle.token -cnotmatch '^enr_[a-f0-9]{32,128}\z') { throw 'The Setup Code has no valid enrollment token.' }
  if ($bundle.hostname -isnot [string] -or $bundle.hostname -cnotmatch '^[a-zA-Z0-9._-]{1,128}\z') { throw 'The Setup Code has no valid device name.' }
  $pem = $null
  if ($null -ne $bundle.caPem) {
    $invalid = 'The certificate in the Setup Code is not valid.'
    if ($bundle.caPem -isnot [string]) { throw $invalid }
    if ($bundle.caPem.Contains('PRIVATE KEY')) { throw 'The Setup Code contains a private key. Only a public certificate is allowed.' }
    $pem = $bundle.caPem.Trim().Replace("`r`n", "`n")
    if ($pem -cnotmatch '^(?:-----BEGIN CERTIFICATE-----[A-Za-z0-9+/=\s]+-----END CERTIFICATE-----\s*)+\z') { throw $invalid }
    foreach ($block in [regex]::Matches($pem, '-----BEGIN CERTIFICATE-----([A-Za-z0-9+/=\s]+)-----END CERTIFICATE-----')) {
      try { $certificate = New-Object System.Security.Cryptography.X509Certificates.X509Certificate2 (, [Convert]::FromBase64String($block.Groups[1].Value)) } catch { throw $invalid }
      if ($certificate.HasPrivateKey) { throw 'The Setup Code contains a private key. Only a public certificate is allowed.' }
    }
    $pem += "`n"
  }
  [pscustomobject]@{ server = $origin; token = $bundle.token; hostname = $bundle.hostname; caPem = $pem }
}

# Returns the Setup Code on the clipboard, or nothing. Another program can hold the clipboard, which is not an error here.
function Get-ClipboardSetupCode {
  try { $text = [System.Windows.Forms.Clipboard]::GetText() -replace '\s+', '' } catch { return }
  if ($text.StartsWith('AIIT-CONNECT:v1:', [StringComparison]::Ordinal)) { $text }
}

# Saves a PEM copy: Node reads PEM only, while .crt files are often DER.
function Save-CaCertificate([string]$source) {
  if (-not (Test-Path -LiteralPath $source -PathType Leaf)) { throw 'The CA certificate file was not found.' }
  $bytes = [IO.File]::ReadAllBytes($source)
  $text = [Text.Encoding]::ASCII.GetString($bytes)
  if ($text.Contains('PRIVATE KEY')) { throw 'That file contains a private key. Choose the CA certificate only.' }
  if (-not $text.Contains('-----BEGIN CERTIFICATE-----')) {
    try { $certificate = New-Object System.Security.Cryptography.X509Certificates.X509Certificate2 (, $bytes) }
    catch { throw 'The CA certificate file is not a certificate (.pem, .crt or .cer).' }
    $text = "-----BEGIN CERTIFICATE-----`n" + [Convert]::ToBase64String($certificate.RawData, 'InsertLineBreaks') + "`n-----END CERTIFICATE-----`n"
  }
  Save-CaText $text
}

function Save-CaText([string]$text) {
  if ($text.Contains('PRIVATE KEY')) { throw 'A private key is never saved. Use the public CA certificate only.' }
  [IO.File]::WriteAllText($caTarget, $text, [Text.Encoding]::ASCII)
  $caTarget
}

# Addresses only: never a token, a join secret or a credential.
function Save-Settings($settings) {
  $settings | ConvertTo-Json | Set-Content -LiteralPath $settingsFile -Encoding UTF8
}

function Get-FriendlyError([string]$message) {
  if ($message -match 'certificate|altnames') {
    return "The server's certificate could not be verified. Ask IT for AIIT's CA certificate file, choose it under CA certificate, and check the server address.`n`n($message)"
  }
  if ($message -match 'ECONNREFUSED|ENOTFOUND|EHOSTUNREACH|ETIMEDOUT|timed out') {
    return "The AIIT server did not answer. Check the server address and that this computer is on the office network or VPN.`n`n($message)"
  }
  if ($message -match 'AGENT_ENROLLMENT_FAILED') {
    return "The server refused the enrollment. The token may be used or expired, or the device name may differ from the one IT entered.`n`n($message)"
  }
  $message
}

# Runs the agent once with the token until it reports that its credentials are saved, then stops that run.
function Invoke-Enrollment($settings, [string]$token) {
  $start = New-Object System.Diagnostics.ProcessStartInfo
  $start.FileName = Get-Node
  $start.Arguments = 'apps\worker\src\agent-cli.ts'
  $start.WorkingDirectory = $aiitDir
  $start.UseShellExecute = $false; $start.CreateNoWindow = $true
  $start.RedirectStandardOutput = $true; $start.RedirectStandardError = $true
  $start.EnvironmentVariables.Remove('NODE_OPTIONS')
  foreach ($name in 'AIIT_AGENT_CA_FILE', 'AIIT_ALLOW_NON_LOOPBACK_AGENT', 'AIIT_AGENT_STATE') { $start.EnvironmentVariables.Remove($name) }
  $start.EnvironmentVariables['AIIT_API_URL'] = $settings.apiUrl
  $start.EnvironmentVariables['AIIT_AGENT_HOSTNAME'] = $settings.hostname
  $start.EnvironmentVariables['AIIT_ENROLLMENT_TOKEN'] = $token
  if ($settings.remote) { $start.EnvironmentVariables['AIIT_ALLOW_NON_LOOPBACK_AGENT'] = 'true' }
  if ($settings.caFile) { $start.EnvironmentVariables['AIIT_AGENT_CA_FILE'] = $settings.caFile }
  $process = [System.Diagnostics.Process]::Start($start)
  $readers = @($process.StandardOutput, $process.StandardError)
  $reads = @($readers[0].ReadLineAsync(), $readers[1].ReadLineAsync())
  $deadline = (Get-Date).AddSeconds(45)
  $enrolled = $false; $failure = $null
  try {
    while (-not $enrolled -and -not $failure -and (Get-Date) -lt $deadline -and ($reads[0] -or $reads[1])) {
      [System.Windows.Forms.Application]::DoEvents()   # keeps the window responsive
      Start-Sleep -Milliseconds 50
      foreach ($i in 0, 1) {
        if (-not $reads[$i] -or -not $reads[$i].IsCompleted) { continue }
        $line = $reads[$i].Result
        if ($null -eq $line) { $reads[$i] = $null; continue }
        $reads[$i] = $readers[$i].ReadLineAsync()
        $entry = $null
        try { $entry = $line | ConvertFrom-Json } catch { continue }
        if ($entry.event -eq 'DEVICE_AGENT_RUNNING') { $enrolled = $true }
        elseif ($entry.event -eq 'DEVICE_AGENT_FATAL') { $failure = [string]$entry.error }
      }
    }
  } finally {
    if (-not $process.HasExited) { $process.Kill() }
    $process.WaitForExit()
  }
  if ($enrolled) { return }
  if (-not $failure) { $failure = 'The AIIT server did not answer in time.' }
  throw (Get-FriendlyError $failure)
}

function Register-Agent($settings) {
  # install-aiit.ps1 only adds settings, so values of an earlier connection are cleared first.
  foreach ($name in 'AIIT_AGENT_CA_FILE', 'AIIT_ALLOW_NON_LOOPBACK_AGENT') { [Environment]::SetEnvironmentVariable($name, $null, 'User') }
  $options = @{ AiitDir = $aiitDir; Node = Get-Node; ApiUrl = $settings.apiUrl; PortalUrl = $settings.portalUrl; Hostname = $settings.hostname }
  if ($settings.caFile) { $options.CaFile = $settings.caFile }
  if ($settings.remote) { $options.AllowRemote = $true }
  & "$PSScriptRoot\install-aiit.ps1" @options
}

function Start-Tasks {
  foreach ($name in 'AIIT Agent', 'AIIT Tray') { if ((Get-ScheduledTask $name).State -ne 'Running') { Start-ScheduledTask $name } }
}

# The address to open: a one-time link that signs in the owner of this computer, made by the device agent with its saved
# credential, or the plain portal address when there is no link. The link works once, for 30 seconds, and is never saved.
function Get-LaunchUrl([string]$portal, [string]$folder) {
  # An older agent without device-launch.ts would start a second agent instead.
  if (-not $folder -or -not (Test-Path -LiteralPath "$folder\apps\worker\src\device-launch.ts") -or -not (Test-Path -LiteralPath "$folder\.data\local-device-agent.json")) { return $portal }
  try {
    $start = New-Object System.Diagnostics.ProcessStartInfo
    $start.FileName = $(if (Test-Path -LiteralPath "$folder\node\node.exe") { "$folder\node\node.exe" } else { (Get-Command node.exe -ErrorAction Stop).Source })
    $start.Arguments = 'apps\worker\src\agent-cli.ts --launch-url'
    $start.WorkingDirectory = $folder
    $start.UseShellExecute = $false; $start.CreateNoWindow = $true; $start.RedirectStandardOutput = $true
    foreach ($name in 'NODE_OPTIONS', 'AIIT_AGENT_STATE') { $start.EnvironmentVariables.Remove($name) }
    # The saved settings can be newer than the environment this program started with.
    foreach ($name in 'AIIT_API_URL', 'AIIT_AGENT_CA_FILE', 'AIIT_ALLOW_NON_LOOPBACK_AGENT') {
      $start.EnvironmentVariables.Remove($name)
      $value = [Environment]::GetEnvironmentVariable($name, 'User')
      if ($value) { $start.EnvironmentVariables[$name] = $value }
    }
    $start.EnvironmentVariables['AIIT_PORTAL_URL'] = $portal
    $process = [System.Diagnostics.Process]::Start($start)
    $reading = $process.StandardOutput.ReadToEndAsync()
    if (-not $process.WaitForExit(8000)) { $process.Kill(); return $portal }
    $link = $reading.Result.Trim()
    if ($link -match '^https?://\S+\z') { return $link }
  } catch { }
  $portal
}

if (-not $Reconfigure -and (Test-Path -LiteralPath $stateFile) -and (Test-Path -LiteralPath $settingsFile)) {
  try {
    $saved = Get-Content -LiteralPath $settingsFile -Raw | ConvertFrom-Json
    # After an update the tray still runs from its old copy.
    $tray = "$data\aiit-tray.ps1"
    if ((Test-Path -LiteralPath $tray) -and (Get-FileHash -LiteralPath $tray).Hash -ne (Get-FileHash -LiteralPath "$PSScriptRoot\aiit-tray.ps1").Hash) {
      Stop-ScheduledTask 'AIIT Tray' -ErrorAction SilentlyContinue
      Copy-Item -LiteralPath "$PSScriptRoot\aiit-tray.ps1" -Destination $tray -Force
    }
    if (Get-ScheduledTask 'AIIT Agent' -ErrorAction SilentlyContinue) { Start-Tasks } else { Register-Agent $saved }
    Start-Process (Get-LaunchUrl $saved.portalUrl $aiitDir)
    exit 0
  } catch { Show-Message "AIIT is connected, but it could not be started.`n`n$($_.Exception.Message)" }
}

# The agent's reason for refusing a plug-and-play join, in words for the person.
function Get-JoinError([string]$output) {
  $entry = $null
  foreach ($line in $output -split "`r?`n") { if ($line.Contains('DEVICE_AUTO_ENROLL_FAILED')) { try { $entry = $line | ConvertFrom-Json } catch { } } }
  if (-not $entry) { return (Get-FriendlyError $(if ($output.Trim()) { $output.Trim() } else { 'The AIIT server did not answer in time.' })) }
  switch ([string]$entry.code) {
    'AUTO_JOIN_DISABLED' { return 'Your AIIT server does not let computers join by themselves.' }
    'AUTO_JOIN_DENIED' { return 'Your AIIT server only lets computers on the office network join by themselves. Connect to the office network or VPN.' }
    'AUTO_JOIN_CONFLICT' { return 'A computer with this name is already connected to AIIT. Ask IT to remove the old one.' }
    'AUTO_JOIN_RATE_LIMITED' { return 'Too many computers are joining AIIT right now. Try again in a minute.' }
    'AUTO_JOIN_PENDING_LIMIT' { return 'Too many computers are waiting for IT to approve them. Try again later.' }
  }
  Get-FriendlyError ([string]$entry.error)
}

# Plug-and-play: an installer built with server defaults (server-defaults.json) connects this computer by itself, with no
# Setup Code and no sign-in, and the CTO assigns its owner and role later. Sets $script:autoJoined, or the reason in
# $script:joinFailure when the server refuses; the setup window then opens as usual.
function Invoke-AutoJoin {
  $status = New-Object System.Windows.Forms.Form
  $status.Text = 'AIIT'; $status.ClientSize = New-Object System.Drawing.Size 380, 84
  $status.AutoScaleMode = 'Dpi'; $status.Font = New-Object System.Drawing.Font 'Segoe UI', 10
  $status.FormBorderStyle = 'FixedDialog'; $status.ControlBox = $false; $status.StartPosition = 'CenterScreen'; $status.TopMost = $true
  if (Test-Path -LiteralPath "$PSScriptRoot\aiit.ico") { $status.Icon = New-Object System.Drawing.Icon "$PSScriptRoot\aiit.ico" }
  $label = New-Object System.Windows.Forms.Label
  $label.SetBounds(20, 30, 340, 24); $label.Text = 'Connecting this computer to AIIT...'
  $status.Controls.Add($label); $status.Show(); $status.Refresh()
  try {
    New-Item $data -ItemType Directory -Force | Out-Null
    $start = New-Object System.Diagnostics.ProcessStartInfo
    $start.FileName = Get-Node
    $start.Arguments = 'apps\worker\src\agent-cli.ts --auto-enroll'
    $start.WorkingDirectory = $aiitDir
    $start.UseShellExecute = $false; $start.CreateNoWindow = $true
    $start.RedirectStandardOutput = $true; $start.RedirectStandardError = $true
    # Only the defaults built into this installer decide where the computer joins.
    foreach ($name in 'NODE_OPTIONS', 'AIIT_AGENT_STATE', 'AIIT_API_URL', 'AIIT_PORTAL_URL', 'AIIT_AUTO_JOIN_SECRET', 'AIIT_AGENT_CA_FILE', 'AIIT_AGENT_HOSTNAME', 'AIIT_SERVER_DEFAULTS', 'AIIT_ALLOW_NON_LOOPBACK_AGENT') {
      $start.EnvironmentVariables.Remove($name)
    }
    $process = [System.Diagnostics.Process]::Start($start)
    $printed = $process.StandardOutput.ReadToEndAsync(); $problems = $process.StandardError.ReadToEndAsync()
    $deadline = (Get-Date).AddSeconds(45)
    while (-not $process.HasExited -and (Get-Date) -lt $deadline) { [System.Windows.Forms.Application]::DoEvents(); Start-Sleep -Milliseconds 50 }
    if (-not $process.HasExited) { $process.Kill(); throw 'The AIIT server did not answer in time.' }
    $process.WaitForExit()
    if ($process.ExitCode -ne 0) { throw (Get-JoinError $problems.Result) }
    $result = $printed.Result | ConvertFrom-Json
    if ([string]$result.launchUrl -notmatch '^https?://\S+\z') { throw 'The AIIT server sent no address to open.' }
    $origin = Get-ServerOrigin ([string]$result.apiUrl)
    # The running agent reads the server's CA from a file; the join itself used the copy in the defaults.
    $defaults = Get-Content -LiteralPath "$aiitDir\server-defaults.json" -Raw | ConvertFrom-Json
    $caFile = $null
    if ($defaults.caPem) { $caFile = Save-CaText ([string]$defaults.caPem) }
    $joined = [pscustomobject]@{
      apiUrl = $origin; portalUrl = [string]$result.portalUrl; hostname = [string]$result.hostname
      remote = ([Uri]$origin).Host -notin $loopback; caFile = $caFile
    }
    Save-Settings $joined
    $label.Text = 'Starting the AIIT agent...'; $status.Refresh()
    Register-Agent $joined   # registers and starts 'AIIT Agent' and 'AIIT Tray'
    Start-Process ([string]$result.launchUrl)
    $script:autoJoined = $true
  } catch {
    $script:joinFailure = $_.Exception.Message
  } finally { $status.Close(); $status.Dispose() }
}

if (-not $Reconfigure -and -not (Test-Path -LiteralPath $stateFile) -and (Test-Path -LiteralPath "$aiitDir\server-defaults.json")) {
  $script:autoJoined = $false; $script:joinFailure = ''
  Invoke-AutoJoin | Out-Null
  if ($script:autoJoined) { exit 0 }
  if (Test-Path -LiteralPath $stateFile) {
    Show-Message "This computer is connected to AIIT, but the AIIT agent could not be started. Open AIIT again to retry.`n`n$script:joinFailure"
    exit 1
  }
  Show-Message "AIIT could not connect this computer by itself.`n`n$script:joinFailure`n`nYou can connect it with a Setup Code from IT instead." 'Information'
}

$form = New-Object System.Windows.Forms.Form
$form.Text = 'Connect this computer to AIIT'; $form.ClientSize = New-Object System.Drawing.Size 500, 406
$form.AutoScaleMode = 'Dpi'; $form.Font = New-Object System.Drawing.Font 'Segoe UI', 9
$form.FormBorderStyle = 'FixedDialog'; $form.MaximizeBox = $false; $form.StartPosition = 'CenterScreen'
$iconFile = "$PSScriptRoot\aiit.ico"
if (Test-Path -LiteralPath $iconFile) { $form.Icon = New-Object System.Drawing.Icon $iconFile }

function Add-Control($type, [int]$x, [int]$y, [int]$width, [int]$height, [string]$text) {
  $control = New-Object "System.Windows.Forms.$type"
  $control.SetBounds($x, $y, $width, $height); $control.Text = $text
  $form.Controls.Add($control); $control
}
$codeTitle = Add-Control Label 16 14 468 20 'Setup Code (Recommended)'
$codeTitle.Font = New-Object System.Drawing.Font 'Segoe UI', 9, ([System.Drawing.FontStyle]::Bold)
$codeBox = Add-Control TextBox 16 38 334 24 ''
$paste = Add-Control Button 358 36 126 28 'Paste && Connect'   # && shows one &
$codeHint = Add-Control Label 16 68 468 36 'In AIIT, click Copy Setup Code. Then click Paste && Connect here. Everything else is filled in for you.'
Add-Control Label 16 114 468 20 'Or enter the details from your IT team yourself:' | Out-Null
Add-Control Label 16 143 130 20 'Server URL' | Out-Null
$serverBox = Add-Control TextBox 150 140 334 24 'https://'
Add-Control Label 16 178 130 20 'Enrollment token' | Out-Null
$tokenBox = Add-Control TextBox 150 175 334 24 ''
Add-Control Label 16 213 130 20 'Device name' | Out-Null
$nameBox = Add-Control TextBox 150 210 334 24 ([System.Net.Dns]::GetHostName())
Add-Control Label 16 248 130 20 'CA certificate' | Out-Null
$caBox = Add-Control TextBox 150 245 244 24 ''
$browse = Add-Control Button 402 244 82 26 'Browse...'
Add-Control Label 150 272 334 36 'Optional. Only if IT gave you a .crt or .pem file. The device name must match the name IT used for the token.' | Out-Null
$statusLabel = Add-Control Label 16 330 468 20 ''
$connect = Add-Control Button 300 362 90 28 'Connect'
$cancel = Add-Control Button 396 362 88 28 'Cancel'
$form.AcceptButton = $connect; $form.CancelButton = $cancel
$script:working = $false
$inputs = $connect, $cancel, $browse, $paste
$caFromCode = 'From the Setup Code'   # shown in the CA box while $script:codeCa is in use
$script:codeCa = $null; $script:usedCode = $null

# Moves the Setup Code into the separate fields, so they can be corrected if the connection fails.
function Use-SetupCode {
  if (-not $codeBox.Text.Trim()) { return }
  $setup = ConvertFrom-SetupCode $codeBox.Text
  $serverBox.Text = $setup.server; $tokenBox.Text = $setup.token; $nameBox.Text = $setup.hostname
  $script:codeCa = $setup.caPem
  $caBox.Text = $(if ($setup.caPem) { $caFromCode } else { '' })
  $script:usedCode = $codeBox.Text -replace '\s+', ''
  $codeBox.Text = ''
}

$paste.add_Click({
  $found = Get-ClipboardSetupCode
  if ($found) { $codeBox.Text = $found }
  if ($codeBox.Text.Trim()) { $connect.PerformClick() }
  else { Show-Message 'There is no Setup Code on the clipboard. In AIIT, click Copy Setup Code, then try again.' 'Information' }
})
$browse.add_Click({
  $dialog = New-Object System.Windows.Forms.OpenFileDialog
  $dialog.Title = 'Choose the CA certificate from IT'; $dialog.Filter = 'Certificates (*.crt;*.pem;*.cer)|*.crt;*.pem;*.cer|All files (*.*)|*.*'
  if ($dialog.ShowDialog($form) -eq 'OK') { $caBox.Text = $dialog.FileName }
})
$cancel.add_Click({ $form.Close() })
$form.add_FormClosing({ if ($script:working) { $_.Cancel = $true } })   # do not leave a half-finished setup behind
$connect.add_Click({
  if ($script:working) { return }
  $stopped = $false; $caChanged = $false; $oldCa = $null
  try {
    Use-SetupCode
    $origin = Get-ServerOrigin $serverBox.Text
    $token = $tokenBox.Text.Trim(); $hostname = $nameBox.Text.Trim()
    if ($token -cnotmatch '^enr_[a-f0-9]{32,128}$') { throw 'The enrollment token starts with enr_. Copy it again from AIIT, or ask IT for a new one.' }
    if ($hostname -notmatch '^[a-zA-Z0-9._-]{1,128}$') { throw 'The device name can contain only letters, digits, dots, hyphens and underscores.' }
    $script:working = $true
    foreach ($control in $inputs) { $control.Enabled = $false }
    $statusLabel.Text = 'Connecting. This can take a minute.'; $form.Refresh()
    New-Item $data -ItemType Directory -Force | Out-Null
    $uri = [Uri]$origin
    $remote = $uri.Host -notin $loopback
    # An earlier connection uses the same certificate file, so it is put back if this one fails.
    if (Test-Path -LiteralPath $caTarget) { $oldCa = [IO.File]::ReadAllBytes($caTarget) }
    $caFile = $null
    if ($script:codeCa -and $caBox.Text -ceq $caFromCode) { $caChanged = $true; $caFile = Save-CaText $script:codeCa }
    elseif ($caBox.Text.Trim()) { $caChanged = $true; $caFile = Save-CaCertificate $caBox.Text.Trim() }
    $settings = [pscustomobject]@{
      apiUrl = $origin
      # On the server itself the API (4000) and the web app (3000) have separate ports; elsewhere one address serves both.
      portalUrl = $(if (-not $remote -and $uri.Port -eq 4000) { 'http://127.0.0.1:3000/app' } else { "$origin/app" })
      hostname = $hostname; remote = $remote
      caFile = $caFile
    }
    if (Get-ScheduledTask 'AIIT Agent' -ErrorAction SilentlyContinue) { & "$PSScriptRoot\stop-aiit.ps1" -AiitDir $aiitDir; $stopped = $true }
    Invoke-Enrollment $settings $token
    $caChanged = $false   # the new connection is saved, so its certificate stays
    if ($script:usedCode -and (Get-ClipboardSetupCode) -ceq $script:usedCode) { try { [System.Windows.Forms.Clipboard]::Clear() } catch { } }
    $script:usedCode = $null
    Save-Settings $settings
    $statusLabel.Text = 'Starting the AIIT agent...'; $form.Refresh()
    Register-Agent $settings
    Start-Process (Get-LaunchUrl $settings.portalUrl $aiitDir)
    $script:working = $false
    $form.Close()
  } catch {
    $message = $_.Exception.Message
    if ($caChanged) { try { if ($oldCa) { [IO.File]::WriteAllBytes($caTarget, $oldCa) } else { Remove-Item -LiteralPath $caTarget -Force } } catch { } }
    if ($stopped) { try { Start-Tasks } catch { } }   # an earlier connection keeps working
    $script:working = $false
    foreach ($control in $inputs) { $control.Enabled = $true }
    $statusLabel.Text = ''
    Show-Message $message
  }
})
$form.add_Shown({
  $form.Activate()
  $found = Get-ClipboardSetupCode
  if (-not $found) { $paste.Focus() | Out-Null; return }
  $codeBox.Text = $found
  $codeHint.Text = 'A Setup Code was found on the clipboard. Click Connect.'
  $connect.UseVisualStyleBackColor = $false; $connect.FlatStyle = 'Flat'
  $connect.BackColor = [System.Drawing.Color]::FromArgb(0, 103, 192); $connect.ForeColor = [System.Drawing.Color]::White
  $connect.Focus() | Out-Null
})
[System.Windows.Forms.Application]::Run($form)
