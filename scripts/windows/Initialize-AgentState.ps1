# Run interactively as an authorized administrator on a managed endpoint.
# The runtime and source checkout must already be installed in an administrator-owned directory.
[CmdletBinding()]
param(
  [Parameter(Mandatory)] [ValidatePattern('^https://')] [string] $ApiUrl,
  [Parameter(Mandatory)] [string] $NodeExe,
  [Parameter(Mandatory)] [string] $AgentEntry,
  [string] $StateDirectory = "$env:ProgramData\AIIT-Agent"
)
$ErrorActionPreference = 'Stop'
$uri = [uri]$ApiUrl
if (!$uri.IsAbsoluteUri -or $uri.UserInfo -or $uri.Query -or $uri.Fragment) { throw 'Use an HTTPS service origin.' }
$NodeExe = (Resolve-Path -LiteralPath $NodeExe).Path
$AgentEntry = (Resolve-Path -LiteralPath $AgentEntry).Path
if (Test-Path -LiteralPath $StateDirectory) { throw 'Choose a new state directory. Existing enrollment is preserved.' }
$directory = New-Item -Path $StateDirectory -ItemType Directory
$acl = New-Object System.Security.AccessControl.DirectorySecurity
$acl.SetAccessRuleProtection($true, $false)
foreach ($sid in @('S-1-5-32-544','S-1-5-18','S-1-5-19')) {
  $identity = New-Object System.Security.Principal.SecurityIdentifier($sid)
  $rights = if ($sid -eq 'S-1-5-19') { 'Modify' } else { 'FullControl' }
  $rule = New-Object System.Security.AccessControl.FileSystemAccessRule($identity, $rights, 'ContainerInherit,ObjectInherit', 'None', 'Allow')
  $acl.AddAccessRule($rule)
}
Set-Acl -LiteralPath $directory.FullName -AclObject $acl
$secret = Read-Host 'One-time enrollment token' -AsSecureString
$ptr = [Runtime.InteropServices.Marshal]::SecureStringToBSTR($secret)
try {
  $env:AIIT_ENROLLMENT_TOKEN = [Runtime.InteropServices.Marshal]::PtrToStringBSTR($ptr)
  $env:AIIT_API_URL = $ApiUrl
  $env:AIIT_AGENT_STATE = Join-Path $directory.FullName 'device.json'
  & $NodeExe --use-system-ca $AgentEntry --enroll-only
  if ($LASTEXITCODE -ne 0) { throw 'Enrollment failed. Review the isolated API audit.' }
} finally {
  [Environment]::SetEnvironmentVariable('AIIT_ENROLLMENT_TOKEN', $null, 'Process')
  [Runtime.InteropServices.Marshal]::ZeroFreeBSTR($ptr)
}
