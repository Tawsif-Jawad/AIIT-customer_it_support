# Windows endpoint preflight

**Source preflight complete. Real Windows readiness unverified.** No authorized managed Windows endpoint was available in this workspace. No installation or execution was attempted on an external computer.

| Area | What source supports | What requires a genuine managed endpoint |
|---|---|---|
| Windows 11 and Windows 10 | Node agent detects `win32` and maps it to Windows registry adapters | Owner-approved Windows 11 host and specific Windows 10 enterprise support cohort, OS build and approved Node runtime |
| Installation and service | CLI can enroll, persist state and start polling | Signed package, service registration, restricted service identity, upgrade and recovery, clean removal |
| Disk diagnostics | Fixed non-interactive PowerShell `Get-PSDrive` inventory with no caller-supplied script | Verify system and secondary volumes, locale and byte normalization, service-account visibility and affected-path correlation. The new storage advisory currently supports Linux. |
| Commands and elevation | Registry uses a trusted Windows executable path and structured process arguments. Windows disk command requires no elevation. | Validate PowerShell path and output under the service account, non-default system layouts as relevant, process timeout and restricted account behavior |
| Enrollment and authentication | Expiring token, device-scoped credential and HMAC envelope | Real device record and assignment, expired token and replay checks, restart and revocation |
| HTTPS | Non-loopback connections require HTTPS. CLI has CA, server name and client certificate options. | Corporate PKI, trust chain, outbound policy, proxy compatibility, certificate lifecycle and failure cases |
| Privilege boundary | Credential writer requests POSIX-style restrictive modes. Windows loader has no POSIX permission enforcement. | NTFS ACLs for the service identity and administrators, credential and key protection, endpoint security allowlisting, no broad administrator rights |
| Independence from SOCC | Registry, enrollment, signed claim and completion live in AIIT | Run with SOCC worker and fixture connectors disabled against an isolated AIIT test service |

The first Windows run should prove installation, HTTPS enrollment, heartbeat, a signed read-only capacity job, a rejected unauthorized or stale command, volume-to-symptom correlation and a persisted audit record. Stop at advisory evaluation. Windows repair compatibility requires separate qualification and authorization.
