# 10 — Known limitations and follow-up

1. **Usability testing with real participants is pending.** No employee, IT or CTO user has tried the redesign yet. Recommended next step: five or more employees (including Bangla-first readers), two IT support staff and the CTO. Each person should complete these tasks with the screen recorded:
   - Report a problem
   - Check a device
   - Confirm a fix
   - Approve a request
   - Read the executive overview

   Record task success, time on task and wording confusion.
2. **No screen-reader pass yet.** The automated sweep is clean, but an NVDA or VoiceOver pass by an assistive-technology user is still needed.
3. **Employees cannot start a device repair.** By design, Device health offers "Ask AIIT about this" and "Ask IT support", and there is no "Fix this" button. Repairs stay approval-gated for IT through the existing incident and approval flows. If a self-service fix is wanted later, it needs a new, approved backend capability first.
4. **Device health incident states have not been rendered with real samples.** A browser test now covers real monitoring end to end: a real local agent's sample shows "Everything looks good", and a stale sample stops showing as healthy. The incident states ("Needs attention", "Checking your device", "Fix in progress" and "IT support is required") need a genuinely low disk. They map API values one to one. Verify them on the pilot device before rollout.
5. **No historical trends on the executive overview.** The reporting service returns current figures only. The overview states this instead of inventing trend lines. Trends need a stored time series in the backend.
6. **Light theme only.** No dark theme ships in this pass. The tokens are structured so a dark set can be added in one block.
7. **The public landing page (`/`) was not redesigned.** It keeps `design.css` and its existing look.
8. **Customers have no Equipment or Device health view.** That matches the customer data scope. Before, the Equipment view was offered to them.
9. **Some staff-facing strings are still English-first.** Staff-only screens such as the equipment register and terminal output kept their existing English wording where Bangla did not exist before.
10. **The executive overview reads `/api/reports/summary` once more for the CTO.** This adds a small cost at sign-in, and the result is shared with the escalations view for 15 s.
11. **Merge risk with other active branches.** `apps/web/src/server.ts`, `apps/web/public/portal.js` and `apps/web/public/i18n.js` are also edited on the Phase 2D and 9B/9C lines. Merge this branch after those, or rebase it, and re-run the browser suite.
