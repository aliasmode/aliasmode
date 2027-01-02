// bun outf.ts <out.json> <firefox program> <windows|macos|linux[:seed]> [names,…]: the same in Firefox as the app opens it
import { spawn, spawnSync } from "node:child_process"; import { mkdirSync, mkdtempSync, realpathSync, rmSync, writeFileSync } from "node:fs"; import { join, resolve } from "node:path"; import { tmpdir } from "node:os"; import { fileURLToPath } from "node:url";
import { buildProfile } from "../engine-audit/auditx.ts"; import { sha256File } from "../../browser-install.ts"; import { ProfileStore } from "../../store.ts"; import { callFirefoxOwner } from "../../firefox-runtime.ts"; import { connect, walk } from "./serve.mjs";
const [out, exe, name, names] = process.argv.slice(2) as [string, string, string, string?], [who, seed] = name.split(":") as [string, string?], srv = await connect();
const root = realpathSync(process.env.RUNNER_TEMP ?? tmpdir()), dir = mkdtempSync(join(root, "fflook-tsf-")), pidFile = join(dir, "pids.json"), id = `tsf-${who}${seed ?? ""}`, sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
const runtimes = join(root, "fflook-runtimes"); mkdirSync(runtimes, { recursive: true });
const profile = buildProfile("firefox", who, id, seed ? Number(seed) : undefined); profile.proxy = { type: "http", host: "127.0.0.1", port: String(srv.proxy), user: "", pass: "" } as any;
writeFileSync(join(dir, "spec.json"), JSON.stringify({ label: who, mode: "app", profile, runtimes, chromium: "", baseArgs: [`--aliasmode-launcher-pid=${process.pid}`], pidFile, firefox: { path: resolve(exe), sha256: await sha256File(resolve(exe)) } }));
const child = spawn(process.execPath, [fileURLToPath(new URL("../engine-audit/auditx.ts", import.meta.url)), "open", join(dir, "spec.json"), dir, `http://localhost:${srv.page}/`], { stdio: "inherit", env: process.env });
const shot = (n: string) => process.env.SHOT && spawnSync(process.env.SHOT, [out.replace(".json", `-${n}.png`)], { shell: true });
try {
  let endpoint = ""; for (let i = 0; i < 90 && !endpoint; i++) { await sleep(1500); try { const owner = (new ProfileStore(join(dir, "profiles.sqlite")).getLaunch(id) as any)?.firefoxOwner; if (owner) ({ endpoint } = await callFirefoxOwner<{ endpoint: string }>(owner, "playwright-endpoint", {}, { timeoutMs: 15_000 })); } catch (e) { if (i > 85) console.log(String(e).slice(0, 200)); } } const { firefox } = await import("playwright-core"); const b = await firefox.connect(endpoint, { timeout: 15_000 }); const c = b.contexts()[0]!;
  for (const p of ["geolocation", "notifications"]) await c.grantPermissions([p], { origin: `http://localhost:${srv.page}` }).catch((e) => console.log(p, String(e).slice(0, 90)));
  await walk(srv, () => c.newPage(), (r: object) => writeFileSync(out, JSON.stringify(r)), names?.split(","), shot); await b.close().catch(() => {});
} catch (e) { console.log(String(e).slice(0, 400)); }
writeFileSync(`${pidFile}.stop`, ""); await sleep(5000); child.kill("SIGKILL"); await sleep(1500); try { rmSync(dir, { recursive: true, force: true, maxRetries: 4, retryDelay: 400 }); } catch {}
srv.stop(); process.exit(0);
