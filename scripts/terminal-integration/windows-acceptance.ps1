[CmdletBinding()]
param(
    [Parameter(Mandatory)][uri]$AgentApi,
    [Parameter(Mandatory)][uri]$OperatorApi,
    [Parameter(Mandatory)][string]$Hostname,
    [string]$CaFile
)
$ErrorActionPreference = 'Stop'
if ($env:OS -ne 'Windows_NT') { throw 'Run in a disposable Windows guest as the standard test account.' }
$identity = [Security.Principal.WindowsIdentity]::GetCurrent()
$principal = [Security.Principal.WindowsPrincipal]::new($identity)
if ($principal.IsInRole([Security.Principal.WindowsBuiltInRole]::Administrator)) {
    throw 'Use the standard, non-administrative fixture account.'
}
$repo = (Resolve-Path (Join-Path $PSScriptRoot '../..')).Path
$root = Join-Path $env:LOCALAPPDATA ('AIIT-TC2R-' + [Guid]::NewGuid().ToString('N'))
New-Item -ItemType Directory -Path $root | Out-Null
$sid = $identity.User.Value
& icacls.exe $root /grant:r "*${sid}:(OI)(CI)F" '*S-1-5-18:(OI)(CI)F' | Out-Null
if ($LASTEXITCODE -ne 0) { throw 'Unable to establish fixture ACL.' }
& icacls.exe $root /inheritance:r | Out-Null
if ($LASTEXITCODE -ne 0) { throw 'Unable to remove inherited ACL.' }
$tempRoot = Join-Path $root 'temp'
$cache = Join-Path $tempRoot 'aiit-agent-cache'
New-Item -ItemType Directory -Path $cache -Force | Out-Null
$fixture = Join-Path $cache 'fixture.txt'
Set-Content -LiteralPath $fixture -Value 'disposable Windows acceptance fixture'
$secret = Read-Host 'Authorized fixture IT bearer token' -AsSecureString
$pointer = [Runtime.InteropServices.Marshal]::SecureStringToBSTR($secret)
try { $token = [Runtime.InteropServices.Marshal]::PtrToStringBSTR($pointer) }
finally { [Runtime.InteropServices.Marshal]::ZeroFreeBSTR($pointer) }
function Invoke-FixtureApi($Route, $Body) {
    $params = @{ Uri = [uri]::new($OperatorApi, $Route); Headers = @{Authorization = "Bearer $token"} }
    if ($null -ne $Body) {
        $params.Method = 'POST'
        $params.ContentType = 'application/json'
        $params.Body = ConvertTo-Json -InputObject $Body -Compress -Depth 12
    }
    Invoke-RestMethod @params
}
function Wait-FixtureJob($Id) {
    for ($i=0; $i -lt 40; $i++) {
        $job = (Invoke-FixtureApi "/api/terminal/executions/$Id").job
        if ($job.status -in @('SUCCEEDED','FAILED','CANCELLED','TIMED_OUT','BLOCKED')) { return $job }
        Start-Sleep -Milliseconds 500
    }
    throw "Fixture job did not finish: $Id"
}
function Submit-FixtureJob($Command, $Parameters) {
    Invoke-FixtureApi '/api/terminal/executions' @{
        idempotencyKey = [Guid]::NewGuid().ToString()
        deviceId = $device.id
        commandId = $Command
        parameters = $Parameters
        executionMode = 'MODE_B_IT_CONTROLLED'
    }
}
$agent = $null
$listener = $null
try {
    $enrollment = Invoke-FixtureApi '/api/terminal/devices/enrollment-tokens' @{
        expectedHostname = $Hostname; platform = 'windows'
    }
    $env:AIIT_AGENT_STATE = Join-Path $root 'agent.json'
    $env:AIIT_AGENT_HOSTNAME = $Hostname
    $env:AIIT_API_URL = $AgentApi.AbsoluteUri
    $env:AIIT_ALLOW_NON_LOOPBACK_AGENT = 'true'
    if ($CaFile) { $env:AIIT_AGENT_CA_FILE = (Resolve-Path $CaFile).Path }
    $env:AIIT_ENROLLMENT_TOKEN = $enrollment.enrollmentToken
    $env:TEMP = $tempRoot
    try {
        $agent = Start-Process -FilePath (Get-Command node.exe).Source -ArgumentList 'apps/worker/src/agent-cli.ts' `
            -WorkingDirectory $repo -RedirectStandardOutput (Join-Path $root 'agent.log') `
            -RedirectStandardError (Join-Path $root 'agent-error.log') -PassThru
    } finally { Remove-Item Env:AIIT_ENROLLMENT_TOKEN -ErrorAction SilentlyContinue }
    for ($i=0; $i -lt 40; $i++) {
        $device = (Invoke-FixtureApi '/api/terminal/devices').items |
            Where-Object { $_.hostname -eq $Hostname -and $_.status -eq 'ONLINE' } |
            Select-Object -First 1
        if ($device) { break }
        if ($agent.HasExited) { throw 'Agent exited before enrollment. Inspect its private error log.' }
        Start-Sleep -Milliseconds 500
    }
    if (!$device -or $device.platform -ne 'windows') { throw 'Expected Windows fixture did not enroll.' }
    $acl = Get-Acl -LiteralPath $env:AIIT_AGENT_STATE
    $allowed = @($sid, 'S-1-5-18')
    foreach ($ace in $acl.GetAccessRules($true, $true, [Security.Principal.SecurityIdentifier])) {
        if ($ace.AccessControlType -eq 'Allow' -and $ace.IdentityReference.Value -notin $allowed) {
            throw 'Agent state grants access to another principal.'
        }
    }
    foreach ($case in @(
        @{ id = 'diag.system.os_info'; params = @{} },
        @{ id = 'diag.services.status'; params = @{serviceName='Spooler'} },
        @{ id = 'diag.network.ip_config'; params = @{} }
    )) {
        $result = Wait-FixtureJob (Submit-FixtureJob $case.id $case.params).job.id
        if ($result.status -ne 'SUCCEEDED' -or $result.exitCode -ne 0) { throw "Diagnostic failed: $($case.id)" }
        Write-Output "$($case.id) exit=$($result.exitCode) job=$($result.id)"
    }
    $listener = [Net.Sockets.TcpListener]::new([Net.IPAddress]::Loopback, 0)
    $listener.Start()
    $tcp = @{destination='127.0.0.1';port=$listener.LocalEndpoint.Port}
    $open = Wait-FixtureJob (Submit-FixtureJob 'diag.network.approved_destination_check' $tcp).job.id
    $listener.Stop()
    $closed = Wait-FixtureJob (Submit-FixtureJob 'diag.network.approved_destination_check' $tcp).job.id
    if ($open.exitCode -ne 0 -or $closed.exitCode -ne 1) { throw 'TCP fixture exit codes differed from expected.' }
    try {
        Submit-FixtureJob 'diag.network.approved_destination_check' @{destination='192.0.2.1';port=$tcp.port} | Out-Null
        throw 'Invalid destination was accepted.'
    } catch {
        if ([int]$_.Exception.Response.StatusCode -ne 400) { throw }
    }
    $repair = Submit-FixtureJob 'repair.system.cleanup_approved_temp' @{tempScope='aiit-agent-cache'}
    if ($repair.job.status -ne 'AWAITING_APPROVAL' -or !(Test-Path -LiteralPath $fixture)) { throw 'Repair approval gate failed.' }
    Invoke-FixtureApi "/api/approvals/$($repair.approval.id)/decide" @{
        decision='APPROVED'; decisionNotes='Confirm disposable Windows fixture cleanup'
        actionParams=$repair.approval.actionParams; expectedVersion=$repair.approval.expectedVersion
    } | Out-Null
    $result = Wait-FixtureJob $repair.job.id
    if ($result.status -ne 'SUCCEEDED' -or (Test-Path -LiteralPath $fixture)) { throw 'Fixture cleanup was not verified.' }
    Write-Output "Cleanup succeeded job=$($result.id)"
    $revoked = Invoke-FixtureApi "/api/terminal/devices/$($device.id)/revoke" @{reason='Windows disposable acceptance'}
    if ($revoked.device.status -ne 'REVOKED') { throw 'Fixture revocation did not persist.' }
    & node.exe (Join-Path $PSScriptRoot 'process-tree-fixture.mjs')
    if ($LASTEXITCODE -ne 0) { throw 'Native descendant-process acceptance failed.' }
} finally {
    if ($listener) { $listener.Stop() }
    if ($agent -and !$agent.HasExited) { Stop-Process -Id $agent.Id }
    Remove-Variable token -ErrorAction SilentlyContinue
}
