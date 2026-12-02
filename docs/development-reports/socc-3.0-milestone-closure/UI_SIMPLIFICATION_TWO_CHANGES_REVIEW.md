# Review & Preservation of the Two Original Uncommitted Changes (`feature/socc-ui-simplification`)

**Date:** 2026-12-01  
**Preserved Patch File:** [ui-simplification-two-changes.patch](evidence/ui-simplification-two-changes.patch)

---

## 1. Provenance & Branch Status

During pre-restart inspection, two code changes authored during the UI simplification / embedded workstation effort were identified:
- **In `/Users/tawsifjawad/Documents/Work/synthetic-office-control-center`** (`codex/socc-core-stabilization`): Present as **uncommitted working-tree edits** (`M public/workstation.js`, `M scripts/ui/verify-aiit-workstation.mjs`, plus `M docs/socc-3.0/ui-simplification/evidence/aiit-workstation.json` and screenshots `05`–`13`).
- **In `/Users/tawsifjawad/Documents/Work/socc-ui-branch`** (`feature/socc-ui-simplification`): Already committed at `f4cb01b` (`Deliver prepared symptom to an already-open AIIT; dock running-dot test timing (user fix)`) and followed by `7f91a2a` (`AIIT workstation screenshots from integration run (steps 5-8)`).

Neither branch was reset, overwritten, or merged without authorization. Both the uncommitted working tree in `synthetic-office-control-center` and the committed worktree in `socc-ui-branch` remain intact, and the exact diff is archived in [ui-simplification-two-changes.patch](evidence/ui-simplification-two-changes.patch) and `/Users/tawsifjawad/Documents/Work/synthetic-office-control-center/data/backups/pre-controlled-restart-20261130T101509Z/standalone-socc-uncommitted.patch`.

---

## 2. Technical Review of Both Changes

### Change 1: `public/workstation.js` (Immediate Prepared-Symptom Handover When Embedded AIIT Is Ready)

```js
function openSupport(draft = null) {
  if (draft) SUP.pending = draft;
  SUP.open = true; SUP.minimized = false;
  if (location.hash !== '#support') location.hash = 'support'; else renderSupport();
  // AIIT is already signed in and listening: hand over the prepared text now.
  // Otherwise it is delivered when AIIT next reports that it is ready.
  if (SUP.pending && SUP.state === 'ready') { supportPost({ type: 'aiit:prefill', text: SUP.pending }); SUP.pending = null; }
}
```

- **Engineering Verdict**: **SOUND & PRESERVED**.
- **Rationale**: Previously, `SUP.pending` was only flushed inside the `window.addEventListener('message', ...)` handler upon receiving a new `aiit:status` event from the iframe. Because the workstation intentionally keeps `#aiit-frame` mounted across app switches, minimizing, and closing, an already-authenticated AIIT iframe (`SUP.state === 'ready'`) does not re-emit `aiit:status` when the user later clicks **Get IT Support** from **My Files**, **Office Website**, or **Email**. Flushing `SUP.pending` immediately when `SUP.state === 'ready'` fixes silent dropped prefills while preserving strict origin checking (`supportPost` sends only to `SUP.frame.contentWindow` and `SUP.origin`) and never auto-submitting the ticket.

### Change 2: `scripts/ui/verify-aiit-workstation.mjs` (Dock Running-Dot Event-Loop Synchronization)

```js
  await p.click('#sup-min'); assert.equal(new URL(p.url()).hash, '#desktop');
  const runningDot = p.locator('#ws-get-support.running');
  await runningDot.waitFor();
  await p.click('#dock-email'); await p.waitForSelector('.wsx-mail-row, .wsx-problem', { timeout: 20000 });
  await runningDot.waitFor();
  await p.click('#ws-get-support'); await p.waitForSelector('#wsx-support-window');
  assert.equal(await inputValue(p), 'Draft kept while I switch apps', 'draft survives minimize and app switching');
  await p.click('#sup-close'); assert.equal(new URL(p.url()).hash, '#desktop');
  await p.locator('#dock-desktop[aria-current=page]').waitFor();
  assert.equal(await runningDot.count(), 0, 'closing IT Support clears the running dot');
```

- **Engineering Verdict**: **SOUND & PRESERVED**.
- **Rationale**: Clicking `#sup-min` or `#sup-close` mutates `location.hash = 'desktop'`, which schedules `hashchange → render()` asynchronously on the browser event loop. Replacing synchronous `.count() === 1` checks with Playwright's auto-retrying `runningDot.waitFor()` and waiting for `#dock-desktop[aria-current=page]` before asserting `runningDot.count() === 0` eliminates a race condition without weakening any assertion.

---

## 3. Recommended Integration Path During Stabilization

When `feature/socc-ui-simplification` (`7f91a2a`) is reconciled with `codex/socc-core-stabilization` (`ffea85c`) and mirrored into `Cutomer_IT_Support_System/socc/`:
1. Keep both changes above (`f4cb01b`) alongside Codex's scoped `workstation-status` bearer route and `UNAVAILABLE` service-measurement display (`ffea85c`).
2. Ensure Employee 01's inbox has at least one baseline message (or wait for `.wsx-mail-row, .wsx-problem, .s-empty`) in Step 2 of `verify-aiit-workstation.mjs` so the dock-switching check works even on a freshly cleared `0`-message mailbox.
