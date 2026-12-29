# Synthetic Outlook configuration guidance

The registry pins `synthetic.outlook.configuration.guidance` v1.0.0 to `outlook-configuration` (catalog ID `cat-outlook-config`) and the deterministic `diag_outlook_autodiscover_guide` selector. This is a LOW_DIAGNOSTIC, SYNTHETIC_ONLY runbook. The selector is a classification result. It cannot invoke Autodiscover or any mail service.

## Input and execution

The harness must inject the synthetic scope. A valid claim binds an active employee to their ticket, SBU and segment, the pinned registry entry and a LOW or MEDIUM severity. The category must permit AI and require no approval. The executor classifies a topic from stored, redacted ticket text. Text can select a reviewed topic but cannot supply settings, tools, endpoints or commands.

| Topic | Approved help |
| --- | --- |
| Setup | Compare the Outlook account profile with an approved IT setup sheet. |
| Mailbox connection | Check account status, compare account type and share a nonsecret error code with IT when needed. |
| Authentication | Use the usual sign-in screen. Repeated prompts or failed verification go to IT. |
| Server configuration | Compare the settings shown locally with the approved sheet. Keep certificate verification enabled and consult IT when the sheet is missing or trust is uncertain. |
| Unsupported | Issues like crashes, mailbox recovery or administrative changes go to IT. |

The executor requires the pinned synthetic article identity, category, approval flag and exact reviewed text. The worker records an `outlook-guidance` evidence envelope with source ID, slug, version, last update and the delivered instructions. The repository revalidates the source inside finalization. An altered or missing source produces KNOWLEDGE_UNAVAILABLE; an unsupported topic produces OUTLOOK_UNSUPPORTED. Both hand off to IT. Transient execution errors retry once with the existing 2 s observation timeout, 10 s lease, 1 s retry delay and 30 s deadline.

## Disposition

GUIDANCE_DELIVERED means that the worker committed the instructions and their source. It moves the ticket to RESOLVED_PENDING_CONFIRMATION with `resolvedAt` unset. The requester closes it through the existing feedback route, setting the resolution timestamp, or reopens it to request IT help. Both feedback events retain the run correlation. Evidence describes instructions only. The runbook does not inspect, configure or verify Outlook, authenticate to a mailbox, or perform service discovery.
