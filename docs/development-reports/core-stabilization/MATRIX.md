# SOCC 3.0 capability matrix

The standalone catalog contains 21 unique definitions. Verified classifications carry forward the prior milestones. Stabilization reproduced the incoming-mail repair three times with successful independent readback, employee confirmation, closure and attribution. No verified autonomous or additional repair definition was added. Where the verification column lists a future acceptance check, the test remains open.

| Fault | OS | Observable symptom | Current classification | Verification witness |
|---|---|---|---|---|
| FAULT-MAIL-INCOMING-001 | Linux | Inbox stops updating while sending can work | Approval-assisted repair verified | Authenticated target IMAP received baseline, queued and fresh messages. Peer remained healthy. |
| FAULT-MAIL-OUTGOING-002 | Linux | Mail cannot be sent while inbox can work | Diagnostic implementation pending live verification | SMTP authenticates and a test message arrives |
| FAULT-MAIL-SERVER-003 | Linux | Inbox and sending unavailable | Diagnostic implementation pending live verification | Both protocols healthy across affected endpoints |
| FAULT-MAIL-AUTH-004 | Linux | Mail rejects sign-in despite reachable ports | Diagnostic implementation pending live verification | Fresh successful IMAP and SMTP auth |
| FAULT-MAIL-CLIENT-CFG-005 | Linux | Inbox client uses wrong connection settings | Escalation only | Local approved configuration and successful client sync |
| FAULT-NET-DNS-DEV-001 | Linux | Office names fail while link and gateway can work | Diagnosis verified and escalated | Name resolution and office web restored from affected device |
| FAULT-NET-DNS-DEPT-002 | Linux | Coworkers in one segment cannot resolve office names | Diagnostic implementation pending live verification | Affected segment and out-of-segment control resolve |
| FAULT-NET-DISCONNECT-003 | Linux | Device loses network access | Diagnostic implementation pending live verification | Link, gateway and normal workflow return |
| FAULT-NET-LATENCY-004 | Linux | Office site responds slowly | Diagnostic implementation pending live verification | Repeat timing against stable baseline |
| FAULT-NET-PKTLOSS-005 | Linux | Requests drop intermittently | Diagnostic implementation pending live verification | Repeat bounded samples show stable path |
| FAULT-NET-SVC-UNREACH-006 | Linux | Office website is unreachable | Diagnostic implementation pending live verification | Same endpoint can load service |
| FAULT-NET-FW-RESTRICT-007 | Linux | Directory and shares unreachable on device | Diagnostic implementation pending live verification | Both operations recover for target and control remains healthy |
| FAULT-SVC-FILESERVER-001 | Linux | Shared files cannot be reached | Diagnosis verified and escalated | Assigned share becomes readable |
| FAULT-SVC-SHARE-PERM-002 | Linux | Department folder denies access | Diagnostic implementation pending live verification | Own share readable and other share still denied |
| FAULT-SVC-WEB-003 | Linux | Office website is down | Diagnostic implementation pending live verification | Healthy response across affected devices |
| FAULT-SVC-ACCT-LOCK-004 | Linux | Office sign-in fails on locked account | Diagnosis verified and escalated | Account unlocked and approved sign-in succeeds |
| FAULT-ENDP-CPU-001 | Linux | Workstation slows under single-core load | Diagnostic implementation pending live verification | Repeated readings return to normal |
| FAULT-ENDP-MEM-002 | Linux | Available memory drops under pressure | Diagnostic implementation pending live verification | Available memory recovers against comparable baseline |
| FAULT-ENDP-APP-003 | Linux | Companion application stops responding | Diagnosis verified and escalated | Companion process and service health return |
| FAULT-ENDP-DISK-004 | Linux | Disposable test volume runs out of space | Diagnostic implementation pending live verification | Prescribed volume has free space and can write safely |
| FAULT-WIN-OUTLOOK-001 | Windows | PST/OST or desktop profile corruption | Unsupported | Requires healthy Windows mail profile and data integrity checks |
