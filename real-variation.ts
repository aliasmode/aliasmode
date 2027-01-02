/**
 * Real variation on a computer that draws pages in software (a server, a remote desktop, a blocked GPU
 * driver). There every stock browser of one version draws the same canvas text from the same fonts, and
 * checkers know that result: per-profile noise reads as a changed browser. Each profile instead gets
 * one text-rendering setting that real computers have, picked from its seed, so its canvas and text
 * metrics equal what a stock browser with that setting draws on this computer. Measured 2026-12-11
 * (stock Chrome 159 and Firefox 159 against both engines, byte for byte, and stealthpilot.app).
 */
import { renameSync, readFileSync, writeFileSync, mkdirSync } from "node:fs";
import { join } from "node:path";
import { deterministicSeed, seedFraction } from "./fingerprint.ts";
import type { JsonValue } from "./types.ts";

export interface TextBucket {
  id: string;
  /** Share of profiles that get it. */
  weight: number;
  /** Linux: the fontconfig settings, as a desktop's font settings write them for every font. */
  fontconfig?: { hintstyle: "hintnone" | "hintslight" | "hintmedium" | "hintfull"; rgba: "none" | "rgb" };
  /** Windows: the ClearType Tuner's gamma and enhanced contrast; none keeps the computer's own. */
  clearType?: { gamma: 1.8 | 2.2; contrast: 0 | 0.5 | 1 };
}

/**
 * Linux: the hinting and subpixel choices of GNOME, KDE and Xfce font settings, all anti-aliased.
 * Hinting changes canvas text and text widths; subpixel order changes text on opaque canvases. The
 * weights spread profiles nearly evenly over the hinting styles, the values canvas text shows: four
 * in Chrome, three in Firefox (it draws medium as full).
 */
const LINUX: TextBucket[] = [
  { id: "linux-slight-gray", weight: 16, fontconfig: { hintstyle: "hintslight", rgba: "none" } },
  { id: "linux-slight-rgb", weight: 14, fontconfig: { hintstyle: "hintslight", rgba: "rgb" } },
  { id: "linux-full-gray", weight: 13, fontconfig: { hintstyle: "hintfull", rgba: "none" } },
  { id: "linux-full-rgb", weight: 13, fontconfig: { hintstyle: "hintfull", rgba: "rgb" } },
  { id: "linux-none-gray", weight: 14, fontconfig: { hintstyle: "hintnone", rgba: "none" } },
  { id: "linux-none-rgb", weight: 12, fontconfig: { hintstyle: "hintnone", rgba: "rgb" } },
  { id: "linux-medium-gray", weight: 18, fontconfig: { hintstyle: "hintmedium", rgba: "none" } },
];

/**
 * Windows: the computer's own ClearType settings, or the gamma and contrast the ClearType Tuner
 * writes (HKCU\Software\Microsoft\Avalon.Graphics). Stock Chrome takes them as --text-gamma and
 * --text-contrast and Firefox as its cleartype_params preferences, byte for byte as from the registry.
 * Gamma 2.2 with full contrast is left out: a checker once named stock Chrome with it another
 * anti-detect browser.
 */
const WINDOWS: TextBucket[] = [
  { id: "windows-system", weight: 25 },
  { id: "windows-g18-c0", weight: 13, clearType: { gamma: 1.8, contrast: 0 } },
  { id: "windows-g18-c50", weight: 13, clearType: { gamma: 1.8, contrast: 0.5 } },
  { id: "windows-g18-c100", weight: 13, clearType: { gamma: 1.8, contrast: 1 } },
  { id: "windows-g22-c0", weight: 13, clearType: { gamma: 2.2, contrast: 0 } },
  { id: "windows-g22-c50", weight: 13, clearType: { gamma: 2.2, contrast: 0.5 } },
];

export const TEXT_BUCKETS: Record<"linux" | "windows", TextBucket[]> = { linux: LINUX, windows: WINDOWS };

/** The text bucket of a profile on a computer of this OS, from its seed alone; none on macOS. */
export function textBucket(fingerprintSeed: number, hostOs: string): TextBucket | undefined {
  const table = hostOs === "linux" || hostOs === "windows" ? TEXT_BUCKETS[hostOs] : undefined;
  if (!table) return undefined;
  const total = table.reduce((sum, bucket) => sum + bucket.weight, 0);
  // Its own draw: the other values from the seed keep theirs.
  let point = seedFraction(deterministicSeed(`${fingerprintSeed}:textBucket`)) * total;
  for (const bucket of table) {
    point -= bucket.weight;
    if (point < 0) return bucket;
  }
  return table[table.length - 1];
}

/**
 * Linux: the settings that draw a Firefox profile's text as the system it shows does. Windows hints
 * its letters and gives them coloured edges on an opaque canvas, macOS does neither (stock Firefox 159).
 */
export function personaText(personaOs: string): TextBucket | undefined {
  const id = personaOs === "windows" ? "linux-full-rgb" : personaOs === "macos" ? "linux-none-gray" : undefined;
  return LINUX.find((bucket) => bucket.id === id);
}

/** AliasMode Chromium's switches for a Windows bucket: stock Chrome's own text gamma and contrast. */
export function chromiumTextBucketArgs(bucket: TextBucket | undefined): string[] {
  return bucket?.clearType ? [`--text-gamma=${bucket.clearType.gamma}`, `--text-contrast=${bucket.clearType.contrast}`] : [];
}

/**
 * On a Windows computer with a graphics card: a text gamma and contrast of the profile's own, around
 * Chrome's 1.8 and 0.5. Text is drawn a little lighter or darker and is as wide as in stock Chrome.
 * The Linux engine does the same by itself.
 */
export function chromiumTextCurveArgs(fingerprintSeed: number): string[] {
  const draw = (name: string) => 2 * seedFraction(deterministicSeed(`${fingerprintSeed}:${name}`)) - 1;
  return [`--text-gamma=${(1.8 + 0.3 * draw("textGamma")).toFixed(3)}`, `--text-contrast=${(0.5 + 0.3 * draw("textContrast")).toFixed(3)}`];
}

/** AliasMode Firefox's preferences for a Windows bucket, in Firefox's thousandths and percent. */
export function firefoxTextBucketPrefs(bucket: TextBucket | undefined): Record<string, JsonValue> {
  if (!bucket?.clearType) return {};
  return {
    "gfx.font_rendering.cleartype_params.gamma": Math.round(bucket.clearType.gamma * 1000),
    "gfx.font_rendering.cleartype_params.enhanced_contrast": Math.round(bucket.clearType.contrast * 100),
  };
}

const escapeXml = (text: string) => text.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");

/** The fontconfig file of a Linux bucket: the system's configuration, then the bucket's settings for every font. */
export function textBucketFontconfig(bucket: TextBucket, systemConf = "/etc/fonts/fonts.conf"): string {
  const settings = bucket.fontconfig!;
  const edit = (name: string, value: string) => `<edit name="${name}" mode="assign">${value}</edit>`;
  return `<?xml version="1.0"?>
<!DOCTYPE fontconfig SYSTEM "urn:fontconfig:fonts.dtd">
<fontconfig>
  <include ignore_missing="yes">${escapeXml(systemConf)}</include>
  <match target="font">${[
    edit("antialias", "<bool>true</bool>"),
    edit("hinting", `<bool>${settings.hintstyle !== "hintnone"}</bool>`),
    edit("hintstyle", `<const>${settings.hintstyle}</const>`),
    edit("autohint", "<bool>false</bool>"),
    edit("rgba", `<const>${settings.rgba}</const>`),
    edit("lcdfilter", "<const>lcddefault</const>"),
  ].join("")}</match>
</fontconfig>
`;
}

/**
 * Write a Linux bucket's fontconfig file under `dir` (once per bucket and system configuration) and
 * return its path, for the browser's FONTCONFIG_FILE. Undefined for a bucket with no fontconfig settings.
 */
export function writeTextBucketFontconfig(dir: string, bucket: TextBucket | undefined, systemConf = "/etc/fonts/fonts.conf"): string | undefined {
  if (!bucket?.fontconfig) return undefined;
  const content = textBucketFontconfig(bucket, systemConf);
  const file = join(dir, `${bucket.id}.conf`);
  try {
    if (readFileSync(file, "utf8") === content) return file;
  } catch {}
  mkdirSync(dir, { recursive: true });
  // Renamed into place, so a browser starting at the same time never reads half a file.
  const temp = `${file}.${process.pid}-${Date.now()}.tmp`;
  writeFileSync(temp, content);
  renameSync(temp, file);
  return file;
}
