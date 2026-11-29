# TC-1 local validation

## Source and decision

TC-1 started at `feature/secure-terminal-integration`, commit `0f17c431da13c8d73212bce98db0b444bb1fb4f2`. It contains the implementation `a1705a8` and its hardening. Local `development` at `187ee3d` and the remote `development` and `main` tips predate this terminal implementation. The Milestone 8, 8b and 8c release directories are separate snapshots. The local 8c tested archive is `aiit-socc-milestone-8c-tested.tar.gz`. The terminal service, native agent, CLI, contracts, command registry and dashboard in the 8c tested archive match the starting commit byte-for-byte. The API application differs, and the checked release trees have newer recovery source. Terminal is already present in those snapshots. The main audit ran against the committed feature baseline in `codex/aiit-tc1`. A disposable extraction of just the 8c archive’s AIIT tree with the TC-1 changes applied passed 11 terminal tests and the terminal browser test. The existing archive, release tree and original uncommitted checkout were preserved.

The initial terminal commit mixed terminal code, AIIT UX, SOCC recovery, and historical reports and screenshots across 236 files. A targeted added-line credential-pattern scan hit two terminal redaction test literals. No historical content was rewritten. The original dirty checkout, SOCC release tree and bridge were left intact. TC-1 did not exercise the SOCC integration against the isolated checkout.

## Architecture, corrections and coverage

The web portal uses the existing authentication, ticket and approval routes plus the terminal routes and output stream. `TerminalService` binds catalogue entries, managed devices, tickets and approvals to signed jobs. The existing CLI runs `DeviceAgentClient`, which polls, verifies and executes a structured allowlist on the host. PostgreSQL persists device, job, approval and stop state. The notification/SLA worker runs separately. Existing synthetic automation and the native synthetic office runner already orchestrate fixture runbooks, approval and escalation, including directory/mailbox operations. Terminal adds endpoint-local read-only diagnostics and bounded repair with an agent credential and heartbeat. The SOCC live-lab runner and bridge remain in their release directory and manage their own fixture lifecycle. Asset and synthetic account identifiers have different lifecycles from managed-device credentials. Future changes should reuse the existing ticket and approval flow and link existing identities where needed.

The enrollment command previously hardcoded port 4000 even when the portal was served on another port. It now uses the portal origin and the browser test exercises enrollment with the real agent transport at a non-default port. Catalogue descriptions now report actual uptime and memory capabilities. On macOS, the uptime adapter reports uptime and load averages, and the memory adapter reports VM statistics. Neither reports per-core utilization. The hostname presented in the dashboard is the enrolled alias. The integration tests covered absolute executable paths, bounded and redacted output, symlink-safe cleanup, replay persistence, local TLS and mTLS, authorization, approval and PostgreSQL claim and restart behavior.

## Disposable PostgreSQL startup

Use Node 26.8.1 and local PostgreSQL binaries. Prepare dependencies using the existing lockfile and generate the Prisma client. Run from the TC-1 worktree. Launch through a clean environment without loading the operational `.env`. The loopback ports below were used for TC-1 and must be free for a fresh run.

```sh
env -i PATH="$PATH" HOME="$HOME" LC_ALL=C zsh -f
umask 077
export TC1_DIR="$(mktemp -d /tmp/aiit-tc1.XXXXXX)"
export LC_ALL=C NODE_ENV=test AUTH_MODE=dev_oidc MAIL_PROVIDER=mock STORAGE_MODE=postgres
export DATABASE_URL=postgresql://aiit_test@127.0.0.1:45432/aiit_test
initdb -D "$TC1_DIR/pg" -U aiit_test -A trust --no-locale -E UTF8
pg_ctl -D "$TC1_DIR/pg" -l "$TC1_DIR/postgres.log" \
  -o "-h 127.0.0.1 -p 45432 -k $TC1_DIR -c unix_socket_permissions=0700" -w start
createdb -h "$TC1_DIR" -p 45432 -U aiit_test aiit_test
node_modules/.bin/prisma migrate deploy --schema apps/api/prisma/schema.prisma
node --input-type=module <<'JS'
import { connectPostgres } from './apps/api/src/postgres-runtime.ts';
import { runtimeFixture } from './tests/support/disposable-postgres.ts';
import { importJsonSnapshot } from './scripts/json-import.ts';
const client = await connectPostgres();
try { await importJsonSnapshot(client, runtimeFixture()); }
finally { await client.$disconnect(); }
JS

API_PORT=44000 npm run start:api &
WEB_PORT=43000 NEXT_PUBLIC_API_URL=http://127.0.0.1:44000 npm run start:web &
npm run start:worker &
curl -fsS http://127.0.0.1:43000/api/ready
```

Wait for `SERVER_LISTENING`, `WEB_SERVER_LISTENING` and `WORKER_READY`. Readiness should report `storageMode=postgres`. Open [portal](http://127.0.0.1:43000/app) or [API readiness](http://127.0.0.1:44000/api/ready). In dev sign-in select `employee@example.test`, `customer@example.test`, `it@example.test` or `cto@example.test`. These are passwordless local fixture identities. The worker uses mock mail and Ask AIIT uses deterministic mock/rule-based selection.

For the owner walkthrough, use the [manual checklist](04_AGENT_INSTALLATION_AND_MANUAL_TESTING.md). Create a private repair fixture and launch a separate agent with the generated token. Enter the token interactively to keep its value out of shell history.

```sh
mkdir -p "$TC1_DIR/agent-tmp/aiit-agent-cache"
printf 'disposable fixture\n' > "$TC1_DIR/agent-tmp/aiit-agent-cache/check.txt"
read -rs 'AIIT_ENROLLMENT_TOKEN?One-time enrollment token: '
AIIT_ENROLLMENT_TOKEN="$AIIT_ENROLLMENT_TOKEN" AIIT_API_URL=http://127.0.0.1:43000 \
  AIIT_AGENT_HOSTNAME=local-mac-test.local AIIT_AGENT_STATE="$TC1_DIR/agent.json" \
  TMPDIR="$TC1_DIR/agent-tmp" npm run start:agent
unset AIIT_ENROLLMENT_TOKEN
```

Set the enrollment hostname to the exact fixture alias. For the employee-bound Ask AIIT case, create the token through `POST /api/terminal/devices/enrollment-tokens` using the authenticated IT fixture session, with `expectedHostname`, `platform: macos`, `assignedUserId: user-emp-tawsif` and `sbuId: sbu-tech-001`. The enrollment form currently issues a device token without selecting an employee assignment.

In Ask AIIT, report “Office DNS resolution is failing on corporate Wi-Fi and websites will not load” and supply a fictional floor if prompted. As IT, verify the associated device and successful DNS diagnostic in terminal history. Choose the linked ticket and the approved temporary cache cleanup. Verify the file stays present pending approval. Approve only this fixture under Waiting for Approval and confirm both successful completion and removal of the test file. Sign back in as the employee and confirm the outcome. Use a separate fixture ticket to exercise an offline-device escalation and IT's escalation to CTO. Record date, role, ticket, job and observed result for each step.

If the agent stays offline, check the exact enrollment alias, used or expired token, local port, state file and heartbeat. If PostgreSQL reports that the postmaster became multithreaded, check `LC_ALL=C`. If `shmget` fails, run the applicable PostgreSQL suites serially on a host with available shared-memory slots. Existing clusters can consume those slots. After testing, stop the processes you started and stop your disposable cluster with `pg_ctl -D "$TC1_DIR/pg" -m fast -w stop`.

## Evidence and limits

- [PostgreSQL terminal and standalone CLI](evidence/terminal-postgres-cli.png), [browser enrollment and diagnostic](evidence/terminal-diagnostic.png) and [CTO dashboard](evidence/cto-dashboard.png).
- [macOS command evidence](evidence/macos-diagnostics.jsonl) records actual executable names, exit codes, verification flags and allowlisted output markers. Twelve native diagnostics passed. Directory/mail was a simulated adapter. UID output was withheld.
- The [PostgreSQL support walkthrough](evidence/support-workflow.json) used Ask AIIT browser intake, a requester-bound Mac agent, a native DNS diagnostic, an IT-selected approval-gated cleanup in a private fixture, verified repair and a synthetic requester confirmation through the ticket API. The terminal integration suite separately verified offline routing to IT and IT-to-CTO escalation.
- Browser terminal coverage includes enrollment, heartbeat, genuine command output, history, audit records, parameter rejection, approval of disposable cleanup, cancellation, emergency stop and clearing the stop, and revocation. Employee and customer accounts were denied terminal access at both the portal and API.
- The [command registry](../../packages/shared/src/command-registry.ts) defines the current typed catalogue, OS adapters, approval policy and disabled entries. DNS cache changes, network repairs and service restarts were excluded from live execution on this Mac. Windows and Linux still require native validation. Local fixture TLS/mTLS passed and production ingress remains unverified.

TC-1 remains **PARTIAL** pending the owner walkthrough and acceptance on the intended integration source. The copied 8c AIIT tree passed the terminal gates. Full connected SOCC compatibility and production ingress remain unverified. Keep TC-2 and SOCC Milestone 9 on hold pending owner acceptance.
