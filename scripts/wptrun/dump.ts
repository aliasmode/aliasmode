// Stands in for the browser program: writes the settings that the app gives Firefox, then ends.
import { writeFileSync } from "node:fs";
const keep = Object.fromEntries(Object.entries(process.env).filter(([k]) => /^(CAMOU_|LANG$|LC_|MOZ_|TZ$|FONTCONFIG_)/.test(k)));
if (keep.CAMOU_CONFIG_1) writeFileSync(process.env.DUMP_TO!, JSON.stringify({ env: keep, args: process.argv.slice(2).map((a) => a.replace(/^(\/|[A-Z]:\\).*/, "<path>")) }));
