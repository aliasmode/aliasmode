# Script Library & Schedules

AliasMode's **Script Library** stores reusable JavaScript and Python Playwright scripts that run across one or more profiles, on profile open, or on a schedule.

## 1. Script authoring rules

### JavaScript handler contract

Export a `default async function` receiving `{ browser, context, page, profile, inputs, credentials, log }`:

```javascript
export default async function ({ page, profile, inputs, credentials, log }) {
  log(`Running on ${profile?.name ?? profile?.id}`);
  if (inputs?.url) {
    await page.goto(inputs.url, { waitUntil: "domcontentloaded" });
  }
  // Use `credentials` only when run/schedule has useCredentials: true
  // Never log secrets (passwords, 2FA seeds, cookies, tokens).
}
```

### Python handler contract

Define `async def run(browser, context, page, profile, inputs, credentials, log)` using the same keyword parameters:

```python
async def run(browser, context, page, profile, inputs, credentials, log):
    log(f"Running on {profile.get('name') or profile.get('id')}")
    url = (inputs or {}).get("url")
    if url:
        await page.goto(url, waitUntil="domcontentloaded")
```

Notes:
- AliasMode opens and connects the right engine automatically (`chromium.connect_over_cdp` for Chromium, `firefox.connect` for AliasMode Firefox) and closes the browser afterward.
- `credentials` is `null` / `None` unless `useCredentials: true` is set on the run or schedule. When enabled, AliasMode masks credential values as `***` in run status/logs — still avoid logging secrets explicitly.

## 2. Managing & running scripts via MCP

1. **Discover existing scripts:** call `aliasmode_scripts_list` (returns `id`, `name`, `language`, `description`).
2. **Read before editing:** call `aliasmode_scripts_get` (`scriptId`) to inspect `source` and the current `revision`.
3. **Create or update:** call `aliasmode_scripts_save`:
   - Omit `scriptId` to create a new script.
   - Pass `scriptId` + `expectedRevision` to update safely without clobbering concurrent edits; omitted fields keep their existing values, while `source` replaces the full file.
4. **Run:** call `aliasmode_scripts_run` with `scriptId`, `profileIds` (`string[]`), and optional `inputs`, `headless`, `useCredentials`.
   - Only **one** script run can be active at a time.
5. **Monitor:**
   - Poll `aliasmode_scripts_status` until `status` leaves `running` / `stopping` (becomes `finished`).
   - Call `aliasmode_scripts_log` with `runId` and `offset` (start at `0`, then pass the returned `nextOffset`).
   - Call `aliasmode_scripts_stop` to abort early and close active browsers.

## 3. Run-on-open & Schedules

- **Run on open (`aliasmode_scripts_on_open`):**
  - Attaches a script (`scriptId`) to run whenever `profileId` is opened from the AliasMode app.
  - Omit `scriptId` to clear the profile's run-on-open binding.
- **Schedules (`aliasmode_schedules_list`, `aliasmode_schedules_save`, `aliasmode_schedules_delete`):**
  - Schedules run **only while the AliasMode app is open**.
  - Set either `everyHours` (positive number) **or** `dailyAt` (`HH:MM` in 24-hour local computer time).
  - For new schedules, `enabled` defaults to `true` and `useCredentials` defaults to `false`.
  - Pass `scheduleId` to `aliasmode_schedules_save` to update in place (omitted fields keep their current values).
  - Deleting a schedule with `aliasmode_schedules_delete` leaves the underlying script intact in the Script Library.
