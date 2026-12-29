# 12. REMAINING_WORK — Known Limitations, Deferred Gates & Next Milestones

- **Date:** 2026-11-24

---

## 1. Synthetic Infrastructure vs. Real Enterprise Protocol Boundaries

While SOCC and AIIT now provide a complete, verified end-to-end synthetic office loop across all 28 scenarios, the following distinctions remain by design:

1. **Logical vs. Full Protocol Services in SOCC:**
   - **Real Protocol Listeners in SOCC (`lab.mjs`):** Loopback UDP DNS (`office.test`) and loopback TCP SMTP (`220`/`250`/`421`).
   - **Real Protocol Listeners in AIIT (`scripts/synthetic/office.ts`):** Disposable PostgreSQL (`18.6`), loopback OIDC Code+PKCE identity provider, and X.509 TLS SMTP sink.
   - **Logical State Models in SOCC (`office.mjs`, `server.mjs`):** Wi-Fi, DHCP leases, VPN tunnels, workstation disk/app/update states, printer queues, file/backup/database server availability, power alarms, and SOCC's `/api/integration/directory-check` and `/api/integration/mail-check` endpoints are deterministic state models rather than full Samba AD DC / LDAPS, Dovecot IMAP, or virtualized L2/L3 network namespaces.
   -*(Note: AIIT's Day 13 Docker Compose lab under `infra/synthetic-enterprise/` provides real Samba AD DC + LDAPS + Keycloak federation, which remains at status `PARTIAL` solely due to upstream Red Hat UBI 9 / Debian Trixie container base image CVEs flagged by `grype --fail-on high`.)*

2. **Deferred Live Gemini LLM Evaluation Workstream (Decoupled in Stage 7A):**
   - `DeterministicMockAIOrchestrator` and the deterministic blinded SOCC classifier (`classifyBlindedObservation`) remain the active runtime providers (`USD 0.00` external API cost).
   - Live Gemini model runtime/shadow integration (Stage 6B.3) remains **`PENDING / NO-GO`** until the owner authorizes a separate Free Tier evaluation for the 6 remaining unobserved Stage 6B.2R.2 cases, bounded HTTP 503 retry handling, facility-wide incident classification tuning, and independent hidden-dataset acceptance.

3. **Real Corporate Infrastructure Integration (Production Gate):**
   - All real corporate Active Directory, corporate Exchange/SMTP relay, corporate Keycloak/SSO, and production network access remain strictly **disabled and prohibited** under `docs/security/OFFICE_INFRASTRUCTURE_ISOLATION_POLICY.md` until explicit owner authorization, independent security review, and `development -> main` promotion.

---

## 2. Recommended Next Development Milestone

1. **Day 15 — Synthetic Acceptance and Release-Candidate Evaluation:**
   - Package the integrated AIIT + SOCC verification bundle (including the 28-scenario runner, 10–300 progressive stress runner, 19-category security audit runner, and 23 Chromium UAT screenshots) as the formal synthetic release-candidate evaluation evidence.
2. **Optional Container Base Image Update for Day 13 Lab:**
   - When upstream Red Hat UBI 9 / Keycloak and Debian Trixie patch the base image packages flagged by Grype `0.122.1 --fail-on high` (or when risk exception `AIIT-SYNTH-EXC-001` is formally signed by the owner), re-run the Day 13 containerized Samba AD / Keycloak lab and proceed to Day 14.
