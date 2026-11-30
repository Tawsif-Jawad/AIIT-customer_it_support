# 01 — Existing System Audit (AIIT & SOCC)

**Date:** 29 November 2026  
**Audited Repositories:**
- [Cutomer_IT_Support_System](file:///Users/tawsifjawad/Documents/Work/Cutomer_IT_Support_System) (AIIT Support Platform)
- [synthetic-office-control-center](file:///Users/tawsifjawad/Documents/Work/synthetic-office-control-center) (SOCC Control Center & Live Lab)

---

## 1. Milestone 8 Baseline & Preservation Status

Prior to SOCC 3.0 implementation, Milestone 8 (`milestone-8`, `milestone-8b`, `milestone-8c`) passed its 60-minute continuous synthetic office local acceptance rehearsal (`09:25:58–10:26:05` Asia/Dhaka on 29 November 2026). All Milestone 8 acceptance artifacts, source manifests, and tarballs (`aiit-socc-milestone-8c-tested.tar.gz` and `docs/socc-2.0/milestone-8*`) were preserved untouched, and a pre-SOCC-3.0 working-tree snapshot was archived at `synthetic-office-control-center/data/backups/` before reconciling the verified Milestone 8C baseline into both primary repositories.

## 2. Inventory of Pre-Existing Components

| Component | Repository / Path | Pre-SOCC 3.0 State | Reuse Decision in SOCC 3.0 |
| --- | --- | --- | --- |
| **AIIT Portal & REST API** | `apps/web`, `apps/api` | Native Node HTTP/HTTPS, OIDC Code+PKCE + dev OIDC, RBAC, SBU scoping, CSRF protection, serializable Prisma PostgreSQL runtime | **Reused intact**; extended `socc-enterprise.ts` and `socc-recovery.ts` for per-employee mail runbooks (`live-emp-imap`, `live-emp-smtp`) and `FIC-001` (`employee-001`). |
| **AIIT Notification & Automation Workers** | `apps/worker` | Lease-fenced PostgreSQL outbox worker with owner-approved uncertain-SMTP policy + automation runbook worker | **Reused intact**; native mail witness extended to cover `employee1@example.test` (`employee-001@office.test`). |
| **AIIT AI Orchestrator** | `packages/connectors` | `DeterministicMockAIOrchestrator` + read-only local fixture evidence boundary (`socc-reasoning.ts`); live Gemini blocked | **Preserved unchanged**; zero external Gemini requests enabled. |
| **AIIT Secure Terminal Engine** | `apps/worker/src/device-agent.ts`, `packages/shared/src/command-registry.ts` | Paused on `feature/secure-terminal-integration` (`shell: false`, HMAC-SHA256 envelopes, outbound-only polling) | **Preserved without resuming paused terminal scope**; existing `terminal.spec.ts` verified intact. |
| **SOCC 1.0 Logical Simulator** | `server.mjs`, `office.mjs`, `scenarios.mjs`, `lab.mjs` | 28 logical fault scenarios, 60-employee default synthetic office, loopback DNS/SMTP probe fixtures, operator/integration token split | **Preserved 100%** alongside the new Real Virtual Office (`#v3-office`) workspace. |
| **SOCC 2.0 Native Live Lab** | `live-lab/boot.swift`, `guest.py`, `runner.mjs`, `mail.py`, `directory.py` | Single Apple `Virtualization.framework` Alpine Linux 3.23.8 (`aarch64`) guest with persistent 768 MiB `ext4` volume, `socc-gw` namespace router, `dnsmasq`, Samba 4.22.10 AD DC + SMB, TLS SMTPS/IMAPS (`1465`/`1993`), WireGuard, and 6 namespace endpoints (`employee-003`..`008`) | **Extended into Dual-VM Hybrid Architecture**: added `VZFileHandleNetworkDeviceAttachment` L2 Ethernet link to a dedicated second Linux VM (`employee-001-vm` / `workstation-001`), DHCP server, multi-host DNS records, per-device mail/network/firewall/endpoint faults, and durable V3 lifecycle engine. |
| **SOCC–AIIT Bridge** | `bridge/bridge.mjs`, `bridge/aiit-session.mjs`, `bridge/clean-aiit.mjs` | Blinded observation polling, OIDC session management, IT-approved HMAC repair grants, independent verification | **Reused & extended** so employee-initiated V3 incidents wait for Employee 01's Ask AIIT submission rather than auto-creating tickets behind the user's back. |

## 3. Identified Gaps Addressed by SOCC 3.0

1. **No Dedicated Employee Virtual Machine**: Milestone 8 modeled employees `003–008` strictly as network namespaces inside a single VM, with no `employee-001` dedicated guest VM or interactive employee mail/web workstation console.
2. **Coarse Shared Mail Faults**: Milestone 8 only supported office-wide `smtp-down` and `imap-down` on `socc-mail`, lacking per-employee incoming IMAPS blocks (where server-side SMTP still stores incoming mail while the affected client cannot retrieve it), per-employee outgoing SMTPS blocks, disposable mail auth failures, and local mail client misconfigurations.
3. **Fault Lifecycle & Capability Metadata**: SOCC lacked a formal 15-attribute fault catalog and explicit `DRAFT → VALIDATED → INJECTING → ACTIVE → RECOVERING → RESOLVED` (`FAILED` / `EXPIRED` / `ROLLBACK_FAILED` / `UNSUPPORTED`) state machine with durable recovery journaling.
4. **Docker Blueprint & Scoped Adapter**: `infra/` had legacy Day 1–13 compose fragments rather than an isolated internal-network virtual office compose stack paired with a non-socket-exposed Docker status adapter.
