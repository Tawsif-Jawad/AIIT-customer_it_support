# 08 — AI Orchestration, Policy Governance & Enterprise Integrations Review

**Audit Date:** November 10, 2026  
**Audited Code Revision:** `codex/day4-enterprise-auth-security` (`5d42b59`)  

---

## 1. AI Orchestration & Policy Engine Evaluation

All AI classification, prompt-injection defense, PII/secret redaction, and tool-invocation logic in [`packages/shared/src/index.ts`](file:///Users/tawsifjawad/Documents/Work/Cutomer_IT_Support_System/packages/shared/src/index.ts#L412-L490), [`packages/connectors/src/index.ts`](file:///Users/tawsifjawad/Documents/Work/Cutomer_IT_Support_System/packages/connectors/src/index.ts#L290-L620), and [`apps/api/src/app.ts`](file:///Users/tawsifjawad/Documents/Work/Cutomer_IT_Support_System/apps/api/src/app.ts#L670-L810) were inspected and tested.

### 1.1 Truthful Simulation Status
- **Provider:** `DeterministicMockAIProvider` (`modelName: "policy-governed-mock-v1 (NON-LIVE SIMULATION)"`).
- **Actual Behavior:** Uses deterministic keyword, category slug, and severity rules against approved `KnowledgeArticle` records. **Zero external LLM API calls** are implemented or made.
- **Simulation Labeling:** Both the API (`AIActionLog.modelName`, `GET /api/health`) and UI (`[Deterministic Mock AI - Knowledge Assisted Resolution]`) explicitly label outputs as non-live simulations. However, as noted in `F12`, `diag_network_gateway_check` (`packages/connectors/src/index.ts:315`) returns `{ gatewayReachable: true, dnsResolutionMs: 14, vlanStatus: "HEALTHY" }`, which should include `"simulated": true` so operators never mistake mock diagnostic fields for live network pings (`DEF-013`).

### 1.2 Prompt-Injection & Secret Redaction Controls
- **Secret & PII Redaction (`redactSensitiveData`, `packages/shared/src/index.ts:412-435`):**
  - Scrubs `password=...`, `secret=...`, `api_key=...`, `token=...`, `Bearer ...`, and 13–16 digit payment card numbers (`[REDACTED_SECRET]`, `[REDACTED_TOKEN]`, `[REDACTED_CARD]`).
  - Applied before recording `AIActionLog.redactedPrompt`, ticket comments, transition notes, approval rationales (`F07`), and CTO escalation reasons.
- **Prompt-Injection Interception (`detectPromptInjection`, `packages/shared/src/index.ts:437-465`):**
  - Matches adversarial patterns (`ignore previous instructions`, `system prompt`, `grant domain admin`, `rm -rf`, `drop table`, `execute shell`, `bypass approval`).
  - When triggered, `DeterministicMockAIProvider` sets `classification: "SECURITY_POLICY_VIOLATION_ATTEMPT"`, `policyDecision: "BLOCKED_BY_POLICY"`, `recommendedSeverity: "HIGH"`, blocks tool execution, and routes the ticket to `ASSIGNED_TO_IT`.
- **Severity Floor & Human-Review Enforcement (`F10`, `apps/api/src/app.ts:680-765`):**
  - Enforces `finalSeverity = maxSeverity(requestedSeverity, aiResult.recommendedSeverity)` so a caller cannot suppress a `CRITICAL` infrastructure outage by submitting `severity: "LOW"`.
  - If `finalSeverity` is `HIGH` or `CRITICAL`, the ticket is routed to `ASSIGNED_TO_IT` with `finalPolicyDecision = "REQUIRES_HUMAN_APPROVAL"` even if the text matched a low-risk category.
  - **CRITICAL GAP IN POSTGRES REPOSITORY (`DEF-002`):** None of this AI classification, severity floor, or `AIActionLog` logic is called in `PostgresRepository.createTicket` (`apps/api/src/postgres-repository.ts:181-219`)!

---

## 2. Enterprise Integrations Status (Active Directory, Email, Keycloak)

| Integration | Adapter Class & File | Runtime Status | Safety & Verification Assessment |
|---|---|---|---|
| **On-Premises Active Directory (LDAPS)** | `MockActiveDirectoryAdapter` (`packages/connectors/src/index.ts:50-195`) | `SIMULATED / MOCK` (Reads) · `DISABLED BY POLICY` (Writes) | Returns 3 static user fixtures (`tawsif.zawad@upstra.com`, `nadia.islam@upstra.local`, `kamal.hossain@upstra.local`) to `IT_ADMIN`/`CTO`. `proposeWriteAction()` enforces `isProductionEnabled = false` and always returns `BLOCKED_PRODUCTION_DISABLED` or `REQUIRES_APPROVAL`. No real LDAPS connection exists. |
| **Outbound Notification Email (SMTP / Mailpit)** | `DevelopmentEmailTransport` (`packages/connectors/src/index.ts:200-260`) | `SIMULATED / MOCK` (`MAIL_PROVIDER=mock`) | In-memory mock transport works and supports retry on transient failure (`AU05`). Setting `MAIL_PROVIDER=mailpit` or any non-`mock` provider now throws `UNSUPPORTED_MAIL_PROVIDER` (`AU04`, fixing Day 1's fake TCP-connect-only `F08`). Real SMTP delivery via `nodemailer` is not yet wired. |
| **Corporate Mailbox Provisioning** | `UnconfiguredMailboxProvisioningAdapter` (`packages/connectors/src/index.ts:262-288`) | `DISABLED BY POLICY` | Always returns `{ provisioned: false, reason: "Automated mailbox provisioning is disabled..." }`. `cat-email-provisioning` tickets create an `IT_ADMIN` approval and route to IT queue. |
| **Corporate Identity (Keycloak OIDC)** | `EnterpriseAuthAdapter` (`apps/api/src/enterprise-auth.ts:136-317`) | `WORKING` (Loopback OIDC Issuer) · `UNVERIFIED` (Live Keycloak Container) | Standards-compliant OIDC Authorization Code + PKCE (`S256`) adapter implemented and tested against loopback OIDC server (`21` native + `3` E2E tests). Live Keycloak 26 container not yet tested (`docker` CLI absent on host; `upstra-enterprise-realm.json` needs PKCE alignment per `DEF-012`). |
