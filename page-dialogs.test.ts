// Page dialogs in the real engines. Set ALIASMODE_LIVE_FIREFOX or ALIASMODE_LIVE_CHROMIUM to the engine to run.
import { expect, test } from "bun:test";
import { createHash } from "node:crypto";
import { existsSync } from "node:fs";
import { mkdtemp, readFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";

const firefox = process.env.ALIASMODE_LIVE_FIREFOX;

// Saves a value and asks a question a moment later.
const ASKING = `<!doctype html><script>localStorage.setItem("who","asking");
setTimeout(async () => { await fetch("/answer?" + confirm("stay?")); }, 500);</script>`;
const OTHER = `<!doctype html><script>localStorage.setItem("who","other");document.cookie="c=1; max-age=1000"</script>`;

function site() {
  const requests: string[] = [];
  const server = Bun.serve({
    port: 0,
    hostname: "127.0.0.1",
    fetch(request) {
      const { pathname, search } = new URL(request.url);
      requests.push(pathname + search);
      return new Response(pathname === "/asking" ? ASKING : OTHER, { headers: { "content-type": "text/html" } });
    },
  });
  return {
    requests,
    asking: `http://127.0.0.1:${server.port}/asking`,
    other: `http://localhost:${server.port}/other`,
    stop: () => server.stop(true),
  };
}

async function until(done: () => boolean) {
  while (!done()) await Bun.sleep(50);
}

/** The app's Firefox owner with one profile. */
async function openFirefox(directory: string) {
  const child = Bun.spawn(["node", join(import.meta.dir, "firefox-worker.mjs"), "--aliasmode-firefox-owner=g"], { stdin: "pipe", stdout: "pipe", stderr: "ignore" });
  child.stdin.write(`${JSON.stringify({
    version: 1,
    profileId: "p",
    executablePath: firefox,
    executableSha256: createHash("sha256").update(await readFile(firefox!)).digest("hex"),
    userDataDir: directory,
    config: {},
    headless: true,
    owner: { endpoint: "http://127.0.0.1:47613/", token: "t", generation: "g" },
  })}\n`);
  child.stdin.flush();
  const { value } = await child.stdout.getReader().read();
  const ready = JSON.parse(new TextDecoder().decode(value).split("\n")[0]!);
  if (!ready.ok) throw new Error(ready.error.message);
  const call = async (operation: string, payload: object = {}): Promise<any> => {
    const response = await fetch(ready.result.endpoint, {
      method: "POST",
      headers: { authorization: "Bearer t" },
      body: JSON.stringify({ version: 1, operation, payload: { ownerGeneration: "g", ...payload } }),
    });
    const body = await response.json() as any;
    if (!body.ok) throw new Error(body.error.message);
    return body.result;
  };
  return { call, stop: async () => { await call("close").catch(() => child.kill()); await child.exited; } };
}

test.skipIf(!firefox || !existsSync(firefox))("an open Firefox profile leaves a page's question to the user", async () => {
  const pages = site();
  const directory = await mkdtemp(join(tmpdir(), "page-dialogs-"));
  const browser = await openFirefox(directory);
  try {
    await browser.call("navigate", { urls: [pages.asking], replacePages: true });
    await until(() => pages.requests.includes("/asking"));
    // The driver answered within 100 ms of the question.
    await Bun.sleep(2_000);
    expect(pages.requests.filter((path) => path.startsWith("/answer"))).toEqual([]);
  } finally {
    await browser.stop();
    pages.stop();
    await rm(directory, { recursive: true, force: true });
  }
}, 60_000);
