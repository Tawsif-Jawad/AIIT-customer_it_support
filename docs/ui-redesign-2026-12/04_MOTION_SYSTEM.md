# 04 — Motion system and animation inventory

Sources: `apps/web/public/app.css` (sections 2, 7 and 9) and `apps/web/public/ui.js`.

## Purpose

Motion explains change. It shows where a view came from, that work is in progress, or that something succeeded. It never decorates, never delays input, and never stands in for text. Every state that is conveyed by motion also has a text label.

## Tokens

| Token | Value | Use |
| --- | --- | --- |
| `--dur-micro` | 140 ms | Hover, press, toggles, focus |
| `--dur-comp` | 220 ms | Menus, disclosures, toasts, the skip link |
| `--dur-page` | 320 ms | View changes, sidebar collapse, the drawer |
| `--dur-complex` | 560 ms | Charts, number count-up, layout reveals |
| `--dur-ambient` | 3200 ms | Slow pulses (live monitoring, the brand glyph) |
| `--ease-out` | `cubic-bezier(.16, 1, .3, 1)` | Default for entrances |
| `--ease-in-out` | `cubic-bezier(.65, 0, .35, 1)` | Symmetric moves (the nav indicator) |
| `--ease-spring` | `cubic-bezier(.34, 1.56, .64, 1)` | Small confirmations only (switch knob, success pop) |
| `--stagger` | 45 ms | Delay between items in a list or grid (capped by `--i`) |

All motion uses `transform` and `opacity`. Layout properties are not animated, with one exception: the sidebar width and content padding animate once when a person collapses the sidebar.

## Animation inventory

| # | Element | Trigger | Animation | Duration / easing | Reduced motion |
| --- | --- | --- | --- | --- | --- |
| 1 | Workspace panel | View change (`switchTab`) | `view-in`: fade and 10 px rise | page / out | Instant |
| 2 | Cards and list items (`[data-stagger] > *`) | Panel render | `rise` with a per-item delay | comp / out, +45 ms each | Instant, no delay |
| 3 | Sidebar active indicator | View change, resize, collapse | Translate and height | page / in-out | Jumps |
| 4 | Sidebar collapse and mobile drawer | Menu button | Width or translate, scrim fade | page / out | Instant |
| 5 | Account menu | Account button | `disclose`: fade and 4 px drop | comp / out | Instant |
| 6 | Reduce motion switch knob | Toggle | Translate | micro / spring | Instant |
| 7 | Buttons, chips, nav items | Hover or press | Background, 1 px lift, 0.98 press scale | micro / out | Colour change only |
| 8 | Toasts | `showFeedback` | `toast-in`: rise and scale | comp / out | Instant |
| 9 | Skeletons and loading notes | Loading | `shimmer` sweep | 1.4 s linear loop | Static |
| 10 | Metric values (`.metric-value`, `[data-count]`) | Value rendered | Count-up from 0 (numeric only) | complex | Final value shown at once |
| 11 | Executive bars and pipeline | Render | `grow-x` scale from the left | complex / out | Final width |
| 12 | Ask AIIT messages | New message | `msg-in`: rise and slight scale | comp / out | Instant |
| 13 | Ask AIIT typing indicator | Assistant busy (`aria-busy`) | Three dots `typing` | 1.2 s loop | Static dots plus text |
| 14 | Device orb (live) | Monitoring data is fresh | `monitor-pulse` ring | ambient loop | No ring |
| 15 | Device orb (busy) | Checking or fix in progress | `spin` arc | 1.1 s loop | Static arc plus text |
| 16 | Device stage indicator | Fix in progress | `progress-sweep` | 1.6 s loop | Static |
| 17 | Device orb (good) | Everything looks good | `success-pop` | complex / spring | Instant |
| 18 | Brand glyph | Idle on the sign-in page; hover or focus in the top bar | `glyph-breathe` and `glyph-orbit` | ambient | Static |
| 19 | Composer | Focus | Border and 2 px focus ring | micro | Colour change only |
| 20 | Clickable KPI cards | Hover | 1 px lift and shadow | micro / out | Colour change only |

Loops (9, 13–16 and 18) pause when the tab is hidden (`html.motion-paused`) to save CPU and battery.

## Reduced motion

Reduced motion turns on in two ways:

1. **Operating-system setting:** `@media (prefers-reduced-motion: reduce)`.
2. **In-app setting:** the account menu has a **Reduce motion** switch, stored in `localStorage` (`aiit_motion`) and applied as `html[data-motion="reduced"]` before first paint. The setting survives reloads and sign-out. A browser test covers this.

Under either one:
- all animations and transitions shorten to 1 ms with one iteration
- smooth scrolling is turned off
- the count-up is skipped
- looping indicators become static

Text labels carry every state, so nothing is lost.

## Rules for adding motion

1. Use a token, never a raw duration.
2. Animate only `transform` and `opacity`.
3. Make sure the state is also expressed in text.
4. Check the effect with Reduce motion on.
5. Add a row to the inventory above.
