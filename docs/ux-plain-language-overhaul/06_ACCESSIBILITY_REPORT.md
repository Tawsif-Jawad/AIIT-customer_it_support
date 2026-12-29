# Accessibility Findings (automated sample; not a full WCAG 2.2 AA certification)
Measured in `artifacts/ux-scenarios-1-to-19-and-a11y.json` (desktop employee view):
- Contrast: heading 15.1:1, muted text 7.14:1 (page) / 7.86:1 (card), white-on-violet primary button 7.0:1.
- Visible form controls without a label: 0 of 2 sampled.
- Primary button height 47px. No horizontal overflow at 390x844, 768x1024, 1440x900.
- Mobile drawer opens and closes with Escape. `<html lang>` switches en/bn. Status badges carry non-color symbols.
- Limitation: the focus test used programmatic focus, so it did not show a keyboard focus ring (`outline-style: none`). Real keyboard focus-visible styling exists in `design.css` but was not independently measured. No screen-reader testing was done.
