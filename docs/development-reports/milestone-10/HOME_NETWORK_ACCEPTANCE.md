# Home-network acceptance procedure

**On hold. Prepared for the project owner.** Run only after the owner explicitly authorizes the test. The owner conducts the real-network steps at home. Authorization to begin does not itself authorize changes to network exposure or any corporate activity.

## Before the test

- Record the exact AIIT and SOCC revisions, approved time window, personal test computer, and permitted checks. Verify the computer is on the intended home network. If it is attached to corporate Wi-Fi, VPN or another corporate network, defer the test.
- Use synthetic accounts and disposable test data. Preserve the official office, historical databases, release tags and native repair checkpoint. Keep AIIT and SOCC listeners on loopback. Use the same computer for browser and application access.
- Keep live Gemini off, corporate connectors disabled and native repair dispatch blocked. Check the configured origins and local listener addresses without probing any other device. Stop if a listener binds beyond loopback or a workflow asks for real credentials or an external integration.

## Owner-run checks after authorization

1. Open the loopback URLs recorded in the disposable pilot manifest. Confirm PostgreSQL readiness and sign in as synthetic employee, IT Support and CTO using separate sessions.
2. From the employee workstation, verify a healthy starting state, then introduce one approved bounded fault **inside the isolated SOCC virtual lab**. Observe the guest symptom, report it through Ask AIIT, and check the IT queue, evidence type and employee notification. Restore that individual fault in SOCC and verify the guest returns to its baseline. Record this as synthetic or isolated guest evidence.
3. If a real home-network observation is separately in scope, observe normal use on the owner’s own computer. Record whether local AIIT remains available during ordinary home use. For an incidental connectivity issue, record the observed symptom and whether local AIIT accepts a support request. Do not create faults on the home network, scan other devices, modify routing, DNS or firewall settings, open ports, or install agents on office computers.
4. Keep cross-device access and real-network endpoint diagnostics marked **blocked by current scope** if they require a non-loopback listener, a new agent installation or network changes. Keep native signed diagnostics, proactive monitoring and repair marked **unverified** wherever the necessary enrolled endpoint or evidence is absent.

## Pass criteria and evidence

Record the timestamp, source revisions, scope, expected and actual results, and any blocked steps. A network-safety pass requires every AIIT and SOCC listener used by the test to stay on loopback, no corporate access, no network scan or configuration change and no fault injection outside the isolated guests. Keep passwords, cookies, tokens and personal network identifiers out of shared evidence. Any boundary violation stops the test and blocks release. A home test does not clear corporate deployment, container scan or independent security gates.

**Execution status:** No home-network test has been authorized or run under this procedure.

## Owner-operated Windows pilot worksheet

Use one authorized physical Windows PC with a synthetic employee and a dedicated disposable backend. Review the [Windows agent implementation report](../9e-phase1/WINDOWS_AGENT_IMPLEMENTATION_REPORT.md) and record the installer revision before enrollment. Under the present loopback restriction, the Windows PC must host the isolated HTTPS backend locally or defer agent enrollment. A separate backend on another host is blocked until a separately reviewed access design is authorized. Keep verified HTTPS and the trusted fixture CA. Reject a mismatched hostname, unknown CA or plaintext URL. Confirm read-only policy, automatic repair disabled and live Gemini disabled before enrollment.

Record a 15-minute idle baseline and a 30-minute monitoring window with the browser closed. Use Windows process counters for CPU and working set and measure bytes attributable to the agent-to-backend connection. Record sample interval, CPU median and p95, peak working set, bytes per minute, and successful heartbeat count. Provisional review ceilings for this pilot are 2% CPU p95, 150 MiB working set and 100 KiB/minute averaged over the steady-state window. Record any breach and stop rather than widening limits mid-run. Report CPU/memory detection separately if the candidate remains fixture-only.

Request one approved, read-only diagnostic. Match its signed job ID, endpoint identity, timestamps and sealed result in the portal. Verify a single notification is delivered to the intended synthetic employee, with no duplicate or second recipient. Reconnection testing may simulate loss of the disposable loopback backend by stopping that backend only. Verify loss is surfaced within the configured offline timeout and heartbeats resume within two configured intervals after restoring it. Real network interruption stays deferred under the current hold.

Exercise agent emergency stop, then revoke its fixture credential. Confirm no new work after stop and an authenticated heartbeat is rejected after revocation. Remove the test agent and its service, then verify its process, test credential, fixture trust and startup entry are gone. Preserve redacted evidence and remove only the pilot’s disposable data. Stop immediately for an unexpected interface, external destination, write or repair request, failed signature, duplicate notification, or credential disclosure.
