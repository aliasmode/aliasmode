import { expect, test } from "bun:test";
import {
  TELEGRAM_PROMPT_GAP_MS, TELEGRAM_PROMPT_SHOWS, dismissTelegramPrompt, joinTelegramPrompt, parseTelegramPromptState, telegramGroup, telegramPromptDue,
} from "./community.tsx";
import { prefCookie, readPrefCookie } from "./shell-prefs.ts";

test("the Telegram invitation shows to everyone, comes back after a dismissal, and ends for good", () => {
  const start = 1_800_000_000_000;
  let state = parseTelegramPromptState(null);
  expect(telegramPromptDue(state, start)).toBe(true);
  // Each dismissal hides it for the gap; after the last one it does not come back.
  let now = start;
  for (let shown = 1; shown <= TELEGRAM_PROMPT_SHOWS; shown++) {
    expect(telegramPromptDue(state, now)).toBe(true);
    state = dismissTelegramPrompt(state, now);
    expect(telegramPromptDue(state, now + TELEGRAM_PROMPT_GAP_MS - 1)).toBe(false);
    now += TELEGRAM_PROMPT_GAP_MS;
  }
  expect(telegramPromptDue(state, now + 100 * TELEGRAM_PROMPT_GAP_MS)).toBe(false);
});

test("Join ends the Telegram invitation at once", () => {
  const joined = joinTelegramPrompt(parseTelegramPromptState(null));
  expect(telegramPromptDue(joined, Number.MAX_SAFE_INTEGER)).toBe(false);
  expect(telegramPromptDue(joinTelegramPrompt(dismissTelegramPrompt(parseTelegramPromptState(null), 5)), Number.MAX_SAFE_INTEGER)).toBe(false);
});

test("the saved answer survives a round trip through the cookie, and bad data starts over", () => {
  const state = dismissTelegramPrompt(parseTelegramPromptState(null), 1_800_000_000_000);
  const cookie = prefCookie("aliasmode.community.telegram", JSON.stringify(state));
  expect(cookie).toContain("Path=/");
  expect(cookie).toContain("Max-Age=31536000");
  const header = `aliasmode.shell.theme=dark; ${cookie.split(";")[0]}; other=1`;
  expect(parseTelegramPromptState(readPrefCookie(header, "aliasmode.community.telegram"))).toEqual(state);
  expect(readPrefCookie(header, "aliasmode.community")).toBeNull();
  for (const bad of ["", "{", "[]", "7", JSON.stringify({ joined: "yes", dismissals: -2, nextAt: "soon" })]) {
    expect(parseTelegramPromptState(bad)).toEqual({ joined: false, dismissals: 0, nextAt: 0 });
  }
});

test("each app language gets its own group and its own saved answer", () => {
  expect(telegramGroup("zh-CN").href).toBe("https://t.me/aliasmodeZH");
  expect(telegramGroup("zh-TW")).toEqual(telegramGroup("zh-CN"));
  expect(telegramGroup("ru-RU").href).toBe("https://t.me/aliasmodeRU");
  expect(telegramGroup("en-US")).toEqual({ href: "https://t.me/aliasmode", key: "aliasmode.community.telegram" });
  expect(new Set(["en-US", "zh-CN", "ru-RU"].map((language) => telegramGroup(language).key)).size).toBe(3);
});
