// bun engines.ts <folder>: downloads the engines that this checkout pins and writes their programs to GITHUB_ENV
import { appendFileSync, mkdirSync } from "node:fs";
import { ensureAliasmodeChromium } from "../../aliasmode-chromium.ts";
import { installFirefox } from "../../firefox-install.ts";
const root = process.argv[2]!; mkdirSync(root, { recursive: true });
const [chromium, firefox] = await Promise.all([ensureAliasmodeChromium(root), installFirefox({ cwd: root, writeEnv: false }).then((installed) => installed.path)]);
console.log(chromium, firefox);
appendFileSync(process.env.GITHUB_ENV!, `OWN_CHROMIUM=${chromium.replaceAll("\\", "/")}\nOWN_FIREFOX=${firefox.replaceAll("\\", "/")}\n`);
