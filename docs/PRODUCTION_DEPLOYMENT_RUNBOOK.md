# AIIT Production Deployment Runbook

This runbook deploys the hardened AIIT v1.0 stack (`ingress`, `web`, `api`, `ollama`, `postgres`, `worker`) on a corporate Linux server using digest-pinned containers, loopback-only local AI inference, and strict TLS PostgreSQL verification.

> **Scope note:** Corporate pilot authorization remains separately gated on Windows 11 hardware validation, Apple Developer ID `.pkg` signing/notarization, an external backup/restore drill, and approved corporate IdP/SMTP credentials.

> **Open before a real go-live:** corporate sign-in is still locked to test identity providers. `readEnterpriseSettings` accepts only loopback addresses and refuses `OIDC_CLIENT_SECRET`, so with a corporate `OIDC_ISSUER_URL` this stack does not let anyone sign in. `dev_oidc` must never be used instead: it signs in anyone who types a known email address. Lifting that lock, real SMTP, and the first roles, business units and users of an empty PostgreSQL database each need the owner's decision.

---

## 1. Server Prerequisites

- **OS:** Linux x86_64 (Ubuntu 24.04 LTS or RHEL 9+) with Docker Engine 26+ and Docker Compose v2.
- **Sizing (CPU / RAM / Disk):**
  - **16 GB+ RAM (recommended corporate server):** 4+ vCPU, 16 GB RAM, 60 GB SSD — runs `qwen2.5:7b` locally (`OLLAMA_MEMORY_LIMIT=8G`).
  - **8 GB RAM (constrained pilot host):** 4 vCPU, 8 GB RAM, 40 GB SSD — set `AIIT_LOCAL_LLM_MODEL=qwen2.5:3b` and `OLLAMA_MEMORY_LIMIT=4G`.
  - **24–32 GB+ RAM (high-capacity server):** 8+ vCPU, 32 GB RAM, 100 GB SSD — supports `gemma3:12b` (`OLLAMA_MEMORY_LIMIT=16G`, `AIIT_LOCAL_LLM_CTX=4096`).
- **Network & Firewall:**
  - Expose only TCP `443` (`ingress`) to the corporate LAN/VPN.
  - Keep PostgreSQL (`5432`), Ollama (`11434`), Web (`3000`), and API (`4000`) closed on the host firewall (none are published by `docker-compose.prod.yml`).
- **Certificates:**
  - Server TLS certificate + key for `APP_PUBLIC_HOST` in `infra/production/certs/ingress/`.
  - Private CA (`ca.pem`) and PostgreSQL server cert/key (`server.crt`, `server.key`, owned by UID/GID `70:70`, `chmod 600 server.key`, SAN matching `postgres`) in `infra/production/certs/postgres/`.
  - Corporate CA bundle in `infra/production/certs/ca.pem` (if using internal OIDC/LDAPS).

---

## 2. Configure Environment & Ingress

1. Copy the template and lock permissions:
   ```bash
   cp infra/production/.env.production.example infra/production/.env.production
   chmod 600 infra/production/.env.production
   ```
2. Populate all `REPLACE_WITH_*` values in `infra/production/.env.production`:
   - Bind `AIIT_API_IMAGE`, `AIIT_WEB_IMAGE`, and `AIIT_WORKER_IMAGE` to the exact scanned digests from the release `aiit-production-image-evidence` artifact (0 Critical / 0 High under Grype).
   - Generate two distinct 64-character URL-safe tokens for `WEB_PROXY_TOKEN` and `WEB_API_PROXY_TOKEN`.
   - Use a dedicated non-fixture PostgreSQL role (never `postgres` or `aiit_test`) and keep `sslmode=require&sslaccept=strict&sslcert=/run/certs/postgres-ca.pem` on `WORKER_DATABASE_URL`.
3. Put the server certificate and key in `infra/production/certs/ingress/` as `tls.crt` and `tls.key`. The included `infra/production/Caddyfile` terminates HTTPS with them and adds the authenticated ingress token.

---

## 3. Start the Stack & Pull the Local Ollama Model

```bash
docker compose \
  --env-file infra/production/.env.production \
  -f infra/production/docker-compose.prod.yml \
  up -d
```

Pull the configured local model into the co-located Ollama sidecar (one-time download; afterwards inference runs 100% offline with `OLLAMA_NO_CLOUD=1`):

```bash
source infra/production/.env.production
docker compose \
  --env-file infra/production/.env.production \
  -f infra/production/docker-compose.prod.yml \
  exec ollama ollama pull "${AIIT_LOCAL_LLM_MODEL:-qwen2.5:7b}"
```

Verify the model is installed locally:

```bash
docker compose \
  --env-file infra/production/.env.production \
  -f infra/production/docker-compose.prod.yml \
  exec ollama ollama list
```

---

## 4. Database Migrations

The one-shot `migrate` service applies new migrations over verified TLS on every `up`, before the API and worker start. PostgreSQL has no published port, so `prisma migrate deploy` from the host cannot reach it. The service records migrations in the same table and format as Prisma. After a failed migration it stops and names it, and the API and worker do not start:

```bash
docker compose \
  --env-file infra/production/.env.production \
  -f infra/production/docker-compose.prod.yml \
  logs migrate
```

To let the API use PostgreSQL as well, set `API_STORAGE_MODE=postgres` in `.env.production` and run `up -d` again. The JSON data is not copied over by this switch.

Verify worker startup logs confirm `WORKER_READY` (and zero `WORKER_STARTUP_FAILED` events):

```bash
docker compose \
  --env-file infra/production/.env.production \
  -f infra/production/docker-compose.prod.yml \
  logs --tail=50 worker
```

---

## 5. Verify Health & Integration Diagnostics

1. **Container health:**
   ```bash
   docker compose \
     --env-file infra/production/.env.production \
     -f infra/production/docker-compose.prod.yml \
     ps
   ```
2. **API health (via authenticated HTTPS ingress):**
   ```bash
   curl -fsS "https://${APP_PUBLIC_HOST}/api/health" | jq '{aiProviderMode, aiOrchestrator: .components.aiOrchestrator}'
   ```
   Confirm `aiProviderMode` is `"live-local-llm"` and `provider` is `"local-llm-runtime"`.
3. **Integration diagnostics (authenticated IT Admin / CTO session):**
   ```bash
   curl -fsS -H "Cookie: <admin-session-cookie>" \
     "https://${APP_PUBLIC_HOST}/api/integrations/diagnostics" | jq .
   ```
   Confirm zero `error` findings for OIDC, PostgreSQL, and Local Ollama.

---

## 6. PostgreSQL Backup & Restore Drill

### Encrypted / Checksummed Logical Backup
```bash
BACKUP_DIR="/var/backups/aiit/$(date -u +%Y%m%dT%H%M%SZ)"
mkdir -p "$BACKUP_DIR" && chmod 700 "$BACKUP_DIR"

docker compose \
  --env-file infra/production/.env.production \
  -f infra/production/docker-compose.prod.yml \
  exec -T postgres pg_dump -U "$POSTGRES_USER" -d "$POSTGRES_DB" --format=custom \
  > "$BACKUP_DIR/aiit_prod.dump"

sha256sum "$BACKUP_DIR/aiit_prod.dump" > "$BACKUP_DIR/SHA256SUMS"
```

### Restore Verification Drill (Isolated Scratch DB)
```bash
sha256sum -c "$BACKUP_DIR/SHA256SUMS"

docker compose \
  --env-file infra/production/.env.production \
  -f infra/production/docker-compose.prod.yml \
  exec -T postgres createdb -U "$POSTGRES_USER" aiit_restore_drill

docker compose \
  --env-file infra/production/.env.production \
  -f infra/production/docker-compose.prod.yml \
  exec -T postgres pg_restore -U "$POSTGRES_USER" -d aiit_restore_drill --no-owner --exit-on-error \
  < "$BACKUP_DIR/aiit_prod.dump"

docker compose \
  --env-file infra/production/.env.production \
  -f infra/production/docker-compose.prod.yml \
  exec -T postgres psql -U "$POSTGRES_USER" -d aiit_restore_drill -c "SELECT count(*) FROM \"Ticket\";"

docker compose \
  --env-file infra/production/.env.production \
  -f infra/production/docker-compose.prod.yml \
  exec -T postgres dropdb -U "$POSTGRES_USER" aiit_restore_drill
```

---

## 7. Rollback Procedure

1. Stop application containers while keeping PostgreSQL running:
   ```bash
   docker compose \
     --env-file infra/production/.env.production \
     -f infra/production/docker-compose.prod.yml \
     stop web api worker
   ```
2. Update `AIIT_API_IMAGE`, `AIIT_WEB_IMAGE`, and `AIIT_WORKER_IMAGE` in `infra/production/.env.production` to the previous verified release digests.
3. If a schema migration must be reversed, restore the pre-upgrade dump verified in Section 6:
   ```bash
   sha256sum -c "$BACKUP_DIR/SHA256SUMS"
   docker compose \
     --env-file infra/production/.env.production \
     -f infra/production/docker-compose.prod.yml \
     exec -T postgres pg_restore -U "$POSTGRES_USER" -d "$POSTGRES_DB" --clean --if-exists --exit-on-error \
     < "$BACKUP_DIR/aiit_prod.dump"
   ```
4. Bring the stack back up and re-run Section 5 health checks:
   ```bash
   docker compose \
     --env-file infra/production/.env.production \
     -f infra/production/docker-compose.prod.yml \
     up -d
   ```
