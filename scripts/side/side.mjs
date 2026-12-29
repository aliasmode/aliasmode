// node side.mjs <exe> <seconds> <kind chrome|firefox> [flags…]: opens the browser with a new profile and a window, visits a small page, closes its window as a person does
import { spawn, execFileSync } from "node:child_process"; import { createServer } from "node:http"; import { mkdtempSync, writeFileSync } from "node:fs"; import { join } from "node:path"; import { tmpdir } from "node:os";
const [exe, secs, kind, ...flags] = process.argv.slice(2); let hits = 0;
const server = createServer((q, s) => { hits++; s.setHeader("content-type", "text/html"); s.end(`<!doctype html><title>x</title><form><input name=user><input type=password name=pw></form><a download href="/f.txt">f</a><canvas></canvas><script>
document.querySelector("canvas").getContext("webgl"); navigator.mediaDevices.enumerateDevices(); speechSynthesis.getVoices(); navigator.storage.estimate(); new Notification("x"); </script>`); });
await new Promise((r) => server.listen(0, "127.0.0.1", r)); const url = `http://127.0.0.1:${server.address().port}/`;
const dir = mkdtempSync(join(process.env.RUNNER_TEMP ?? tmpdir(), "side-"));
const args = kind === "firefox" ? ["-profile", dir, "-no-remote", url] : [`--user-data-dir=${dir}`, "--no-first-run", "--no-default-browser-check", ...flags, url];
if (kind === "firefox") writeFileSync(join(dir, "user.js"), ['"browser.shell.checkDefaultBrowser", false', '"browser.aboutwelcome.enabled", false', '"datareporting.policy.dataSubmissionEnabled", false'].map((l) => `user_pref(${l});`).join("\n"));
const child = spawn(exe, args, { stdio: "ignore" }); await new Promise((r) => setTimeout(r, secs * 1000));
try { execFileSync("taskkill", ["/PID", String(child.pid)]); } catch (e) { console.log("close", String(e.message).slice(0, 200)); }
await new Promise((r) => setTimeout(r, 6000)); try { execFileSync("taskkill", ["/F", "/T", "/PID", String(child.pid)], { stdio: "ignore" }); } catch {}
console.log(JSON.stringify({ hits, code: child.exitCode })); server.close(); process.exit(0);
