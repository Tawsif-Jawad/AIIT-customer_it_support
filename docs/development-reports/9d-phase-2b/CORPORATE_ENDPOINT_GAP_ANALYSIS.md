# Corporate endpoint gap analysis

| Platform or dependency | Reusable now | Qualification or integration needed |
|---|---|---|
| Windows 10 and 11 | Enrollment and job contracts, Windows command registry entries, DNS and print-spooler repair entries | Owner-approved OS support matrix, signed service installer, ACL and service identities, Windows-native evidence parsing, event logs, domain and managed-device validation |
| macOS | Command registry entries and shared agent | Signed packaging and launchd, managed installation and permissions, native host validation |
| Linux | Native signed diagnostic demonstrated on Alpine, scoped manifest-bound cleanup pilot | Distro and service-manager matrix, private agent storage, lifecycle and actual corporate policy validation |
| Active Directory | Ticket identity model and mock AD interface | Domain lookup and delegated administration through customer-approved endpoints. Audit account states and domain DNS without granting broad privileges. |
| Microsoft Entra ID | App OIDC and role/session foundation | Tenant onboarding, group and device trust mapping, conditional access criteria and real tenant validation |
| VPN | Endpoint IP, route, adapter, DNS and reachability commands | Vendor-specific tunnel health, split DNS, pre-login behavior, IT-owned endpoints and off-network tests |
| DNS and DHCP | OS read-only configuration, DNS and gateway diagnostics, registered DNS cache flush | Enterprise DNS/DHCP telemetry, authorized resolver and renewal workflows, client/server cause differentiation |
| Enterprise email | Ticket and inbound mail records, directory/mail diagnostic templates | Real mail transport, authenticated routing, service visibility and least-privilege provider integration |
| Proxies and firewalls | Signed agent claim and allowlisted destination checks | Authenticated proxy support, certificate lifecycle, firewall rules, offline retry and transport verification |
| Shared network drives | Network, DNS and identity signals | SMB/share-specific access diagnostics, mapped path and ACL evidence, IT-owned remediation |
| Printers | Windows print spooler recovery registry entry | Native printer/queue/driver diagnostics and permission boundaries, real print verification |
| Endpoint security | Signed commands, allowlist, output controls and emergency stop | Installer and service allowlisting, compatibility testing with organization-managed security products |
| Remote workstations | Outbound agent workflow and relay reconnect behavior | Internet-facing transport, proxy/roaming/offline tests and revocation coverage on actual endpoints |

## Employee problems

“Available diagnostics” describes registry or workflow capability. The signed Linux disk result is the native case demonstrated in Phase 2B. Existing repair entries require the corresponding policy and authorization.

| Problem | Available diagnosis | Repair, employee guidance or IT handoff |
|---|---|---|
| Cannot sign in | Identity enrollment and directory probes offer signals where configured. Real tenant diagnosis is unvalidated. | Employee follows verified sign-in recovery guidance. IT reviews policy and device trust. |
| Internet connectivity | IP, adapter, gateway, route and destination probes | Employee can verify connection. IT owns network faults and authorized platform recovery. |
| DNS resolution | Registered DNS query and IP configuration probes | Registered DNS cache flush can address local cache issues under policy. IT handles upstream DNS. |
| VPN connection | Route, adapter and DNS evidence | Employee verifies connection state. IT handles vendor or policy failures. VPN-specific automation is missing. |
| Insufficient disk space | Native signed Linux evidence showed the exact saturated mount | IT investigated this incident. Approved Linux cache pilot exists with separate authorization. |
| Application crashes | Generic host and process evidence | Employee can retry and provide crash details. App-specific crash collection and automated repair are missing. |
| Slow computers | CPU, memory, process and uptime probes | IT correlates resource data. Performance root-cause automation remains unvalidated. |
| Email connectivity | Network and directory/mail templates | Employee can retry. IT needs real provider evidence for service or account issues. |
| Printer connectivity | Generic reachability and service status | Employee checks the selected printer and pending job. Windows spooler recovery entry requires policy and native qualification. |
| Shared-drive access | Generic network, DNS and identity signals | Employee confirms the intended share. IT diagnoses share ACLs and SMB authentication. |
| Account lockout | Real directory evidence requires enterprise integration | Employee uses the approved help or self-service path. IT verifies account state and handles delegated changes. |
| Expired password | Real expiry evidence requires enterprise integration | Employee follows approved provider flow. IT addresses exceptions under delegated policy. |

Production blockers are independently proven device onboarding and transport, enterprise identity and infrastructure adapters, OS-specific evidence interpretation, and meaningful verification on real employee endpoints. Preserve enterprise authentication, administrator authorization and endpoint security controls across all integrations.
