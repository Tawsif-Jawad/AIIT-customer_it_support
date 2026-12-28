# Windows counterpart of ensure-aiit-live.sh, for Windows PowerShell 5.1 and PowerShell 7. Brings the local AIIT stack live
# (Ollama if installed, API :4000 + web :3000 via `npm run dev:live`, local agent) in hidden background processes.
# Used by the "Live Server" section of the tray (apps\desktop\windows\aiit-tray.ps1) and runnable by hand.
#
#   ensure-aiit-live.ps1            start what is missing, wait until API and web answer
#   ensure-aiit-live.ps1 -Stop      stop only the processes this script started (the PID files below)
#   ensure-aiit-live.ps1 -Restart   stop the server and local agent, also when they were started elsewhere, and start them
#                                   fresh, so code changes go live
#
# Exit codes: 0 done, 1 failed or timed out, 4 another program uses an AIIT port (it is named and left alone).
# -Restart stops only AIIT processes. Ollama and tunnels such as cloudflared keep running.
# Optional environment: API_PORT / WEB_PORT (4000 / 3000); AIIT_START_TIMEOUT seconds to wait (90);
# AIIT_SKIP_LOCAL_AGENT=1 starts no agent. Logs: .data\logs\{ollama,server,agent}.log   PIDs: .data\pids\{ollama,server,agent}.pid
param([switch]$Stop, [switch]$Restart)
$ErrorActionPreference = 'Stop'
$ProgressPreference = 'SilentlyContinue'

$root = Split-Path $PSScriptRoot
$pids = "$root\.data\pids"
$logs = "$root\.data\logs"
$lock = "$pids\start.lock"
$apiPort = if ($env:API_PORT) { [int]$env:API_PORT } else { 4000 }
$webPort = if ($env:WEB_PORT) { [int]$env:WEB_PORT } else { 3000 }
$apiUrl = "http://127.0.0.1:$apiPort/api/health"
$webUrl = "http://127.0.0.1:$webPort"
$timeout = if ($env:AIIT_START_TIMEOUT -match '^\d+$') { [int]$env:AIIT_START_TIMEOUT } else { 90 }
$serverPattern = 'apps[\\/](api|web)[\\/]src[\\/](main|server)\.ts|dev-live-server\.ts'
$agentPattern = 'agent:dev|enroll-local-agent'

function Write-Log([string]$text) { Write-Host "[ensure-aiit-live] $text" }
function Test-Url([string]$url) {
  try { (Invoke-WebRequest $url -UseBasicParsing -TimeoutSec 2).StatusCode -eq 200 } catch { $false }
}
function Test-Stack { (Test-Url $apiUrl) -and (Test-Url $webUrl) }
# With the id of the server that was started, a server that has already ended is reported at once, not after the time limit.
function Wait-Stack([int]$id = 0) {
  $deadline = (Get-Date).AddSeconds($timeout)
  while ((Get-Date) -lt $deadline) {
    if (Test-Stack) { return $true }
    if ($id -and -not (Get-Process -Id $id -ErrorAction SilentlyContinue)) { return (Test-Stack) }
    Start-Sleep -Milliseconds 400
  }
  $false
}
# The reason a start failed is almost always in the last lines of the server log.
function Show-ServerLog {
  Write-Log "last lines of $logs\server.log:"
  Get-Content -LiteralPath "$logs\server.log" -Tail 15 -ErrorAction SilentlyContinue | ForEach-Object { Write-Host "    $_" }
}

function Get-ProcessInfo([int]$id) { Get-CimInstance Win32_Process -Filter "ProcessId = $id" -ErrorAction SilentlyContinue }
# The process from a PID file, only while its command line still looks like the one that was started (PIDs get reused).
function Get-Owned([string]$name, [string]$pattern) {
  $file = "$pids\$name.pid"
  if (-not (Test-Path -LiteralPath $file)) { return $null }
  $text = [string](Get-Content -LiteralPath $file -TotalCount 1)
  if ($text.Trim() -notmatch '^\d+$') { return $null }
  Get-ProcessInfo ([int]$text.Trim()) | Where-Object { $_.CommandLine -match $pattern }
}
function Stop-Tree([int]$id) {
  # Windows PowerShell turns error output of a native program into an exception under 'Stop'; a process that just ended is fine.
  $ErrorActionPreference = 'Continue'
  & taskkill.exe /PID $id /T /F 2>&1 | Out-Null
}
function Stop-Owned([string]$name, [string]$pattern) {
  $process = Get-Owned $name $pattern
  if ($process) { Write-Log "stopping $name (pid $($process.ProcessId))"; Stop-Tree $process.ProcessId }
  Remove-Item -LiteralPath "$pids\$name.pid" -Force -ErrorAction SilentlyContinue
}

function Get-Listeners {
  Get-NetTCPConnection -State Listen -LocalPort $apiPort, $webPort -ErrorAction SilentlyContinue |
    Select-Object -ExpandProperty OwningProcess -Unique
}
# Stops the server on the API and web ports and the development agent, wherever they were started.
function Stop-Everything {
  # Checked before anything is stopped, so a port that cannot be freed leaves the running server untouched.
  $foreign = $false
  foreach ($id in Get-Listeners) {
    $process = Get-ProcessInfo $id
    if (-not $process -or $process.CommandLine -notmatch $serverPattern) {
      Write-Log "another program uses an AIIT port and was left alone: pid $id, $($process.Name)"; $foreign = $true
    }
  }
  if ($foreign) { return 4 }
  Stop-Owned 'agent' $agentPattern | Out-Null
  Stop-Owned 'server' 'dev:live|dev-live-server' | Out-Null
  foreach ($id in Get-Listeners) {
    # From its topmost node.exe launcher (npm run dev:live, node --watch), which would otherwise stay behind or start it again.
    $top = Get-ProcessInfo $id
    while ($top) {
      $parent = Get-ProcessInfo $top.ParentProcessId
      if (-not $parent -or $parent.Name -ne 'node.exe' -or $parent.CommandLine -notmatch "dev:(live|api|web)|start:(api|web)|$serverPattern") { break }
      $top = $parent
    }
    if ($top) { Write-Log "stopping an AIIT server started elsewhere (pid $($top.ProcessId))"; Stop-Tree $top.ProcessId }
  }
  # The development agent always talks to this server. An installed employee agent (agent-cli.ts on its own) is not touched.
  if ($env:AIIT_SKIP_LOCAL_AGENT -ne '1') {
    Get-CimInstance Win32_Process -Filter "Name = 'node.exe'" | Where-Object { $_.CommandLine -match 'enroll-local-agent\.ts' } |
      ForEach-Object { Stop-Tree $_.ProcessId }
  }
  foreach ($attempt in 1..25) { if (-not (Get-Listeners)) { return 0 }; Start-Sleep -Milliseconds 200 }
  Write-Log "ports $apiPort and $webPort did not become free"
  1
}

# cmd.exe writes the log, so the process keeps running after this script ends. All paths are relative to $root, because
# cmd.exe would misread some characters that folder names may contain.
function Start-Background([string]$name, [string]$command) {
  # Logs of a server that runs for months must not fill the disk: one older copy is kept.
  $file = Get-Item -LiteralPath "$logs\$name.log" -ErrorAction SilentlyContinue
  if ($file -and $file.Length -gt 10MB) { Move-Item -LiteralPath $file.FullName "$logs\$name.log.1" -Force -ErrorAction SilentlyContinue }
  $process = Start-Process $env:ComSpec -ArgumentList "/d /c $command >> .data\logs\$name.log 2>&1" -WorkingDirectory $root -WindowStyle Hidden -PassThru
  Set-Content -LiteralPath "$pids\$name.pid" -Value $process.Id -Encoding ASCII
  $script:startedId = $process.Id
}

function Enter-Lock {
  try { New-Item $lock -ItemType Directory -ErrorAction Stop | Out-Null; return $true } catch { }
  $item = Get-Item -LiteralPath $lock -ErrorAction SilentlyContinue
  if ($item -and ((Get-Date) - $item.LastWriteTime).TotalSeconds -gt $timeout + 10) {
    Write-Log 'removing a stale lock'
    Remove-Item -LiteralPath $lock -Force -ErrorAction SilentlyContinue
    try { New-Item $lock -ItemType Directory -ErrorAction Stop | Out-Null; return $true } catch { }
  }
  $false
}

New-Item $pids, $logs -ItemType Directory -Force | Out-Null

if ($Stop) {
  Stop-Owned 'agent' $agentPattern
  Stop-Owned 'server' 'dev:live|dev-live-server'
  Stop-Owned 'ollama' 'ollama'
  Remove-Item -LiteralPath $lock -Force -ErrorAction SilentlyContinue
  Write-Log 'stopped'
  exit 0
}

$node = Get-Command node.exe -ErrorAction SilentlyContinue
if (-not $node -or (& $node.Source --version) -notmatch '^v26\.' -or -not (Get-Command npm.cmd -ErrorAction SilentlyContinue)) {
  Write-Log 'Node.js 26.8.1 was not found. Install it from https://nodejs.org first.'; exit 1
}
if (-not (Test-Path -LiteralPath "$root\node_modules\zod")) { Write-Log "The project's packages are not installed. Run 'npm install' in $root first."; exit 1 }

# Lock: a second click while the first is starting just waits for the stack instead of starting a duplicate.
$locked = Enter-Lock
if (-not $locked -and $Restart) {
  $deadline = (Get-Date).AddSeconds($timeout + 15)
  while (-not $locked -and (Get-Date) -lt $deadline) { Start-Sleep -Milliseconds 500; $locked = Enter-Lock }
  if (-not $locked) { Write-Log 'another start is still in progress; try again in a moment'; exit 1 }
}
if (-not $locked) {
  Write-Log 'another start is in progress; waiting for the stack'
  if (Wait-Stack) { exit 0 }
  Write-Log "timed out waiting for $apiUrl and $webUrl; see $logs\server.log"; exit 1
}

$code = 0
try {
  if ($Restart) { $code = Stop-Everything }
  if ($code -eq 0) {
    if ((Get-Command ollama.exe -ErrorAction SilentlyContinue) -and -not (Test-Url 'http://127.0.0.1:11434/api/version')) {
      Write-Log 'starting ollama serve'
      Start-Background 'ollama' 'ollama.exe serve'
    }
    $serverId = 0
    if (-not (Test-Stack)) {
      if (Get-Owned 'server' 'dev:live|dev-live-server') { Write-Log 'dev:live is already starting' }
      else { Write-Log 'starting npm run dev:live'; Start-Background 'server' 'npm.cmd run dev:live'; $serverId = $script:startedId }
    }
    if (-not (Wait-Stack $serverId)) {
      if ($serverId -and -not (Get-Process -Id $serverId -ErrorAction SilentlyContinue)) { Write-Log 'the AIIT server stopped while it was starting' }
      else { Write-Log "timed out after $timeout s waiting for $apiUrl and $webUrl" }
      Show-ServerLog
      $code = 1
    }
  }
  if ($code -eq 0 -and $env:AIIT_SKIP_LOCAL_AGENT -ne '1' -and -not (Get-Owned 'agent' $agentPattern)) {
    $other = Get-CimInstance Win32_Process -Filter "Name = 'node.exe'" | Where-Object { $_.CommandLine -match 'enroll-local-agent\.ts|agent-cli\.ts' }
    if ($other) { Write-Log 'an agent is already running outside this script; leaving it alone' }
    else {
      Write-Log 'starting npm run agent:dev'
      $previous = $env:AIIT_DEV_USER_CONSENT_FIXES
      $env:AIIT_DEV_USER_CONSENT_FIXES = '1'
      try { Start-Background 'agent' 'npm.cmd run agent:dev' } finally { $env:AIIT_DEV_USER_CONSENT_FIXES = $previous }
    }
  }
  if ($code -eq 0) { Write-Log "AIIT is live: web $webUrl, API $apiUrl" }
} catch {
  Write-Log $_.Exception.Message; $code = 1
} finally { Remove-Item -LiteralPath $lock -Force -ErrorAction SilentlyContinue }
exit $code
