// openmore.ts open <spec> <dir> <url>: auditx.ts "open" with extra Firefox prefs from MOREPREFS (the entries that fflook.ts gives a normal Firefox)
import { plugin } from "bun";
const mark = '...(macRatio ? { "layout.css.devPixelsPerPx": String(macRatio) } : {}),';
plugin({ name: "more prefs", setup(build) { build.onLoad({ filter: /[\\/]launcher\.ts$/ }, async ({ path }) => {
  const text = await Bun.file(path).text(); if (!text.includes(mark)) throw new Error("launcher.ts has changed: no place for MOREPREFS");
  return { contents: new Bun.Transpiler({ loader: "ts" }).transformSync(text.replace(mark, mark + ' ...Object.fromEntries(JSON.parse(process.env.MOREPREFS || "[]").map((x: string) => JSON.parse(`[${x}]`))),')), loader: "js" }; }); } }); // this Bun reads a plugin's text as JavaScript
await import("../engine-audit/auditx.ts");
