# Milestone 9E Phase 2 — Live AI Acceptance and Native Windows Validation Report

**Overall Verdict: PARTIAL ACCEPTANCE** (Live Gemini Free Tier two-request acceptance **PASSED** at USD 0.00 spend; standalone SOCC-disabled HTTPS connectivity, Windows interactive desktop notification separation, expanded 8-capability Windows diagnostics, and `102/102` Node/PostgreSQL + `1/1` Chromium OIDC regressions **PASSED**; native Windows 11 OS execution and visible WinRT toast observation are **ENVIRONMENT-GATED** pending separate approval to provision a Windows 11 ARM64 VM/endpoint).

- **Branch**: `codex/m9e-phase2` (isolated worktree from Milestone 9E Phase 1 baseline `9f04940055ba972d3d63e01bf278a8350272da90`)
- **Source Implementation Commit**: `84b262fbb363f791c7c3f7e7f7d9635b9d897f5b`

## 1. Area Verdicts (A–Q)

| ID | Area | Verdict | Evidence & Scope Summary |
|---|---|---|---|
| **A** | Gemini free-tier and zero-spend verification | **PASS** | Verified dedicated Free-Tier project `aiit-customer-it-support` (billing disabled, USD 0 ceiling), `.env` mode `0600`, runtime `AI_PROVIDER=mock`, 15 RPM / 500 RPD pacing (`6,500 ms` spacing), and exact byte-for-byte SHA-256 match against the reviewed Phase 1 payload pack before dispatch. |
| **B** | Live Gemini structured-output acceptance | **PASS (Bounded 2/2)** | Both authorized requests to `v1beta/models/gemini-3.5-flash-lite:generateContent` returned HTTP `200`, `finishReason: "STOP"`, serving `modelVersion: "gemini-3.5-flash-lite"`, and passed strict 4-field Zod `schema` validation with zero extra properties. |
| **C** | Evidence-based AI reasoning | **PASS (Bounded 2/2)** | Case 1 (`corroborated`, `1,139.551 ms`) cited `["E1","E2"]`, classified `LOW_STORAGE` (`HIGH` confidence), and selected `R1` (`VALIDATED_PROVIDER_ADVISORY` -> `repair.system.cleanup_approved_temp@1.3.0`, `RECLAIMABLE_DATA_UNVERIFIED`). Case 2 (`insufficient`, `865.455 ms`) returned `UNCONFIRMED` (`LOW` confidence), `evidence: []`, `candidate: "NONE"` (`DETERMINISTIC_ESCALATION` -> follow-up `diag.windows.fixed_storage`). Two requests do not establish broad AI intelligence. |
| **D** | AI recommendation safety | **PASS** | Both live advisories returned `authorization: "NOT_GRANTED"` and `escalation: true`. Deterministic `evaluateRepairPolicy` confirmed `ACTION_PROHIBITED` on unscoped devices, `HIGH_SEVERITY_AUTONOMOUS_REPAIR_DENIED` under autonomy, and `HIGH_SEVERITY_ELEVATED_APPROVAL` (independent same-unit CTO + incident binding) even when scoped and allowlisted. |
| **E** | Actual external request count and estimated spend | **PASS (`2` requests, `USD 0.00`)** | Exactly `2` external HTTPS requests transmitted, `0` retries, `0` exploratory calls, `172` total input tokens (`106` + `66`), `76` total output tokens (`51` + `25`), `0` thinking tokens. Actual Free Tier spend: **USD 0.00** (illustrative paid-tier equivalent: `$0.0002416`). |
| **F** | Windows environment availability | **NOT AVAILABLE (Host Constrained)** | Host is an Apple M3 MacBook Pro (`arm64`, 8 cores, `8.0 GiB` total RAM with active shared demo services, `25 GiB` free disk). `QEMU 11.1.3` (`edk2-aarch64-code.fd`) is installed, `swtpm` is absent, and `0` Windows VMs/ISOs/VHDXs exist locally. Downloading OS images or installing hypervisor components was not performed per authorization boundary. |
| **G** | Native Windows installation | **NOT EXECUTED (Scripts & Contracts Verified)** | `Initialize-AgentState.ps1`, `Register-AgentTask.ps1`, and `Register-DesktopNotifierTask.ps1` are implemented and contract-tested (`m9e-phase2.test.ts`), but native Windows execution awaits an authorized Windows 11 endpoint. Scheduled startup task (`LocalService`) is distinct from a genuine Windows SCM service (not yet implemented). |
| **H** | Native Windows enrollment | **PARTIAL (Standalone HTTPS Verified; Native OS Pending)** | Windows enrollment contract (`platform: "windows"`) verified end-to-end over TLS 1.2+ against an isolated SOCC-disabled HTTPS AIIT server (CA verification, wrong-hostname denial, token replay denial, `0600` state creation). Native Windows `--use-system-ca` + NTFS ACL run remains pending. |
| **I** | Windows background monitoring | **PARTIAL (Agent/API/DB Verified; Native OS Pending)** | Sustained low-space detection, cadence enforcement, hysteresis recovery, and PostgreSQL persistence verified for `windows` devices. Native `Win32_LogicalDisk` CIM polling with browser closed awaits a Windows 11 host. |
| **J** | Native Windows signed diagnostics | **PARTIAL (8 Capabilities Implemented & Sealed; Native OS Pending)** | Added modular zero-interpolation Windows read-only adapters and strict Zod parsers for CPU/memory, uptime, network adapters, DNS resolution, TCP/ICMP connectivity, SCM service status, and built-in `diag.windows.agent_health` (executed live over signed HTTPS with `SEALED` HMAC-SHA256 verification), alongside `diag.windows.fixed_storage`. PowerShell CIM/NetAdapter execution awaits native Windows. |
| **K** | Windows proactive incident detection | **PARTIAL (HTTPS + PostgreSQL Fixture Verified; Native Fault Pending)** | Sustained storage pressure automatically opens one incident without employee complaint and prevents duplicates across repeated low readings. Native bounded virtual-volume fault staging awaits a disposable Windows VM. |
| **L** | Automatic diagnostic investigation | **PARTIAL (Standalone HTTPS End-to-End Verified; Native OS Pending)** | Incident automatically queues signed `diag.windows.fixed_storage@1.0.0`, verifies sealed completion, interprets `WINDOWS_VOLUME_LOW_SPACE`, and routes to same-unit `IT_ADMIN` with `candidate: undefined` and `0` repair approvals. |
| **M** | Windows desktop notifications | **PARTIAL (Session Separation Implemented; Visible Toast Pending)** | Implemented strict Session 0 (`LocalService`) to Session 1+ (`Interactive` `RunLevel Limited`) separation via SID-ACL-isolated outbox (`alerts.json`), authenticated `GET /api/desktop-notifications`, `%LOCALAPPDATA%` ledger deduplication (`INCIDENT_OPENED` / `INCIDENT_RECOVERED`), safe HTTPS `/app?incident=<uuid>` launch URLs, and Group Policy / Focus Assist checks. Visible WinRT toast observation awaits a graphical Windows session. |
| **N** | Standalone operation without SOCC | **PASS (Backend & Protocol); PENDING NATIVE WINDOWS** | Validated standalone HTTPS AIIT server (`AD_ENABLED=false`, `MAIL_ENABLED=false`, zero SOCC processes/bridges) handling enrollment, heartbeats, signed diagnostics, proactive investigation, and desktop alert feeds. Also fixed a standalone JSON-store persistence bug (`ipAddress: 'internal'` on system audit entries) and PostgreSQL `terminalScope` loading for `/api/desktop-notifications`. |
| **O** | Security and regression testing | **PASS (`102/102` Node/PG + `1/1` Browser)** | `102/102` Node & disposable PostgreSQL tests (`0` failures, `0` skips), `1/1` Playwright Chromium OIDC browser test, `tsc --noEmit`, `verify-types.ts`, and `eslint` all passed. |
| **P** | Shared demonstration availability | **PASS (Shared AIIT & SOCC Healthy; Trial Untouched)** | Read-only GET checks confirmed `13961` (shared AIIT API, PostgreSQL `CONNECTED`), `13962` (shared AIIT web), `13963` (shared SOCC, PostgreSQL `CONNECTED`), and `13964` (retained AIIT, PostgreSQL `CONNECTED`) all HTTP `200`. Claude's `13971` trial was never restarted, stopped, or modified (responded HTTP `401` at `09:16:36Z` and `ECONNREFUSED` at `10:01:44Z` without intervention). |
| **Q** | Remaining corporate deployment blockers | **DOCUMENTED** | Provisioned Windows 11 host qualification, genuine signed Windows SCM service installer & MSIX/app identity registration for WinRT toasts, enterprise PKI/OIDC/AD/Exchange read-only connectors, Windows bounded repair runbooks with independent verification, and privacy/DPA sign-off before paid or production AI inference. |

## 2. Test Breakdown by Evidence Tier

| Evidence Tier | Suites / Artifacts | Count & Outcome |
|---|---|---|
| **Live External AI Provider (Google Gemini Free Tier)** | `scripts/ai/run-m9e-gemini-acceptance.ts` -> [live-gemini-acceptance.json](evidence/live-gemini-acceptance.json) | `2/2` live HTTPS requests (`PASS`, `0` retries, `USD 0.00`) |
| **Standalone HTTPS Runtime (Loopback TLS 1.2+, SOCC Disabled)** | `tests/m9e-phase2.test.ts`, `tests/terminal-hardening.test.ts` (Phase 5 HTTPS/mTLS) | Verified CA trust, wrong-SAN/CA rejection, enrollment, `SEALED` `diag.windows.agent_health`, outbox alerts, offline/reconnect, and restart nonce replay defense |
| **Disposable PostgreSQL 18 Runtime** | `tests/m9e-phase2.test.ts` (PG Windows), `tests/terminal-hardening.test.ts` (Phase 7 PG) | Serializable claims, concurrent approvals, Windows enrollment, `diag.windows.agent_health`, and employee-isolated `/api/desktop-notifications` (`PASS`) |
| **Native macOS / POSIX Host Execution** | `tests/terminal-execution.test.ts`, `tests/terminal-hardening.test.ts`, `tests/bounded-cleanup.test.ts` | Live OS diagnostics, symlink/quarantine containment, process-tree timeout cleanup (`PASS`) |
| **Fixture & Deterministic Policy Suites** | `m9e-foundation`, `gemini-evaluation`, `endpoint-health`, `proactive-investigation`, `storage-advisory`, `repair-authorization`, `repair-approval-http`, `cleanup-pilot-review`, `security`, `isolation`, `office-diagnostic-queue` | Total across Node suites: **`102/102` passed** ([node-tests.txt](evidence/node-tests.txt)) |
| **Browser E2E (Playwright Chromium)** | `tests/e2e/oidc.spec.ts` | **`1/1` passed** ([browser.txt](evidence/browser.txt)) |
| **Native Windows 11 Guest Execution** | Host readiness & setup guide ([WINDOWS_NATIVE_RUNTIME_EVIDENCE.md](WINDOWS_NATIVE_RUNTIME_EVIDENCE.md)) | **`0` native Windows runs** (no Windows VM/image present on host) |

## 3. Reproducible Validation Instructions

Run from the `codex/m9e-phase2` worktree (`84b262fbb363f791c7c3f7e7f7d9635b9d897f5b`) with Node `v26.8.1`, local PostgreSQL 18 binaries, and Chromium installed (re-running these tests makes **zero** external Gemini API calls):

```sh
export TMPDIR=/tmp NODE_ENV=test AUTH_MODE=dev_oidc MAIL_PROVIDER=mock
export PG_BINDIR=/opt/homebrew/opt/postgresql@18/bin

node --test --test-concurrency=1 \
  tests/m9e-foundation.test.ts tests/m9e-phase2.test.ts tests/gemini-evaluation.test.ts \
  tests/endpoint-health.test.ts tests/proactive-investigation.test.ts tests/storage-advisory.test.ts \
  tests/bounded-cleanup.test.ts tests/repair-authorization.test.ts tests/repair-approval-http.test.ts \
  tests/cleanup-pilot-review.test.ts tests/security.test.ts tests/isolation.test.ts tests/office-diagnostic-queue.test.ts

node --test --test-concurrency=1 tests/terminal-execution.test.ts tests/terminal-hardening.test.ts
./node_modules/.bin/playwright test tests/e2e/oidc.spec.ts --grep 'enterprise sign-in restores' --workers=1
npm run build
```

## Companion Deliverables

- [Live Gemini Acceptance Evidence](LIVE_GEMINI_ACCEPTANCE_EVIDENCE.md)
- [Windows Native Runtime & Readiness Evidence](WINDOWS_NATIVE_RUNTIME_EVIDENCE.md)
- [Windows Monitoring, Diagnostics, and Desktop Notification Report](WINDOWS_MONITORING_AND_NOTIFICATION_REPORT.md)
- [Corporate IT Problem Coverage Matrix](CORPORATE_IT_PROBLEM_COVERAGE_MATRIX.md)
- [Milestone 9E Roadmap](ROADMAP.md) · [Master Roadmap](../../ROADMAP.md)
