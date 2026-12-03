# 16 — Privacy and Enterprise Data Governance

No compliance status is claimed. Bangladesh's data-protection framework, GDPR (for EU employees or customers) and sector rules may apply depending on the customer; the customer's counsel decides applicability. This design gives the controls those regimes typically expect: purpose limitation, minimization, retention, access control, transparency and erasure.

## 1. Data inventory and classes

| Class | Examples in AIIT | May leave the organization to a model provider? |
| --- | --- | --- |
| **D0 Public/static** | Catalog codes, symptom enums, generic instructions | Yes |
| **D1 Minimized technical** | Normalized predicates (`DNS_FAIL`), OS family, aliases, numeric bands | Yes, if tenant cloud-AI policy = `ALLOW_D1` |
| **D2 Device technical detail** | Hostnames, IPs, service names, adapter names, app names, raw tool output | No by default; `ALLOW_D2` only with owner approval and paid/enterprise terms |
| **D3 Personal / free text** | Employee names, emails, ticket text, chat, phone numbers, location | No by default. Redacted free text allowed only with `ALLOW_D3_REDACTED` and documented approval |
| **D4 Secrets and auth material** | Passwords, OTPs, tokens, keys, session cookies, enrollment tokens | **Never**, and blocked from storage where detectable |

Other stored data: audit records (D2/D3, internal only), knowledge documents (classified per document), model requests/responses (stored as digests + validated structure by default).

## 2. Tenant cloud-AI policy (*PROPOSED* per SBU)

`DISABLED` (default; deterministic only) → `LOCAL_ONLY` (self-hosted model) → `ALLOW_D1` → `ALLOW_D3_REDACTED`. The gateway enforces `task.dataClassCeiling ≤ tenantPolicy` before building any prompt and records the class sent in each `InferenceRecord`. The free tier of any provider is limited to synthetic data, because Google states free-tier content is used to improve its products ([S5]).

## 3. Redaction before any external call

Extend `redactSensitiveData` (today: password-like pairs, cards, bearer tokens — F-14) into a layered redactor:

1. Block-list (reject, do not send): private keys, JWT-shaped strings, AWS/Google-style keys, OTP-looking codes adjacent to "code/OTP".
2. Replace with typed placeholders: emails `[EMAIL]`, phone numbers `[PHONE]`, IPv4/IPv6 `[IP]`, FQDNs/hostnames `[HOST]`, UNC/paths `[PATH]`, Windows `DOMAIN\user` and UPNs `[USER]`, known employee and device names from the directory/asset tables `[PERSON]`/`[DEVICE]`, ticket numbers.
3. Length caps per field; strip control and zero-width characters.
4. Unit tests with English, Bangla and Romanized Bangla samples; measure residual leakage on a labelled set (EV-SEC-07).

Redaction reduces risk; it is not anonymization. That is why the default ceiling is D1.

## 4. Retention (defaults; owner-configurable)

| Data | Retention |
| --- | --- |
| Conversation turns | 30 days |
| Diagnostic sessions and observations | ticket life + 180 days |
| Verified resolution records | 2 years |
| Telemetry summaries | 30 days; daily aggregates 13 months |
| Inference records (digests + structure) | 180 days; usage/cost aggregates 3 years |
| Raw prompt/response debug capture | off; max 7 days when enabled |
| `AIActionLog.redactedPrompt` | align with conversation turns (30 days) |
| Audit log | per organization policy (not shortened by this design) |

Deletion runs as an idempotent scheduled job with audit entries; erasure requests pseudonymize requester fields in sessions and delete conversation text.

## 5. Access control

Employees see their own sessions in plain language. IT sees sessions in their SBU with evidence. CTO sees aggregates by default; drill-down into an individual's sessions requires a reason and is audit-logged. **No per-employee productivity or behaviour metrics** are computed.

## 6. Transparency

An employee-facing notice lists monitored signals (doc 08 §3), what is never collected (§5 there), where AI is used, and whether any data leaves the organization. The notice text is owner-approved before monitoring expands beyond storage.
