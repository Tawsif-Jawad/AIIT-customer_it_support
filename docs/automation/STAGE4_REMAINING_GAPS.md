# Stage 4 remaining gaps

- The in-memory fixture can independently prove a write only while the same fixture instance and journal survive. A lost or inaccessible authority cannot supply proof. There is no cross-process directory fixture or recovery from total harness loss.
- Manual reconciliation is an IT handling state with the existing ticket actions. There is no manual write retry or operator override. A new action would require an independent request and policy review.
- The approved policy is limited to the harness's same-SBU fixture grant. Enterprise role mappings, live directory writes, cross-SBU privileged grants, external write receipts and any broader revocation controls require separate design and authorization.
- The timeout test injects a stalled executor. No external directory transport latency or outage was tested.
- Day 13 remains PARTIAL at the Grype gate, Day 14 remains ON HOLD, and production remains NO-GO. Hosted CI was not measured.

## Stage 5 recommendation

Extend synthetic recovery verification before adding another write capability. Exercise harness lifecycle boundaries, auditable IT reconciliation and operator disposition without replaying a consumed authorization.
