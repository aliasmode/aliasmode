import { test, expect } from "bun:test";
import { availableLanguages, detectLanguage, languageNativeName, translate } from "./i18n.tsx";
import enUS from "./locales/en-US.json";
import zhCN from "./locales/zh-CN.json";
import zhTW from "./locales/zh-TW.json";

const tables = {
  "en-US": enUS as Record<string, string>,
  "zh-CN": zhCN as Record<string, string>,
  "zh-TW": zhTW as Record<string, string>,
};

// Keys are the English source strings, so en-US only carries the keys whose
// value differs from the key. Every translated key must still exist in the UI
// source, or the translation is dead.
test("every zh-CN and zh-TW key is an English string used in the web source", async () => {
  const sources = await Promise.all(
    ["app.tsx", "proxies.tsx", "scripts.tsx", "trash.tsx", "proxy-offer.tsx", "store.tsx", "services.tsx", "agent.tsx", "agent-secrets.tsx", "support.tsx", "markdown.tsx", "desktop-update-result.ts", "team-access.tsx", "confirm.tsx", "community.tsx", "tray-panel.tsx", "no-proxy-reminder.tsx"]
      .map((file) => Bun.file(new URL(`./${file}`, import.meta.url)).text()),
  );
  const source = sources.join("\n");
  for (const locale of ["zh-CN", "zh-TW"] as const) {
    const stale = Object.keys(tables[locale]).filter((key) => !key.startsWith("language.") && !source.includes(key));
    expect(stale).toEqual([]);
  }
});

test("zh-TW has every zh-CN key and the same placeholders", () => {
  const placeholders = (text: string) => (text.match(/\{\{?\w+\}\}?/g) ?? []).sort().join();
  const missing = Object.keys(tables["zh-CN"]).filter((key) => !(key in tables["zh-TW"]));
  expect(missing).toEqual([]);
  const mismatched = Object.entries(tables["zh-TW"]).filter(([key, value]) => !key.startsWith("language.") && placeholders(key) !== placeholders(value));
  expect(mismatched).toEqual([]);
});

test("t() returns the translation for the active language", () => {
  expect(translate(tables, "zh-CN", "Appearance")).toBe(tables["zh-CN"]!["Appearance"]!);
  expect(translate(tables, "zh-TW", "Appearance")).toBe(tables["zh-TW"]!["Appearance"]!);
  expect(translate(tables, "en-US", "Appearance")).toBe("Appearance");
});

test("t() falls back to English for missing keys", () => {
  const partial = {
    "en-US": { hello: "Hello" },
    "xx-YY": {} as Record<string, string>,
  };
  // Missing in xx-YY → English catalog value.
  expect(translate(partial, "xx-YY", "hello")).toBe("Hello");
  // Missing everywhere → the key itself.
  expect(translate(partial, "xx-YY", "unknown.key")).toBe("unknown.key");
  // Unknown language → English catalog.
  expect(translate(partial, "zz-ZZ", "hello")).toBe("Hello");
});

test("t() interpolates {name} and {{name}} placeholders", () => {
  const partial = { "en-US": { greeting: "Hello {name}", formal: "Hi {{name}}" } };
  expect(translate(partial, "en-US", "greeting", { name: "Ada" })).toBe("Hello Ada");
  expect(translate(partial, "en-US", "formal", { name: "Ada" })).toBe("Hi Ada");
  expect(translate(partial, "en-US", "greeting")).toBe("Hello {name}");
});

test("availableLanguages lists bundled locales with native names", () => {
  expect(availableLanguages()).toContain("en-US");
  expect(availableLanguages()).toContain("zh-CN");
  expect(availableLanguages()).toContain("zh-TW");
  expect(languageNativeName("en-US")).toBe("English");
  expect(languageNativeName("zh-CN")).toBe("简体中文");
  expect(languageNativeName("zh-TW")).toBe("繁體中文");
  expect(languageNativeName("xx-YY")).toBe("xx-YY");
});

test("detectLanguage matches the system language exactly, then by Chinese script/region, then by primary tag", () => {
  const known = ["en-US", "ru-RU", "zh-CN", "zh-TW"];
  expect(detectLanguage(["zh-CN", "en"], known)).toBe("zh-CN");
  expect(detectLanguage(["zh-TW", "en"], known)).toBe("zh-TW");
  expect(detectLanguage(["zh-Hant", "en"], known)).toBe("zh-TW");
  expect(detectLanguage(["zh-Hant-TW", "en"], known)).toBe("zh-TW");
  expect(detectLanguage(["zh-HK", "en"], known)).toBe("zh-TW");
  expect(detectLanguage(["zh-Hans-CN", "en-GB"], known)).toBe("zh-CN");
  expect(detectLanguage(["zh"], known)).toBe("zh-CN");
  expect(detectLanguage(["ru"], known)).toBe("ru-RU");
  expect(detectLanguage(["en-GB", "zh"], known)).toBe("en-US");
  expect(detectLanguage(["fr-FR", "de"], known)).toBeNull();
  expect(detectLanguage([], known)).toBeNull();
});
