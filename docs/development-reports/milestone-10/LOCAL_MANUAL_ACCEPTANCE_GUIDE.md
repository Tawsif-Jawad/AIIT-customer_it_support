# AIIT + SOCC local manual acceptance

Prepared 3 December 2026, Bangladesh time. Use the [central environment directory](../../../ENVIRONMENT_ACCESS.md) for canonical URLs and the owner-approved service controls. This is a disposable local office with a new PostgreSQL database and new guest volume. AIIT remains a standalone product. The connected office uses the synthetic test profile.

## Open the office

| What you want | Where to go |
| --- | --- |
| SOCC operator | [SOCC 3.0](http://127.0.0.1:17751/) |
| Employee desktop, FIC-001 | [Workstation 001](http://127.0.0.1:17751/workstation#desktop) |
| AIIT employee, IT Support and CTO | [AIIT portal](http://127.0.0.1:17752/app). Use a separate browser profile or sign out before changing roles. |
| AIIT readiness | [Database and API readiness](http://127.0.0.1:17752/api/ready) |

For the SOCC operator sign-in, copy the owner-only code locally with `pbcopy < /private/tmp/aiit-manual.JChveU/office/operator-token` and paste it in the SOCC prompt. Read the [private synthetic account file](/private/tmp/aiit-manual.JChveU/test-accounts.txt) for the employee, IT and CTO logins. The fixture password is for these synthetic accounts only. Keep tokens, cookies and password fields out of screenshots and recordings.

Use FIC-001 / Employee 01 for your first journey. It has the dedicated Alpine Linux VM and the signed AIIT launch in the desktop. SOCC also inventories workstation-003 through workstation-008 as segmented Linux endpoints. Those endpoints have infrastructure probes and scoped fault targets. The interactive desktop and signed embedded AIIT login are fixed to workstation-001.

## Run a reactive check

1. Open the workstation link or open Employee 01's workstation from SOCC. Open **IT Support** and sign in as Employee 01. Use **Email**, **Website** or **Files** to establish the healthy starting state.
2. In SOCC use **Real Fault Injection Center** or the simplified problem wizard. Choose Employee 01, a supported fault from the table below, and a short duration such as 180 seconds. Confirm the individual fault and wait for **ACTIVE**. A pending or failed injection is insufficient evidence of a symptom.
3. Return to the workstation and repeat the same action. Describe what changed in **Ask AIIT**, then submit when AIIT has enough context. Note the request or incident ID.
4. Open AIIT in an IT Support session. Check the queue, diagnostic evidence, recommendation, and disposition. For mail, DNS and network issues, look for actual guest observations or a clear message that verification was unavailable. Sign in as CTO for dashboard and approval views. Use the legitimate user session assigned to each role.
5. Check the employee notice and the corresponding request. A pass requires the fault and reported symptom to agree, the expected scoped request or incident to appear, and any diagnosis to cite a measurement or state its uncertainty. A repair recommendation is not execution. No native repair is authorized in this session.

## Faults to try

| Problem | SOCC choice and target | Evidence and expected observation |
| --- | --- | --- |
| Can't sign in | Synthetic Directory Account Locked, selected disposable seat | Isolated Samba AD condition. Check the directory or file-service symptom. AIIT's separate OIDC fixture login remains available for requesting help. |
| DNS fails | Per-Device DNS Resolution Failure, employee-001 | Genuine guest router/DNS fault. The affected workstation loses the test name lookup. |
| Device cannot connect | Selected Device Network Connectivity Failure, employee-001 | Genuine isolated device routing failure. The out-of-band browser controls still work. |
| Low disk space | Disposable Test Volume Disk Exhaustion, workstation-001 | Genuine exhaustion of a 2 MiB guest test volume. Verify the space measurement. |
| CPU load | High Endpoint CPU Usage, workstation-001 | Genuine bounded load on the guest CPU. Compare SOCC guest metrics before and during the fault. |
| Memory pressure | Elevated Endpoint Memory Pressure, workstation-001 | Genuine bounded guest allocation. Compare the pinned memory/guest measurement. |
| Application fails | Workstation Companion Application Unavailable, workstation-001 | Genuine companion process outage. Observe process state and availability. |
| Service fails | Test Intranet Web Service Unavailable or File Server Unavailable | Real local infrastructure service fault. Intranet or SMB stops responding while its control plane stays reachable. |
| Printer fails | Live Lab virtual printer where available, or report a printer problem through AIIT | Local virtual printer or sealed printer fixture. Native Windows Spooler acceptance is separate. |
| Email can't send or receive | Incoming or Outgoing Email Connectivity Failure, employee-001 | Genuine scoped IMAPS or SMTPS block. Check Email before and after. A sender/recipient restriction stays local to the lab. |
| Mail can't authenticate | Mail Authentication Failure, disposable synthetic account | Isolated local mail credential condition. Check the workstation's mail error and ask AIIT to investigate. |
| Password expiry | Use a supported directory condition if exposed by the operator UI | Account lockout is in this live catalog. Password-expiry injection and AIIT login federation are separate and unqualified here. |
| Windows Outlook corruption | Windows Outlook PST/OST scenario | Unsupported in this lab. Requires an authorized Windows endpoint. |

AIIT uses deterministic guidance and permitted read-only observations. Some application workflows use explicitly synthetic fixtures. Do not treat a wizard label, recommendation, or operator restoration as proof of AIIT root-cause or repair.

## Monitoring, recovery and evidence

Close the employee browser, apply a bounded fault and use SOCC to confirm guest metrics continue updating. This verifies background guest monitoring. The office bridge and diagnostic worker are active. The dedicated SOCC workstation does not have a separately verified AIIT native agent enrollment in this instance. A browser-closed, signed AIIT agent incident and repair lifecycle for that workstation remains open. The separate persistent native Linux checkpoint is unchanged. Fresh cleanup eligibility must be revalidated after 17:47:39.139 Bangladesh time on 3 December 2026, with the existing approval and HIGH policy gates.

Capture the SOCC fault instance ID and measured before/during/after state, the AIIT request ID, the evidence type, the employee notification and IT disposition. Mark **fail** when an expected scope, observation or notification is missing. Mark **blocked** if the environment does not expose or qualify the capability.

For an individual scenario, use **Restore normal operation** or **Restore Device** on that incident. Confirm the fault resolves and repeat the guest check. You can also let its TTL expire. This is SOCC operator restoration, and the AIIT ticket remains as evidence. Avoid global reset. Do not reset shared databases or the native repair checkpoint.

## Start or stop this office

It is already running. To stop this office only, run:

```sh
/private/tmp/aiit-manual.JChveU/stop.sh
```

To restart the same private data, keep this command in a Terminal window:

```sh
/private/tmp/aiit-manual.JChveU/run-preview.sh
```

Sources are AIIT `1c0777b2f937dbfd7b78b6653e83ea83547eb5ab` (the PR #20 reconciled runtime plus evidence) and SOCC `13e529fe0825f7be84fe4248a54cfe9a5b6f5ff7`. The verified test setup uses loopback HTTP for browser fixture sign-in. The guest mail and directory maintain their own local trust. This does not qualify corporate access, Microsoft Entra/AD, real mail, Windows, live Gemini, or destructive repair.

## Health checked

- SOCC 3.0 health and authenticated topology returned 200. Infrastructure and Employee 01 guests reported ready with measured network and system state. The local directory and mail processes reported running.
- AIIT returned PostgreSQL READY. Chromium verified employee, IT Support and CTO OIDC login and the assigned Employee 01 launch inside SOCC. No fault was injected during handoff checks.
- The launcher uses the isolated PostgreSQL notification, diagnostics and automation worker. Live Gemini and native repair dispatch are disabled.
