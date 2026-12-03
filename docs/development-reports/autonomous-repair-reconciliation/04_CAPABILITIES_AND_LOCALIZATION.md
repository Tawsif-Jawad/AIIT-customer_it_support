# Automation scope and notification language

| Category | Existing diagnosis/execution | Verification and reconciliation |
| --- | --- | --- |
| Office DNS | Blinded SOCC detection and fixed low-risk `restart-dns` action | Direct loopback DNS, durable receipt and automatic AIIT confirmation step |
| Internet connectivity | AIIT read-only synthetic diagnostics. SOCC separately has a gateway repair action | The AIIT fixture workflow can return diagnostic evidence or route to IT. SOCC gateway lacks the new request-bound receipt |
| Wi-Fi | SOCC detects connectivity symptoms and can apply its virtual Wi-Fi action | Virtual observation. No new receipt or reconciliation; unresolved requests use IT |
| Outlook | AIIT delivers approved configuration guidance | Employee confirmation, with no verified mailbox write from guidance |
| Email connectivity | SOCC has mail observation and protocol checks and selected fixture actions | No new SOCC-to-AIIT receipt handoff. Mail sending probe is loopback SMTP |
| Printer | Existing AIIT fixture printer and queue checks with established outcome handling. SOCC has virtual printer actions | Existing AIIT requester feedback flow. No new SOCC receipt contract |
| Account lockout | Existing fictional unlock requires exact scoped approval | Existing durable authorization, readback and reconciliation. SOCC privileged action remains outside automatic DNS repair |
| Mailbox problems | Existing synthetic mailbox provisioning is approval-bound. Help and IT routing cover other cases | Existing fixture readback and audit. No production mailbox changes and no new SOCC reconciliation |
| Other or unsupported problems | IT Support and eligible CTO escalation | Established human workflow |

English and Bangla templates cover DNS recovery and failure, lifecycle transitions including assignment, information requests, reopening and closure, approval decisions, CTO escalation and delayed-support notices at their existing recipients. Older technical guidance and human-written notes are kept in their authored language. Historical notifications are preserved. Native Bangla review is pending for all new templates. Existing employee notifications are not retroactively translated.
