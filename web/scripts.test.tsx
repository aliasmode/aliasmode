import { expect, test } from "bun:test";
import { renderToStaticMarkup } from "react-dom/server";
import { I18nProvider } from "./i18n.tsx";
import { ActiveRunsStrip, OfficialBadge, RunOnOpenField, SchedulesPanel, ScriptAiCard, ScriptRunPanel, ScriptsPage, fixScriptPrompt } from "./scripts.tsx";
import type { ScriptRun } from "../scripts.ts";

test("script run panel defaults to 10 parallel browsers without an upper limit", () => {
  const originalWindow = Object.getOwnPropertyDescriptor(globalThis, "window");
  Object.defineProperty(globalThis, "window", {
    configurable: true, value: { __TAURI_INTERNALS__: { invoke: async () => "test-capability" } },
  });
  try {
    const html = renderToStaticMarkup(<I18nProvider><ScriptRunPanel open selectedProfiles={[]} onClose={() => {}} /></I18nProvider>);
    const field = html.match(/<input[^>]*type="number"[^>]*>/)?.[0];
    expect(field).toBeDefined();
    expect(field).toContain('value="10"');
    expect(field).toContain('min="1"');
    expect(field).toContain('step="1"');
    expect(field).not.toContain('max=');
    expect(field).not.toContain('disabled=');
  } finally {
    if (originalWindow) Object.defineProperty(globalThis, "window", originalWindow);
    else Reflect.deleteProperty(globalThis, "window");
  }
});

test("the scripts page has a Schedules tab and the profile editor defaults run-on-open to None", () => {
  const originalWindow = Object.getOwnPropertyDescriptor(globalThis, "window");
  Object.defineProperty(globalThis, "window", {
    configurable: true, value: { __TAURI_INTERNALS__: { invoke: async () => "test-capability" } },
  });
  try {
    const page = renderToStaticMarkup(<I18nProvider><ScriptsPage onViewRun={() => {}} onAskAgent={() => {}} profiles={[]} /></I18nProvider>);
    expect(page).toContain("Schedules");
    const field = renderToStaticMarkup(<I18nProvider><RunOnOpenField profileId="p1" /></I18nProvider>);
    expect(field).toContain("Run a script on open");
    expect(field).toMatch(/<option value="" selected="">None<\/option>|<option value="">None<\/option>/);
  } finally {
    if (originalWindow) Object.defineProperty(globalThis, "window", originalWindow);
    else Reflect.deleteProperty(globalThis, "window");
  }
});

test("the fix prompt keeps the last 40 log lines of a single-profile run without saved logins", () => {
  const lines = (prefix: string, n: number) => Array.from({ length: n }, (_, i) => `${prefix} ${i + 1}`).join("\n");
  const log = `Python runtime ready\n\n--- Shop B ---\n${lines("b", 50)}\n${"x".repeat(400)}\n`;
  const single = { profiles: [{}], useCredentials: false };
  const failed = { id: "b", name: "Shop B", error: "Script exited with code 1; see its log" };
  const prompt = fixScriptPrompt({ id: "s1", name: "Visit feed" }, single, failed, log);
  expect(prompt.startsWith('Fix my script "Visit feed" (id s1). It failed on profile "Shop B": Script exited with code 1; see its log')).toBe(true);
  const tail = prompt.split("Last lines of its log:\n")[1]!.split("\n");
  expect(tail).toHaveLength(40);
  expect(tail[0]).toBe("b 12");
  expect(tail.at(-1)).toBe(`${"x".repeat(300)}…`);
  // A profile that failed before its browser opened gets the lines written before any profile.
  expect(fixScriptPrompt({ name: "Visit feed" }, single, { id: "d", name: "d", error: "Profile edit access is required" }, log))
    .toBe('Fix my script "Visit feed". It failed on profile "d": Profile edit access is required\n\nLast lines of its log:\nPython runtime ready');
  expect(fixScriptPrompt({ name: "Visit feed" }, single, { id: "d", name: "" }, "")).toBe('Fix my script "Visit feed". It failed on profile "d".');
});

test("the fix prompt sends only the error for parallel runs, runs with saved logins, and unknown runs", () => {
  const log = "\n--- Shop A ---\nopened\n\n--- Shop B ---\nopened\nTimeoutError: page.goto\n";
  const failed = { id: "b", name: "Shop B", error: "Script exited with code 1; see its log" };
  const errorOnly = 'Fix my script "Visit feed". It failed on profile "Shop B": Script exited with code 1; see its log';
  for (const run of [{ profiles: [{}, {}], useCredentials: false }, { profiles: [{}], useCredentials: true }, { profiles: [{}] }]) {
    expect(fixScriptPrompt({ name: "Visit feed" }, run, failed, log)).toBe(errorOnly);
  }
});

test("the AI card shows the credits hint", () => {
  const card = renderToStaticMarkup(<I18nProvider><ScriptAiCard busy={false} onAsk={() => {}} /></I18nProvider>);
  expect(card).toContain("Customize with AI");
  expect(card).toContain("Ask the agent");
  expect(card).toContain("Uses your free monthly credits, then your workspace balance.");
});

test("official public scripts get a badge with a check icon", () => {
  const badge = renderToStaticMarkup(<I18nProvider><OfficialBadge /></I18nProvider>);
  expect(badge).toContain("Official");
  expect(badge).toContain("<svg");
});

test("schedules panel exposes parallel browsers concurrency in the form and schedule list", () => {
  const html = renderToStaticMarkup(
    <I18nProvider>
      <SchedulesPanel
        scripts={[{ id: "s1", name: "Warm up", description: "", language: "javascript", revision: 1, createdAt: "", updatedAt: "" }]}
        profiles={[]}
        onAskAgent={() => {}}
        initialForm={{
          name: "Morning",
          scriptId: "s1",
          profileIds: ["p1", "p2"],
          inputs: "{}",
          useCredentials: false,
          headless: false,
          concurrency: "3",
          mode: "every",
          hours: "6",
          dailyAt: "09:00",
          enabled: true,
        }}
        initialState={{
          jobs: [{
            id: "j1",
            name: "Morning",
            scriptId: "s1",
            profileIds: ["p1", "p2", "p3"],
            inputs: {},
            useCredentials: false,
            concurrency: 3,
            everyHours: 6,
            enabled: true,
            nextRun: Date.now() + 60_000,
          }],
          history: [],
          onOpen: {},
        }}
      />
    </I18nProvider>,
  );
  expect(html).toContain("Parallel browsers");
  expect(html).toMatch(/aria-label="Parallel browsers"[^>]*value="3"|value="3"[^>]*aria-label="Parallel browsers"/);
  expect(html).toContain("3 parallel");
});

test("active runs strip and script run panel show multiple concurrent runs with individual stop and stop all", () => {
  const originalWindow = Object.getOwnPropertyDescriptor(globalThis, "window");
  Object.defineProperty(globalThis, "window", {
    configurable: true, value: { __TAURI_INTERNALS__: { invoke: async () => "test-capability" } },
  });
  const runs: ScriptRun[] = [
    { id: "r1", scriptId: "s1", scriptName: "Check inbox", useCredentials: false, status: "running", profiles: [{ id: "p1", name: "P1", status: "running" }] },
    { id: "r2", scriptId: "s2", scriptName: "Post feed", useCredentials: false, status: "running", profiles: [{ id: "p2", name: "P2", status: "running" }, { id: "p3", name: "P3", status: "queued" }] },
  ];
  try {
    const strip = renderToStaticMarkup(
      <I18nProvider>
        <ActiveRunsStrip runs={runs} busy={false} onViewRun={() => {}} onStopRun={() => {}} onStopAll={() => {}} />
      </I18nProvider>,
    );
    expect(strip).toContain("2 scripts running");
    expect(strip).toContain("Check inbox");
    expect(strip).toContain("Post feed");
    expect(strip).toContain("Stop all");

    const panel = renderToStaticMarkup(
      <I18nProvider>
        <ScriptRunPanel open selectedProfiles={[]} onClose={() => {}} initialRuns={runs} />
      </I18nProvider>,
    );
    expect(panel).toContain('role="tablist"');
    expect(panel).toContain("Check inbox");
    expect(panel).toContain("Post feed");
    // Launch controls remain enabled even while multiple scripts are active.
    const concurrencyField = panel.match(/<input[^>]*type="number"[^>]*>/)?.[0];
    expect(concurrencyField).toBeDefined();
    expect(concurrencyField).not.toContain("disabled=");
    expect(panel).toContain("Stop all");
    expect(panel).toContain("Run script");
  } finally {
    if (originalWindow) Object.defineProperty(globalThis, "window", originalWindow);
    else Reflect.deleteProperty(globalThis, "window");
  }
});
