# 03 — Design system

Source: `apps/web/public/app.css`. It covers the authenticated workspace only. The public landing page keeps `design.css`.

## Principles

- **Calm and operational.** Use neutral surfaces with one restrained blue accent. Colour carries status, not decoration.
- **One primary action per view.** Each view has at most one filled primary button, and secondary actions use outline or ghost styles.
- **Plain words first.** Employees see sentence-case labels in plain language. Technical detail sits behind a "Technical details" disclosure that only staff see.
- **Truthful states.** Every status has a dedicated tone and icon, and a missing or stale state never borrows the "good" tone.

## Tokens

| Group | Tokens | Notes |
| --- | --- | --- |
| Neutrals | `--bg #f7f7f8`, `--surface #fff`, `--surface-2`, `--surface-3`, `--line`, `--line-strong`, `--ink #16181d`, `--ink-2`, `--muted #5b616e`, `--subtle #6b7280` | Contrast on white: `--ink` 17.8:1, `--muted` 6.2:1, `--subtle` 4.8:1 |
| Accent | `--accent #3550d4` (6.5:1 on white), `--accent-strong`, `--accent-soft`, `--accent-line`, `--focus #5b74ec` | `--focus` is used for 2 px focus outlines |
| Semantic | `--ok`, `--warn`, `--bad`, `--info`, `--off`, each with `-soft` and `-line` variants | Badges, the device orb, alerts and chart fills |
| Shape | `--r-xs 6` · `--r-sm 8` · `--r-md 12` · `--r-lg 16` · `--r-xl 22` · `--r-pill` | |
| Elevation | `--shadow-1` (resting), `--shadow-2` (raised or hover), `--shadow-3` (menus, drawer) | |
| Spacing | 4 px scale: `--s1 4` … `--s12 48` | |
| Layout | `--topbar-h 60px`, `--sidebar-w 248px`, `--content-max 1180px` | |
| Type | `--font-sans` (system stack plus Noto Sans Bengali / Hind Siliguri fallbacks), `--font-mono` | No web-font download |

Legacy aliases (`--violet`, `--text-muted`, `--border`, `--critical` and others) map to the new tokens. Inline styles in older scripts therefore pick up the new palette without changes.

## Shell

- **Top bar:** a sticky, lightly blurred bar containing:
  - the menu button
  - the AIIT brand glyph (original SVG) and the title
  - the connection chip (Online, Partly available or Connection problem, with a retry button shown only when it is needed)
  - the language switcher
  - the account button
- **Sidebar:**
  - A fixed 248 px sidebar that collapses to 76 px, and becomes a drawer with a scrim below 768 px.
  - Hidden navigation is `inert`.
  - An animated indicator marks the active view, and `aria-current="page"` is set.
  - Count badges show approvals, escalations, and requests waiting for the employee.
- **Account menu:** shows name and email, the role's secondary views, the Reduce motion switch (`role="switch"`) and Sign out. It closes on Escape (focus returns to the button), on an outside click, or when focus leaves.

## Components

- Buttons: primary, secondary, ghost and small. Every button is at least 24 px, and the main actions are 40–46 px.
- Form fields, filter bar, cards, badges and status chips
- Alerts and toasts: success toasts use `role="status"`, and errors keep the existing alert behaviour.
- Skeletons and loading notes
- Tables: they scroll inside their own container instead of the page.
- Disclosures, queue pills, metric cards (clickable on the executive overview), the catalog grid, ticket list and detail, and the lifecycle stepper

## View patterns

- **Employee home:** a hero question, then the composer (Enter sends, Shift+Enter adds a new line, and the box grows as you type), then suggestion chips, then the alternative actions ("Open conversation" and "Use a form instead"), then a home grid with Your device, Requests needing attention and Latest updates.
- **Device health:** a status orb (tone, live pulse and busy states), a per-device card with a stage indicator, and three plain facts: Does it affect you? What is AIIT doing? Do you need to act?
- **Ask AIIT:** chat bubbles, quick replies in a row, a typing indicator, and a sticky composer.
- **Executive overview:** a decision headline, KPI cards that open the related view, a stacked pipeline bar with a legend, and bar lists for automation, divisions, device health and equipment.

## Responsive rules

There are breakpoints at 1100, 900, 767 and 420 px. Grids use `minmax(min(Npx, 100%), 1fr)`, so no grid can force sideways scrolling. Below 900 px the account button shows only the avatar, and the name stays available to assistive technology.
