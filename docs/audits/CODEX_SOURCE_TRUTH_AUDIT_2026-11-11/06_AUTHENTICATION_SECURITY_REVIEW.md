# Authentication and security

| Control | Verified behavior and limits |
|---|---|
| Trust configuration | Single configured issuer and client. `apps/api/src/enterprise-auth.ts:86-208` validates issuer/public URL, requires HTTPS except explicit nonproduction loopback, prevents redirected discovery fetches, checks issuer endpoint origin and restricts RS256/S256/code support. |
| Code exchange | Lines 210–291 generate state, nonce, verifier and browser flow cookie, consume state once, and perform code exchange with issuer/audience/nonce, signature/JWKS and time validation. The controlled issuer exercises real protocol and signed-token negative cases. |
| Session | Lines 22–63 and 269–315 persist token digests, bind issuer/subject, cap expiry and reload active app identity on access. Logout revokes local session and clears cookie. JSON transaction and success buffer preserve commit order. |
| Cookie/CSRF | Session HttpOnly, SameSite=Strict, Path=/, Secure under HTTPS. Flow cookie HttpOnly, SameSite=Lax, restricted path. `apps/api/src/app.ts:284-304` requires public Origin and validates session-bound CSRF for enterprise mutations. |
| RBAC and SBU | Shared access/transition logic `packages/shared/src/index.ts:272-352` uses active app identity and ownership, with scoped employee access and enterprise-wide IT/CTO grants as defined in the role matrix. CTO-only decisions and immutable approvals are enforced at `apps/api/src/app.ts:1079-1148`. Provider group, email and submitted role are not authorities. |
| Dev isolation | `apps/api/src/auth.ts:26-39` requires explicit dev mode in development/test and excludes production. OIDC does not accept dev bearer tokens. |
| Availability | DEF-007 and DEF-008 independently reproduced. The API counts proxy socket addresses. One unauthenticated loopback client can fill 1,024 flow slots across five limiter windows inside TTL under the accelerated test clock. Dedicated ingress controls and shared capacity strategy are missing. |
| Sensitive data | Shared redactor addresses common secret, card and bearer patterns. JSON stores original ticket text. Neither regex redaction nor mock governance constitutes comprehensive PII controls. Avoid transporting unreviewed payloads to any external AI or mail service. |
| Keycloak | Local realm blueprint has S256 and disabled password/implicit grants. Compose mounts the legacy blueprint with broader settings. No active Keycloak or federation tested. |

Enterprise tests cover disabled and rebound users, runtime role changes, CSRF and origin rejection, browser binding, token replay, failure paths and logout. Production IdP integration, HTTPS ingress validation, high load/multi-instance pending flows, hosted checks and independent security review remain release gates. Global subject uniqueness constrains future multi-issuer provisioning. Exact verified pair matching means the tested DB collision is a policy limit. [Security test output](evidence/local/07-test-security.log)
