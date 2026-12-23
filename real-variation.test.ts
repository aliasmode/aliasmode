import { expect, test } from "bun:test";
import { mkdtempSync, readFileSync, rmSync, statSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import {
  chromiumTextBucketArgs, chromiumTextCurveArgs, firefoxTextBucketPrefs, TEXT_BUCKETS, textBucket, textBucketFontconfig, writeTextBucketFontconfig,
} from "./real-variation.ts";

test("a profile's text bucket comes from its seed alone, per OS, and macOS has none", () => {
  for (const seed of [1, 104729, 3_000_000_019]) {
    expect(textBucket(seed, "linux")).toBe(textBucket(seed, "linux"));
    expect(TEXT_BUCKETS.linux).toContain(textBucket(seed, "linux")!);
    expect(TEXT_BUCKETS.windows).toContain(textBucket(seed, "windows")!);
  }
  expect(textBucket(104729, "macos")).toBeUndefined();
});

test("profiles spread over the buckets by their weights", () => {
  for (const os of ["linux", "windows"] as const) {
    const table = TEXT_BUCKETS[os];
    const total = table.reduce((sum, bucket) => sum + bucket.weight, 0);
    const counts = new Map<string, number>();
    const n = 20_000;
    for (let seed = 1; seed <= n; seed++) {
      const id = textBucket(seed * 7919, os)!.id;
      counts.set(id, (counts.get(id) ?? 0) + 1);
    }
    for (const bucket of table) expect(Math.abs((counts.get(bucket.id) ?? 0) / n - bucket.weight / total)).toBeLessThan(0.02);
  }
});

test("Windows buckets map to stock Chrome's text switches and Firefox's ClearType preferences", () => {
  const tuned = TEXT_BUCKETS.windows.find((bucket) => bucket.id === "windows-g22-c50")!;
  expect(chromiumTextBucketArgs(tuned)).toEqual(["--text-gamma=2.2", "--text-contrast=0.5"]);
  expect(firefoxTextBucketPrefs(tuned)).toEqual({
    "gfx.font_rendering.cleartype_params.gamma": 2200, "gfx.font_rendering.cleartype_params.enhanced_contrast": 50,
  });
  const system = TEXT_BUCKETS.windows.find((bucket) => bucket.id === "windows-system")!;
  expect(chromiumTextBucketArgs(system)).toEqual([]);
  expect(firefoxTextBucketPrefs(system)).toEqual({});
  expect(chromiumTextBucketArgs(undefined)).toEqual([]);
});

test("profiles on one Windows computer with a graphics card each draw text with their own gamma and contrast", () => {
  const all = Array.from({ length: 200 }, (_, i) => chromiumTextCurveArgs((i + 1) * 7919));
  expect(new Set(all.map(String)).size).toBe(200);
  expect(chromiumTextCurveArgs(7919)).toEqual(all[0]!);
  for (const [gamma, contrast] of all) {
    expect(Number(gamma!.replace("--text-gamma=", ""))).toBeWithin(1.5, 2.101);
    expect(Number(contrast!.replace("--text-contrast=", ""))).toBeWithin(0.2, 0.801);
  }
});

test("a Linux bucket's fontconfig file loads the system's configuration, then sets every font's rendering", () => {
  const none = TEXT_BUCKETS.linux.find((bucket) => bucket.id === "linux-none-rgb")!;
  const conf = textBucketFontconfig(none, "/opt/fonts & co/fonts.conf");
  expect(conf).toContain('<include ignore_missing="yes">/opt/fonts &amp; co/fonts.conf</include>');
  expect(conf.indexOf("<include")).toBeLessThan(conf.indexOf('<match target="font">'));
  for (const part of ['<edit name="hinting" mode="assign"><bool>false</bool>', "<const>hintnone</const>", "<const>rgb</const>", "<bool>true</bool>"]) {
    expect(conf).toContain(part);
  }
});

test("a bucket's fontconfig file is written once and kept while its content is the same", () => {
  const dir = mkdtempSync(join(tmpdir(), "text-buckets-"));
  try {
    const bucket = TEXT_BUCKETS.linux[0]!;
    const file = writeTextBucketFontconfig(join(dir, "text-buckets"), bucket)!;
    expect(file).toBe(join(dir, "text-buckets", `${bucket.id}.conf`));
    expect(readFileSync(file, "utf8")).toBe(textBucketFontconfig(bucket));
    const written = statSync(file).mtimeMs;
    expect(writeTextBucketFontconfig(join(dir, "text-buckets"), bucket)).toBe(file);
    expect(statSync(file).mtimeMs).toBe(written);
    expect(writeTextBucketFontconfig(dir, TEXT_BUCKETS.windows[1])).toBeUndefined();
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});
