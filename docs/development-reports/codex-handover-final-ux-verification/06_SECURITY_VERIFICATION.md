# Security verification

The application security suite exercises role and organizational scopes, restricted resource access, browser ingress, CSRF, enterprise sessions, and independent-runtime contention. Database and browser coverage also exercises approval binding, confirmation, replay and recovery. SOCC tests cover operator and integration separation, paused intake and ambiguous creation handling. The bridge regression verifies an arbitrary approval leaves a privileged directory fault active while the low-risk DNS case restores service.

The reviewed SHA list in `bridge/run.mjs` is a local compatibility gate. It is neither independent review nor approval to bypass runtime policy. It was preserved. The integrated fixture used a clean clone of the pre-existing allowlisted AIIT revision and the corrected SOCC bridge source. The default bridge process predates these changes. Restarting its disposable AIIT office would replace the current running fixture's database, so it was left in place.

Verification used deterministic or mocked AI and mock or loopback SMTP. No live Gemini quota or corporate infrastructure was used. Secrets stayed in their existing files; the isolated SOCC operator and integration tokens were only read by test requests and omitted from evidence.
