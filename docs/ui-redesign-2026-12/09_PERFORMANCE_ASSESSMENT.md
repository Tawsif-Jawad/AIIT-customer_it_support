# 09 — Performance assessment

Measured with headless Chromium at 1440 × 900 against the local harness. Each row is the median of 3 runs, on the same machine and data, comparing the release candidate (before) with this branch (after).

## Runtime

| Role | Measure | Before | After |
| --- | --- | --- | --- |
| Employee | First contentful paint | 60 ms | 72 ms |
| | Sign-in click → workspace ready | 149 ms | 140 ms |
| | Cumulative layout shift | 0.003 | 0.029 |
| | Long tasks (> 50 ms) | 0 | 0 |
| | DOM nodes | 473 | 616 |
| IT | First contentful paint | 56 ms | 56 ms |
| | Sign-in → workspace | 133 ms | 134 ms |
| | Layout shift | 0.003 | 0.003 |
| | Long tasks | 0 | 0 |
| | DOM nodes | 535 | 897 |
| CTO | First contentful paint | 64 ms | 68 ms |
| | Sign-in → workspace | 131 ms | 131 ms |
| | Layout shift | 0.003 | 0.003 |
| | Long tasks | 0 | 0 |
| | DOM nodes | 534 | 842 |

- **View switch (after):** about 26–31 ms per switch, measured over two animation frames. It includes the 320 ms entrance animation only as compositor work, so the main thread is not blocked.
- **JS heap:** about 9.5 MB in both versions.
- **Layout shift:** the employee figure rises because the device and updates panels fill in after their reads return. It is still far below the 0.1 "good" threshold.
- **DOM nodes:** the staff counts rise because every view's button now carries an inline icon, and the executive overview has more content. The counts remain small.

## API reads at sign-in

| Role | Before | After | Difference |
| --- | --- | --- | --- |
| Employee | 11 | 12 | `+device-health`, `+notifications`, `−assets` (not needed on Home) |
| IT | 12 | 12 | No change |
| CTO | 12 | 14 | `+reports/summary` (shared with the escalations view) and `+device-health` |

Moving between views reuses overview reads for 5–15 s instead of fetching them again.

## Asset weight (gzip)

| Asset | Before | After |
| --- | --- | --- |
| Workspace stylesheet | `design.css` 7.5 KB (shared with the landing page) | `app.css` 11.0 KB. The workspace no longer loads `design.css`. |
| `ui.js` (shell, icons, motion) | none | 7.3 KB |
| `portal.js` | 30.2 KB | 37.8 KB |
| `i18n.js` | 17.9 KB | 18.4 KB |
| `assistant.js` | 8.6 KB | 8.7 KB |
| **Total workspace JS and CSS** | **≈ 64 KB** | **≈ 83 KB** |

There are no new dependencies, no web fonts and no images: icons are inline SVG paths.

## Motion cost

- **Compositor-only animations:** every animation uses `transform` and `opacity`, so it runs on the compositor.
- **Paused when hidden:** ambient loops pause when the tab is hidden.
- **Reduced motion:** with Reduce motion on, all animation work is skipped, including the count-up.
