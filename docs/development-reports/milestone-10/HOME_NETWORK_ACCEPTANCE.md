# Home-network acceptance procedure

**On hold. Prepared for the project owner.** Run only after the owner explicitly authorizes the test. The owner conducts the real-network steps at home. Authorization to begin does not itself authorize changes to network exposure or any corporate activity.

## Before the test

- Record the exact AIIT and SOCC revisions, approved time window, personal test computer, and permitted checks. Verify the computer is on the intended home network. If it is attached to corporate Wi-Fi, VPN or another corporate network, defer the test.
- Use synthetic accounts and disposable test data. Preserve the official office, historical databases, release tags and native repair checkpoint. Keep AIIT and SOCC listeners on loopback. Use the same computer for browser and application access.
- Keep live Gemini off, corporate connectors disabled and native repair dispatch blocked. Check the configured origins and local listener addresses without probing any other device. Stop if a listener binds beyond loopback or a workflow asks for real credentials or an external integration.

## Owner-run checks after authorization

1. Open the local SOCC and AIIT URLs from the [central environment directory](../../../ENVIRONMENT_ACCESS.md). Confirm PostgreSQL readiness and sign in as synthetic employee, IT Support and CTO using separate sessions.
2. From the employee workstation, verify a healthy starting state, then introduce one approved bounded fault **inside the isolated SOCC virtual lab**. Observe the guest symptom, report it through Ask AIIT, and check the IT queue, evidence type and employee notification. Restore that individual fault in SOCC and verify the guest returns to its baseline. Record this as synthetic or isolated guest evidence.
3. If a real home-network observation is separately in scope, observe normal use on the owner’s own computer. Record whether local AIIT remains available during ordinary home use. For an incidental connectivity issue, record the observed symptom and whether local AIIT accepts a support request. Do not create faults on the home network, scan other devices, modify routing, DNS or firewall settings, open ports, or install agents on office computers.
4. Keep cross-device access and real-network endpoint diagnostics marked **blocked by current scope** if they require a non-loopback listener, a new agent installation or network changes. Keep native signed diagnostics, proactive monitoring and repair marked **unverified** wherever the necessary enrolled endpoint or evidence is absent.

## Pass criteria and evidence

Record the timestamp, source revisions, scope, expected and actual results, and any blocked steps. A network-safety pass requires every AIIT and SOCC listener used by the test to stay on loopback, no corporate access, no network scan or configuration change and no fault injection outside the isolated guests. Keep passwords, cookies, tokens and personal network identifiers out of shared evidence. Any boundary violation stops the test and blocks release. A home test does not clear corporate deployment, container scan or independent security gates.

**Execution status:** No home-network test has been authorized or run under this procedure.
