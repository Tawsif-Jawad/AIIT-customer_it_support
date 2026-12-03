# 07 — Accessibility and reduced-motion assessment (target: WCAG 2.2 AA)

## Method

1. **Automated sweep (in-house Playwright script, no new dependency).**
   - **Coverage:** 4 roles (employee, customer, IT, CTO) × 5 widths (320, 390, 768, 1024, 1440 px) × every reachable view. This includes Ask AIIT, the form, the open account menu and, below 768 px, the open drawer. It ran in English and again in Bangla (at 320, 390 and 1440 px).
   - **Checks:**
     - text contrast against the effective background, at 4.5:1 or 3:1 for large text
     - accessible names on buttons, links and switches
     - labels on form controls
     - duplicate IDs
     - target size of at least 24 × 24 px (2.5.8)
     - page-level horizontal overflow, which affects reflow (1.4.10)
2. **Keyboard walk-through** of the employee home at 1440 and 390 px. It checked tab order, visible focus, menu behaviour and drawer behaviour.
3. **Browser tests:**
   - the existing sampled-contrast test
   - the new test where the account menu closes with Escape and focus returns to the account button
   - the new test where Reduce motion persists

The same sweep was run on the unchanged release candidate for comparison.

## Results

| Check | Before (release candidate) | After |
| --- | --- | --- |
| Text contrast failures | 0 | 0 |
| Unnamed interactive elements | 0 | 0 |
| Unlabeled form controls | 5 view states (equipment forms) | 0. Fields now have accessible names. |
| Targets under 24 px | 0 | 0 |
| Duplicate IDs | 0 | 0 |
| Page-level horizontal scroll at 320–768 px | 8 view states | 0. Tables scroll in their own container, grids use `min(…, 100%)`, and file inputs are capped. |
| Bangla sweep | n/a | 0 issues |

## Criteria notes

- **1.3.1 Info and relationships:**
  - Navigation is a `nav` with a label and two lists, and the secondary group has its own label.
  - The active view has `aria-current="page"`.
  - Status chips carry text, not just colour.
- **1.4.1 Use of colour:** each device state has a title, a sentence and an icon. Chart bars have labels and values in text.
- **1.4.3 and 1.4.11 Contrast:**
  - Body text is `--ink`: 17.8:1 on white and 16.6:1 on the page background. Muted text is 6.2:1 on white and 5.8:1 on the page background.
  - The accent is 6.5:1 on white.
  - Focus outlines use `--focus` (4.1:1 against white, above the 3:1 needed for a non-text indicator) as a 2 px ring. The composer shows a 2 px focus ring around the whole field.
- **1.4.10 Reflow:** verified at 320 px with no horizontal page scroll.
- **2.1.1 Keyboard:**
  - All actions are buttons or links.
  - In the composer, Enter sends and Shift+Enter adds a new line.
  - The account menu opens and closes from the keyboard, and Escape returns focus to it.
  - In the drawer, Escape returns focus to the menu button.
- **2.4.1 Bypass blocks:** the skip link goes to the workspace.
- **2.4.3 Focus order:** after sign-in the order is sidebar, composer, suggestions, then panels, then the top bar. The top bar follows the main content in DOM order because of the existing skip-link layout. Hidden navigation is `inert`, so it is never reachable.
- **2.4.7 Focus visible:** there is a global `:focus-visible` outline, and the composer uses `:focus-within`.
- **2.4.11 Focus not obscured:** the sticky top bar is 60 px, and views scroll to the top on change. No sticky element covers focused controls in the tested flows.
- **2.5.8 Target size:** at least 24 px everywhere. Primary actions are 40–46 px.
- **3.1.2 Language of parts:** `<html lang>` switches between `en` and `bn`.
- **4.1.2 Name, role, value:**
  - Reduce motion is `role="switch"` with `aria-checked`.
  - The account button has `aria-expanded` and `aria-controls`.
  - The busy assistant sets `aria-busy`.
- **4.1.3 Status messages:** success toasts use `role="status"`, and errors keep their alert semantics.

## Reduced motion

- Both OS `prefers-reduced-motion` and the in-app **Reduce motion** switch are honoured (see [04](04_MOTION_SYSTEM.md)). The in-app setting is applied before first paint, so there is no flash of animation.
- No animation flashes more than three times a second (2.3.1). Looping indicators are slow, and they stop while the tab is hidden.
- Forced-colours mode (Windows High Contrast) keeps outlines and borders visible.

## Not yet verified

- A manual screen-reader pass (NVDA, JAWS or VoiceOver) by an assistive-technology user. The automated checks above are not a substitute.
- Usability testing with real employees, including Bangla-first readers. See [10](10_KNOWN_LIMITATIONS.md).
