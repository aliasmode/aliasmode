# `aliasmode-mcp` JSON CLI & Loopback Local API

## 1. `aliasmode-mcp` JSON CLI

All non-`serve` commands emit single-line JSON (`{"ok":true,"result":...}` or `{"ok":false,"error":...}`) and auto-discover or launch the local AliasMode runtime.

### Setup & version

```powershell
$am = "$env:LOCALAPPDATA\AliasMode\aliasmode-mcp.exe"
& $am version
& $am setup --client auto --yes --json
# --client accepts: auto | claude | codex | openclaw | hermes | generic
```

### Profiles

```powershell
& $am profiles list
& $am profiles create --name "research" --group "team-a" --engine chromium --chromium-runtime aliasmode --screen 1920x1080
& $am profiles create --name "temp-ff" --engine firefox --temporary
& $am profiles delete --profile <profile-id>
```

`profiles create` flags: `--name`, `--group`, `--platform`, `--engine` (`chromium` \| `firefox`), `--chromium-runtime` (`aliasmode` \| `cloakbrowser`), `--screen`, `--temporary`.

### Browser lifecycle

```powershell
& $am browser open --profile <profile-id> --headless --url https://example.com --url https://httpbin.org/ip
& $am browser status --profile <profile-id>
& $am browser close --profile <profile-id>
```

- `--url` is repeatable for multiple startup tabs.
- `browser open` detaches the helper cleanly while leaving the AliasMode-managed browser running.

### Running a local Playwright module (`playwright run`)

```powershell
& $am playwright run --profile <profile-id> --file .\task.mjs --headless
```

`task.mjs` must export a `default async function({ browser, context, page })`. Its return value is serialized under `result` in stdout.

```javascript
// task.mjs
export default async function ({ page }) {
  await page.goto("https://example.com", { waitUntil: "domcontentloaded" });
  return { title: await page.title(), url: page.url() };
}
```

- `playwright run` automatically connects to `chromium.connectOverCDP` for Chromium profiles or `firefox.connect` for AliasMode Firefox profiles.
- If `playwright run` opened the browser itself (`ownedByConnection`), it safely closes the browser afterward; if the browser was already open, it leaves it running.

### Remote MCP connectors (Cloud mode, Windows/Linux)

```powershell
& $am remote-mcp create --name "Linux Claude"
& $am remote-mcp list
& $am remote-mcp revoke --id <connector-id>
```

Tokens created by `remote-mcp create` are returned once — store them only in secret settings, never in scripts or logs.

---

## 2. Loopback Local API (`http://127.0.0.1:50400`)

Loopback-only AdsPower-compatible REST API. It needs no key unless **Require a key** is on (Settings > Developer); then send `Authorization: Bearer <key>` with every request. **Never** expose `127.0.0.1:50400` over a reverse proxy, port forward, or tunnel.

### Envelope & method rules

- A missing or wrong key returns HTTP `401`. Every other response returns HTTP `200` with `{ "code": 0 | -1, "msg": "...", "data": ... }`. Always check `code === 0`.
- Browser routes ignore HTTP method; group and user routes require the documented method (`GET` or `POST`).

### Endpoints

| Route | Method | Query / JSON Body | Notes |
|---|---|---|---|
| `/status`, `/api/v1/status` | `GET` | — | Health check; `data.admission` reports concurrency stats when configured. |
| `/api/v1/group/list` | `GET` | `?page=1&page_size=100` | `group_id` equals `group_name`. |
| `/api/v1/group/create` | `POST` | `{"group_name":"..."}` | Idempotent; registers group before first profile. |
| `/api/v1/user/list` | `GET` | `?page=1&page_size=100&group_id=...&user_sort=...` | Returns `user_id`, `name`, `group_id`, `serial_number`, `fp_verdict`, `fp_captured_at`. |
| `/api/v1/user/create` | `POST` | `name`, `group_id`, `domain_name`, `username`, `password`, `email`, `email_password` (`emailPassword`), `fakey` (`twofa`), `user_proxy_config`, `fingerprint_config` (`screen_resolution`, `language`/`locale`, `timezone`, `hardware_concurrency`/`cores`, `platform_os`/`os`, `block_media`/`blockMedia`), `engine` (`chromium` \| `firefox`), `chromium_runtime` (`aliasmode` \| `cloakbrowser`) | Defaults to `engine: "chromium"` on all OSes so AdsPower CDP clients work out of the box. Explicit `language`/`timezone` stay pinned over proxy geo-IP. Returns `{ id }`. |
| `/api/v1/user/update` | `POST` | `user_id` (required), plus any of `name`, `username`, `password`, `email`, `email_password`/`emailPassword`, `fakey`/`twofa`, `user_proxy_config` (`proxy_soft: "no_proxy"` removes proxy) | Proxy changes take effect on next launch. |
| `/api/v1/user/delete` | `POST` | `{"user_ids":["..."]}` | Stops and deletes profiles; returns `{ deleted, locked }`. |
| `/api/v1/browser/start` | `GET` | `?user_id=<id>&launch_args=["--window-size=1280,720"]` | Chromium returns `data.ws.puppeteer`; Firefox returns `data.engine: "firefox"` and `data.ws.playwright`. |
| `/api/v1/browser/active` | `GET` | `?user_id=<id>` | `data.status` (`Active` \| `Inactive`), `data.lifecycle`, and `data.ws` when running. |
| `/api/v1/browser/stop` | `GET` | `?user_id=<id>` | Captures session state and stops browser safely. |
| `/api/v1/browser/cookies` | `GET` | `?user_id=<id>&urls=https://x.com` | AliasMode extension; reads cookies from a safely running browser. Treat output as secrets. |
| `/api/v2/browser-profile/delete-cache` | `POST` | `{"profile_id":["<id>"],"type":["image_file"]}` | Trims on-disk caches. |
| `/api/v2/browser-profile/new-identity` | `POST` | `{"profile_id":"<id>"}` | Wipes browser data & rotates fingerprint (no undo). Rejects non-loopback `Origin`. |

### Connecting Playwright via Local API (Chromium & Firefox)

```javascript
import { chromium, firefox } from "playwright-core";

const BASE = "http://127.0.0.1:50400";
const userId = "k1d0cd11";

const res = await fetch(`${BASE}/api/v1/browser/start?user_id=${encodeURIComponent(userId)}`);
const json = await res.json();
if (json.code !== 0) throw new Error(json.msg);

const { data } = json;
const browser = data.engine === "firefox"
  ? await firefox.connect(data.ws.playwright)
  : await chromium.connectOverCDP(data.ws.puppeteer);

try {
  const context = browser.contexts()[0];
  const page = context.pages()[0] ?? await context.newPage();
  await page.goto("https://example.com");
} finally {
  // Always stop via AliasMode so session capture & locks flush cleanly
  await fetch(`${BASE}/api/v1/browser/stop?user_id=${encodeURIComponent(userId)}`);
}
```
