# AliasMode MCP Tools

`aliasmode-mcp serve` (and Windows/Linux Remote MCP) exposes 21 `aliasmode_*` tools, AliasMode's safe `browser_close` override, and the pinned `@playwright/mcp` (`0.0.56`) tool set.

## Profile management

| Tool | Purpose | Key inputs & rules |
|---|---|---|
| `aliasmode_profiles_list` | List profiles, `proxy` (`host:port` only, never credentials), and browser state | No inputs. Cloud profiles return `expectedVersion` and edit permission. |
| `aliasmode_profile_create` | Create persistent or temporary profile | Optional `name`, `group`, `platform`, `engine` (`chromium` \| `firefox`), `chromiumRuntime` (`aliasmode` \| `cloakbrowser`), `screen`, `proxy` (`{type, host, port, user, pass}` or `null`), `proxyFrom` (copies proxy + credentials from another profile ID), `temporary` (default `false`). |
| `aliasmode_profile_update` | Edit a **closed** profile | Required `profileId`. Optional `expectedVersion` (required for Cloud), `proxyFrom`, and `set` (`name`, `group`, `platform`, `username`, `password`, `email`, `emailPassword`, `twofa`, `proxy` as `host:port:user:pass` or `""` to clear, `proxyType`, `resolution` as `WIDTH*HEIGHT`, `blockMedia`, `extensions`, `tags`). Empty strings clear fields; cookies/sessions stay intact. |
| `aliasmode_profile_delete` | Move a **closed** profile to Trash | Required `profileId`. Only the user can empty Trash. |
| `aliasmode_profile_new_identity` | Wipe browser data & assign a new fingerprint (no undo) | Required `profileId`. Keeps name, folder, proxy, login details, tags, and AliasMode-assigned extensions. Reopens if open; Cloud resets propagate across devices. |
| `aliasmode_profiles_replace_proxies` | Bulk-replace proxies on **closed** Cloud profiles | Pass either `replacements` (array of `{ profileId \| username, expectedVersion?, proxy: { type, host, port, user, pass } }`) or `csv`. `dryRun` defaults to `true`; run dry-run first before `dryRun: false`. |

## Browser lifecycle & selection

| Tool | Purpose | Key inputs & rules |
|---|---|---|
| `aliasmode_browser_open` | Open a profile browser and select it for Playwright | Required `profileId`. Optional `headless` (default `false`), `startupUrls` (`http(s)://` array), `select` (default `true`). |
| `aliasmode_browser_select` | Switch active Playwright target among open browsers | Required `profileId`. |
| `aliasmode_browser_status` | Inspect selected browser or a specific profile | Optional `profileId`. Never exposes private Firefox endpoints. |
| `aliasmode_browser_close` | Safely capture session state and close a profile | Optional `profileId` (defaults to selected browser). |
| `browser_close` | Safely capture and close the **selected** browser | No inputs. Replaces Playwright MCP's `browser_close` so teardown stays managed by AliasMode. |

## Scripts & schedules

| Tool | Purpose | Key inputs & rules |
|---|---|---|
| `aliasmode_scripts_list` | List Script Library metadata (`id`, `name`, `language`, `description`) | No inputs. Does not return source code. |
| `aliasmode_scripts_get` | Read script metadata, `revision`, and full source | Required `scriptId`. Always read before updating. |
| `aliasmode_scripts_save` | Create or update a Script Library script | Omit `scriptId` to create; pass `scriptId` + `expectedRevision` to update safely. Fields: `name`, `description`, `language` (`javascript` \| `python`), `source`. |
| `aliasmode_scripts_run` | Start a script across profiles (opens/closes each browser) | Required `scriptId`, `profileIds` (`string[]`). Optional `inputs`, `headless`, `useCredentials` (default `false`; masked as `***` in logs). A run works on up to 10 profiles at the same time, and several runs can be active at once. |
| `aliasmode_scripts_status` | Get the script runs (`running`, `stopping`, `finished`) | No inputs. `run` is the one started last (`null` if none exists); `runs` lists every active run and the recent finished ones. |
| `aliasmode_scripts_log` | Read script run stdout/stderr incrementally | Required `runId`. Optional `offset` (default `0`); pass previous `nextOffset` on subsequent calls. |
| `aliasmode_scripts_stop` | Stop a script run and close its browsers | Optional `runId` (0.1.0-beta.83 or newer). Without it, every active run stops. |
| `aliasmode_scripts_on_open` | Set or clear a profile's run-on-open script | Required `profileId`. Pass `scriptId` to set, omit `scriptId` to clear. |
| `aliasmode_schedules_list` | List schedules, recent schedule runs, and run-on-open mappings | No inputs. |
| `aliasmode_schedules_save` | Create or update a schedule (runs only while AliasMode is open) | Optional `scheduleId` (omit to create). Fields: `name`, `scriptId`, `profileIds`, `everyHours` (`> 0`) **or** `dailyAt` (`HH:MM` 24h local time), `inputs`, `headless`, `useCredentials`, `enabled`. |
| `aliasmode_schedules_delete` | Delete a schedule (script remains in library) | Required `scheduleId`. |

## Playwright MCP tools

Once a browser is opened or selected (`aliasmode_browser_open` / `aliasmode_browser_select`), the selected browser receives the pinned `@playwright/mcp` tools across `core`, `core-tabs`, `vision`, `pdf`, `testing`, and `tracing` capabilities:

- **Navigation & pages:** `browser_navigate`, `browser_navigate_back`, `browser_tabs`, `browser_resize`, `browser_wait_for`, `browser_handle_dialog`
- **Inspection & assertions:** `browser_snapshot`, `browser_take_screenshot`, `browser_console_messages`, `browser_network_requests`, `browser_generate_locator`, `browser_verify_element_visible`, `browser_verify_text_visible`, `browser_verify_list_visible`, `browser_verify_value`
- **Interaction:** `browser_click`, `browser_fill_form`, `browser_type`, `browser_press_key`, `browser_select_option`, `browser_hover`, `browser_drag`, `browser_file_upload`, `browser_mouse_move_xy`, `browser_mouse_click_xy`, `browser_mouse_drag_xy`, `browser_evaluate`, `browser_run_code`
- **Tracing & PDF:** `browser_start_tracing`, `browser_stop_tracing`, `browser_pdf_save` (Chromium only — `browser_pdf_save` is omitted when a **Firefox** profile is selected)

Note: `browser_install` is always filtered out because AliasMode downloads, hashes, and launches its own engines.
