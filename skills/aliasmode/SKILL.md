---
name: aliasmode
description: >
  Automate and manage AliasMode antidetect browser profiles, proxies, Script
  Library runs, schedules, and Playwright sessions. Use when asked to create or
  edit AliasMode profiles, rotate or bulk-replace proxies, launch headful or
  headless Chromium/Firefox browsers through aliasmode-mcp or the loopback Local
  API (127.0.0.1:50400), attach Playwright over CDP or ws.playwright, run or
  schedule Script Library tasks, or configure MCP clients (Claude, Codex,
  OpenClaw, Hermes, Remote MCP).
---

# AliasMode Automation

Drive AliasMode profiles, isolated Chromium/Firefox browsers, and reusable Playwright scripts while letting AliasMode manage fingerprint identities, proxy routing, profile locks, Cloud sync, and session capture.

## Choose the right interface

| Goal | Interface | Reference |
|---|---|---|
| Interactive agent browsing (`browser_navigate`, `browser_click`, etc.) & profile/script management | **MCP server** (`aliasmode-mcp serve` or Remote MCP) | [mcp-tools.md](references/mcp-tools.md) |
| Shell / CI / non-MCP scripts calling AliasMode deterministically | **`aliasmode-mcp` JSON CLI** (`profiles`, `browser`, `playwright run`, `remote-mcp`) | [cli-and-local-api.md](references/cli-and-local-api.md) |
| Existing AdsPower-style REST clients or direct `playwright-core` attachment | **Loopback Local API** (`http://127.0.0.1:50400`) | [cli-and-local-api.md](references/cli-and-local-api.md) |
| Reusable JS/Python Playwright tasks across profiles, run-on-open, or cron-like intervals | **Script Library & Schedules** (`aliasmode_scripts_*`, `aliasmode_schedules_*`) | [scripts-and-schedules.md](references/scripts-and-schedules.md) |

## Setup & connection

Packaged helper binary paths:

- **Windows:** `$env:LOCALAPPDATA\AliasMode\aliasmode-mcp.exe`
- **macOS:** `/Applications/AliasMode.app/Contents/MacOS/aliasmode-mcp`
- **Linux:** `~/.local/share/aliasmode/bin/aliasmode-mcp`

Register supported local MCP clients (`claude`, `codex`, `openclaw`, `hermes`) noninteractively, or print generic stdio config:

```powershell
& "$env:LOCALAPPDATA\AliasMode\aliasmode-mcp.exe" setup --client auto --yes --json
```

Restart an active agent harness after `setup` so it loads the `aliasmode` MCP server. In **Local mode**, no account is needed and nothing contacts AliasMode Cloud. In **Cloud mode**, Windows/Linux installations can also host Streamable HTTP connectors via **Account & Settings -> Remote MCP** or `aliasmode-mcp remote-mcp`.

## Critical rules

1. **Know the engine difference (Chromium CDP vs. AliasMode Firefox).**
   - MCP `aliasmode_profile_create` defaults to `chromium` (`AliasMode Chromium`) on Windows and `firefox` (`AliasMode Firefox`) on macOS/Linux.
   - Local API `POST /api/v1/user/create` always defaults to `chromium` unless `"engine": "firefox"` is supplied.
   - **Chromium** (`aliasmode` or `cloakbrowser`) exposes a CDP WebSocket (`ws.puppeteer`). **AliasMode Firefox has no CDP**: connect with `firefox.connect(data.ws.playwright)` (Playwright 1.58+), use `aliasmode-mcp playwright run`, or use MCP tools. When a Firefox profile is selected in MCP, `browser_pdf_save` and Playwright's `browser_install` are omitted.
2. **Always close browsers through AliasMode.**
   - Use `aliasmode_browser_close` / `browser_close` (MCP), `aliasmode-mcp browser close --profile <id>`, or `GET /api/v1/browser/stop?user_id=<id>` (Local API).
   - Never kill the browser process or call raw `browser.close()` on the underlying process as a substitute for AliasMode stop/close; AliasMode's close captures cookies/session state, releases locks, and syncs Cloud profiles cleanly. (Inside `playwright run` or Script Library callbacks, `playwright-runner` / `script-runner` handles detaching cleanly while AliasMode owns process teardown.)
3. **Respect closed-profile edits and Cloud optimistic locking.**
   - `aliasmode_profile_update`, `aliasmode_profile_delete`, and `aliasmode_profiles_replace_proxies` require the target profile(s) to be **closed**.
   - Cloud profiles require `expectedVersion` from `aliasmode_profiles_list`.
   - For bulk proxy changes (`aliasmode_profiles_replace_proxies`), run with `dryRun: true` first to preflight before applying.
4. **Understand destructive `new_identity` and `delete`.**
   - `aliasmode_profile_delete` moves a closed profile to Trash (recoverable in the UI).
   - `aliasmode_profile_new_identity` (or `POST /api/v2/browser-profile/new-identity`) **permanently wipes** browser data (cookies, logins, history, saved passwords, site data, in-browser add-ons) and assigns a new fingerprint while preserving name, group, proxy, tags, and AliasMode-assigned extensions. There is no undo.
5. **Script Library runs can overlap.**
   - Several runs can be active at once, and each works on up to 10 profiles at the same time. A profile that another run uses waits for its turn.
   - `aliasmode_scripts_stop` stops one run by its `runId` (0.1.0-beta.83 or newer). Without `runId`, and in older versions, it stops every active run.
   - Poll `aliasmode_scripts_status` (`runs` lists them all) and stream logs incrementally via `aliasmode_scripts_log` using `offset` = previous `nextOffset`.
6. **Check `{ code, msg, data }` on Local API calls.**
   - The Local API returns HTTP `200` even on errors; inspect `body.code === 0` rather than HTTP status alone. The one exception is HTTP `401` for a missing or wrong key: while **Require a key** is on (Settings > Developer), send `Authorization: Bearer <key>` with every request.
7. **Handle credentials and private endpoints safely.**
   - Never log, echo, or commit proxy credentials, saved login passwords (`useCredentials: true`), Remote MCP access keys, cookies from `/api/v1/browser/cookies`, or raw `ws.puppeteer` / `ws.playwright` URLs.

## Quick workflows

### MCP interactive session

1. `aliasmode_profiles_list` -> inspect existing profiles, state, and `expectedVersion` (for Cloud).
2. `aliasmode_profile_create` (optional) -> create a persistent or `temporary: true` profile.
3. `aliasmode_browser_open` (`profileId`, optional `headless`, `startupUrls`) -> launches and selects the profile for Playwright MCP tools (`browser_navigate`, `browser_snapshot`, `browser_click`, `browser_fill_form`, etc.).
4. Use `aliasmode_browser_select` when switching between multiple open profiles.
5. Finish with `aliasmode_browser_close` (or `browser_close` for the currently selected browser).

### CLI JSON automation (`aliasmode-mcp`)

```powershell
$am = "$env:LOCALAPPDATA\AliasMode\aliasmode-mcp.exe"
& $am profiles list
& $am profiles create --name research
& $am browser open --profile <profile-id> --headless --url https://example.com
& $am playwright run --profile <profile-id> --file .\task.mjs --headless
& $am browser close --profile <profile-id>
```

Every `aliasmode-mcp` command (except `serve`) prints a single JSON line: `{"ok":true,"result":...}` or `{"ok":false,"error":...}`.

## References

Load only the reference needed for the current task:

- [references/mcp-tools.md](references/mcp-tools.md) — All 21 `aliasmode_*` tools, `browser_close`, Playwright MCP tools, and Firefox filtering.
- [references/cli-and-local-api.md](references/cli-and-local-api.md) — `aliasmode-mcp` CLI flags, Local API (`127.0.0.1:50400`) routes/payloads, and Chromium/Firefox Playwright connection snippets.
- [references/scripts-and-schedules.md](references/scripts-and-schedules.md) — Script Library JS/Python handler signatures, `expectedRevision`, `on_open`, and Schedules (`everyHours` / `dailyAt`).
