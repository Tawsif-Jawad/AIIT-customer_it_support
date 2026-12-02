# Corporate IT workflow acceptance

Five cases passed via the normal employee ticket API, same-business-unit IT view, policy-selected diagnostic, signed claim and sealed evidence ingestion. The agent evidence in these cases uses Windows-shaped fixtures. Employee Ask AIIT gives an understandable explanation and suggested action while withholding registry IDs. Employee execution and arbitrary repair selection were denied. The portal ticket detail now gives IT the **Device diagnostics** action for server-selected read-only follow-ups on the employee's assigned, connected device. Identical requests reuse an existing job in the configured cooldown.

| Workflow | Validated behavior and remaining proof |
| --- | --- |
| Cannot sign in | AIIT session/provider errors use the authentication flow. Windows sign-in and corporate account symptoms prompt clarification. IT can request approved DNS evidence for provider connectivity. Lockout, password expiry, MFA and conditional access remain hypotheses until the identity administrator verifies authoritative evidence. Route urgent access loss to IT through an authenticated support path available to the employee. Account mutations are excluded. |
| DNS and connectivity | Advisor correlates adapter, endpoint reachability, approved DNS/destination and configuration evidence when present. A reachable endpoint and failed DNS support a DNS diagnosis. Disconnected adapters or reachability degradation point to wider connectivity and missing evidence is identified. IT can collect a permitted follow-up. Corporate DNS and VPN need host validation. |
| Slow computer | Advisor correlates resource snapshot, uptime, service and app-event evidence as available. A single high sample prompts more measurement. IT can request a second CPU sample after 60 seconds to distinguish a transient spike from sustained pressure. Authenticated Windows case uses fixture readings. |
| App crashes | IT can request bounded summarized application error events. Repeated events support escalation, especially with corroborating resource/service evidence. Unspecified service symptoms ask for context. No arbitrary process termination or unrestricted log ingestion. |
| Printer and service | Printer-specific cases can request Spooler status. A stopped service is separated from a claimed repair. IT intervention and approvals remain required for supported repair actions. |

Original native low-storage monitoring and durable incident/deduplication were preserved. Follow-up jobs use a one-minute CPU cooldown and a 15-minute cooldown for the other ticket plans. There is no new high-volume proactive incident stream. Fleet-level CPU/memory, endpoint-loss, DNS, service and app alerting still require production tuning of cadence, observation windows, thresholds and recovery hysteresis. Routine checks remain deterministic and bounded.

## Approved repair inventory review

| Candidate | Control, expected effect and verification |
| --- | --- |
| Temporary storage exhaustion | Linux bounded cleanup 1.3.0 uses the standard agent within the approved filesystem scope, with effective HIGH incident policy requiring independent CTO approval and owner-authorized dispatch. Frees only reviewed cache files. Stop on stale or mismatched evidence, then verify separately with signed filesystem data. Native destructive acceptance pending. |
| DNS resolver cache flush | Registered MEDIUM Windows/Linux/macOS standard-agent repair with IT approval. Requires supported local resolver and evidence of a local cache problem. Clears cache and checks approved resolution. Escalate on failure or unsupported resolver. |
| Approved service recovery | Registered MEDIUM Windows/Linux/macOS scoped helper, IT approval and explicitly allowlisted noncritical service. Verify active status and application behavior independently. Stop on helper, capability or service mismatch. |
| Print Spooler | Registered MEDIUM Windows scoped helper and IT approval. Precheck Spooler, restart once under policy, verify running state and actual queue responsiveness during pilot. Escalate if service fails or jobs remain blocked. |
| Network configuration | Registered MEDIUM, IT approval, supported resolver and scoped helper. Platform adapters differ and can disrupt access. Require an alternate operator contact and compare independent adapter, DNS and reachability evidence. Escalate on disconnection. |
| App-supported cache or interactive restart | Future specification. Identify vendor-supported interfaces/OS, validate exact app and user consent, preserve open work, then verify app health. Restrict to application-provided mechanisms with safe failure and human review. |
| Corporate VPN | Future specification. Requires approved vendor client/API, managed profile and an alternate operator contact. Treat disruption as requiring change authorization. Verify approved enterprise resource access and route/DNS behavior independently. |

No new repair capability was activated. The presence of a registry entry establishes an implementation contract. Native platform proof remains separate.

## Enterprise interfaces

OIDC with discovery, session and fail-closed behavior ran through the application against an isolated identity provider. Real Entra tenant policy and AD account state remain external gates. AD/mailbox workflows have synthetic contract and workflow coverage. Exchange/mail delivery on tenant infrastructure remains unverified. VPN, enterprise DNS, SMB, printer infrastructure and endpoint-management integrations require authorized infrastructure. Current endpoint probes, printer fixtures and enrollment provide independent starting points without external connections.

[Workflow cases](../../../tests/corporate-workflow.test.ts) · [Prior capability coverage](../9e-phase4/CORPORATE_IT_PROBLEM_COVERAGE_MATRIX.md)
