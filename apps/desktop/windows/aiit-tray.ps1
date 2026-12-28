# AIIT system-tray companion (Windows): a view of agent-status.json, plus "Live Server", which starts, restarts and stops the
# AIIT server on this computer with scripts\ensure-aiit-live.ps1 in the AIIT project folder. Holds no credentials.
# "Open Ask AIIT", a left click or a double-click on the icon, and aiit-tray.cmd (-OpenPortal) start a stopped agent and open
# AIIT with a one-time sign-in link of this computer. Only one tray runs per user (a mutex); a second start just opens AIIT.
# "Change Server Address", "Restart AIIT Agent" and "Reconnect / Setup Code" manage the installed agent of this user.
# On a server computer without the installed agent, double-click aiit-tray.cmd to open it.
param(
  [string]$StatusFile = $(if ($env:AIIT_AGENT_STATUS_FILE) { $env:AIIT_AGENT_STATUS_FILE } else { "$env:LOCALAPPDATA\AIIT\agent-status.json" }),
  [string]$PortalUrl = $(if ($env:AIIT_PORTAL_URL) { $env:AIIT_PORTAL_URL } else { 'http://127.0.0.1:3000/app' }),
  # Set by aiit-tray.cmd (a click on AIIT): open AIIT for this PC at once. The logon task starts the tray without it.
  [switch]$OpenPortal
)
Add-Type -AssemblyName System.Windows.Forms, System.Drawing
$ErrorActionPreference = 'SilentlyContinue'

function New-DotIcon([System.Drawing.Color]$color) {
  $bmp = New-Object System.Drawing.Bitmap 16, 16
  $g = [System.Drawing.Graphics]::FromImage($bmp); $g.SmoothingMode = 'AntiAlias'
  $g.FillEllipse((New-Object System.Drawing.SolidBrush $color), 2, 2, 12, 12); $g.Dispose()
  [System.Drawing.Icon]::FromHandle($bmp.GetHicon())
}
$icons = @{
  HEALTHY = New-DotIcon ([System.Drawing.Color]::FromArgb(52,199,89)); WATCHING = New-DotIcon ([System.Drawing.Color]::FromArgb(255,159,10))
  NEEDS_ATTENTION = New-DotIcon ([System.Drawing.Color]::FromArgb(255,59,48)); OFFLINE = New-DotIcon ([System.Drawing.Color]::Gray)
}
function Get-Portal($status) { $u = if ($status) { $status.portalUrl } else { $script:PortalUrl }; if ($u -match '^https?://') { $u } else { 'http://127.0.0.1:3000/app' } }

# The installed agent: its scheduled task, its address, and the setup window.
$data = "$env:LOCALAPPDATA\AIIT"
# The task was registered with the address of that time; the saved one can be newer.
$savedPortal = [Environment]::GetEnvironmentVariable('AIIT_PORTAL_URL', 'User')
if ($savedPortal) { $script:PortalUrl = $savedPortal }
function Show-Note([string]$text, [string]$icon = 'Warning') { [System.Windows.Forms.MessageBox]::Show($text, 'AIIT', 'OK', $icon) | Out-Null }
function Get-AgentTask { Get-ScheduledTask 'AIIT Agent' -ErrorAction SilentlyContinue }
# This script runs from a copy in $data, so the program folder comes from the task.
function Get-AgentDir {
  $task = Get-AgentTask
  foreach ($folder in $(if ($task) { $task.Actions[0].WorkingDirectory }), $data, "$PSScriptRoot\..\..\..") {
    if ($folder -and (Test-Path -LiteralPath "$folder\apps\desktop\windows\aiit-setup-gui.ps1")) { return (Resolve-Path -LiteralPath $folder).ProviderPath }
  }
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
function Restart-Agent {
  $task = Get-AgentTask
  if (-not $task) { throw 'This computer is not connected to AIIT yet. Use Reconnect / Setup Code.' }
  Stop-ScheduledTask 'AIIT Agent' -ErrorAction SilentlyContinue
  # Ending the task can leave its node.exe running, and two agents must not share one enrollment.
  $agentScript = "$($task.Actions[0].WorkingDirectory)\apps\worker\src\agent-cli.ts"
  Get-CimInstance Win32_Process -Filter "Name = 'node.exe' OR Name = 'powershell.exe'" -ErrorAction SilentlyContinue |
    Where-Object { $_.ProcessId -ne $PID -and $_.CommandLine -and $_.CommandLine.IndexOf($agentScript, [StringComparison]::OrdinalIgnoreCase) -ge 0 } |
    ForEach-Object { Stop-Process -Id $_.ProcessId -Force -ErrorAction SilentlyContinue }
  $deadline = (Get-Date).AddSeconds(10)   # a start is ignored while the old run is still ending
  while ((Get-AgentTask).State -eq 'Running' -and (Get-Date) -lt $deadline) { Start-Sleep -Milliseconds 200 }
  Start-ScheduledTask 'AIIT Agent' -ErrorAction Stop
}
# What to do before AIIT opens, so this computer is online: start a stopped agent task; restart one that has run for over two
# minutes without writing its status (hung); otherwise nothing. Pure, so the tests can call it.
function Get-AgentWakeAction([string]$TaskState, [bool]$Reporting, [double]$RunningSeconds) {
  if (-not $TaskState) { return 'None' }                      # this computer has no installed agent
  if ($TaskState -ne 'Running') { return 'Start' }
  if (-not $Reporting -and $RunningSeconds -gt 120) { return 'Restart' }
  'None'
}
# The agent wrote its status file in the last minute.
function Test-AgentReporting {
  try {
    $s = Get-Content $StatusFile -Raw -ErrorAction Stop | ConvertFrom-Json
    return ($s.version -eq 1 -and ((Get-Date).ToUniversalTime() - ([datetime]$s.updatedAt).ToUniversalTime()).TotalSeconds -le 60)
  } catch { return $false }
}
# Starts or wakes the background agent, so this computer comes online right away. Never throws.
function Start-AgentIfStopped {
  $task = Get-AgentTask
  if (-not $task) { return }
  $info = Get-ScheduledTaskInfo 'AIIT Agent' -ErrorAction SilentlyContinue
  $since = if ($info -and $info.LastRunTime) { ((Get-Date) - $info.LastRunTime).TotalSeconds } else { 0 }
  try {
    switch (Get-AgentWakeAction ([string]$task.State) (Test-AgentReporting) $since) {
      'Start' { Start-ScheduledTask 'AIIT Agent' -ErrorAction Stop }
      'Restart' { Restart-Agent }
    }
  } catch { }
}
# Opens AIIT signed in as the owner of this PC and pinned to it. A double-click also sends a single click, and a click while
# a link is being made waits for it, so one click opens one browser tab.
$script:lastOpen = $null
function Open-Portal {
  if ($script:lastOpen -and ((Get-Date) - $script:lastOpen).TotalSeconds -lt 3) { return }
  $script:lastOpen = Get-Date
  Start-AgentIfStopped
  Start-Process (Get-LaunchUrl (Get-Portal $script:current) (Get-AgentDir))
  $script:lastOpen = Get-Date
}
$script:current = $null
# One tray icon per signed-in user. Another start (the AIIT shortcut, aiit-tray.cmd, the logon task) adds no second icon:
# with -OpenPortal it opens AIIT for this PC itself, starting the agent first when it is stopped, and exits.
$script:instance = New-Object System.Threading.Mutex($false, 'Local\AIIT-Tray')
$owned = $false
try { $owned = $script:instance.WaitOne(0) } catch [System.Threading.AbandonedMutexException] { $owned = $true }
if (-not $owned) {
  if ($OpenPortal) { Open-Portal }
  exit 0
}

$tray = New-Object System.Windows.Forms.NotifyIcon
$tray.Visible = $true; $tray.Text = 'AIIT'; $tray.Icon = $icons.OFFLINE
$menu = New-Object System.Windows.Forms.ContextMenuStrip
$metricsItem = $menu.Items.Add('Waiting for the AIIT agent...'); $metricsItem.Enabled = $false
$open = $menu.Items.Add('Open Ask AIIT'); $open.add_Click({ Open-Portal })

# Live Server. The project folder is the saved one, else the project this script is part of, else the person is asked once.
$settingsKey = 'HKCU:\Software\AIIT'
$webPort = if ($env:WEB_PORT) { [int]$env:WEB_PORT } else { 3000 }
$apiPort = if ($env:API_PORT) { [int]$env:API_PORT } else { 4000 }
$serverPortal = "http://127.0.0.1:$webPort/app"
$script:job = $null; $script:jobKind = ''; $script:startedServer = $false
function Test-Project([string]$folder) { $folder -and (Test-Path -LiteralPath "$folder\scripts\ensure-aiit-live.ps1") -and (Test-Path -LiteralPath "$folder\apps\api\src\main.ts") }
function Get-ServerRoot {
  $saved = (Get-ItemProperty $settingsKey -Name ServerRoot -ErrorAction SilentlyContinue).ServerRoot
  if (Test-Project $saved) { return $saved }
  $own = "$PSScriptRoot\..\..\.."
  if (Test-Project $own) { return (Resolve-Path -LiteralPath $own).ProviderPath }
}
function Select-ServerRoot {
  while ($true) {
    $dialog = New-Object System.Windows.Forms.FolderBrowserDialog
    $dialog.Description = 'Choose the AIIT project folder (the one that contains apps, packages and scripts)'
    $dialog.ShowNewFolderButton = $false
    if ($dialog.ShowDialog() -ne 'OK') { return }
    if (Test-Project $dialog.SelectedPath) {
      if (-not (Test-Path $settingsKey)) { New-Item $settingsKey -Force | Out-Null }
      Set-ItemProperty $settingsKey -Name ServerRoot -Value $dialog.SelectedPath
      return $dialog.SelectedPath
    }
    [System.Windows.Forms.MessageBox]::Show('That is not the AIIT project folder. Choose the folder that contains apps, packages and scripts.', 'AIIT', 'OK', 'Warning') | Out-Null
  }
}
# Only looks for listening ports, so the menu never waits. ensure-aiit-live.ps1 does the real health check.
function Test-ServerRunning {
  $ports = [System.Net.NetworkInformation.IPGlobalProperties]::GetIPGlobalProperties().GetActiveTcpListeners() | ForEach-Object { $_.Port }
  ($ports -contains $webPort) -and ($ports -contains $apiPort)
}
function Start-ServerJob([string]$kind, [string]$option) {
  if ($script:job) { return }
  $root = Get-ServerRoot
  if (-not $root) { $root = Select-ServerRoot }
  if (-not $root) { return }
  $env:AIIT_AGENT_STATUS_FILE = $StatusFile   # the local agent reports to the file this tray shows
  $script:job = Start-Process powershell.exe -ArgumentList "-NoProfile -ExecutionPolicy Bypass -File `"$root\scripts\ensure-aiit-live.ps1`" $option" -WindowStyle Hidden -PassThru
  if (-not $script:job) { $tray.ShowBalloonTip(8000, 'AIIT', 'The Live Server script could not be started.', 'Warning'); return }
  $null = $script:job.Handle   # without this, ExitCode stays empty
  $script:jobKind = $kind; $script:jobRoot = $root
  Update-ServerMenu
}
# The script ran in the background; this reports how it ended.
function Complete-ServerJob {
  if (-not $script:job -or -not $script:job.HasExited) { return }
  $code = $script:job.ExitCode; $kind = $script:jobKind; $script:job = $null
  if ($kind -eq 'Stopping') {
    $script:startedServer = $false
    if (Test-ServerRunning) { $tray.ShowBalloonTip(8000, 'AIIT', 'The Live Server is still running because it was started somewhere else. Stop it there, or restart it here and then stop it.', 'Warning') }
    return
  }
  if ($code -eq 4) { $tray.ShowBalloonTip(8000, 'AIIT', "The Live Server was not restarted: another program uses port $apiPort or $webPort.", 'Warning'); return }
  $script:startedServer = $true
  if ($code -ne 0) { $tray.ShowBalloonTip(8000, 'AIIT', "The Live Server did not start. See $script:jobRoot\.data\logs\server.log.", 'Warning') }
  elseif ($kind -eq 'Starting') { Start-Process $serverPortal }
  else { $tray.ShowBalloonTip(5000, 'AIIT', 'The Live Server restarted and is running.', 'Info') }
}
[void]$menu.Items.Add((New-Object System.Windows.Forms.ToolStripSeparator))
$serverItem = $menu.Items.Add('Live Server: Stopped'); $serverItem.Enabled = $false
$startItem = $menu.Items.Add('Start Live Server'); $startItem.add_Click({ Start-ServerJob 'Starting' '' })
$restartItem = $menu.Items.Add('Restart Live Server'); $restartItem.add_Click({ Start-ServerJob 'Restarting' '-Restart' })
$stopItem = $menu.Items.Add('Stop Live Server'); $stopItem.add_Click({ Start-ServerJob 'Stopping' '-Stop' })
$folderItem = $menu.Items.Add('Choose AIIT Project Folder' + [char]0x2026); $folderItem.add_Click({ Select-ServerRoot | Out-Null })
function Update-ServerMenu {
  $running = Test-ServerRunning; $idle = -not $script:job
  $serverItem.Text = 'Live Server: ' + $(if (-not $idle) { $script:jobKind + [char]0x2026 } elseif ($running) { 'Running' } else { 'Stopped' })
  $startItem.Visible = -not $running; $restartItem.Visible = $running; $stopItem.Visible = $running
  foreach ($item in $startItem, $restartItem, $stopItem, $folderItem) { $item.Enabled = $idle }
}

# Returns the checked server address, or throws a message for the person.
function Get-ServerOrigin([string]$text) {
  $uri = $null
  if (-not [Uri]::TryCreate($text.Trim(), [UriKind]::Absolute, [ref]$uri) -or $uri.Scheme -notin 'http', 'https' -or
      $uri.UserInfo -or $uri.Query -or $uri.Fragment -or $uri.AbsolutePath -notin '/', '/app') {
    throw 'Enter the server address like https://aiit.company.com or https://192.168.1.20:8443.'
  }
  if ($uri.Scheme -ne 'https' -and $uri.Host -notin '127.0.0.1', 'localhost', '[::1]') {
    throw 'The server address must start with https://. AIIT only uses http on this computer itself.'
  }
  $uri.GetLeftPart([UriPartial]::Authority)
}
function Read-ServerAddress([string]$current) {
  $form = New-Object System.Windows.Forms.Form
  $form.Text = 'Change Server Address'; $form.ClientSize = New-Object System.Drawing.Size 440, 158
  $form.Font = New-Object System.Drawing.Font 'Segoe UI', 9; $form.FormBorderStyle = 'FixedDialog'
  $form.MaximizeBox = $false; $form.MinimizeBox = $false; $form.StartPosition = 'CenterScreen'; $form.TopMost = $true
  $label = New-Object System.Windows.Forms.Label; $label.SetBounds(16, 12, 408, 54)
  $label.Text = 'Use this when your AIIT server has moved to a new address. This computer stays connected as the same device. For a different AIIT server, use Reconnect / Setup Code.'
  $box = New-Object System.Windows.Forms.TextBox; $box.SetBounds(16, 74, 408, 24); $box.Text = $(if ($current) { $current } else { 'https://' })
  $ok = New-Object System.Windows.Forms.Button; $ok.SetBounds(240, 114, 88, 28); $ok.Text = 'Change'; $ok.DialogResult = 'OK'
  $cancel = New-Object System.Windows.Forms.Button; $cancel.SetBounds(336, 114, 88, 28); $cancel.Text = 'Cancel'; $cancel.DialogResult = 'Cancel'
  $form.Controls.AddRange(@($label, $box, $ok, $cancel)); $form.AcceptButton = $ok; $form.CancelButton = $cancel
  try { if ($form.ShowDialog() -eq 'OK') { $box.Text } } finally { $form.Dispose() }
}
# Saves the new address everywhere it is kept. The enrollment in .data and the CA certificate stay as they are.
function Set-ServerAddress([string]$origin) {
  $uri = [Uri]$origin
  $remote = $uri.Host -notin '127.0.0.1', 'localhost', '[::1]'
  $portal = if (-not $remote -and $uri.Port -eq 4000) { 'http://127.0.0.1:3000/app' } else { "$origin/app" }
  $file = "$data\setup.json"
  if (Test-Path -LiteralPath $file) {
    $saved = Get-Content -LiteralPath $file -Raw -ErrorAction Stop | ConvertFrom-Json -ErrorAction Stop
    $saved.apiUrl = $origin; $saved.portalUrl = $portal; $saved.remote = $remote
    $saved | ConvertTo-Json | Set-Content -LiteralPath $file -Encoding UTF8 -ErrorAction Stop
  }
  [Environment]::SetEnvironmentVariable('AIIT_API_URL', $origin, 'User')
  [Environment]::SetEnvironmentVariable('AIIT_PORTAL_URL', $portal, 'User')
  [Environment]::SetEnvironmentVariable('AIIT_ALLOW_NON_LOOPBACK_AGENT', $(if ($remote) { 'true' } else { $null }), 'User')
  $script:PortalUrl = $portal
}
[void]$menu.Items.Add((New-Object System.Windows.Forms.ToolStripSeparator))
$addressItem = $menu.Items.Add('Change Server Address' + [char]0x2026); $addressItem.add_Click({
  if (-not (Get-AgentTask)) { Show-Note 'This computer is not connected to AIIT yet. Use Reconnect / Setup Code.'; return }
  $text = [Environment]::GetEnvironmentVariable('AIIT_API_URL', 'User')
  while ($true) {
    $text = Read-ServerAddress $text
    if (-not $text) { return }
    try { $origin = Get-ServerOrigin $text; break } catch { Show-Note $_.Exception.Message }
  }
  try {
    Set-ServerAddress $origin
    Restart-Agent
    $tray.ShowBalloonTip(5000, 'AIIT', "AIIT now connects to $origin.", 'Info')
  } catch { Show-Note "The server address was not changed completely.`n`n$($_.Exception.Message)" }
})
$agentItem = $menu.Items.Add('Restart AIIT Agent'); $agentItem.add_Click({
  try { Restart-Agent; $tray.ShowBalloonTip(5000, 'AIIT', 'The AIIT agent restarted.', 'Info') } catch { Show-Note $_.Exception.Message }
})
$reconnectItem = $menu.Items.Add('Reconnect / Setup Code' + [char]0x2026); $reconnectItem.add_Click({
  $folder = Get-AgentDir
  if (-not $folder) { Show-Note 'The AIIT setup window was not found. Install AIIT again with AIIT-Setup.exe.'; return }
  Start-Process powershell.exe -ArgumentList "-NoProfile -WindowStyle Hidden -ExecutionPolicy Bypass -File `"$folder\apps\desktop\windows\aiit-setup-gui.ps1`" -Reconfigure"   # no -WindowStyle here: it can hide the setup window too
})
$menu.add_Opening({ Update-ServerMenu })
[void]$menu.Items.Add((New-Object System.Windows.Forms.ToolStripSeparator))
$exit = $menu.Items.Add('Exit'); $exit.add_Click({
  if ($script:startedServer -and -not $script:job) { Start-ServerJob 'Stopping' '-Stop' }   # as on macOS, a server started here ends with the tray
  Remove-Item "$StatusFile.companion" -Force; $tray.Visible = $false; [System.Windows.Forms.Application]::Exit() })
$tray.ContextMenuStrip = $menu
$tray.add_BalloonTipClicked({ Open-Portal })
# A left click or a double-click on the icon opens AIIT for this PC at once; a right click still shows the menu.
$tray.add_MouseClick({ param($source, $e) if ($e.Button -eq 'Left') { Open-Portal } })
$tray.add_DoubleClick({ Open-Portal })

$script:lastEvent = $null; $script:first = $true
$timer = New-Object System.Windows.Forms.Timer; $timer.Interval = 3000
$timer.add_Tick({
  Complete-ServerJob; Update-ServerMenu
  if (Test-Path "$StatusFile.companion") { (Get-Item "$StatusFile.companion").LastWriteTime = Get-Date } else { New-Item "$StatusFile.companion" -ItemType File -Force | Out-Null }
  $s = $null
  try { if ((Get-Item $StatusFile).Length -lt 64000) { $s = Get-Content $StatusFile -Raw | ConvertFrom-Json } } catch {}
  $posture = 'OFFLINE'
  if ($s -and $s.version -eq 1 -and ((Get-Date).ToUniversalTime() - ([datetime]$s.updatedAt).ToUniversalTime()).TotalSeconds -le 60) { $posture = $s.posture }
  $script:current = $s
  $tray.Icon = $icons[$posture]
  if ($posture -eq 'OFFLINE') { $metricsItem.Text = 'Waiting for the AIIT agent...'; $tray.Text = 'AIIT - Offline' }
  else {
    $f = { param($v) if ($null -eq $v) { '-' } else { "$([math]::Round($v))%" } }
    $metricsItem.Text = "CPU $(& $f $s.metrics.cpuPercent) | Memory $(& $f $s.metrics.memoryPercent) | Disk $(& $f $s.metrics.diskPercent)"
    $head = if ($s.activeAlerts.Count) { $s.activeAlerts[0].title } else { $posture }
    $tray.Text = ("AIIT - $head").Substring(0, [math]::Min(63, ("AIIT - $head").Length))
  }
  if ($s -and $s.latestEvent) {
    if ($script:first) { $script:lastEvent = $s.latestEvent.id }
    elseif ($s.latestEvent.id -ne $script:lastEvent) {
      $script:lastEvent = $s.latestEvent.id
      $tray.ShowBalloonTip(8000, $s.latestEvent.title, $s.latestEvent.body, $(if ($s.latestEvent.kind -eq 'opened') { 'Warning' } else { 'Info' }))
    }
  }
  $script:first = $false
})
$timer.Start()
if ($OpenPortal) { Open-Portal }
[System.Windows.Forms.Application]::Run()
