# Corporate pilot acceptance checklist

The isolated candidate passed application checks. The owner must approve a named pilot organization, IT operator, SBU, employee and endpoint inventory before exposing it to corporate users. Keep unvalidated integrations and repair actions disabled. Record host, version, evidence time, owner and pass/fail for each applicable check.

## Windows native pilot

- Obtain one authorized Windows 11 x64 or arm64 machine, matching approved Node 26 runtime and Zod 4.6.7. Verify outer ZIP checksum through a trusted channel and all 32 manifest members. This is an unsigned source archive.
- Confirm trusted TLS from the endpoint and fail-closed behavior for an invalid certificate. Verify assigned employee and authoritative Windows SID. Use a scoped one-use enrollment token at the secure prompt.
- Confirm NTFS protects deployment and credential state from ordinary-user writes. Register and inspect the least-privilege LocalService startup task. Use a separate interactive notification task bound to the authorized employee SID.
- Reboot. Check stable enrolled ID, heartbeat and one signed native diagnostic. Close the browser and observe scheduled monitoring, a permitted low-storage test incident, routed signed investigation, and one employee notification. Verify a second logged-in user cannot see the alert. Observe reconnection after an authorized interruption.
- Restore the safe test condition and confirm monitoring recovery and a visible recovery toast where enabled. Revoke credentials and verify claims are denied. Retire the agent, stop and remove both tasks, uninstall and apply approved state retention. Record sanitized outcomes.
- Task Scheduler hosts the pilot agent. Production signing and SCM service lifecycle acceptance are separate deliverables.

[Windows package and checksum](../9e-phase5/RELEASE_CANDIDATE_READINESS.md#windows-pilot-package) · [Installation and retirement procedure](../9e-phase3/WINDOWS_PILOT_DEPLOYMENT_GUIDE.md)

## Linux native recovery gate

Launch the cold lab after the owner initiates the acceptance session. Earliest legitimate file eligibility is **3 December 2026, 17:47:39.139 Bangladesh time**. Open the existing incident, collect a fresh signed manifest, confirm expected capacity, device/incident/digest/scope and the audited HIGH allowlist. Require a legitimately provisioned independent same-unit CTO. The owner’s separate dispatch authorization must precede the CTO’s final approval click, which can queue execution.

After at most one authorized dispatch, require two independent signed capacity measurements and actual mount utilization, a bounded write probe in the authorized lab test area, protected sentinel hash, monitoring recovery, employee notice, IT acknowledgement and one reconciled database/audit history. The current app seals the capacity pair and applies its recovery thresholds. The write probe and protected hash are operator verification steps. Preserve uncertain or partial outcomes for IT and perform no destructive retry.

[Linux acceptance checklist](../9e-phase5/NATIVE_REPAIR_TRIAL_READINESS.md)

## Optional live Gemini

In the same authenticated Google AI Studio project, collect current model availability for `gemini-3.5-flash-lite`, RPM/TPM/RPD usage and free quota, Free Tier status, and independent Google Cloud confirmation of no linked active billing. Match the key metadata and secret reference to that project without exposing the value. A separate owner authorization is required for the two-request application trial. Leave the shared provider off. [Exact verification steps](../9e-phase5/LIVE_GEMINI_ACCEPTANCE_PREREQUISITES.md)
