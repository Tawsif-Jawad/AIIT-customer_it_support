# AIIT system-tray companion (Windows). Read-only view of agent-status.json; holds no credentials.
param(
  [string]$StatusFile = $(if ($env:AIIT_AGENT_STATUS_FILE) { $env:AIIT_AGENT_STATUS_FILE } else { "$env:LOCALAPPDATA\AIIT\agent-status.json" }),
  [string]$PortalUrl = $(if ($env:AIIT_PORTAL_URL) { $env:AIIT_PORTAL_URL } else { 'http://127.0.0.1:3000/app' })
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
function Get-Portal($status) { $u = if ($status) { $status.portalUrl } else { $PortalUrl }; if ($u -match '^https?://') { $u } else { 'http://127.0.0.1:3000/app' } }

$tray = New-Object System.Windows.Forms.NotifyIcon
$tray.Visible = $true; $tray.Text = 'AIIT'; $tray.Icon = $icons.OFFLINE
$menu = New-Object System.Windows.Forms.ContextMenuStrip
$metricsItem = $menu.Items.Add('Waiting for the AIIT agent...'); $metricsItem.Enabled = $false
$open = $menu.Items.Add('Open Ask AIIT'); $open.add_Click({ Start-Process (Get-Portal $script:current) })
$exit = $menu.Items.Add('Exit'); $exit.add_Click({ Remove-Item "$StatusFile.companion" -Force; $tray.Visible = $false; [System.Windows.Forms.Application]::Exit() })
$tray.ContextMenuStrip = $menu
$tray.add_BalloonTipClicked({ Start-Process (Get-Portal $script:current) })

$script:current = $null; $script:lastEvent = $null; $script:first = $true
$timer = New-Object System.Windows.Forms.Timer; $timer.Interval = 3000
$timer.add_Tick({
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
[System.Windows.Forms.Application]::Run()
