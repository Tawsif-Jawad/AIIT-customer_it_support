# Milestone 9E Roadmap (Updated After Phase 2)

1. **Completed in Phase 1 (`9f04940`) & Phase 2 (`84b262f`)**:
   - Executed the owner-authorized bounded 2-request live Gemini Free Tier acceptance pack (`gemini-3.5-flash-lite`, `USD 0.00` spend, `0` retries): verified corroborated low-storage reasoning (`VALIDATED_PROVIDER_ADVISORY`), safe escalation on missing Windows evidence (`DETERMINISTIC_ESCALATION`), and deterministic backend non-authorization (`NOT_GRANTED`).
   - Validated standalone SOCC-disabled HTTPS Windows-to-AIIT connectivity (TLS 1.2+ CA trust, enrollment binding, `0600` credentials, offline/reconnect, restart nonce replay defense, same-unit IT routing, JSON-store audit fix, and PostgreSQL `/api/desktop-notifications` integration).
   - Implemented Session 0 (`LocalService`) to Session 1+ (`Interactive` `RunLevel Limited`) separation for Windows desktop notifications (per-user SID NTFS ACLs, data-minimized `alerts.json`, `%LOCALAPPDATA%` deduplication for open/recovery alerts, allowlisted HTTPS `/app?incident=<uuid>` links, and Group Policy / Focus Assist suppression checks).
   - Expanded modular, zero-interpolation, cryptographically sealed (`SEALED_RESULT_COMMANDS`) Windows read-only diagnostics and strict Zod parsers across storage, CPU/memory, uptime, network adapters, DNS resolution, TCP/ICMP connectivity, SCM service status, and built-in endpoint agent health (`102/102` Node/PostgreSQL + `1/1` Chromium OIDC tests passing).
2. **Next Gate — Native Windows 11 Endpoint Qualification**:
   - Provision an owner-authorized Windows 11 ARM64 VM (`>= 16 GiB` host RAM or dedicated managed Windows 11 test workstation) with `swtpm` and a separate disposable `2 GiB` fixed volume `D:`.
   - Execute `Initialize-AgentState.ps1`, `Register-AgentTask.ps1`, and `Register-DesktopNotifierTask.ps1` natively; record `icacls` readbacks, reboot recovery, browser-closed `Win32_LogicalDisk` monitoring, bounded `D:` fault detection, all 8 native Windows diagnostics, and visible WinRT toast delivery.
3. **Managed Windows Service & Packaging Hardening**:
   - Replace the Task Scheduler startup wrapper with a code-signed Windows Service Control Manager (SCM) service (`NT SERVICE\AIITAgent`), signed MSI/MSIX installer with registered `AppUserModelID` for branded Windows toasts, and Windows Event Log crash/service diagnostics.
4. **Enterprise Infrastructure & Controlled Remediation**:
   - Qualify read-only Entra ID / Active Directory, Exchange/mail, VPN, and SMB diagnostics under corporate privacy and DPA governance before considering any opt-in operational Gemini adapter or separately authorized Windows repair runbooks.

[Phase 2 Validation Report](M9E_PHASE2_VALIDATION_REPORT.md) · [Master Roadmap](../../ROADMAP.md)
