# Corporate IT problem coverage

| Problem | Available or missing diagnosis | Guidance and potential approved action | Dependencies, authorization and verification |
|---|---|---|---|
| Cannot sign in | Windows OS/identity context. Real tenant status missing. | Confirm approved sign-in path and route to IT. | Entra/AD and approved read-only context. Verify user can sign in. |
| Account lockout | Real lockout status connector missing. | Use managed help or self-service. Delegated unlock may be reviewed. | Directory delegation and independent authorization. Verify account state. |
| Expired password | Enterprise expiry/identity context missing. | Use provider’s approved credential workflow. | Directory and authorized identity policy. Verify a successful sign-in. |
| Internet connectivity | Adapter and allowlisted reachability. | Check link and escalate managed network changes. | IT-owned target. Verify intended reachability. |
| DNS failure | Registry resolver and configuration diagnostics. | IT-approved cache flush may address a local failure. | OS-specific command and approval. Requery the approved name. |
| VPN failure | Generic adapter and route data. Vendor tunnel status missing. | Follow approved reconnect flow. | VPN vendor and corporate policy. Verify tunnel and authorized resource. |
| Slow computer | Registry CPU, memory and uptime. Sustained Windows sample pending. | Close or restart the affected app with user consent. | OS visibility. Compare resource evidence and user task. |
| Low disk | Windows fixed-volume probe and monitoring logic. | Route to IT. No Windows automated cleanup recommendation. | Managed device and safe scope. Verify capacity and employee retry. |
| Application crash | App-specific bounded event collection missing. | Use organization-approved restart guidance. | Redacted OS/app events and user retry. |
| Printer failure | Service status and generic network diagnostics. | Select intended printer. Existing Windows spooler repair requires qualification and approval. | Printer and OS policy. Verify a test print. |
| Email failure | Network basics. Live service/tenant diagnosis missing. | Approved client or provider guidance. | Authorized enterprise mail connector. Verify service and mailbox function. |
| Shared-drive failure | Network basics. SMB mapping and ACL evidence missing. | Confirm correct share with IT. | Domain and share access. Verify intended access as the employee. |
| Windows service failure | Allowlisted status probes. | Route an explicitly reviewed service restart. | Least-privilege service rights and approval. Independently verify health. |
