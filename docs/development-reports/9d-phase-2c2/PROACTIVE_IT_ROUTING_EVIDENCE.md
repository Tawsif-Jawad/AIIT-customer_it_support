# Proactive IT routing

The native incident was categorized as managed storage and assigned to the active same-unit IT administrator `FIC-121` in `office-sbu-0`. Its diagnosis and policy restriction were persisted with the incident. The employee and IT each received one portal notification. The system reused existing IAM roles, notification persistence, terminal jobs and audit. It did not create a support ticket automatically, so the existing ticket SLA and escalation clocks were not started.

Routing chooses an active IT administrator in the employee’s unit in stable order. If none exists, it applies the existing single-recipient CTO rule within that unit. A missing or ambiguous recipient leaves a visible unit-queue incident. Tests exercised both fallbacks. The restricted candidate needs human review and authorization under existing terminal policy. Acknowledging an incident changes its review timestamp and writes an audit row. Acknowledgement does not resolve the incident or authorize a repair.

The browser run verified that the routed administrator could review findings and acknowledge. Repeating the request left exactly one acknowledgement audit row. Another unit’s IT account could not view the incident or notice and received HTTP 404 for a direct job lookup and an acknowledgement request. The fixture’s CTO belongs to a different unit. Its browser was used to check isolation, while the same-unit management count was checked with the IT account.

Remaining work includes team capacity routing, ownership transfer, policy-configured response targets and linking a proactive incident to an employee-confirmed support ticket when needed.

[Routing and acknowledgement audit](evidence/audit-readback.json) · [Browser readback](evidence/browser.json)
