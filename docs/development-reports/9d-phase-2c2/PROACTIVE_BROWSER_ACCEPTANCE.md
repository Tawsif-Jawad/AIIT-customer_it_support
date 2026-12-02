# Proactive browser acceptance

Headless Chromium exercised the actual isolated portal and its OIDC sign-in against the same native incident. Browser requests were confined to loopback. The test reported zero page errors.

| Role | Verified interactions | Remaining |
|---|---|---|
| Employee | Opened the storage notification and its Device health details, saw the diagnosis, continued into Ask AIIT, and selected Request IT assistance to prepare a relevant draft. Raw command names were hidden. | The script left the draft unsubmitted. The incident had already been routed to IT automatically. |
| Same-unit IT | Opened the routed notification, viewed native utilization and the approved runbook restriction, clicked Acknowledge review, and confirmed the durable acknowledgement and unit count. | Ticket SLA, transfer and remediation verification remain separate workflows. |
| Management isolation | The authorized IT unit view showed one open incident, matching PostgreSQL. The fixture CTO from another unit could not see the notice or unit queue. | A same-unit CTO was not present in the browser fixture. |

Only durable portal notifications were demonstrated. Browser push would require a separately authorized service worker, user permission and subscription lifecycle. Native desktop delivery needs a user-session component separate from the privileged service, OS-specific notification APIs, signed event handoff, consent and deduplication. The headless Linux guest had no graphical session, so native desktop delivery was deferred.

[Browser runner](evidence/run-browser.mjs) · [Browser result](evidence/browser.json)
