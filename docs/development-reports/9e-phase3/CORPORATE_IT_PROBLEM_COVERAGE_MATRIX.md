# Corporate IT diagnostic coverage

| Problem | Observable evidence and safe first step | Blocker or verification boundary |
|---|---|---|
| Cannot sign in | Signed-out and Ask AIIT guidance distinguishes portal, corporate app and Windows logon. Ask for exact error without secrets. Windows DNS and TCP probes can rule in observed connectivity failure. | Lockout, expiry, MFA and conditional access require authoritative identity/provider evidence. Verify an authorized sign-in after approved resolution. |
| Internet failure | Windows adapter and approved-target TCP/ICMP probes. Report test-target failure only. | Verify the employee’s actual network path with approved destinations. |
| DNS failure | Sealed Windows resolver record can confirm failure for an approved test name. | Verify the intended name and compare with an authorized resolver. Existing repair requires policy review. |
| Slow computer | Sealed CPU/memory sample. Ask IT to repeat before judging sustained pressure. | Correlate with the employee’s affected operation. No automated restart. |
| Application crash | New count-only Windows Application Error indicator. One-hour window and maximum 100 events, with no event messages or paths. | Verify whether the app is affected and the user can reproduce safely. Native output still requires qualification. |
| VPN failure | Adapter and reachability are clues. | Vendor tunnel state and authorized corporate target required. |
| Windows service failure | Sealed allowlisted SCM state. A stopped service is a finding. | Service restart explicitly authorized where approved. Verify real service health. |
| Printer failure | Allowlisted Spooler state and approved connectivity. Check selected printer with IT. | Queue, driver and test page remain independent verification. |
| Email failure | Network evidence only for standalone diagnosis. | Tenant mail health and user-scope connector required. Verify authorized mailbox function. |
| Shared-drive failure | Adapter/DNS/target evidence. Ask IT to confirm intended share. | SMB and identity/ACL read-only integration required. Verify access as the authorized employee. |

Production AD/Entra account-state, Exchange service health, VPN, SMB, printer and endpoint-management connectors remain unverified or missing. Existing OIDC login is app authentication. Synthetic directory and mail integrations do not establish enterprise connector readiness. No corporate infrastructure was queried.
