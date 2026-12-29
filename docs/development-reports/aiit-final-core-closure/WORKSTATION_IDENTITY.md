# Lab workstation identity and threat model

The SOCC server owns the fixed lab seat `employee-001` and `workstation-001`. The AIIT application maps it to active employee `FIC-001` in `OFFICE-ALDER`. Its virtual desktop relies on a dedicated management-plane channel so the employee can reach support while the VM's office network has a fault. Endpoint enrollment, native command execution, and boot attestation belong to the existing terminal architecture.

## Request flow and authorization

1. SOCC's workstation page requests a launch from its own loopback server. The server requires its exact browser Origin, uses the configured loopback AIIT destination, authenticates to the AIIT launch endpoint with a dedicated server credential, and rejects redirects.
2. AIIT web issues a signed assertion with a 30-second deadline and an exact audience. It validates the signature, purpose, issuer, expiry, fixed device/employee/SBU tuple and nonce. It consumes the nonce once and redirects to a clean URL. The browser receives an HttpOnly, SameSite=Strict, API-path cookie for up to one hour. Signing credentials remain in the two server processes. The web process incorporates a fresh launch epoch at startup.
3. The iframe reuses Ask AIIT, request history, notifications and confirmation through the workstation API prefix. Chromium enforces exact-origin framing and a path-scoped `connect-src`. All other AIIT pages preserve framing denial. Both parent and child check the message sender's origin and window. Prepared text is delivered as an unsent draft.
4. AIIT verifies the signed context and exact configured host before routing protected requests. A method-and-route allowlist applies to the prefix. The canonical API resolves the existing OIDC session, then checks the active employee role, immutable ID and SBU. It binds the first accepted account session digest to the launch grant within the API process. Existing CSRF, origin checking, per-ticket ownership, workflow authorization and audit handling continue inside the same API handlers and storage transactions.
5. Standalone AIIT keeps its normal OIDC and role workflows. The existing top-level OIDC pop-up authenticates on that surface. Logout revokes the AIIT session, and the parent creates a fresh frame for the next sign-in. The API denies the previous revoked session even if the context cookie remains present.

| Threat | Control |
| --- | --- |
| Trusting a browser-supplied seat, employee, SBU or header | Server-signed fixed scope verified in the API. Employee identity comes from OIDC and the live application account. |
| Missing, malformed, expired, tampered or replayed launch | Signature and scope validation, one-time nonce, short deadline, web boot epoch and capacity cap. |
| Employee from another seat or SBU, staff session, disabled account or a different session for the same employee | Role, active status, immutable ID, SBU and bound session digest checks on the API request. |
| Same-browser request to a terminal, repair or administrative endpoint | Endpoint and method allowlist plus existing authorization policies. The standalone portal remains independently authenticated. |
| Embedded page on an unapproved origin, cross-origin writes or forged desktop messages | Exact CSP, signed cookies, existing CSRF checks and exact origin/source-window validation. |
| Revoked lab workstation configuration | Disable `AIIT_LAB_WORKSTATION_ENABLED` or rotate the launch key and restart only the approved isolated processes. Issuance and API verification fail closed without lab opt-in and a valid key. |

This is a single-seat, single-process lab preview. Its SOCC origin represents the local lab launcher, and local users with access to that origin can request a launch for the fixed seat. The launch alone conveys no employee data or authority. Browser storage and issuer sessions crossing untrusted loopback services remain outside this topology. The API's per-grant session binding is process-local. An API restart can rebind a still-valid context only to the same active assigned employee. Atomic coordinated restart of the isolated preview rotates the key and invalidates old grants. A shared or enterprise deployment needs the reviewed managed-device and boot identity, durable session binding if scaled, and individual revocation.

Implementation lives in `apps/web/src/server.ts`, `apps/web/public/workstation-embed.js`, `packages/shared/src/workstation-context.ts`, `apps/api/src/app.ts`, and the paired SOCC `server.mjs`, `public/workstation.js` and `live-lab/connected-preview.mjs`. Network, native terminal and production trust are described in the [existing AIIT security architecture](../../SECURITY.md) and [terminal readiness report](../native-enrollment-9b/REPORT.md).
