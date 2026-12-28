# AIIT Production Readiness: Cutover Checklist

A short operator checklist for moving AIIT from the local development stack to production. The full step-by-step commands live in [PRODUCTION_DEPLOYMENT_RUNBOOK.md](PRODUCTION_DEPLOYMENT_RUNBOOK.md); this page lists what must be true before go-live and how to check it.

Keep real secrets out of the repository. Set them in the production secret store or `infra/production/.env.production`, never in `.env.example`.

---

## 1. Persistence

- [ ] Set `STORAGE_MODE=postgres`, `API_POSTGRES_ALLOWED_HOST` and a TLS `DATABASE_URL` for the application role (not the local `CHANGE_ME` URL). In the compose stack these are `API_STORAGE_MODE`, `API_POSTGRES_ALLOWED_HOST` and `API_DATABASE_URL`.
- [ ] Confirm the one-shot `migrate` service applied every migration in `apps/api/prisma/migrations/` (runbook §4): `docker compose ... logs migrate` ends with `Database is up to date`.
- [ ] Take an encrypted, checksummed logical backup, then restore it into an isolated scratch database and verify row counts (runbook §6).
- [ ] Schedule backups and record the retention period and who can restore.

**Check:** the API health route `GET /api/health` reports the PostgreSQL store, and the worker logs `WORKER_READY` with no `WORKER_STARTUP_FAILED`.

## 2. Auth and ingress

- [ ] Set `AUTH_MODE=oidc` with the corporate identity provider. `dev_oidc` must never run in production.
- [ ] Set `APP_PUBLIC_URL` to the public **HTTPS** origin. Cookies, CSRF and the cross-site Origin checks depend on it.
- [ ] Generate separate random tokens for `API_PROXY_TOKEN` / `WEB_API_PROXY_TOKEN` (backend hop) and `WEB_PROXY_TOKEN` (upstream hop), 32–128 URL-safe characters each.
- [ ] List only the exact proxy addresses in `API_TRUSTED_PROXY_IPS` and `WEB_TRUSTED_PROXY_IPS`.

**Check:** a request without the proxy token is refused, a cross-site `Origin` is refused, and sign-in completes through the identity provider.

## 3. Local AI brain

- [ ] Run Ollama on the server with `OLLAMA_NO_CLOUD=1` so nothing leaves the network.
- [ ] Install the trained model: `aiit-brain:3b`, or `aiit-brain:7b` on a server with more memory. Build it with `npm run ai:build-local-model -- --brain` from the GGUF in `ml/aiit-brain/models/`.
- [ ] Set `AIIT_AI_PROVIDER=local-with-fallback` and `AIIT_LOCAL_LLM_MODEL=aiit-brain:3b`. For a dedicated Ollama host, use its HTTPS RFC 1918 address with `AIIT_LOCAL_LLM_ALLOW_PRIVATE_LAN=1` and `AIIT_LOCAL_LLM_ALLOWED_HOSTS`.
- [ ] Gate a new model on the held-out evaluation before switching: `npm run ai:eval-brain` must report **ADOPT**.

**Optional v2 upgrade (Colab Pro):**

1. Run `npm run ml:dataset`, then `npm run ml:validate-dataset`. It must print `PASS` with 0 leakage.
2. Upload `train.jsonl`, `val.jsonl` and `dataset-manifest.json` to `MyDrive/aiit-brain`. Never upload `heldout_test.jsonl`.
3. Run `ml/aiit-brain/AIIT_Brain_QLoRA_ColabPro.ipynb`, then copy the GGUF to `ml/aiit-brain/models/`.
4. Rebuild with `npm run ai:build-local-model -- --brain`, then re-run `npm run ai:eval-brain`.

**Check:** every answer has `repairAuthorized: false`, and Ask AIIT answers offline with the network unplugged.

## 4. Tier 1 diagnostics and the endpoint agent

- [ ] Set `AIIT_PROACTIVE_MONITORING=1` for signed live telemetry and proactive alerts.
- [ ] Set `AIIT_CORPORATE_MAIL_DOMAIN` and `AIIT_CORPORATE_MAIL_HOST`, the defaults for mail checks when the employee names none. They must be public DNS names; internal names are refused by the SSRF guard.
- [ ] Enroll each endpoint agent with a one-time enrollment token. Agents run read-only probes only.
- [ ] Install the macOS companion:
  - Build `AIIT.pkg` with `bash apps/desktop/macos/build.sh --pkg`.
  - Install the LaunchAgent `apps/desktop/macos/launchd/com.upstra.aiit.companion.plist`, replacing `__HOME__` and `__PORTAL_URL__`.
  - The production plist passes only `--status` and `--portal`. Without `--autostart` the companion is strictly read-only and never starts or stops anything. `--autostart` is a local development aid, and it only works for a `127.0.0.1` or `localhost` portal.

**Check:** `/Applications/AIIT.app/Contents/MacOS/AIIT --check` prints the posture. Ask AIIT answers "Check my device status" with fresh readings and a "Verify in Terminal" command.

## 5. Tier 2 Server Ops (mail and DNS)

- [ ] Leave `AIIT_MAIL_ADAPTER=dry-run` and `AIIT_DNS_ADAPTER=dry-run` until every check below passes on the lab simulators.
- [ ] Mail: set `AIIT_MAIL_ADAPTER=postfix-fail2ban` and `AIIT_POSTFIX_SENDER_ACCESS_MAP` (default `/etc/postfix/aiit_sender_access`).
- [ ] DNS: set `AIIT_DNS_ADAPTER=cloudflare` with a token scoped to one zone (`CLOUDFLARE_API_TOKEN`, `CLOUDFLARE_ZONE_ID`), or `AIIT_DNS_ADAPTER=bind` with `BIND_SERVER` (an IP) and `BIND_NSUPDATE_KEY_PATH`.
- [ ] Set `AIIT_PROTECTED_IPS`, a comma-separated list of IPs or CIDRs that may never be banned: office egress, partners, monitoring and the mail relay. Internal ranges are protected anyway.
- [ ] Rehearse each operation end to end on one low-risk target:
  1. Dry-run.
  2. Snapshot, with a `manifestDigest`.
  3. Approval by a **different** `IT_ADMIN` or `CTO`. Self-approval must be refused, and approvals expire after 15 minutes.
  4. Execute.
  5. Verify.
  6. Roll back.
  7. Confirm the audit log entry.
- [ ] Confirm that a selective queue clear quarantines mail with Postfix `hold` (recoverable), and that deleting the apex `SOA`, `NS` or the last `MX` is refused.

**Check:** the **Server Ops (Mail & DNS)** tab is visible only to IT and CTO users, and every executed operation has a matching rollback snapshot.

---

## Final gate before go-live

Run each of these and confirm it passes:

| Check | Command |
|---|---|
| Types and lint | `npm run typecheck`, `npm run lint` |
| Build | `npm run build` |
| Unit and security tests | `NODE_ENV=test npm test`, `NODE_ENV=test npm run test:security` |
| Database and staging | `npm run test:db`, `npm run test:staging` |
| Browser | `npm run test:e2e`, `npm run test:e2e:postgres` |
| Dataset and desktop | `npm run ml:validate-dataset`, `npm run desktop:build:macos` then `AIIT --check` |
