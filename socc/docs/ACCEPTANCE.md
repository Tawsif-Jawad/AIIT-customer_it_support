# Milestone acceptance and release gates

| Milestone | Delivered | Acceptance status |
|---|---|---|
| 03 | Configurable office, SBUs, departments, saved profiles, logical topology | API pass; browser pending |
| 04 | Generated synthetic employees, devices, scoped faults, search | API pass; individual inventory editing/drag-drop not delivered |
| 05 | DNS UDP fixture, SMTP TCP fixture, logical network and service states | Protocol tests pass; full routed network/VLANs/VMs not delivered |
| 06 | Virtual directory/mailbox checks; SMTP greeting fixture | API pass; actual AD/LDAP/Kerberos/SMTP delivery/IMAP not delivered |
| 07 | 28 predefined scoped faults, audit and restoration | API pass; complete office task catalog pending |
| 08 | Seeded bounded automatic complaint generation, stop/resume | API pass |
| 09 | Authenticated redacted contract and reference client | API pass; actual AIIT connection pending |
| 10 | Independent state and two protocol probes, metrics and false claim tracking | API pass; AIIT AI/diagnosis accuracy not measured |
| 11 | Save and atomically run combined scenarios, evidence export | API pass; browser pending |
| 12 | Three guided training cases, language controls | Existing translation tests pass; browser pending |
| 13 | 300 simultaneously active incidents, rejected overflow, reset/archival, auth/restart tests | Local stress and security regression pass; independent security and sustained load pending |
| 14 | Single writer lock, caps, archive, request bounds, stop/restart safety | Local regression pass; profiling and independent review pending |
| 15 | Packaged source, instructions, integration contract, tests/evidence | Release candidate; final acceptance blocked by outstanding gates |
| 16 | GitHub publication | Not performed (owner decision) |

## Local browser acceptance (required)

Run `python scripts/browser-check.py` as documented. Manual checks: log in, create/load a profile, verify inventory and affected target, inject and restore a fault, run a multi-fault scenario, stop/resume automation, use the evaluation probe, export evidence, switch Bangla/English, check phone-sized layout, lock the dashboard and verify no private data remains visible. Confirm emergency stop during an active scenario. Verify a restart retains history without auto-running problems. The environment blocked browser navigation with `net::ERR_BLOCKED_BY_ADMINISTRATOR`; no browser pass is claimed.

## Final production-like gates

Build isolated real enterprise services if required (e.g. a dedicated test directory/domain, mail delivery and retrieval, virtual routers and hosts); verify protocol compatibility without production access. Integrate real AIIT in a separate sandbox, evaluate blinded tests across all office task types, test failure/retry/deduplication, approval policies, security boundaries and recovery. Perform browser UAT and independent security review. Do not claim production readiness or push remotely solely because local unit/API tests passed.
