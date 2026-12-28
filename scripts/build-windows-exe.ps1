# Builds dist\desktop\AIIT-Setup.exe on Windows: the official Node.js (version in .node-version, checked against the published
# SHA-256 list), the device agent, zod and the Windows scripts, packed with Inno Setup 6 (https://jrsoftware.org/isinfo.php).
#   powershell -ExecutionPolicy Bypass -File scripts\build-windows-exe.ps1 [-NodeZip <downloaded zip>]
param([string]$NodeZip, [string]$Iscc)
$ErrorActionPreference = 'Stop'
$ProgressPreference = 'SilentlyContinue'   # downloads are far slower with the progress bar
[Net.ServicePointManager]::SecurityProtocol = [Net.ServicePointManager]::SecurityProtocol -bor [Net.SecurityProtocolType]::Tls12

$root = Split-Path $PSScriptRoot
$output = Join-Path $root 'dist\desktop'
$version = (Get-Content (Join-Path $root '.node-version') -Raw).Trim()
$appVersion = (Get-Content (Join-Path $root 'package.json') -Raw | ConvertFrom-Json).version

if (-not $Iscc) {
  $command = Get-Command iscc.exe -ErrorAction SilentlyContinue
  $Iscc = if ($command) { $command.Source } else {
    "${env:ProgramFiles(x86)}\Inno Setup 6\ISCC.exe", "$env:ProgramFiles\Inno Setup 6\ISCC.exe", "$env:LOCALAPPDATA\Programs\Inno Setup 6\ISCC.exe" |
      Where-Object { Test-Path -LiteralPath $_ } | Select-Object -First 1
  }
}
if (-not $Iscc) { throw 'Inno Setup 6 was not found. Install it, or use the "Build desktop installers" GitHub workflow.' }
$zod = Join-Path $root 'node_modules\zod'
if (-not (Test-Path -LiteralPath "$zod\package.json")) { throw "node_modules\zod is missing. Run 'npm install' first." }

$work = Join-Path ([IO.Path]::GetTempPath()) ("aiit-exe-" + [Guid]::NewGuid().ToString('N'))
$stage = Join-Path $work 'stage'
New-Item $stage, $output -ItemType Directory -Force | Out-Null
try {
  $name = "node-v$version-win-x64"
  $sums = (Invoke-WebRequest "https://nodejs.org/dist/v$version/SHASUMS256.txt" -UseBasicParsing).Content
  if ($sums -is [byte[]]) { $sums = [Text.Encoding]::ASCII.GetString($sums) }
  if ($sums -notmatch "(?m)^([a-f0-9]{64})  $([regex]::Escape($name))\.zip\s*$") { throw "nodejs.org lists no checksum for $name.zip." }
  $expected = $Matches[1]
  if (-not $NodeZip) {
    $NodeZip = Join-Path $work "$name.zip"
    Invoke-WebRequest "https://nodejs.org/dist/v$version/$name.zip" -OutFile $NodeZip -UseBasicParsing
  }
  if ((Get-FileHash -LiteralPath $NodeZip -Algorithm SHA256).Hash -ne $expected) { throw "The checksum of $NodeZip does not match the one nodejs.org publishes." }
  New-Item "$stage\node" -ItemType Directory | Out-Null
  Add-Type -AssemblyName System.IO.Compression.FileSystem
  $zip = [IO.Compression.ZipFile]::OpenRead((Resolve-Path -LiteralPath $NodeZip).ProviderPath)
  try {
    foreach ($file in 'node.exe', 'LICENSE') { [IO.Compression.ZipFileExtensions]::ExtractToFile($zip.GetEntry("$name/$file"), "$stage\node\$file") }
  } finally { $zip.Dispose() }

  foreach ($folder in 'apps\worker\src', 'packages\shared\src', 'apps\desktop\windows') {
    New-Item (Split-Path "$stage\$folder") -ItemType Directory -Force | Out-Null
    Copy-Item (Join-Path $root $folder) "$stage\$folder" -Recurse
  }
  # pnpm links packages, so the files are copied from the folder the link points to.
  New-Item "$stage\node_modules\zod" -ItemType Directory -Force | Out-Null
  Get-ChildItem "$zod\" -Force | Where-Object Name -ne 'src' | Copy-Item -Destination "$stage\node_modules\zod" -Recurse
  [IO.File]::WriteAllText("$stage\package.json", '{"name":"aiit-device-agent","private":true,"type":"module"}')
  # Plug-and-play: with AIIT_DEFAULT_SERVER_URL (and optional AIIT_DEFAULT_PORTAL_URL, AIIT_DEFAULT_JOIN_SECRET, AIIT_DEFAULT_CA_FILE)
  # the setup connects each PC by itself with no Setup Code. Without it nothing is written.
  & "$stage\node\node.exe" (Join-Path $root 'apps\desktop\write-server-defaults.ts') $stage
  if ($LASTEXITCODE) { throw "The server defaults could not be written (exit code $LASTEXITCODE)." }

  & $Iscc /Qp "/DStageDir=$stage" "/DOutputDir=$output" "/DAppVersion=$appVersion" (Join-Path $root 'apps\desktop\windows\installer.iss')
  if ($LASTEXITCODE) { throw "Inno Setup failed with exit code $LASTEXITCODE." }
  Write-Host "Built $output\AIIT-Setup.exe"
} finally { Remove-Item -LiteralPath $work -Recurse -Force -ErrorAction SilentlyContinue }
