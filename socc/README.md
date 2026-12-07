# SOCC — Synthetic Office Control Center

**1.0.0-rc.1 | Milestones 03–15 implementation package | local release candidate**

SOCC is a permanent, independent companion to the AI IT Support System (AIIT). It creates controlled IT problems in a synthetic office and records how an integration responds. It does not operate real devices, change network settings, access enterprise credentials, send external mail or run arbitrary commands. GitHub publication (milestone 16) is deliberately excluded.

## Quick start (Mac, Linux, Windows)

1. Extract the ZIP into a new folder outside AIIT. Keep your prior version and `data/` as a backup. Requires Node.js 22+; no npm packages required.
2. Open Terminal in the extracted `synthetic-office-control-center` directory and run `npm start`.
3. Open http://127.0.0.1:7070 in your normal web browser.
4. In a second terminal in that folder, run `cat data/operator-token` (PowerShell: `Get-Content data/operator-token`). Paste the access code into the login screen. The separate integration token is stored in `data/integration-token`. Do not share either code or commit `data/`.
5. Use Office builder to set employee/business-unit/department counts. Create a problem, select its impact and target, then inspect the Incident monitor. Restore a problem or all problems with the operator controls. Automatic testing and saved scenarios are optional. Evaluation provides exports; Training has guided examples.
6. Stop SOCC with Ctrl+C. Restart via `npm start`. Automation never automatically resumes after a restart.

## Upgrade from 0.2

Stop the old application, back up its entire directory, and copy its `data/` directory into this new folder. Do not copy over any source files. Existing incidents and logs are retained; legacy incidents have no employee-scope evidence. A fresh default synthetic office is created when none exists. Old incidents may need manual restoration before changing the office. Do not run two versions on the same data. If port 7070 is busy, stop the other app or set `PORT` (e.g. `PORT=7071 npm start`, then use that address).

## Verification

`npm test` runs dependency-free API, security, persistence, protocol, scenario, localization and stress tests. See `verification.txt` for captured results. `node --check public/app.js` and `node --check public/workspace.js` check browser JavaScript syntax. For optional full browser acceptance, install Playwright in a separate Python environment (`python -m pip install playwright`, `python -m playwright install chromium`), then `python scripts/browser-check.py` from the project root. Set `CHROMIUM_PATH` only if using a locally installed Chromium. The execution environment blocked localhost navigation in Chromium; browser acceptance is not claimed. See `docs/ACCEPTANCE.md`.

## Local safety and maintenance

- HTTP and protocol listeners bind only to 127.0.0.1. No CORS or forwarding. Never expose this application on the public Internet, reverse-proxy it to production, or run on a shared untrusted machine. No TLS, centralized authentication, tamper-proof audit or multi-tenant support.
- Operator and integration credentials are distinct. API repairs are allowlisted and are synthetic only. Integration cannot create faults, change inventory or read expected answers. Emergency stop prevents new faults, integration repair and escalation; manual restore remains available. Acknowledgements and claims are client-reported metadata, not independent proof of AI reasoning.
- Shared infrastructure outages affect the whole configured office. Employee/workstation/department issues have explicit scopes. DNS has a real UDP A-record responder for `office.test`. SMTP has a real TCP greeting/EHLO/NOOP fixture, not a full mail server. Directory and mailbox checks are state-based, not LDAP, Kerberos, AD, IMAP or real password authentication. Other device/network/asset faults are state-based. No real routing/firewall/OS modifications occur.
- Configurable 1–1000 employees, 1–10 business units, 1–10 departments per unit; each department must have at least one employee. One active office at a time, up to 20 saved office profiles, 50 saved scenarios, 500 runs. Up to 300 active incidents and 2500 historical incidents. 28 supported fault types; custom scenarios combine these, not arbitrary faults. The UI lists first 100 matching inventory records; filter by ID/name to find more.
- State is local JSON, written atomically using same-directory temporary file + rename; not a durable database transaction/fsync guarantee. Use one process per directory. Stop SOCC before copying `data/` for backup. If startup reports a stale `writer.lock`, verify no SOCC process uses the directory, back up data, then remove only that lock file. Never delete it while SOCC is running. Archive resolved incident history through Evaluation; a local archive file is written before history is cleared. Monitor disk space and keep backups; audit logs are not tamper-evident.
- Set `SOCC_DATA_DIR`, `SOCC_TOKEN`, `SOCC_OPERATOR_TOKEN` and `PORT` through local environment variables if needed; use unique random secrets. No secrets ship in the ZIP. All generated employee emails use `office.test`.

## AIIT integration

The integration API and reference client are implemented. Actual AIIT code was not available in this workspace; no AIIT files were modified, no end-to-end AIIT run was performed, and no AI model performance numbers are claimed. See `docs/INTEGRATION.md`. Run `node scripts/demo.mjs` with SOCC running for a read-only connectivity demonstration. Use the reference client as a starting point for AIIT's sandbox adapter, preserving its existing approved architecture and authorization policies.

## Release decision

This is an independently tested local release candidate, **not a production-ready enterprise digital twin**. Full enterprise protocol services, actual AIIT end-to-end testing, comprehensive UI/browser UAT, full office-task catalog and independent security review remain outstanding. Do not push to GitHub until the owner accepts the final scope and validation.

## AIIT connection candidate
See [docs/AIIT-CONNECTION.md](docs/AIIT-CONNECTION.md). With SOCC running at its default port, run `sh bridge/start-connected.sh "/absolute/path/to/AIIT"` in a second terminal. This targets the reviewed AIIT development commit and launches its disposable synthetic office. The bridge performs ticket intake, independent recovery verification, and status reporting. It does not autonomously repair faults or approve requests. Actual AIIT execution and browser acceptance remain pending; see `verification-connected.txt` for contract/regression test evidence.
