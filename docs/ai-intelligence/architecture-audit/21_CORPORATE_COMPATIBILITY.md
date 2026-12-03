# 21 — Corporate Compatibility Assessment

"Supported" below means implemented **and** tested at the baseline. "Possible" is not support.

## 1. Coverage

| Area | Baseline status | Evidence | Gap / adapter needed |
| --- | --- | --- | --- |
| Windows endpoints | Partial: 8 Windows-specific diagnostics, spooler repair, service install, desktop notifications; native Windows 11 execution reported environment-gated | `windows-diagnostics.ts`, `9e-phase2/M9E_PHASE2_VALIDATION_REPORT.md` [DOC] | Real-device acceptance; parsers for most outputs |
| Linux endpoints | Implemented and lab-verified (storage, cleanup, diagnostics) | Lab reports [DOC]; tests [TEST] | Distribution variance (systemd/journald assumptions) |
| macOS endpoints | Adapters declared for most diagnostics; no storage incident path; no lab evidence | `command-registry.ts` | Parsers, seals, MDM/TCC permissions, real-device tests |
| Active Directory | Mock read adapter; writes disabled by design | `connectors/src/index.ts` (`MockActiveDirectoryAdapter`) | Read-only LDAPS adapter with service account, group→role/SBU mapping |
| LDAP/LDAPS | Documented direction (ADR-006); SOCC lab directory probes; no AIIT production LDAPS client found in `apps/api` | grep of `apps/api/src` | Adapter contract below |
| OIDC | Implemented with strict issuer/URL checks, public client (secret denied in test), session TTL bounds, environment proxies denied | `enterprise-auth.ts:88-190` [TEST] | — |
| Microsoft Entra ID | Not specifically implemented or tested; generic OIDC may work | — | Entra test tenant; group-claim overage handling; tenant-restriction checks |
| Corporate DNS | Diagnostics exist; destinations from an approved list (`APPROVED_DIAGNOSTIC_DESTINATIONS`) but the terminal plan uses loopback (F-06) | | Tenant-configured approved names |
| Enterprise email | Notifications via disabled/mock transport in production profile; mailbox provisioning disabled | ADR-004 | Out of AI scope |
| Corporate proxies | Agent has no proxy configuration; OIDC rejects env proxies by design | `device-agent.ts`, `enterprise-auth.ts:185` | Explicit, allowlisted proxy setting for the agent (never inherited env) |
| VPN environments | No VPN-aware logic; SOCC has a VPN lab endpoint | `socc-system-health.ts` | Detect tunnel adapters; treat VPN-off as context, not fault |
| Endpoint firewalls | Agent is outbound-only polling (no inbound port) — compatible | `device-agent.ts` poll loop | — |
| Enterprise certificates / TLS inspection | Windows/production paths require HTTPS; custom CA handling not documented for the agent | `agent-cli.ts:30` | Documented `NODE_EXTRA_CA_CERTS`-style pinned bundle, never disabling verification |
| Managed device policies (GPO, Intune, Jamf) | None | — | Deploy agent via MDM; read-only compliance signals as future tools |
| Restricted networks | Works if the API endpoint is reachable; telemetry buffering is new | doc 08 | — |
| Offline / intermittent devices | Agent retries polling; no telemetry buffer yet | | Doc 08 §7 |
| Non-admin endpoints | Diagnostics run as standard user/service; elevation only for flagged repairs | registry `requiresElevation` | Keep; mark unavailable signals |

## 2. Adapter contracts (*PROPOSED*)

```ts
interface DirectoryReadAdapter { // LDAPS or Graph; read-only
  health(): Promise<'OK' | 'DEGRADED' | 'UNAVAILABLE'>;
  userBySubject(oidcSubject: string): Promise<{ upn: string; enabled: boolean; locked: boolean | null; groups: string[] } | null>;
  // never: passwords, password hashes, reset, unlock, group writes
}
interface ProxyConfig { url: string; allowedHosts: string[]; caBundlePath?: string } // explicit, never from env
interface ManagedDevicePolicySignals { // read-only, optional per platform
  complianceState(): Promise<'COMPLIANT' | 'NON_COMPLIANT' | 'UNKNOWN'>;
}
```

## 3. Home-testing plan (owner-run; not executed in this assignment)

Prerequisite: a home network the owner controls, isolated from any office network, with written owner authorization per session.

1. One Linux, one Windows 11, one macOS device the owner owns; enroll with fresh tokens into a lab AIIT instance.
2. Baseline 24 h telemetry → overhead measurements (doc 08 §6).
3. Induce faults locally on owner devices only: fill a test volume, stop an approved service, set a wrong DNS server on the device, unplug the cable, skew the clock.
4. Run EV-DIA real-device subset; record per-tier results.
5. No scanning, no discovery, no contact with devices not enrolled.

## 4. Corporate pilot acceptance plan (separate, later approval)

Shadow mode only for the first phase: AIIT diagnoses and proposes but IT acts through existing tools; compare AIIT's states with technicians' conclusions on ≥ 200 tickets; privacy notice delivered; DPIA-style review by the customer; rollback = disable gateway and monitoring flags. Execution autonomy unchanged unless a later ADR approves.
