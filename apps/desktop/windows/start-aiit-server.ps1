# Starts the AIIT server (Ollama if installed, API :4000, web :3000) on this Windows computer and opens it in the browser.
# Stops everything it started on Enter, Ctrl+C, or when the window is closed. Double-click start-aiit-server.cmd to run it.
#   -Lan        also serve https://<this computer>:8443 to the local network (scripts\lan-https-proxy.ts; needs openssl,
#               which Git for Windows includes)
#   -NoBrowser  do not open the browser
param(
  [string]$AiitRoot = (Split-Path (Split-Path (Split-Path $PSScriptRoot))),
  [switch]$Lan,
  [switch]$NoBrowser,
  [int]$TimeoutSeconds = 90
)
$ErrorActionPreference = 'Stop'
$webPort = if ($env:WEB_PORT) { $env:WEB_PORT } else { '3000' }
$apiPort = if ($env:API_PORT) { $env:API_PORT } else { '4000' }
$portal = "http://127.0.0.1:$webPort/app"
$logs = "$AiitRoot\.data\logs"
$started = New-Object System.Collections.ArrayList

function Test-Url([string]$url) {
  try { (Invoke-WebRequest $url -UseBasicParsing -TimeoutSec 2).StatusCode -eq 200 } catch { $false }
}
function Test-Stack { (Test-Url $portal) -and (Test-Url "http://127.0.0.1:$apiPort/api/health") }
function Start-Logged([string]$name, [string]$file, [string[]]$arguments) {
  $process = Start-Process $file -ArgumentList $arguments -WorkingDirectory $AiitRoot -NoNewWindow -PassThru `
    -RedirectStandardOutput "$logs\$name.log" -RedirectStandardError "$logs\$name.err.log"
  $null = $process.Handle   # keeps HasExited reliable
  [void]$started.Add($process)
  $process
}

if (-not (Test-Path -LiteralPath "$AiitRoot\scripts\dev-live-server.ts")) { throw "There is no AIIT project in $AiitRoot. Pass -AiitRoot <project folder>." }
$node = Get-Command node.exe -ErrorAction SilentlyContinue
if (-not $node -or (& $node.Source --version) -notmatch '^v26\.') { throw 'Install Node.js 26.8.1 first: https://nodejs.org' }
if (-not (Test-Path -LiteralPath "$AiitRoot\node_modules\zod")) { throw "The project's packages are not installed. Run 'npm install' in $AiitRoot first." }
New-Item $logs -ItemType Directory -Force | Out-Null

try {
  if (Test-Stack) { Write-Host 'AIIT is already running.' }
  else {
    $ollama = Get-Command ollama.exe -ErrorAction SilentlyContinue
    if ($ollama -and -not (Test-Url 'http://127.0.0.1:11434/api/version')) {
      Write-Host 'Starting Ollama...'
      [void](Start-Logged 'ollama' $ollama.Source @('serve'))
    }
    Write-Host 'Starting the AIIT server...'
    $server = Start-Logged 'server' (Get-Command npm.cmd).Source @('run', 'dev:live')
    $deadline = (Get-Date).AddSeconds($TimeoutSeconds)
    while (-not (Test-Stack)) {
      if ($server.HasExited -or (Get-Date) -gt $deadline) { throw "The AIIT server did not start. See $logs\server.log and $logs\server.err.log." }
      Start-Sleep -Milliseconds 500
    }
  }
  Write-Host "AIIT is running at $portal"
  if ($Lan) {
    Write-Warning 'Other computers on this network will be able to open AIIT. While AIIT uses its test sign-in, anyone on the network can sign in as any account, including the CTO, without a password.'
    if ((Read-Host 'Share AIIT on this network? Type YES to continue') -ceq 'YES') {
      $proxy = Start-Logged 'lan' $node.Source @('scripts\lan-https-proxy.ts')
      $deadline = (Get-Date).AddSeconds(20)
      while (-not ((Get-Content "$logs\lan.log" -Raw -ErrorAction SilentlyContinue) -match 'LAN_HTTPS_LISTENING')) {
        if ($proxy.HasExited -or (Get-Date) -gt $deadline) { throw "Network sharing did not start. See $logs\lan.err.log." }
        Start-Sleep -Milliseconds 300
      }
      $tlsDir = if ($env:AIIT_LAN_TLS_DIR) { $env:AIIT_LAN_TLS_DIR } else { "$env:LOCALAPPDATA\AIIT Server\lan-tls" }
      $current = Get-Content -LiteralPath "$tlsDir\current.json" -Raw | ConvertFrom-Json
      Write-Host "Employees connect to $($current.url)"
      Write-Host "Give them this CA certificate (never the key files next to it): $($current.caFile)"
    }
  }
  if (-not $NoBrowser) { Start-Process $portal }
  if ($started.Count) {
    Write-Host 'Press Enter to stop AIIT.'
    while ($true) {
      if ([Console]::KeyAvailable) { if ([Console]::ReadKey($true).Key -eq 'Enter') { break } }
      if ($server -and $server.HasExited) { Write-Warning "The AIIT server stopped. See $logs\server.err.log."; break }
      Start-Sleep -Milliseconds 300
    }
  }
} finally {
  # npm starts node processes of its own, so each whole process tree is ended.
  foreach ($process in $started) { if (-not $process.HasExited) { & taskkill.exe /PID $process.Id /T /F 2>&1 | Out-Null } }
}
