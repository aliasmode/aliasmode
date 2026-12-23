import { expect, test } from "bun:test";
import { Glob } from "bun";
import ts from "typescript";
import ruRU from "./locales/ru-RU.json";
import zhCN from "./locales/zh-CN.json";
import zhTW from "./locales/zh-TW.json";
import { SERVICE_TEXTS } from "./services.tsx";

const tables: Record<string, Record<string, string>> = { "ru-RU": ruRU, "zh-CN": zhCN, "zh-TW": zhTW };

/** Every literal passed to t(), including both sides of t(a ? "x" : "y"). */
async function translatedSources(): Promise<Set<string>> {
  const found = new Set<string>();
  const collect = (node: ts.Node): void => {
    if (ts.isStringLiteralLike(node)) found.add(node.text);
    else if (ts.isConditionalExpression(node)) { collect(node.whenTrue); collect(node.whenFalse); }
  };
  for await (const file of new Glob("**/*.tsx").scan(import.meta.dir)) {
    const source = ts.createSourceFile(file, await Bun.file(`${import.meta.dir}/${file}`).text(), ts.ScriptTarget.Latest, true, ts.ScriptKind.TSX);
    const visit = (node: ts.Node): void => {
      if (ts.isCallExpression(node) && node.expression.getText(source) === "t" && node.arguments[0]) collect(node.arguments[0]);
      ts.forEachChild(node, visit);
    };
    visit(source);
  }
  return found;
}

test("every app text has a Russian and a Chinese translation", async () => {
  const keys = await translatedSources();
  expect(keys.size).toBeGreaterThan(1000);
  for (const text of SERVICE_TEXTS) keys.add(text);
  // Texts that reach t() through a variable are known once one language has them.
  for (const table of Object.values(tables)) for (const key of Object.keys(table)) if (!key.startsWith("language.")) keys.add(key);
  for (const [locale, table] of Object.entries(tables)) {
    expect({ locale, missing: [...keys].filter((key) => !table[key]) }).toEqual({ locale, missing: [] });
  }
});

test("translations keep the placeholders of the English text", () => {
  const placeholders = (text: string) => (text.match(/\{\{?\w+\}?\}/g) ?? []).sort().join();
  for (const [locale, table] of Object.entries(tables)) {
    const mismatched = Object.entries(table).filter(([key, value]) => !key.startsWith("language.") && placeholders(key) !== placeholders(value)).map(([key]) => key);
    expect({ locale, mismatched }).toEqual({ locale, mismatched: [] });
  }
});
