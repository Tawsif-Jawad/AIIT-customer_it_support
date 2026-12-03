# Final project completion matrix

The [Phase 5 capability-by-capability matrix](../9e-phase5/FINAL_PROJECT_COMPLETION_MATRIX.md) remains the implementation inventory. This update records current evidence, owners and measurable closure criteria for outstanding work.

| Capability / current state | Remaining evidence or dependency | Owner and closure criterion |
| --- | --- | --- |
| Portal, support, routing, SLA, assets, reports and authorization validated in isolated application | Organizational provisioning, real users and stakeholder UAT | Product owner + IT. Named employee, IT and CTO complete core journeys with scoped access and sign off. |
| Corporate diagnostics validated using five sealed fixtures | Approved Windows host and authoritative identity evidence | Endpoint owner + identity admin. Native sign-in triage, connectivity, CPU, app crash and printer outputs match actual observations with no overclaim or unauthorized change. |
| Linux low-storage monitoring and persistence native-validated | Additional fleet signals, Windows/macOS acceptance, policy cadence, scale and privacy | Endpoint engineering + IT governance. Observe alerting, cooldowns, deduplication and recovery on approved hosts within capacity and privacy budgets. |
| Linux cleanup and post-check implemented; native dispatch pending | Legitimate file age, fresh scope/manifest, independent same-unit CTO and explicit owner authorization | Owner + CTO + endpoint operator. One exact dispatch, signed recovery, write probe, sentinel, one recovery notice and complete database/audit reconciliation. |
| Broader allowlisted repairs have registry and fixture coverage | Approved platform capabilities and enterprise service targets | IT change authority + endpoint engineering. Accepted per-runbook native test, disruption handling and independent verification. |
| Windows pilot ZIP verified; Windows runtime pending | Authorized Windows 11 host, trusted ingress and assigned user | Endpoint owner. Complete installation through revocation/uninstall checklist. Production signing and SCM qualification tracked separately. |
| AI advisory guarded and injected-provider validated | Current free-tier evidence plus independent authorization | Secret custodian + owner. Two bounded application calls through separate scopes at zero cost, or keep live provider disabled. |
| PostgreSQL migrations, worker and measured recovery exercised on disposable PostgreSQL | Supported production runtime, managed database, backups and recovery objectives | Platform engineering + DBA. Production non-fixture readiness, compatible migrations, failover, security and timed backup/restore accepted. |
| Identity and connector contracts validated in isolated fixtures | Explicitly approved Entra/AD, Exchange, DNS, VPN, SMB, print and MDM owners | Enterprise IT. Validate individual contracts and deny unapproved destinations. Keep each unavailable connector disabled. |
| Local security regression covered; external review open | Current image/dependency scans and stakeholder sign-off | Security owner. Resolve or explicitly adjudicate findings and approve threat model, operations and privacy. |
| SOCC supports independent fixture workflows | Keep test infrastructure operational and isolated | QA/operator. Repeat selected validation independently while AIIT functions with SOCC absent. |

**Demonstration** has isolated browser and recorded-native rehearsal evidence. A fresh native segment and the timed stakeholder walkthrough remain open. **Functional corporate pilot** awaits the owner, host, endpoint/identity gates and monitored rollout. **Corporate production** awaits the supported runtime, authorized enterprise integrations, operational/security qualification and stakeholder sign-off.

[Master roadmap](../../ROADMAP.md) · [Owner checklist](CORPORATE_PILOT_ACCEPTANCE_CHECKLIST.md)

[Runtime qualification](PRODUCTION_RUNTIME_QUALIFICATION.md) · [Rehearsal report](FINAL_DEMONSTRATION_REHEARSAL_REPORT.md) · [Recovery evidence](POSTGRESQL_DURABILITY_AND_RECOVERY_EVIDENCE.md)

## Restricted production profile, 3 December 2026

| Workstream | Current evidence | Gate to wider use |
| --- | --- | --- |
| Runtime, TLS and recovery | `single-host-v1` starts in production mode with strict TLS, SCRAM fixture credentials, protected audit and migration records, mandatory verified OIDC and an authenticated HTTPS edge. Separate restore and restart passed. | Qualify operator-managed identity, ingress and database, complete rotation and capacity drills and obtain independent security approval. |
| Standalone workflow | Three OIDC roles, support, SLA, endpoint enrollment, signed diagnostics, proactive fixture incidence, portal/desktop alerts and management reads exercised independently of SOCC. | Stakeholder sign-off and approved endpoint rollout scope. |
| Repair | Fresh signed read-only Linux checkpoint readback passed. Repair dispatch is disabled in the restricted production profile. | Later native repair gate still requires fresh eligible manifest and recovery feasibility, applicable allowlist, independent same-unit CTO approval, owner authorization and independent verification. |
| Mail and AI | Portal and endpoint alerts qualified. External SMTP and live Gemini remain disabled in the restricted profile. | Separately authorize SMTP integration and bounded Gemini application acceptance if required. |
| Windows | Preserved and verified unsigned pilot archive. | Run the approved Windows 11 native checklist. |

[Production qualification](PRODUCTION_PROFILE_QUALIFICATION.md) · [Final rehearsal](FINAL_DEMONSTRATION_REHEARSAL_REPORT.md)
