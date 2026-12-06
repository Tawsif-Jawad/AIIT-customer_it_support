# User-consented safe auto-fix: handoff

Branch `feat/user-consented-autofix`, off `feat/desktop-tray-companion` (af6bd5f).

## Try it locally
    AIIT_DEV_USER_CONSENT_FIXES=1 npm run dev:live
    AIIT_DEV_USER_CONSENT_FIXES=1 npm run dev:agent
The flag must be set for both the API and the agent, and it only works with dev sign-in (`AUTH_MODE=dev_oidc`) outside production. It turns on self-service for three runbooks: DNS flush, the company app cache and the browser cache. With your device enrolled and assigned to you, open http://127.0.0.1:3000/app as that employee.

When the device has an open LOW or MEDIUM incident with a matching fix, a Permission Card appears in the Device Health banner. The matches are:
- network: DNS flush
- storage: app cache
- CPU or memory with Chrome or Edge on top: browser cache
- CPU or memory with Outlook or Mail on top: mail cache (needs an allowlist entry; the dev flag does not cover it)
- an audio service problem: audio reset (needs an allowlist entry; the dev flag does not cover it)

The same card appears under Ask AIIT device answers. The steps are: Preview Safe Fix, then Approve & Run Safe Fix, then Running, then Verifying, then "Fixed — Ready for you to check". If the fix fails it hands off to IT. The DNS fix also needs `AIIT_AGENT_REPAIR_DNS_PROBE_HOST`. The app cache fix needs `AIIT_AGENT_CORPORATE_CACHE_ROOT`.

## Four new runbooks (all 1.0.0, disabled by default)
| Runbook | Self-service | What it does | Readback |
|---|---|---|---|
| `repair.browser.clear_safe_cache` | eligible | Only when the browser is closed, moves Chrome/Edge `Cache` and `GPUCache` folders into a sibling `.aiit-quarantine`, which can be reverted | Quarantine matches the reviewed digest and a fresh folder exists |
| `repair.audio.reset_service` | eligible | Restarts `coreaudiod` (macOS), `pipewire`/`pulseaudio` user unit (Linux) or `Audiosrv` (Windows) | Service is running again |
| `repair.mail.clear_safe_cache` | eligible | Only when the mail app is closed, quarantines the Outlook temp/attachment cache or the Apple Mail Downloads folder | Same as the browser cache |
| `repair.network.reset_vpn_tunnel` | **IT/CTO only** | Disconnects and reconnects the named VPN with `scutil --nc`, `nmcli` or `rasdial`, and restores the connection if a step fails | Connected, and the gateway DNS name resolves |

`flush_dns_cache` and `app.clear_safe_cache` are now also self-service eligible. Wi-Fi, the print spooler, VPN and temp cleanup can never be added to the self-service list. The cache runbooks refuse any folder holding something that looks personal: cookies, login data, key3/key4, bookmarks, history, places, .pst/.ost/.olm/.mbox/.emlx, keychain, credential or token files. They never follow links and never delete anything.

## USER_CONSENTED_LOW_RISK boundary
Code: `packages/shared/src/repair-policy.ts` (`evaluateUserConsentedRepair`) and `apps/api/src/user-consented-repair.ts`.
- **AI cannot authorize:** AI output is never an input to the gate, and every view carries `repairAuthorized: false`.
- **Who and what qualifies:** the device must be assigned to the signed-in requester, in the requester's business unit, and not revoked or emergency-stopped. The incident must be open, on that device, and LOW or MEDIUM. Any open HIGH storage incident on the device also blocks self-service.
- **Policy:** the runbook must be on `userConsentedAllowlist`, set by `AIIT_USER_CONSENTED_REPAIR_ALLOWLIST` or the policy file. It must also be scoped-active for that device (`AIIT_SCOPED_RUNBOOK_ACTIVATION`) or covered by the dev flag.
- **Consent:**
  - A signed read-only dry run produces the digest.
  - Approving needs the exact digest plus a single-use 48-hex nonce, stored hashed.
  - The consent lasts 15 minutes and is bound to the device, runbook version, parameters, digest, incident, manifest job and requester. It is audited.
- **Dispatch:** it is re-gated immediately before signing. An expired, already-dispatched or tampered consent is refused, and so is a stale manifest. It dispatches exactly once.
- **Verify:** after the agent's own check, the server queues a separate read-only verify job. Only that job's success shows "Fixed". A failure is audited and handed to IT.
- **Audit trail:** `USER_CONSENTED_REPAIR_PREVIEW_REQUESTED`, `_APPROVED`, `_DISPATCHED`, `_VERIFIED`, `_FAILED`, `_DENIED`, `_CONFIRMED_BY_USER` and `_HANDED_OFF`.
- **Endpoints:** POST `/api/device-health/incidents/{id}/prepare-safe-fix`, POST `.../consent-fix`, GET `.../safe-fix` and POST `.../safe-fix/feedback`. Records are stored as JSON in `device.capabilities.userConsentedRepairs`, which works the same on both stores and needs no migration.

## File map
- `packages/shared/src/corporate-runbooks.ts`: new actions and the self-service eligible list.
- `packages/shared/src/repair-policy.ts`: the self-service gate, the allowlist and the dev flag.
- `packages/shared/src/terminal-contracts.ts` and `apps/api/src/persistence-schema.ts`: the `ALLOWED_USER_CONSENTED` policy decision.
- `apps/worker/src/safe-app-cache.ts` (new): browser and mail cache quarantine.
- `apps/worker/src/corporate-repair.ts`: the browser, mail, audio and VPN adapters.
- `apps/api/src/user-consented-repair.ts` (new): preview, consent, dispatch gate, state machine and handoff.
- `apps/api/src/terminal-service.ts`: `createUserConsentedJob` and the consent gate at dispatch.
- `apps/api/src/app.ts`: the routes, the `safeFix` view on `/api/device-health`, and hooks on the agent claim and complete calls.
- `apps/web/public/safe-fix.js` (new): the Permission Card. The card's wiring is in `insights.js`, `assistant.js` and `design.css`, and `apps/web/src/server.ts` serves the script.
- Tests:
  - `tests/user-consented-repair.test.ts` (new, 16 tests).
  - `tests/e2e/safe-fix.spec.ts` (new, 3 tests).
  - `tests/terminal-hardening.test.ts`: the sample now uses the first allowed value of each parameter.

## Verification
- typecheck, lint, build and `prisma validate`: pass.
- `LC_ALL=C LANG=C TMPDIR=/tmp npm test`: 527/527 pass. That includes the JSON and PostgreSQL end-to-end runs and all the policy denials.
- `AIIT_E2E_PORT=4183 npx playwright test`: 48 passed, 7 skipped.
- dev:live restarted with `AIIT_DEV_USER_CONSENT_FIXES=1`. `/app` returns 200 and the health check reports `aiProviderMode` as `live-gemini`.

## Not verified
- None of the fixes has been run against a real host. The tests mock every OS command or point it at temporary folders.
- On macOS, the audio restart (`launchctl kickstart system/...`) needs root. An agent running as the user will report it as failed, and the card hands the issue to IT.
- The Windows adapters were checked against mocked commands only.
- Firefox and Thunderbird are not included, because their profile folder names are random.
