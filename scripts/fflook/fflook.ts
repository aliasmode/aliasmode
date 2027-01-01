// bun scripts/fflook/fflook.ts <out.json> <firefox exe> stock|windows|macos|linux[:<other profile>]: what a page reads in this Firefox. Ours opens as the app opens it.
import { spawn } from "node:child_process"; import { createServer } from "node:http";
import { mkdirSync, mkdtempSync, readFileSync, readdirSync, realpathSync, rmSync, writeFileSync } from "node:fs"; import { join, resolve } from "node:path"; import { tmpdir } from "node:os";
import { buildProfile } from "../engine-audit/auditx.ts"; import { sha256File } from "../../browser-install.ts"; import { withDefaultBrowser } from "../../create.ts";
const [out, exe, name] = process.argv.slice(2) as [string, string, string], [who, twin = ""] = name.split(":") as [string, string?], names = (process.env.PROBES || "look,probe,math,fonts,fonts3,fonts4").split(",");
const results: Record<string, unknown> = { who }; let done = () => {}; const finished = new Promise<void>((r) => { done = r; });
const page = `<!doctype html><title>x</title><body></body><script>addEventListener("load", async () => { if (${!!process.env.WAITPLUGINS} && !location.search) { await fetch("/plugins"); location.href = "/?2"; return; } await new Promise((r) => setTimeout(r, ${Number(process.env.START || 1500)}));
  for (const n of ${JSON.stringify(names)}) { let r; try { const s = await (await fetch("/p/" + n)).text(); document.body.innerHTML = ""; r = await (${Number(process.env.PROBELIMIT || 0)} ? Promise.race([(0, eval)(s), new Promise((r) => setTimeout(r, ${Number(process.env.PROBELIMIT || 0)}, { error: "no answer" }))]) : (0, eval)(s)); } catch (e) { r = { error: String(e), stack: String(e.stack) }; } await fetch("/r/" + n, { method: "POST", body: JSON.stringify(r) }); }
  await fetch("/done", { method: "POST" }); });</script>`;
const server = createServer((q, s) => { let body = ""; q.setEncoding("utf8"); q.on("data", (c) => { body += c; }); q.on("end", () => { const [, a, b] = q.url!.split("/");
  // The video plugin that Firefox fetches for a new profile (OpenH264), and Widevine: a page of a used profile has them.
  if (a === "plugins") { const from = Date.now(), look = () => { const found = (readdirSync(dir, { recursive: true }) as string[]).filter((p) => /gmp-(gmpopenh264|widevinecdm)[\\/][^\\/]+[\\/].*(info|manifest\.json)$/.test(p)); const all = found.some((p) => /openh264/.test(p)) && (found.some((p) => /widevine/.test(p)) || Date.now() - from > 25_000);
    if (all || Date.now() - from > 150_000) { results.plugins = [found, Date.now() - from]; console.log("plugins", JSON.stringify(results.plugins)); setTimeout(() => s.end("ok"), 3000); } else setTimeout(look, 1000); }; look(); return; }
  if (a === "lang") { s.end(String(q.headers["accept-language"])); return; }
  if (a === "r") { results[b!] = JSON.parse(body); console.log(who, b, body.length); } if (a === "done") done();
  s.setHeader("content-type", a === "p" ? "text/plain; charset=utf-8" : "text/html; charset=utf-8"); s.end(a === "p" ? readFileSync(new URL(`./${b}.js`, import.meta.url)) : a === "" || a!.startsWith("?") ? page : "ok"); }); });
await new Promise<void>((r) => server.listen(0, "127.0.0.1", r)); const url = `http://127.0.0.1:${(server.address() as { port: number }).port}/`;
// NOCANVAS: without the drawing of its own that a profile has on a computer with a card
const noCanvas = <T extends { firefox?: { config: Record<string, any> } }>(p: T): T => { if (process.env.LOC) p = withDefaultBrowser({ ...(p as any), locale: process.env.LOC, firefox: undefined }) as any; if (process.env.NOCANVAS) p.firefox!.config["aliasmode:canvasSeed"] = 0; return p; };
const root = realpathSync(process.env.RUNNER_TEMP ?? tmpdir()), dir = mkdtempSync(join(root, "fflook-")), pidFile = join(dir, "pids.json"), stock = who === "stock";
let child;
if (stock) {
  writeFileSync(join(dir, "user.js"), ['"browser.shell.checkDefaultBrowser", false', '"browser.aboutwelcome.enabled", false', '"datareporting.policy.dataSubmissionEnabled", false', '"termsofuse.bypassNotification", true', '"browser.preonboarding.enabled", false', '"trailhead.firstrun.didSeeAboutWelcome", true', '"browser.startup.homepage_override.mstone", "ignore"', '"app.update.enabled", false', '"dom.disable_open_during_load", false'].concat(JSON.parse(process.env.MOREPREFS || "[]")).map((x) => `user_pref(${x});`).join("\n"));
  child = spawn(exe, ["-profile", dir, "-no-remote", url], { stdio: "ignore", env: process.env });
  // A Mac runner leaves a new window in the background, where the focus ring and a chosen option have other colours.
  if (process.platform === "darwin") for (const at of [900, 2500]) setTimeout(() => { spawn("osascript", ["-e", `tell application "System Events" to set frontmost of (first process whose unix id is ${child!.pid}) to true`], { stdio: "inherit" }); }, at);
} else {
  const runtimes = join(root, "fflook-runtimes"); mkdirSync(runtimes, { recursive: true });
  const spec = { label: who, mode: "app", profile: noCanvas(buildProfile("firefox", who, `fflook-${who}${twin}`, twin ? 4242 : undefined)), runtimes, chromium: "", baseArgs: [`--aliasmode-launcher-pid=${process.pid}`], pidFile, firefox: { path: resolve(exe), sha256: await sha256File(resolve(exe)) } };
  writeFileSync(join(dir, "spec.json"), JSON.stringify(spec));
  child = spawn(process.execPath, [new URL(process.env.MOREPREFS ? "./openmore.ts" : "../engine-audit/auditx.ts", import.meta.url).pathname.replace(/^\/([A-Za-z]:)/, "$1"), "open", join(dir, "spec.json"), dir, url], { stdio: "inherit", env: process.env });
}
const late = setTimeout(() => { console.log(who, "no answer"); done(); }, Number(process.env.LATE || 300_000)); await finished; clearTimeout(late);
writeFileSync(out, JSON.stringify(results)); if (!stock) { writeFileSync(`${pidFile}.stop`, ""); await new Promise((r) => setTimeout(r, 4000)); } child.kill("SIGKILL"); await new Promise((r) => setTimeout(r, 800));
if (!process.env.KEEP) try { rmSync(dir, { recursive: true, force: true, maxRetries: 4, retryDelay: 400 }); } catch {}
process.exit(0);
