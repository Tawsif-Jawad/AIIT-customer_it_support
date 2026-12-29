# AIIT + SOCC environment access

**Canonical manual acceptance office for this Mac, 3 December 2026 (Bangladesh time).** Use the existing office below for user testing. Development and historical URLs are listed separately. They have different data and sign-in state.

| Open | Canonical local URL |
| --- | --- |
| SOCC 3.0 operator and employee management | [SOCC](http://127.0.0.1:17751/) |
| Employee 01 interactive Linux workstation | [Workstation 001](http://127.0.0.1:17751/workstation#desktop) |
| AIIT employee, IT Support and CTO | [AIIT portal](http://127.0.0.1:17752/app) |
| AIIT API and PostgreSQL readiness | [Readiness](http://127.0.0.1:17752/api/ready) |

SOCC employee management is inside the operator dashboard. AIIT exposes one portal with role-based views. Use separate browser profiles or sign out before changing roles. Read the [synthetic account file](/private/tmp/aiit-manual.JChveU/test-accounts.txt). The SOCC access code is in the private operator-token file. Copy it locally with `pbcopy < /private/tmp/aiit-manual.JChveU/office/operator-token`. Keep credentials out of screenshots and shared chat.

Employee 01 is `FIC-001`, `employee1@example.test`, assigned to `workstation-001` in OFFICE-ALDER. IT and CTO fixture logins are `it1@example.test` and `cto@example.test`. The six additional SOCC Linux targets on segments 003–008 expose scoped infrastructure probes. The assigned signed desktop launch is for workstation 001.

## Network safety hold

Real-network acceptance and corporate deployment are on hold until further notice. Keep services on loopback. Corporate access, scans, network or firewall changes, office agent installs and fault injection outside isolated virtual environments are prohibited. Continue safe local development, confirmed bug fixes, security remediation, UI/UX, offline regression and documentation. The owner will conduct any separately authorized home-network testing. Network safety is a mandatory release gate. [Home-network acceptance procedure](docs/development-reports/milestone-10/HOME_NETWORK_ACCEPTANCE.md)

## Existing environments and why URLs differ

Source descriptions distinguish an exact checkout or declared launcher export from the contents of a process that was started previously. The currently running historical processes lack sealed build measurements. An account count does not authorize use of those identities.

| Listener | Role, source checkout and attached state |
| --- | --- |
| **17751 SOCC / 17752 AIIT / 17750 private runner** | Canonical existing manual office. Running AIIT checkout `1c0777b2f937dbfd7b78b6653e83ea83547eb5ab` carries the reconciled Milestone 10 runtime and reports. SOCC checkout `13e529fe0825f7be84fe4248a54cfe9a5b6f5ff7` provides native VZ office and Employee 01. Connected preview owns PostgreSQL port 59611, system ID `7715013883458833896`, retained bridge state and fresh persistent guest volume. The database has 129 synthetic users, 180 assets and 0 AIIT-managed devices at readback. The synthetic OIDC issuer and worker run with the connected preview. |
| **17651 SOCC / 13651 AIIT / 17650 private runner** | Earlier native SOCC 3.0 office. Standalone SOCC checkout currently at `ffea85c6ef40b775c85998abecf5bd51a317fb00` with local changes. AIIT process uses the primary AIIT checkout, currently `b0d041e`. Exact loaded historical trees are unconfirmed. Retained PostgreSQL 55772, system ID `7713801603129969871`, 129 users, 21 tickets, 0 managed devices and 58 notifications at readback. Leave its historical state and guest volume alone. |
| **7070 SOCC** | Standalone simulation process from the standalone SOCC checkout. No connected native runner or verified AIIT database for this listener. |
| **4190 AIIT / 4191 SOCC** | Separate development previews. AIIT 4190 is an E2E JSON preview from `359f6fd`. SOCC 4191 belongs to a different launcher that declares an exported SOCC `33c096a` and opens a JSON/OIDC AIIT app from `06a3d43` at 52178 (issuer 52177, API 52179). SOCC reports simulation-only and no native V3 runner. It carries no canonical production or manual office data. |
| **3000 AIIT / 4000 backend** | Legacy local web and direct JSON API with a separately supplied store path. Old primary checkout is currently `b0d041e`. Loaded revision and fixture ownership are unconfirmed. |
| **13961 AIIT** | Claude's native terminal lab service. AIIT checkout `c5fc30f34340b0616fa72ec04d322b2e40b55618`. Retained PostgreSQL 49969, system ID `7714224085660965852`, 129 users, 242 tickets and one managed device. Native test records remain here. |
| **13962 AIIT** | Reviewer workspace lab. AIIT checkout `c2de2e830852a617b771fe8fab1a5c5d0c16722a`, SOCC helper checkout `f5878291e3022d2989be7d8e09f7964e34c9abe0`. Retained PostgreSQL 59570, system ID `7714313448746181983`, 129 users, 241 tickets and two managed devices. The separate Antigravity worktree at `f0fd3a1` was found without a verified unique active listener. |
| **Retained native Linux repair checkpoint** | Cold archive. Read-only evidence binds its separate enrolled device to PostgreSQL system ID `7714671565823691340`. It is excluded from the official office. Earliest file eligibility remains 17:47:39.139 Bangladesh time on 3 December 2026, subject to fresh validation. Keep the original archive cold. |

Additional PostgreSQL listeners observed on 5432, 54386, 60734, 64493, 65051, 60830, 50902 and 45432 were left untouched. The listener snapshot did not establish a canonical user-facing pairing for any of them. The system PostgreSQL listener on 5432 is separate. Existing code, tags, worktrees, previous virtual disks and retained launchers remain in place.

## Selected sources and update ownership

The live manual office uses the existing AIIT and SOCC pair in the first row. The recommended AIIT update candidate is PR #20 head `06a3d43b713da6a065e30f1614b903ca3127ce32`. It integrates the reviewed Milestone 10 line, PR #19 UI and the dependency fix. Keep the currently paired SOCC commit `13e529fe0825f7be84fe4248a54cfe9a5b6f5ff7` for the upgrade rehearsal. The exact candidate passed the production HTTPS test locally. The original embedded browser script timed out at sign-out because the redesign moved the button into the account menu. In a disposable source export, opening the visible account menu first passed all six embed checks, including sign-out and rejection of staff sessions and foreign frames. [GitHub Day 2 verification passed](https://github.com/Tawsif-Jawad/AIIT-customer_it_support/actions/runs/47051953287). [The synthetic-enterprise workflow remains red](https://github.com/Tawsif-Jawad/AIIT-customer_it_support/actions/runs/47051953284). Production release remains blocked pending container gate clearance and independent acceptance.

The project owner controls the official environment and designates the integration operator for each update. Codex, Claude and Antigravity should use separate worktrees and ports for development. Each handoff must name the source SHAs, database identity, known UI and agent changes, verification and rollback path. Update the canonical pair only in an owner-approved maintenance window. Preserve the canonical ports across the update and retain the previous source, data and recovery materials.

## One control command

From this repository, use `sh scripts/official-acceptance.sh status` for readiness and `sh scripts/official-acceptance.sh logs` for private logs. `start` reuses existing state and holds the connected preview in its terminal. The wrapper delegates guest and application sequencing to the existing native runner and connected preview. It refuses a missing retained database manifest or port conflicts. Use `stop --owner-approved` or `restart --owner-approved` only after the project owner approves the maintenance. The existing office has remained online during consolidation. The older general unified launcher has a disposable PostgreSQL cleanup path, so it is unsuitable for this retained office.

The live data remains under `/private/tmp/aiit-manual.JChveU`, so the current backing path is vulnerable to system temporary-file cleanup. The URLs are reserved for this office. During an approved maintenance window, stop only this office, take a verified cold backup of the guest volume, and relocate the retained state to a durable owner-only directory. Verify ownership and binding manifests, PostgreSQL system ID, guest volume ID and access codes before serving the same URLs. Do not silently initialize a replacement office if retained state is missing.

A read-only logical backup of the live database was restored to a separate owned verification database. All 14 checked table digests matched. The original PostgreSQL system ID stayed `7715013883458833896`. The backup and SOCC state snapshot are held in an [owner-only backup directory](</Users/tawsifjawad/Library/Application Support/AIIT Acceptance/verified-backup.Mo7iZO>). The observed dump and restore took 103 ms and 124 ms on this small dataset. This drill excluded active login sessions and did not copy the live VM disk. No live restart or relocation was performed.

## Native workstation acceptance and faults

SOCC Employee 01 is a real running Linux VM. The embedded AIIT employee login was verified separately. The measured SOCC initramfs has SHA-256 `0a52b8895f39bf896635bfa1f93303f39e5f7ae57c69d5281ae772e55833f3f0` and provides the Python workstation control agent. It does not provide the standalone Node AIIT device agent, its persistent credential store, or a trusted guest-to-host AIIT HTTPS route. The official PostgreSQL readback contained **zero managed devices, zero enrollment tokens and zero signed terminal jobs**. The separate native checkpoint's enrollment cannot be transferred to this workstation.

Before the authorized cutover, qualify a reviewed Linux guest artifact containing the signed or digest-pinned AIIT agent, boot binding, a persistent owner-only credential store and an isolated certificate-verified ingress path. Reuse the tested native enrollment protocol for the exact FIC-001, OFFICE-ALDER and workstation-001 binding. Require successful heartbeat across a browser-closed window, a fresh signed read-only diagnostic, independent storage observation, one incident and notice, same-unit IT routing and duplicate suppression. The connected bridge may carry observations and correlate tickets. It must not preload a diagnostic answer. Current native agent acceptance stays blocked until these prerequisites and the owner-approved change window are met.

Use the [manual fault guide](docs/development-reports/milestone-10/LOCAL_MANUAL_ACCEPTANCE_GUIDE.md) for mail, DNS, connectivity, CPU, memory, disk, application, directory and service cases. SOCC's actual guest faults and AIIT fixtures have different evidence classes. Local OIDC, mail, background workers and PostgreSQL are available. Native Windows and real corporate systems remain separate acceptance gates. Deterministic advice stays enabled. Live Gemini and native destructive repair dispatch stay disabled.
