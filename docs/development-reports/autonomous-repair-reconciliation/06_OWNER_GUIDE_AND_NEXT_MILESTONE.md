# Owner preview and next milestone

- Open the [AIIT preview](http://127.0.0.1:13220/app) and the [SOCC preview](http://127.0.0.1:17170). They use the local working tree, a new loopback-only PostgreSQL fixture and a separate SOCC scratch directory. Only fictional data is present. The operator access code for the running preview is stored locally at `/tmp/aiit-socc-preview-O6iSgD/operator-token`.
- Default ports 3120 and 7070 still use the pre-correction processes. SOCC is emergency-paused so the older bridge cannot process repairs, and automatic fault generation is off. Existing data was preserved. Leave the default lab paused pending a reviewed replacement.
- Sign into the preview as `employee1@example.test` using the existing fictional office sign-in. Pick English or বাংলা. In the preview SOCC, manually create the office-wide DNS problem. Leave the automatic generator off.
- Wait for the request to show that a fix is ready to check. Open Notifications and verify the repair notice. Open the request and select **Yes, it works now**. For a second controlled test use **No, I still need help** and verify IT routing.
- The isolated preview uses the normal app, bridge and SOCC modules. The operational `bridge/run.mjs` clean-commit allowlist was preserved and the working tree remains uncommitted. Operational bridge candidate verification still needs the existing review process.
- Next milestone is an independently reviewed candidate and an owner-led walkthrough. Expand the request-bound receipt contract to other verified SOCC operations only after each operation's authority and independent probe are established. Continue the existing roadmap toward the 9 December synthetic delivery decision.

[Preview launcher](evidence/start-isolated-preview.mjs) · [Roadmap](../../ROADMAP.md)

## Remaining limits

- The operational runner currently creates a new disposable AIIT database when relaunched. The restart test preserves the AIIT database while restarting SOCC and recreating the bridge. A new database cannot reconcile an old receipt whose ticket no longer exists.
- Expired or unavailable evidence cannot mark a request resolved. Transport failures remain eligible for polling and the existing support time limits continue to apply.
- Only the fixed DNS fixture has the new cross-system receipt contract. Other existing guidance, repairs and approvals follow their existing paths. The production interface and real service authorization require separate review.
