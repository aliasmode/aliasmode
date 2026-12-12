import { expect, test } from "bun:test";
import { mkdtempSync, readdirSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

// The installed app serves a bundled UI. Bun 1.2.21 turned a named `Fragment` import next to `<>` into an
// undeclared `FragmentN`, and the installed app showed a blank page while source runs looked fine.
// The bundle is built in a child process: Bun.build inside a test process that already loaded React fails.
test("the bundled UI declares every fragment it uses", () => {
  for (const page of ["index.html", "tray-panel.html"]) {
    const out = mkdtempSync(join(tmpdir(), "aliasmode-ui-bundle-"));
    try {
      const built = Bun.spawnSync([process.execPath, "build", join(import.meta.dir, page), "--outdir", out], { stderr: "pipe" });
      expect({ page, exitCode: built.exitCode, stderr: built.stderr.toString() }).toEqual({ page, exitCode: 0, stderr: "" });
      for (const file of readdirSync(out).filter((name) => name.endsWith(".js"))) {
        const code = readFileSync(join(out, file), "utf8");
        const used = new Set([...code.matchAll(/\bjsx(?:DEV|s)?\((Fragment\d+)\b/g)].map((match) => match[1]!));
        const undeclared = [...used].filter((name) => !new RegExp(`(?:var|let|const|as)\\s+${name}\\b|\\b${name}\\s*=`).test(code));
        expect({ page, undeclared }).toEqual({ page, undeclared: [] });
      }
    } finally {
      rmSync(out, { recursive: true, force: true });
    }
  }
}, 60_000);
