# AIIT desktop tray companion: handoff

Branch `feat/desktop-tray-companion`, off `feat/desktop-notifications-kb-authoring` (d00875f).

## Run it
    npm run desktop:dev
This builds `dist/desktop/AIIT.app` if it is missing or stale, then launches it against `.data/agent-status.json` and `http://127.0.0.1:3000/app`. Restart your agent (`npm run dev:agent`) so it starts writing the status file.

## Status contract (`agent-status.json`, version 1)
Path: `AIIT_AGENT_STATUS_FILE`, default `.data/agent-status.json`. The schema is a strict zod object in `packages/shared/src/agent-status.ts`, so unknown keys are rejected.
- `posture`: HEALTHY, WATCHING, NEEDS_ATTENTION or OFFLINE. Any HIGH or CRITICAL alert gives NEEDS_ATTENTION. Any other alert, or CPU ≥85%, memory ≥90% or disk ≥90%, gives WATCHING. A failed heartbeat gives OFFLINE. Companions also treat a file older than 60 s as OFFLINE.
- `hostname`, `platform`, `updatedAt`, `portalUrl` (http or https only).
- `metrics`: CPU, memory and disk percentages, plus the top CPU and memory process names (basenames only, no paths).
- `activeAlerts`: at most 5, each with id, severity, title, summary and openedAt.
- `latestEvent`: id is `<incident>:<opened|recovered>`, plus kind, title, body and at.

Writes are atomic: a 0600 temp file is fsynced, then renamed. The status is validated before every write, holds no keys, tokens, cookies or paths, and is never written under `NODE_ENV=test` unless a file is passed explicitly. While the agent is running it refreshes the file at least every 10 s.

Each companion touches `<status>.companion` on every poll. While that file is less than 15 s old, the agent skips its own `desktop-notifier` fallback, so you get one notification instead of two.

## macOS (`apps/desktop/macos/`)
- `Sources/main.swift`: an AppKit `NSStatusItem` showing the AIIT mark with a green, amber, red or grey dot. It polls every 3 s. The menu has a headline (for example "AIIT • High CPU (84%) — Chrome Helper"), a CPU/Memory/Disk line, up to 3 alerts, Open Ask AIIT, View Device Health and Quit. It sends a `UNUserNotificationCenter` notification when `latestEvent.id` changes, and never for the event already present at launch. `--check` prints the posture without starting the UI.
- `Info.plist`: bundle id `com.upstra.aiit.companion`, `LSUIElement`.
- `build.sh [--pkg]`: builds `dist/desktop/AIIT.app` with `swiftc`, makes the icns with `iconutil`, ad-hoc signs it, and with `--pkg` also builds `dist/desktop/AIIT.pkg` (installs to /Applications).
- `launchd/com.upstra.aiit.agent.plist` and `launchd/com.upstra.aiit.companion.plist`: templates with placeholders to fill in. They contain no credentials.

## Windows (`apps/desktop/windows/`)
- `aiit-tray.ps1`: a `NotifyIcon` tray icon with a coloured dot. The right-click menu has the CPU/Memory/Disk line, Open Ask AIIT and Exit. It shows balloon toasts when `latestEvent` changes.
- `install-aiit.ps1 -AiitDir <path> [-PortalUrl]`: registers per-user logon tasks "AIIT Agent" and "AIIT Tray" and sets `AIIT_AGENT_STATUS_FILE` to `%LOCALAPPDATA%\AIIT`. `uninstall-aiit.ps1` removes them.
- Not run on Windows: this was built and checked on macOS only.

## Verification
- typecheck, lint and build: pass.
- `LC_ALL=C LANG=C TMPDIR=/tmp npm test`: 511/511 pass, including 5 new tests in `tests/agent-status.test.ts` (atomic 0600 write, secret and extra-key rejection, stale and offline posture, latestEvent dedup and recovery, 5-alert cap, test mode writes nothing, companion heartbeat).
- Playwright (`AIIT_E2E_PORT=4183`): 45 passed, 7 skipped.
- `npm run desktop:build:macos` and `--pkg`: built. `plutil -lint` reports OK.
- I launched the app against a sample status file in a scratch folder. It ran, created the 0600 `.companion` heartbeat, and `--check` reported NEEDS_ATTENTION. I then quit it. dev:live was not touched.
