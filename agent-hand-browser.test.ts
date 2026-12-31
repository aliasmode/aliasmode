// What a page reads while the agent's tools work on it, in a real Chromium.
// Opt-in: ALIASMODE_HAND_BROWSER=<path of a Chromium> bun test agent-hand-browser.test.ts (needs a display).
import { expect, test } from "bun:test";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { PlaywrightToolProxy } from "./agent/playwright-proxy.mjs";

const browserPath = process.env.ALIASMODE_HAND_BROWSER;
const browserTest = browserPath ? test : test.skip;

// The page writes down what its own scripts can see.
const PAGE = `<!doctype html><meta charset="utf-8"><title>hand</title><style>
  body { margin: 0; font: 14px sans-serif } label, div, p { display: block; margin: 6px }
  #covered { position: relative; width: 240px } #covered span { position: absolute; inset: 0; background: #eee8 }
</style>
<label>Name <input id="name"></label>
<label>Words <input id="words"></label>
<label>Long <input id="long"></label>
<label>Day <input id="day" type="date"></label>
<label>Amount <input id="amount" type="number"></label>
<div id="rich" role="textbox" aria-label="Rich" contenteditable="true" style="width:200px;border:1px solid">old</div>
<div id="covered"><input id="under" aria-label="Under"><span>shown over the field</span></div>
<label><input id="tiny" type="checkbox" style="width:8px;height:8px;margin:0"> Tiny</label>
<p><button id="press" style="width:160px;height:40px">Press me</button></p>
<label>Pick <select id="pick"><option>one</option><option>two</option></select></label>
<div id="source" draggable="true" role="button" style="width:90px;height:30px;background:#cde">Drag source</div>
<div id="drop" role="button" style="width:90px;height:30px;background:#dec">Drop zone</div>
<div id="narrow" style="position:relative;width:300px;height:40px"><button style="width:300px;height:40px">Narrow gap</button>
  <i style="position:absolute;left:0;top:0;width:140px;height:40px"></i><i style="position:absolute;right:0;top:0;width:140px;height:40px"></i></div>
<div id="slide" role="slider" aria-label="Handle" style="width:40px;height:20px;background:#999"></div>
<p><button id="ask" onclick="this.textContent = confirm('sure?') ? 'yes' : 'no'">Ask me</button> <input id="file" type="file" aria-label="File"></p>
<iframe src="/frame" style="width:300px;height:60px"></iframe>
<script>
  window.seen = { events: [], styles: [], opened: 0, sound: [] };
  const note = (event) => seen.events.push({ type: event.type, id: event.target.id || "", key: event.key, shift: event.shiftKey,
    input: event.inputType, data: event.data, x: event.clientX, y: event.clientY, at: event.timeStamp, trusted: event.isTrusted });
  for (const type of ["keydown", "keyup", "input", "focusin", "pointerdown", "pointerup", "pointermove", "click", "dblclick", "change", "dragstart", "drop"])
    addEventListener(type, note, true);
  drop.addEventListener("dragover", (event) => event.preventDefault());
  drop.addEventListener("drop", (event) => event.preventDefault());
  new MutationObserver((records) => records.forEach((record) => seen.styles.push(record.target.id)))
    .observe(document, { subtree: true, attributes: true, attributeFilter: ["style"] });
  // What a page may do only after a click: the page tries it all the time, until the first real one.
  const trying = setInterval(() => {
    const opened = window.open("about:blank", "_blank", "popup,width=100,height=100");
    if (opened) { seen.opened++; opened.close(); }
    const sound = new AudioContext();
    seen.sound.push(sound.state);
    sound.close();
  }, 500);
  addEventListener("pointerdown", () => clearInterval(trying), true);
</script>`;
const FRAME = `<!doctype html><label>Inner <input id="inner"></label><script>window.seen = []; addEventListener("keydown", (event) => seen.push(event.key));</script>`;

// A menu across the top that opens on hover and covers the button, and things that a choice or a fill may set off.
const MENU = `<!doctype html><meta charset="utf-8"><style>
  body { margin: 0; font: 14px sans-serif } nav { position: relative; height: 60px; background: #abc }
  nav div { display: none; position: absolute; top: 60px; left: 0; right: 0; height: 300px; background: #eee; z-index: 5 }
  nav:hover div { display: block } #go { position: absolute; left: 300px; top: 200px; width: 160px; height: 40px }
  form { position: absolute; top: 400px; margin: 6px }
</style><nav>Menu<div>open</div></nav><button id="go" onclick="this.textContent = 'gone'">Go on</button>
<form><label>List <select id="list" onchange="got('list')"><option>one</option><option>two</option></select></label>
<label>Date <input id="date" type="date" onchange="got('date')"></label>
<label>Fixed <input id="fixed" readonly onclick="window.fixedClicks++"></label>
${Array.from({ length: 8 }, (_, i) => `<label>F${i} <input id="f${i}" size="40"></label>`).join("")}</form>
<script>
  window.fixedClicks = 0; window.opened = {};
  function got(name) { const popup = window.open("about:blank", "_blank", "popup,width=100,height=100"); opened[name] = !!popup; popup?.close(); }
</script>`;

browserTest("the agent's tools act on a page as a hand does", async () => {
  const data = mkdtempSync(join(tmpdir(), "aliasmode-hand-"));
  const server = Bun.serve({ port: 0, hostname: "127.0.0.1", fetch: (request) =>
    new Response({ "/frame": FRAME, "/menu": MENU }[new URL(request.url).pathname] ?? PAGE, { headers: { "content-type": "text/html" } }) });
  const browser = Bun.spawn([browserPath!, `--user-data-dir=${data}`, "--remote-debugging-port=0", "--no-first-run", "--no-sandbox",
    "--window-size=1200,900", `http://127.0.0.1:${server.port}/`], { stdout: "ignore", stderr: "ignore" });
  const tools = new PlaywrightToolProxy("test");
  // The tools write their pictures into the current folder.
  const folder = process.cwd();
  process.chdir(data);
  try {
    let port = "";
    for (let i = 0; i < 100 && !port; i++) {
      await Bun.sleep(100);
      try { port = readFileSync(join(data, "DevToolsActivePort"), "utf8").split("\n")[0]!; } catch {}
    }
    await Bun.sleep(1000);
    await tools.attach(`http://127.0.0.1:${port}`);
    const page = tools.browser.contexts()[0].pages()[0];
    const call = async (name: string, args: object = {}) => {
      const result: any = await tools.callTool(name, args);
      const text = result.content.map((part: any) => part.text ?? "").join("\n");
      if (result.isError) throw new Error(`${name}: ${text.slice(0, 600)}`);
      return text;
    };
    const run = async (expression: string) => JSON.parse((await call("browser_evaluate", { function: `mw:() => JSON.stringify(${expression})` }))
      .match(/### Result\n(.*)/)![1]!.replace(/^"(.*)"$/, (all: string) => JSON.parse(all)));
    const read = () => page.evaluate(() => (window as any).seen);
    const clear = () => page.evaluate(() => { const seen = (window as any).seen; seen.events.length = 0; });

    // Reading the page gives it no right to open a window or to play sound.
    const snapshot = await call("browser_snapshot");
    const ref = (role: string, name: string) => {
      const found = snapshot.match(new RegExp(`${role} "${name}[^"\\n]*"[^\\n]*?\\[ref=(\\w+)\\]`));
      if (!found) throw new Error(`no ${role} ${name}`);
      return { element: name, ref: found[1]! };
    };

    // A picture writes nothing into the page.
    await call("browser_take_screenshot");
    await call("browser_take_screenshot", ref("button", "Press me"));
    await Bun.sleep(1200);
    await call("browser_snapshot");
    await Bun.sleep(1200);
    // Until here nothing in the test counted as a click (reading with page.evaluate would).
    const idle = await read();
    expect(idle.styles).toEqual([]);
    expect(idle.opened).toBe(0);
    expect(idle.sound.length).toBeGreaterThan(2);
    expect(new Set(idle.sound)).toEqual(new Set(["suspended"]));

    // The usual way to fill a field: a click into it, then key by key with Shift.
    await clear();
    const value = "John@x.org";
    await call("browser_type", { ...ref("textbox", "Name"), text: value });
    let events = (await read()).events.filter((event: any) => event.id === "name");
    expect(await page.inputValue("#name")).toBe(value);
    expect(events.findIndex((event: any) => event.type === "pointerdown")).toBeGreaterThanOrEqual(0);
    expect(events.findIndex((event: any) => event.type === "pointerdown")).toBeLessThan(events.findIndex((event: any) => event.type === "focusin"));
    expect(events.filter((event: any) => event.type === "input").map((event: any) => event.data)).toEqual([...value]);
    expect(events.filter((event: any) => event.type === "keydown").map((event: any) => event.key))
      .toEqual(["Shift", "J", "o", "h", "n", "Shift", "@", "x", ".", "o", "r", "g"]);
    expect(events.every((event: any) => event.trusted)).toBe(true);

    // A second fill replaces the text.
    await call("browser_type", { ...ref("textbox", "Name"), text: "Ann" });
    expect(await page.inputValue("#name")).toBe("Ann");

    // Slowly, with a character that has no key.
    await clear();
    await call("browser_type", { ...ref("textbox", "Words"), text: "Hi, A!é", slowly: true });
    events = (await read()).events.filter((event: any) => event.id === "words");
    expect(await page.inputValue("#words")).toBe("Hi, A!é");
    expect(events.find((event: any) => event.type === "keydown" && event.key === "H").shift).toBe(true);
    const down = events.find((event: any) => event.type === "keydown" && event.key === "i");
    const up = events.find((event: any) => event.type === "keyup" && event.key === "i");
    expect(up.at - down.at).toBeGreaterThan(40);

    // A long text goes in as before, at once.
    await clear();
    const long = "a long text ".repeat(10);
    await call("browser_type", { ...ref("textbox", "Long"), text: long });
    expect(await page.inputValue("#long")).toBe(long);
    expect((await read()).events.filter((event: any) => event.type === "keydown")).toEqual([]);

    // The pointer comes on a path, beside the middle, and the button stays down.
    const box = async (selector: string) => (await page.locator(selector).boundingBox())!;
    const spots: string[] = [];
    for (let i = 0; i < 4; i++) {
      await clear();
      await call("browser_click", ref("button", "Press me"));
      const seen = (await read()).events;
      const [down, up, click] = ["pointerdown", "pointerup", "click"].map((type) => seen.find((event: any) => event.type === type));
      const area = await box("#press");
      expect(click.id).toBe("press");
      expect(up.at - down.at).toBeGreaterThan(45);
      expect(up.at - down.at).toBeLessThan(300);
      expect(down.x > area.x && down.x < area.x + area.width && down.y > area.y && down.y < area.y + area.height).toBe(true);
      expect(Math.abs(down.x - (area.x + area.width / 2))).toBeGreaterThan(5);
      spots.push(`${down.x} ${down.y}`);
      // From elsewhere the next time.
      await call("browser_hover", ref("textbox", "Name"));
      expect((await read()).events.filter((event: any) => event.type === "pointermove").length).toBeGreaterThan(6);
    }
    expect(new Set(spots).size).toBeGreaterThan(1);

    await clear();
    await call("browser_click", ref("checkbox", "Tiny"));
    expect(await run("tiny.checked")).toBe(true);
    await call("browser_click", { ...ref("button", "Press me"), doubleClick: true });
    expect((await read()).events.filter((event: any) => event.type === "dblclick").length).toBe(1);
    // Covered but for its middle: the click still arrives.
    await clear();
    await call("browser_click", ref("button", "Narrow gap"));
    expect((await read()).events.filter((event: any) => event.type === "click").length).toBe(1);

    await clear();
    const source = ref("button", "Drag source"), target = ref("button", "Drop zone");
    await call("browser_drag", { startElement: source.element, startRef: source.ref, endElement: target.element, endRef: target.ref });
    const dragged = (await read()).events;
    expect(dragged.filter((event: any) => event.type === "drop").map((event: any) => event.id)).toEqual(["drop"]);

    // At coordinates: a click, and a drag of something that follows the pointer.
    await clear();
    const press = await box("#press");
    await call("browser_mouse_click_xy", { element: "button", x: press.x + 20, y: press.y + 10 });
    const at = (await read()).events;
    const [pressed, released] = ["pointerdown", "pointerup"].map((type) => at.find((event: any) => event.type === type));
    expect([pressed.x, pressed.y]).toEqual([Math.round(press.x + 20), Math.round(press.y + 10)]);
    expect(released.at - pressed.at).toBeGreaterThan(45);
    const handle = await box("#slide");
    await clear();
    await call("browser_mouse_drag_xy", { element: "handle", startX: handle.x + 5, startY: handle.y + 5, endX: handle.x + 205, endY: handle.y + 5 });
    const path = (await read()).events.filter((event: any) => event.type === "pointermove");
    expect(path.length).toBeGreaterThan(8);

    // A click that opens a dialog, and one that asks for a file.
    await call("browser_click", ref("button", "Ask me"));
    await call("browser_handle_dialog", { accept: true });
    expect(await run("ask.textContent")).toBe("yes");
    writeFileSync(join(data, "upload.txt"), "x");
    await call("browser_click", { element: "File", ref: (await call("browser_snapshot")).match(/button "File"[^\n]*?\[ref=(\w+)\]/)![1]! });
    await call("browser_file_upload", { paths: [join(data, "upload.txt")] });
    expect(await run("file.files[0].name")).toBe("upload.txt");

    // The longest text that is typed takes longer than a tool's five seconds for one action.
    const sentence = "Every word of this Sentence has to arrive, also the Last One!!!!";
    expect(sentence.length).toBe(64);
    await call("browser_type", { ...ref("textbox", "Long"), text: sentence });
    expect(await page.inputValue("#long")).toBe(sentence);

    // Everything else that the tools could fill before.
    await call("browser_fill_form", { fields: [
      { name: "Amount", type: "textbox", ...ref("spinbutton", "Amount"), value: "12.5" },
      { name: "Rich", type: "textbox", ...ref("textbox", "Rich"), value: "New words" },
      { name: "Under", type: "textbox", ...ref("textbox", "Under"), value: "covered" },
      { name: "Day", type: "textbox", ...ref("textbox", "Day"), value: "2026-03-04" },
      { name: "Pick", type: "combobox", ...ref("combobox", "Pick"), value: "two" },
    ] });
    expect(await run(`[amount.value, rich.textContent, under.value, day.value, pick.value]`))
      .toEqual(["12.5", "New words", "covered", "2026-03-04", "two"]);
    await call("browser_type", { element: "Inner", ref: (await call("browser_snapshot")).match(/textbox "Inner"[^\n]*?\[ref=(\w+)\]/)![1]!, text: "In", submit: true });
    expect(await page.frames()[1]!.inputValue("#inner")).toBe("In");
    expect(await page.frames()[1]!.evaluate(() => (window as any).seen)).toEqual(["Shift", "I", "n", "Enter"]);

    // The menu opens under the pointer on its way: the click still arrives.
    const menu = async () => {
      await page.goto(`http://127.0.0.1:${server.port}/menu`);
      const text = await call("browser_snapshot");
      return (role: string, name: string) => ({ element: name, ref: text.match(new RegExp(`${role} "${name}[^"\\n]*"[^\\n]*?\\[ref=(\\w+)\\]`))![1]! });
    };
    let find = await menu();
    await call("browser_click", find("button", "Go on"));
    expect(await run("go.textContent")).toBe("gone");

    // A choice in a list and a date are the user's: the page may open a window on them. Each on a fresh page.
    find = await menu();
    await call("browser_select_option", { ...find("combobox", "List"), values: ["two"] });
    expect(await run("opened")).toEqual({ list: true });
    find = await menu();
    await call("browser_type", { ...find("textbox", "Date"), text: "2026-03-04" });
    expect(await run("opened")).toEqual({ date: true });

    // A field that cannot be filled is not clicked while the fill waits for it.
    await expect(call("browser_type", { ...find("textbox", "Fixed"), text: "x" })).rejects.toThrow("Timeout");
    expect(await run("fixedClicks")).toBe(0);

    // A form's fields share the time of one call, which the client gives up after 60 s.
    const line = "Jordan.Example+9@mail.example.org 1234";
    await call("browser_fill_form", { fields: Array.from({ length: 8 }, (_, i) =>
      ({ name: `F${i}`, type: "textbox", ...find("textbox", `F${i}`), value: line })) });
    expect(await run(`[...document.querySelectorAll("[id^=f][size]")].map((field) => field.value)`)).toEqual(Array(8).fill(line));
  } finally {
    await tools.detach();
    process.chdir(folder);
    browser.kill();
    server.stop(true);
    await browser.exited;
    rmSync(data, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 });
  }
}, 240_000);
