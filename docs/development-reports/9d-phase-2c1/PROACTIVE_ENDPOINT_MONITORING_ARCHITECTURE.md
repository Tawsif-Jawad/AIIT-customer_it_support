# Proactive endpoint monitoring architecture

## Implemented Linux path

The headless agent receives a monitoring cadence through its existing authenticated heartbeat. When due, it measures the approved cache filesystem using the same read-only adapter as the signed diagnostic. It sends only observation time and free-space percentage. No path, filenames, inventory of personal data, or AI provider request is carried in routine telemetry. The service rejects malformed, stale, future-dated, out-of-rate, cross-assignment and stopped-device observations. Normal browser and machine authentication boundaries still apply.

The evaluator keeps one rolling snapshot per assigned device in the existing managed-device PostgreSQL record. It confirms pressure after two eligible low observations, resets streaks after gaps or unknown readings, and requires two observations above a higher threshold to mark recovery. It retains the current incident and protects against repeated open notices and quick reopen after a recovery. Opening an incident atomically persists a portal-only notification and audit event. It creates no ticket, email job, terminal job or approval. The employee can expand Device health in the notification and open the existing request form for IT assistance. Same-unit IT and CTO accounts can inspect the API. Missing heartbeat yields OFFLINE. Reconnection preserves the incident identity and requires new eligible samples for further state transitions.

| Policy | Default and limits |
|---|---|
| Enablement | `AIIT_ENDPOINT_HEALTH=1` enables this feature. Default is off. Global and device emergency stop suppress sampling policy and ingestion. |
| Cadence | `AIIT_ENDPOINT_HEALTH_INTERVAL_SECONDS` defaults to 300, allowed 10–3,600. The 10-second value was used only in the isolated run. |
| Alert / recovery | `AIIT_ENDPOINT_HEALTH_LOW_PERCENT` defaults to 5, range 1–25. `AIIT_ENDPOINT_HEALTH_RECOVERY_PERCENT` defaults to 10, always above the low threshold. |
| Freshness and streaks | Up to 30 seconds of sample age and 5 seconds forward skew. Accept at most one per roughly one interval. More than 2.5 intervals between observations breaks a streak. |
| Retention | One snapshot and latest incident per device. Existing audit and portal notification retention applies. No telemetry history table or high-frequency data stream. |

The native run used repeated scoped OS measurements to confirm the proactive fault. It did not automatically schedule the two signed ticket diagnostics. Those were collected in the subsequent reactive case by IT. The Linux path intentionally does not auto-remediate or generate an executable repair proposal from routine telemetry alone.

## Coverage roadmap

| Category | Current foundation and next implementation |
|---|---|
| Disk, filesystems and agent health | Approved cache capacity and heartbeat are implemented. Add mount coverage, inode and OS health indicators, restart diagnostics and supervised remediation. |
| CPU, memory and resource exhaustion | Read-only registry diagnostics exist. Add inexpensive baseline sampling, sustained anomaly windows and remaining resource limits. |
| Network, DNS, VPN and services | Registry has generic network, resolver and service probes. Add allowed enterprise destinations, VPN-specific inputs, and automatic diagnostic coordination. |
| Application crashes and pending updates | Add OS-specific event and update readers with consent and field minimization. |
| Security and identity | Add tenant-approved signals and scoped provider integrations. Collect only approved status fields. |
| Employee and IT workflows | Add automatic incident linkage to existing tickets, IT notifications, incident history and dashboard, real native notifications, and configurable routing and retention. |

Windows preparation should verify an authorized signed service on Windows 11 and any organization-supported Windows 10 cohort, least-privilege NTFS access, HTTPS and certificate lifecycle, PowerShell read-only disk observations and background cadence with the browser closed. Native employee notifications need a separate user-session delivery mechanism. No Windows or enterprise-network execution was performed.
