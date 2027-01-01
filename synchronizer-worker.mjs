// Repeats what the user does in one open profile (the main one) in other open profiles.
//
// Recording listens in the browser driver's isolated world, so a page cannot see it. Playing finds
// the same element in the other profile and uses real browser input, so it works when the windows
// have other sizes. Chromium profiles are driven from this process; a Firefox profile can only be
// driven from the process that owns it, so firefox-worker.mjs runs the same two classes there.
import { createHash } from "node:crypto";
import { mkdtemp, open, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { basename, dirname, join } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { keystrokes } from "./human-input.mjs";
import { connectChromium } from "./playwright-worker.mjs";

const FIND_MS = 3_000;
const STEP_MS = 15_000;
/** A page change this soon after a click or key comes from it: the other profiles get there on their own. */
const CAUSED_MS = 4_000;
const FILE_CHUNK = 4 * 1024 * 1024;
/** On a Mac a list opens as a system menu, and a menu that opens in one program closes the one in another. */
const SYSTEM_MENUS = process.platform === "darwin";

const sleep = (ms) => new Promise((done) => setTimeout(done, ms));
const within = (promise, ms) => {
  let timer;
  return Promise.race([promise, new Promise((_, fail) => { timer = setTimeout(() => fail(new Error("timed out")), ms); })])
    .finally(() => clearTimeout(timer));
};
const implOf = (object) => object._connection.toImpl(object);
// A browser's own page. With DuckDuckGo as the search engine, Chromium shows New Tab from its address.
const ownPage = (url) => /^(about:(?!blank|srcdoc)|chrome|moz-extension:|https:\/\/duckduckgo\.com\/chrome_newtab)/i.test(url ?? "");
const webUrl = (url) => /^(https?|file):/i.test(url) && !ownPage(url);
/** A character that was typed: each profile types it in its own rhythm. Every other key goes down and up as by hand. */
const typed = (event) => event.k === "key" && event.key.length === 1 && !(event.mods & 7) && !event.repeat;

/** Runs in the page's isolated world. `mac`: this computer makes shortcuts with Command. */
function installRecorder([injected, mac]) {
  const key = "__aliasmodeRecorder";
  if (globalThis[key]) return;
  const state = globalThis[key] = { queue: [], wake: undefined, files: new Map(), nextFile: 1 };
  const refs = new WeakMap();
  const push = (event) => {
    event.t = Date.now();
    const last = state.queue.at(-1);
    if (last && last.k === event.k && (event.k === "move" || event.k === "scroll") && last.el?.css === event.el?.css) state.queue.pop();
    state.queue.push(event);
    state.wake?.();
  };
  const cssPath = (element) => {
    const parts = [];
    for (let node = element; node && node.nodeType === 1; node = node.parentElement) {
      if (node === document.documentElement || node === document.body) { parts.unshift(node.localName); break; }
      let nth = 1;
      for (let other = node.previousElementSibling; other; other = other.previousElementSibling) if (other.localName === node.localName) nth++;
      parts.unshift(`${CSS.escape(node.localName)}:nth-of-type(${nth})`);
    }
    return parts.join(" > ");
  };
  const ref = (element) => {
    if (!element || element.nodeType !== 1 || element === document.documentElement || element === document.body) return { css: "body", tag: "body" };
    let value = refs.get(element);
    if (!value) {
      value = { tag: element.localName, css: element.getRootNode() === document ? cssPath(element) : undefined };
      try { value.sel = injected.generateSelectorSimple(element); } catch {}
      refs.set(element, value);
    }
    return value;
  };
  const targetOf = (event) => {
    const node = event.composedPath()[0];
    return node?.nodeType === 3 ? node.parentElement : node?.nodeType === 1 ? node : document.body;
  };
  const place = (element, event) => {
    const box = (element === document.documentElement ? document.body : element).getBoundingClientRect();
    return { x: event.clientX - box.left, y: event.clientY - box.top, w: box.width, h: box.height };
  };
  const mods = (event) => (event.altKey ? 1 : 0) | (event.ctrlKey ? 2 : 0) | (event.metaKey ? 4 : 0) | (event.shiftKey ? 8 : 0);
  // A page reads the command key of the system that the profile shows. The other profiles get the key of this computer.
  const swapped = new KeyboardEvent("keydown", { metaKey: true }).getModifierState("Accel") !== mac;
  const pressedMods = (event) => swapped && mods(event) & 6 ? mods(event) & 9 | (mac ? 4 : 2) : mods(event);
  const on = (type, listener, options) => window.addEventListener(type, (event) => { if (event.isTrusted) listener(event); }, { capture: true, passive: true, ...options });

  // On a drawing, a slider or a map the point itself says something.
  const drawn = (element) => !element.closest("a[href],button,[role=button]") && (!!element.closest("canvas,svg,[role=application],[role=slider],input[type=range]") || /crosshair|grab|move/.test(getComputedStyle(element).cursor));
  // A control does the same wherever it is pressed. A press into written text puts the cursor there.
  const exact = (element) => {
    const control = element.closest("a[href],button,summary,label,select,input,textarea,[contenteditable],[role=button],[role=link],[role=tab],[role=menuitem],[role=option],[role=checkbox],[role=radio],[role=switch]");
    // In a number or date field the point picks the arrow or the part.
    return !control || drawn(element) || element.matches("[ismap],[usemap],input:is([type=image],[type=number],[type=date],[type=time],[type=datetime-local],[type=month],[type=week])")
      || (control.matches("textarea,[contenteditable],input:not([type=checkbox],[type=radio],[type=button],[type=submit],[type=reset])") && !!(control.value ?? control.textContent));
  };

  let held;
  let under;
  let moveAt = 0;
  // A free movement counts for where it leads: into which element, for what opens there.
  // In a drag and on a drawing every point counts.
  on("mousemove", (event) => {
    const element = held ?? targetOf(event);
    const every = !!held || drawn(element);
    if (every ? event.timeStamp - moveAt < (held ? 25 : 60) : element === under) return;
    moveAt = event.timeStamp;
    under = element;
    push({ k: "move", el: ref(element), at: place(element, event), drag: !!held, exact: every });
  });
  on("mousedown", (event) => {
    if (event.button === 2) return;
    held = targetOf(event);
    push({ k: "down", el: ref(held), at: place(held, event), button: event.button, count: event.detail || 1, mods: pressedMods(event), exact: exact(held) });
  });
  on("mouseup", (event) => {
    if (event.button === 2) return;
    const element = held ?? targetOf(event);
    held = undefined;
    push({ k: "up", el: ref(element), at: place(element, event), button: event.button, count: event.detail || 1 });
  });
  // The browser's own right-click menu is not part of the page. Only a menu the page draws is repeated.
  on("contextmenu", (event) => {
    const element = targetOf(event);
    const at = place(element, event);
    setTimeout(() => { if (event.defaultPrevented) push({ k: "right", el: ref(element), at, exact: exact(element) }); });
  });

  let lastKey = "";
  let keyTarget;
  let option;
  const editable = (element) => /^(input|textarea|select)$/.test(element?.localName) || element?.isContentEditable;
  const focusOf = (element) => {
    if (!editable(element) || element === keyTarget) return undefined;
    keyTarget = element;
    return ref(element);
  };
  on("focusout", () => { keyTarget = undefined; });
  // The keys that were held do not come up in this window any more.
  on("blur", (event) => { if (event.target === window) push({ k: "release" }); });
  const modifier = /^(Shift|Control|Alt|Meta)$/;
  on("keydown", (event) => {
    lastKey = event.key;
    if (event.isComposing || event.key === "Process" || event.key === "Dead" || event.key === "Unidentified") return;
    if (modifier.test(event.key)) { if (!event.repeat) push({ k: "mods", mods: pressedMods(event) }); return; }
    if (/^(AltGraph|CapsLock|NumLock|ScrollLock|Fn)$/.test(event.key)) return;
    const single = event.key.length === 1;
    const typed = single && (event.getModifierState("AltGraph") || (pressedMods(event) & 3) === 3);
    const held = typed ? 0 : pressedMods(event);
    const el = focusOf(targetOf(event));
    if (held & 6 && single) {
      // The key's letter, also on a keyboard that types Cyrillic.
      const letter = String.fromCharCode(event.keyCode).toLowerCase();
      // Copying in every profile would fight over one clipboard. A paste is repeated when it happens.
      if (letter === "c" || letter === "v") return;
      if (letter === "x") { push({ k: "key", key: "Delete", mods: 0, el }); return; }
    }
    // On macOS, Shift does not change the letter of a press with Command. Elsewhere it does.
    const key = swapped && held & 6 && single ? (mac || !event.shiftKey ? event.key.toLowerCase() : event.key.toUpperCase()) : event.key;
    const pressed = { k: "key", key, code: event.code, vk: event.keyCode, loc: event.location, mods: held, repeat: event.repeat, el };
    // On a Mac, Option types characters, like @ on a German keyboard. Elsewhere Alt and a letter is a shortcut.
    if (held & 1 && !(held & 6) && single) {
      const timer = setTimeout(() => option?.(), 30);
      option = (mods = held) => { clearTimeout(timer); option = undefined; push({ ...pressed, mods }); };
    } else push(pressed);
  });
  on("keypress", () => { option?.(0); });
  on("keyup", (event) => {
    if (modifier.test(event.key)) { push({ k: "mods", mods: pressedMods(event) }); return; }
    option?.();
    push({ k: "keyup", code: event.code });
  });
  on("compositionend", (event) => { if (event.data) push({ k: "text", text: event.data, el: focusOf(targetOf(event)) }); });
  on("paste", (event) => { push({ k: "paste", text: event.clipboardData?.getData("text/plain") ?? "", el: focusOf(targetOf(event)) }); });
  // Text that no key or paste made: the emoji panel, a spelling correction, a password manager.
  on("input", (event) => {
    const element = targetOf(event);
    if (event.isComposing || !editable(element) || /^(checkbox|radio|file|range|submit|button)$/.test(element.type)) return;
    if (event.inputType === "insertText") {
      if (event.data && event.data !== lastKey) push({ k: "text", text: event.data, el: focusOf(element) });
    } else if (element.value !== undefined && element.localName !== "select" && (!event.inputType || event.inputType === "insertReplacementText")) {
      push({ k: "fill", el: ref(element), value: element.value });
    }
    lastKey = "";
  });
  on("change", (event) => {
    const element = targetOf(event);
    if (element.localName === "select") push({ k: "select", el: ref(element), index: [...element.options].flatMap((option, index) => option.selected ? [index] : []) });
    else if (element.type === "file") {
      const id = state.nextFile++;
      state.files.set(id, [...element.files]);
      push({ k: "files", el: ref(element), id, files: [...element.files].map((file) => ({ name: file.name, size: file.size })) });
    }
  });

  // Maps and drawings use the wheel themselves. Everything else shows up as a scroll.
  let wheelAt = -Infinity;
  let notch;
  on("wheel", (event) => {
    const element = targetOf(event);
    const at = place(element, event);
    // How far one step of this mouse goes. A touchpad has no steps.
    const steps = Math.abs(event.wheelDeltaY || event.wheelDeltaX) / 120;
    notch = steps && Number.isInteger(steps) ? Math.abs(event.deltaY || event.deltaX) / steps : undefined;
    setTimeout(() => {
      if (event.defaultPrevented) push({ k: "wheel", el: ref(element), at, dx: event.deltaX, dy: event.deltaY, mods: mods(event), exact: true });
      else wheelAt = performance.now();
    });
  });
  // A wheel is followed while it turns. What keys or the page itself scroll happens in the other
  // profiles on its own, so there only the end counts.
  const scrolls = new Set();
  let scrollTimer;
  let turning = false;
  const sendScrolls = () => {
    for (const item of scrolls) push({ k: "scroll", el: item === document.scrollingElement ? { root: true, css: ":root" } : ref(item), x: Math.round(item.scrollLeft), y: Math.round(item.scrollTop), wheel: turning, notch });
    scrolls.clear();
    scrollTimer = undefined;
    turning = false;
  };
  on("scroll", (event) => {
    const element = event.target === document ? document.scrollingElement : event.target;
    if (!element) return;
    scrolls.add(element);
    if (performance.now() - wheelAt < 500) turning = true;
    if (turning && scrollTimer) return;
    clearTimeout(scrollTimer);
    scrollTimer = setTimeout(sendScrolls, turning ? 80 : 150);
  });
}

async function takeRecorded() {
  const state = globalThis.__aliasmodeRecorder;
  if (!state) return null;
  if (!state.queue.length) await new Promise((done) => { state.wake = done; });
  state.wake = undefined;
  return { address: location.href, events: state.queue.splice(0) };
}

async function readRecordedFile({ id, index, from, to }) {
  const file = globalThis.__aliasmodeRecorder?.files.get(id)?.[index];
  if (!file) return null;
  const bytes = new Uint8Array(await file.slice(from, to).arrayBuffer());
  let text = "";
  for (let offset = 0; offset < bytes.length; offset += 0x8000) text += String.fromCharCode(...bytes.subarray(offset, offset + 0x8000));
  return btoa(text);
}

/** Runs in the page's isolated world: the next press gives a list the focus and does not open it. The choice comes later. */
function keepListClosed([, node]) {
  const list = node.closest("select");
  if (!list || list.multiple || list.size > 1 || getComputedStyle(list).appearance === "base-select") return;
  window.addEventListener("mousedown", (press) => { press.preventDefault(); setTimeout(() => list.focus()); }, { capture: true, once: true });
}

/** Runs in the page's isolated world of a repeating profile. */
function findElement([injected, target]) {
  if (target.root) return document.scrollingElement;
  if (target.css === "body") return document.body;
  const seen = (element) => { const box = element.getBoundingClientRect(); return box.width > 0 && box.height > 0; };
  // A file field is almost always hidden behind a button.
  const usable = (element) => element.localName === target.tag && (target.hidden || seen(element));
  if (target.sel) {
    try {
      const all = injected.querySelectorAll(injected.parseSelector(target.sel), document).filter(usable);
      // "The only text field" says little: another page has one too. Then the place must match as well.
      if (all.length === 1 && (/["#]/.test(target.sel) || !target.css || document.querySelector(target.css) === all[0])) return all[0];
    } catch {}
  }
  if (target.css) {
    const element = document.querySelector(target.css);
    if (element && usable(element)) return element;
  }
  return null;
}

/** Watches the main profile and hands out what the user does, in order. */
export class SyncRecorder {
  constructor(context) {
    this.context = context;
    this.impl = implOf(context);
    this.queue = [];
    this.ids = new Map();
    this.info = new Map();
    this.next = 1;
    this.stopped = false;
    this.offs = [];
  }

  start(emit) {
    this.emit = (event) => { if (!this.stopped) emit(event); };
    const onPage = (page) => this.watch(page, true);
    this.context.on("page", onPage);
    // Without a listener the driver answers the page's dialogs itself. They are the user's to answer.
    const onDialog = () => {};
    this.context.on("dialog", onDialog);
    this.offs.push(() => this.context.off("page", onPage), () => this.context.off("dialog", onDialog));
    for (const page of this.context.pages()) this.watch(page, false);
  }

  watch(page, isNew) {
    const id = this.next++;
    const info = { inputAt: 0, navAt: isNew ? Date.now() : 0 };
    this.ids.set(page, id);
    this.info.set(id, info);
    if (isNew) {
      void page.opener().catch(() => null).then((opener) => {
        const from = opener && this.ids.get(opener);
        this.emit({ k: "open", page: id, opener: from || undefined, url: page.url() });
      });
    }
    const onFrame = (frame) => { void this.record(id, info, frame); };
    const onNavigated = async (frame) => {
      if (frame !== page.mainFrame() || !webUrl(frame.url())) return;
      const now = Date.now();
      const redirect = now - info.navAt < 1_500;
      const first = isNew && !info.opened;
      info.navAt = now;
      info.opened = true;
      // The page change can be known before the click that caused it.
      await sleep(250);
      if (page.isClosed()) return;
      if (first) this.emit({ k: "goto", page: id, url: frame.url(), first: true });
      else if (!redirect && now - info.inputAt >= CAUSED_MS) this.emit({ k: "goto", page: id, url: frame.url() });
      else this.emit({ k: "at", page: id, url: frame.url() });
    };
    const onClose = () => { this.ids.delete(page); this.info.delete(id); this.emit({ k: "close", page: id }); };
    page.on("frameattached", onFrame);
    page.on("framenavigated", onNavigated);
    page.on("close", onClose);
    this.offs.push(() => { page.off("frameattached", onFrame); page.off("framenavigated", onNavigated); page.off("close", onClose); });
    for (const frame of page.frames()) onFrame(frame);
  }

  async record(id, info, frame) {
    const impl = implOf(frame);
    const page = frame.page();
    let pressed;
    let heard = false;
    while (!this.stopped && !frame.isDetached() && !page.isClosed()) {
      try {
        const world = await impl._utilityContext();
        await world.evaluate(installRecorder, [await world.injectedScript(), process.platform === "darwin"]);
        for (;;) {
          const taken = await world.evaluate(takeRecorded);
          if (this.stopped || !taken) break;
          for (const event of taken.events) {
            heard = true;
            if (/^(down|up|right|select)$/.test(event.k) || (event.k === "key" && /^(Enter| )$/.test(event.key))) info.inputAt = Date.now();
            if (event.k === "files") event.paths = await this.saveFiles(world, event);
            const sent = { ...event, page: id, frame: this.framePath(frame, taken.address), url: frame.parentFrame() ? page.url() : taken.address };
            if (event.k === "down") pressed = sent;
            if (event.k === "up") pressed = undefined;
            this.emit(sent);
          }
        }
      } catch {
        // The page changed: record in the new one. A click that opened it can end before its release arrived.
        if (pressed) this.emit({ ...pressed, k: "up" });
        pressed = undefined;
        // What is held now comes up unheard.
        if (heard && !page.isClosed()) this.emit({ k: "release", page: id });
        heard = false;
        await sleep(50);
      }
    }
  }

  framePath(frame, address) {
    if (!frame.parentFrame()) return undefined;
    const key = frameKey(frame, address);
    return { key, nth: Math.max(0, frame.page().frames().filter((other) => other === frame || frameKey(other) === key).indexOf(frame)) };
  }

  async saveFiles(world, event) {
    this.files ??= await mkdtemp(join(tmpdir(), "aliasmode-sync-"));
    const folder = await mkdtemp(join(this.files, "f-"));
    const paths = [];
    for (const [index, file] of event.files.entries()) {
      const path = join(folder, basename(file.name) || "file");
      const out = await open(path, "w");
      try {
        for (let from = 0; from < file.size; from += FILE_CHUNK) {
          const part = await world.evaluate(readRecordedFile, { id: event.id, index, from, to: Math.min(file.size, from + FILE_CHUNK) });
          if (part === null) throw new Error("file is gone");
          await out.write(Buffer.from(part, "base64"));
        }
      } finally { await out.close(); }
      paths.push(path);
    }
    return paths;
  }

  current() {
    return [...this.ids].map(([page, id]) => ({ page: id, url: page.url() }));
  }

  /** Brings the user's own tab back in front after the other windows changed theirs. */
  async front(id) {
    for (const [page, other] of this.ids) if (other === id) await within(page.bringToFront(), 3_000).catch(() => {});
  }

  async stop() {
    this.stopped = true;
    for (const off of this.offs.splice(0)) off();
    if (this.files) await rm(this.files, { recursive: true, force: true }).catch(() => {});
  }
}

function frameKey(frame, address = implOf(frame).url()) {
  try { const url = new URL(address); return url.origin === "null" ? address : `${url.origin}${url.pathname}`; } catch { return frame.name() || address; }
}

function place(address) {
  try { const url = new URL(address); return url.origin + url.pathname; } catch { return address; }
}

function originOf(address) {
  try { return new URL(address).origin; } catch { return address; }
}

/** Repeats recorded actions in one other profile. */
export class SyncPlayer {
  constructor(context, report = () => {}, profile = "") {
    this.context = context;
    this.report = report;
    this.pages = new Map();
    this.popups = [];
    this.choosers = new WeakMap();
    this.places = new WeakMap();
    this.queue = [];
    this.missed = 0;
    this.stopped = false;
    this.offs = [];
    this.firefox = context.browser()?.browserType().name() !== "chromium";
    // Each profile lags by its own small time, which changes slowly, so the profiles never act in the same instant.
    this.lag = 60 + Math.random() * 240;
    // How fast this profile types, and how often its next key goes down before the last one is up.
    const [pace, rollover] = createHash("sha256").update(profile).digest();
    this.pace = 0.8 + pace / 255 * 0.5;
    this.rollover = 0.1 + rollover / 255 * 0.3;
    // Keys held in the browser, and keys and modifiers held at the end of the queue.
    this.pressed = new Map();
    this.keyboards = new WeakMap();
    this.codes = new Set();
    this.queued = 0;
    const onPage = (page) => { this.prepare(page); this.popups.push(page); };
    this.context.on("page", onPage);
    const onDialog = (dialog) => { if (dialog.type() === "alert" || dialog.type() === "beforeunload") void dialog.accept().catch(() => {}); };
    this.context.on("dialog", onDialog);
    this.offs.push(() => this.context.off("page", onPage), () => this.context.off("dialog", onDialog));
    for (const page of context.pages()) this.prepare(page);
    this.keepActive(true);
  }

  /** A Firefox window behind others sleeps and would act only when it shows again. Older engines do not know this. */
  keepActive(enabled) {
    if (!this.firefox) return;
    void implOf(this.context)._browser?.session?.send("Browser.setKeepActive", { enabled })?.catch(() => {});
  }

  prepare(page) {
    // With a listener the browser opens no file window of its own in this profile.
    const onChooser = (chooser) => { this.choosers.set(page, chooser); };
    page.on("filechooser", onChooser);
    // The driver knows the US keyboard only. A character goes out with the key it has on the user's.
    const keyboard = implOf(page).keyboard;
    this.keyboards.set(page.keyboard, keyboard);
    keyboard._keyDescriptionForString = (name) => {
      const key = this.key;
      if (key?.key !== name) return Object.getPrototypeOf(keyboard)._keyDescriptionForString.call(keyboard, name);
      // Firefox finds a shortcut by its Latin letter.
      const letter = this.firefox && key.mods & 6 && key.vk > 64 && key.vk < 91 ? String.fromCharCode(key.vk + (key.mods & 8 ? 0 : 32)) : name;
      return { key: letter, text: key.mods & 7 ? "" : name, code: key.code, keyCode: key.vk, keyCodeWithoutLocation: key.vk, location: key.loc };
    };
    this.offs.push(() => { page.off("filechooser", onChooser); delete keyboard._keyDescriptionForString; });
  }

  play(event) {
    if (this.stopped) return;
    if (typed(event)) this.textAt = Date.now();
    else {
      // A modifier alone waits for what it is held for: typed text and a paste bring their own.
      if (event.k === "mods" && !this.queued) { this.waiting = event.mods ? event : undefined; return; }
      if (event.k === "keyup" && !this.codes.delete(event.code)) {
        // A typed key is not queued when it comes up, but its typing has to know that it did.
        const item = this.queue.findLast((item) => item.event.code === event.code && typed(item.event));
        if (item) item.up = true;
        return;
      }
      if (event.k === "release") {
        this.waiting = undefined;
        // Typed keys that are still down in that window do not come up any more.
        for (const item of this.queue) item.up = true;
        if (!this.codes.size && !this.queued) return;
        this.codes.clear();
        this.queued = 0;
      } else if (this.waiting && /^(key|down|right|move|wheel)$/.test(event.k)) {
        this.add(this.waiting);
        this.queued = this.waiting.mods;
        this.waiting = undefined;
      }
      if (event.mods !== undefined) this.queued = event.mods;
      if (event.k === "key" && event.code) {
        // A typed key that is now repeating was never released.
        const first = event.repeat && this.queue.findLast((item) => item.event.code === event.code && typed(item.event));
        if (first) first.held = true;
        this.codes.add(event.code);
      }
    }
    this.add(event);
  }

  add(event) {
    const last = this.queue.at(-1);
    // Only the newest place in an element counts once this profile falls behind.
    if (last && !last.busy && last.due < Date.now() && last.event.k === event.k && last.event.page === event.page && last.event.el?.css === event.el?.css) {
      if (event.k === "move" || event.k === "scroll") this.queue.pop();
      else if (event.k === "wheel" && last.event.mods === event.mods) {
        this.queue.pop();
        event = { ...event, dx: event.dx + last.event.dx, dy: event.dy + last.event.dy };
      }
    }
    this.lag = Math.min(360, Math.max(60, this.lag + (Math.random() - 0.5) * 30));
    this.queue.push({ event, due: Date.now() + this.lag });
    this.running ??= this.run().finally(() => { this.running = undefined; });
  }

  late() {
    return this.queue[1]?.due < Date.now();
  }

  async run() {
    let writing = false;
    while (!this.stopped && this.queue.length) {
      const item = this.queue[0];
      const { k, t, repeat } = item.event;
      const text = typed(item.event);
      // Text is typed when a piece of it is there, not letter by letter behind the person's hand.
      if (text && !writing) {
        const pause = 500 + Math.random() * 500;
        while (!this.stopped && Date.now() - this.textAt < pause && this.queue.length < 12 && this.queue.every((other) => typed(other.event))) await sleep(30);
      }
      writing = text;
      item.busy = true;
      let due = item.due;
      // Two clicks that were apart stay two clicks, also when this profile is behind.
      if (k === "down" && this.lastUp) due = Math.max(due, this.lastUp.ran + Math.min(t - this.lastUp.t, 550 + Math.random() * 200));
      // What is held stays held about as long as by hand, also when this profile is behind.
      if (this.last && !text && /^(key|keyup|up|mods)$/.test(k)) {
        const gap = t - this.last.t;
        due = Math.max(due, this.last.ran + (repeat ? gap : /up$/.test(k) ? gap * (0.8 + Math.random() * 0.4) : Math.min(gap, 80 + Math.random() * 120)));
      }
      const wait = due - Date.now();
      if (wait > 0) await sleep(wait);
      if (this.stopped) break;
      try { await within(this.step(item.event, item), STEP_MS); }
      catch (error) {
        // A pointer position or scroll that did not fit costs nothing. A lost click or key does,
        // except on a browser's own page, like New Tab: that is not the same in every browser.
        if (!/^(move|scroll|wheel|up|keyup|mods|release)$/.test(k) && !ownPage(item.event.url) && !this.stopped) {
          this.missed++;
          this.behind = true;
          this.report({ missed: this.missed, action: k, reason: String(error?.message ?? error).split("\n")[0].slice(0, 200) });
        }
      }
      if (t) this.last = { t, ran: item.ran ?? Date.now() };
      if (k === "up") this.lastUp = this.last;
      this.queue.shift();
    }
  }

  async pageFor(event) {
    const known = this.pages.get(event.page);
    if (known && !known.isClosed()) return known;
    const taken = new Set(this.pages.values());
    const page = this.context.pages().find((item) => !taken.has(item)) ?? await this.context.newPage();
    this.pages.set(event.page, page);
    return page;
  }

  async step(event, item) {
    if (event.k === "key" || event.k === "text") {
      // The field was not found here. What is typed next must not land somewhere else.
      if (this.lost && !event.el) return;
      this.lost = !!event.el;
    } else if (event.k === "down") this.lost = true;
    await this.act(event, item);
    if (event.k === "key" || event.k === "text" || event.k === "down") this.lost = false;
  }

  async act(event, item) {
    if (event.k === "release") { await this.release(); return; }
    if (event.k === "start") {
      let page = await this.pageFor(event);
      if (webUrl(event.url) && page.url() !== event.url) page = await this.open(page, event);
      this.places.set(page, { main: place(event.url), own: place(page.url()) });
      return;
    }
    if (event.k === "open") {
      if (event.opener) {
        // The same click opens the tab here as well.
        const taken = new Set(this.pages.values());
        for (const end = Date.now() + FIND_MS; Date.now() < end; await sleep(100)) {
          const page = this.popups.find((item) => !item.isClosed() && !taken.has(item));
          if (page) { this.pages.set(event.page, page); return; }
        }
      }
      this.pages.set(event.page, await this.context.newPage());
      return;
    }
    if (event.k === "close") {
      const page = this.pages.get(event.page);
      this.pages.delete(event.page);
      if (page && this.context.pages().length > 1) await page.close();
      return;
    }
    let page = await this.pageFor(event);
    if (event.k === "goto") {
      if (event.first && webUrl(page.url())) return;
      page = await this.open(page, event);
      this.behind = false;
      this.places.set(page, { main: place(event.url), own: place(page.url()) });
      return;
    }
    if (event.k === "front") { await this.release(); await page.bringToFront(); return; }
    // A key that comes up leads nowhere, also when the main profile is on another page by now.
    if (event.k !== "keyup" && event.k !== "mods") page = await this.settle(page, event);
    if (event.k === "at") return;
    await this.input(page, event, item);
  }

  /** The main profile moved to another page. The same click gets this one there too, or it opens the page. */
  async settle(page, event) {
    const main = place(event.url);
    const before = this.places.get(page);
    if (before?.main === main) return page;
    if (before) {
      // The same click can lead to an address of this profile's own, like its account page, but on the same site.
      const elsewhere = () => {
        const own = place(page.url());
        return own !== main && (own === before.own || originOf(own) !== originOf(main));
      };
      for (const end = Date.now() + (this.behind ? 0 : FIND_MS); Date.now() < end && elsewhere();) await sleep(50);
      if (elsewhere() && webUrl(event.url)) page = await this.open(page, event);
    }
    this.behind = false;
    this.places.set(page, { main, own: place(page.url()) });
    return page;
  }

  /** Opens the address in this tab. Some browser pages, like the Chrome Web Store, refuse that: then in a new tab. */
  async open(page, event) {
    try { await page.goto(event.url, { waitUntil: "commit" }); return page; }
    catch (error) {
      if (!/No frame with given id/.test(error?.message)) throw error;
    }
    const next = await this.context.newPage();
    this.pages.set(event.page, next);
    await next.goto(event.url, { waitUntil: "commit" });
    await page.close().catch(() => {});
    return next;
  }

  /** A window behind others draws nothing, and its page takes a mouse move only with the next frame. The page in use counts as seen. */
  async wake(page) {
    if (this.firefox || this.awake?.page === page) return;
    const before = this.awake?.session;
    const session = await this.context.newCDPSession(page);
    this.awake = { page, session };
    await session.send("Emulation.setFocusEmulationEnabled", { enabled: true });
    await before?.detach().catch(() => {});
  }

  async input(page, event, item) {
    const { mouse, keyboard } = page;
    await this.wake(page);
    if (this.rolled && !typed(event)) await this.lift(this.rolled);
    switch (event.k) {
      case "move": {
        if (event.drag && (!this.down || this.rests(event.at))) return;
        await this.aim(page, await this.point(page, event, event.drag ? 0 : 300));
        return;
      }
      case "down": {
        this.down = undefined;
        await this.aim(page, await this.point(page, event, FIND_MS));
        await this.modifiers(keyboard, event.mods);
        if (SYSTEM_MENUS) await (await this.find(page, event, FIND_MS)).evaluateInUtility(keepListClosed);
        await mouse.down({ button: ["left", "middle"][event.button] ?? "left", clickCount: event.count });
        this.down = { ...event.at, own: !event.exact };
        return;
      }
      case "up": {
        // Without this profile's own press there is nothing to release.
        if (!this.down) return;
        const still = this.rests(event.at) || Math.hypot(event.at.x - this.down.x, event.at.y - this.down.y) < 3;
        const point = still ? null : await this.point(page, event, 0).catch(() => null);
        if (point) await this.aim(page, point);
        this.down = undefined;
        await mouse.up({ button: ["left", "middle"][event.button] ?? "left", clickCount: event.count });
        return;
      }
      case "right": {
        await this.aim(page, await this.point(page, event, FIND_MS));
        await mouse.down({ button: "right" });
        await sleep(40 + Math.random() * 60);
        await mouse.up({ button: "right" });
        return;
      }
      case "key": {
        await this.focus(page, event);
        if (SYSTEM_MENUS && /^(ArrowUp|ArrowDown| )$/.test(event.key) && await this.onList(page, event)) return;
        if (typed(event)) { await this.type(keyboard, event, item); return; }
        await this.modifiers(keyboard, event.mods);
        // A cut arrives as a Delete that has no key of its own.
        if (event.code) await this.press(keyboard, event);
        else await keyboard.press(event.key);
        return;
      }
      case "keyup":
        await this.lift(event.code);
        return;
      case "mods":
        await this.modifiers(keyboard, event.mods);
        return;
      case "text":
        await this.focus(page, event);
        await keyboard.insertText(event.text);
        return;
      case "paste": {
        await this.focus(page, event);
        if (!await this.paste(page, event) && event.text) await keyboard.insertText(event.text);
        return;
      }
      case "fill": {
        const element = await this.find(page, event, FIND_MS);
        await element.evaluateInUtility(([injected, node]) => { node.focus(); node.select?.(); });
        await keyboard.insertText(event.value);
        return;
      }
      case "select": {
        const element = await this.find(page, event, FIND_MS);
        if (await this.choose(page, element, event.index)) return;
        await element.evaluateInUtility(([, node, index]) => {
          [...node.options].forEach((option, at) => { option.selected = index.includes(at); });
          // Our Firefox adds the mouse events of a choice, and that press must not open the list.
          const keepClosed = (press) => press.preventDefault();
          window.addEventListener("mousedown", keepClosed, true);
          node.dispatchEvent(new Event("input", { bubbles: true, composed: true }));
          node.dispatchEvent(new Event("change", { bubbles: true }));
          window.removeEventListener("mousedown", keepClosed, true);
        }, event.index);
        return;
      }
      case "files": {
        for (const end = Date.now() + 1_500; !this.choosers.get(page) && Date.now() < end;) await sleep(50);
        const chooser = this.choosers.get(page);
        this.choosers.delete(page);
        if (chooser) { await chooser.setFiles(event.paths); return; }
        const frame = this.frame(page, event);
        if (!frame) throw new Error("frame not found");
        await frame.locator(event.el.sel ?? event.el.css).setInputFiles(event.paths, { timeout: FIND_MS });
        return;
      }
      case "scroll": {
        const element = await this.find(page, event, 500);
        if (event.wheel && await this.wheelTo(page, element, event)) return;
        await element.evaluateInUtility(([, node, to]) => { node.scrollTo({ left: to.x, top: to.y, behavior: "instant" }); }, { x: event.x, y: event.y });
        return;
      }
      case "wheel": {
        await this.aim(page, await this.point(page, event, 500));
        const before = this.held ?? 0;
        await this.modifiers(keyboard, event.mods);
        await mouse.wheel(event.dx, event.dy);
        await this.modifiers(keyboard, before);
        return;
      }
    }
  }

  /** The hand has not left its press on this profile's own spot: a move to the hand's pixel would drag from there. */
  rests(at) {
    if (Math.max(Math.abs(at.x - this.down.x), Math.abs(at.y - this.down.y)) >= 4) this.down.own = false;
    return this.down.own;
  }

  /** A key of the user's keyboard, down or up. */
  async send(keyboard, way, event) {
    if (event.key.length === 1 && event.vk) this.key = event;
    try { await keyboard[way](event.key); }
    finally { this.key = undefined; }
  }

  /** A second press of a key that is still down is a repeat, as in every browser. */
  async press(keyboard, event) {
    // A new press of a key that is still down: its keyup never came.
    if (!event.repeat) await this.lift(event.code);
    try {
      await this.send(keyboard, "down", event);
      this.pressed.set(event.code, [keyboard, event]);
      if (this.firefox) await this.ownRepeatsOnly(keyboard);
    } catch (error) {
      if (event.key.length > 2 || event.mods & 6) throw error;
      await keyboard.insertText(event.key);
    }
  }

  /**
   * Our Firefox repeats a held key by itself, but here the repeats of the hand arrive. An event of a kind
   * it does not know takes that repeat over and ends it; no page sees it. Older engines only refuse it.
   */
  async ownRepeatsOnly(keyboard) {
    await this.keyboards.get(keyboard)?._raw._client
      ?.send("Page.dispatchKeyEvent", { type: "none", key: "", code: "", keyCode: 0, location: 0, repeat: false })
      .catch(() => {});
  }

  async lift(code) {
    if (this.rolled === code) this.rolled = undefined;
    const down = this.pressed.get(code);
    if (!down) return;
    this.pressed.delete(code);
    await this.send(down[0], "up", down[1]);
  }

  /** Types a character in this profile's own rhythm, with the key that the user's keyboard has for it. */
  async type(keyboard, event, item) {
    const shift = event.mods & 8;
    const times = keystrokes(shift ? "A" : "a").map((step) => step.delay * this.pace);
    if (shift && !((this.held ?? 0) & 8)) {
      await this.modifiers(keyboard, 8);
      this.lent = true;
      await sleep(times[0]);
    } else await this.modifiers(keyboard, shift);
    const [dwell, after] = shift ? times.slice(1) : times;
    const rolled = this.rolled;
    await this.press(keyboard, event);
    const pressedAt = Date.now();
    if (rolled) {
      await sleep(dwell / 3);
      await this.lift(rolled);
    }
    if (!item.held) await sleep(dwell);
    // The hand may still have the key down: it shows with its first repeat, which can come late.
    while (!item.held && !item.up && !this.stopped && !this.queue.some((other) => other !== item && /^(key|down)$/.test(other.event.k))) await sleep(15);
    // The repeats count their delay from the press.
    if (item.held) { item.ran = pressedAt; return; }
    const next = this.queue[1];
    const more = next && typed(next.event) && next.event.mods === event.mods;
    // A quick hand presses the next key before it lets this one go.
    if (more && next.event.code !== event.code && next.due < Date.now() + 100 && Math.random() < this.rollover) {
      this.rolled = event.code;
      return;
    }
    await this.lift(event.code);
    // With much text waiting the pauses get short, as in a quick hand, so this profile stays near the user.
    await sleep(after * Math.max(0.3, Math.min(1, 12 / this.queue.length)));
    if (this.lent && !(more && shift)) {
      await this.modifiers(keyboard, 0);
      this.lent = false;
      await sleep(times[3] ?? 0);
    }
  }

  /** Nothing stays held: the page changed, the window lost the focus, or it all ends. */
  async release() {
    // A tab that is gone takes its keys with it.
    for (const code of [...this.pressed.keys()]) await this.lift(code).catch(() => {});
    if (this.held) await this.modifiers(this.keyboard, 0).catch(() => {});
    this.held = 0;
    this.lent = false;
  }

  /** Moves the pointer as a hand does: on a short bent path of its own, in small steps on whole screen pixels, and never by nothing. */
  async aim(page, to) {
    const from = this.pointer?.page === page ? this.pointer : { x: to.x - 1, y: to.y - 1 };
    const far = Math.hypot(to.x - from.x, to.y - from.y) || 1;
    const steps = this.down ? 1 : Math.max(1, Math.min(this.late() ? 4 : 12, Math.ceil(far / 25)));
    const bend = (Math.random() - 0.5) * Math.min(40, far / 5);
    for (let step = 1; step <= steps; step++) {
      if (step > 1) await sleep(8 + Math.random() * 14);
      const part = step / steps;
      const gone = part * part * (3 - 2 * part);
      const aside = step < steps ? Math.sin(Math.PI * part) * bend / far : 0;
      const at = { x: from.x + (to.x - from.x) * gone - (to.y - from.y) * aside, y: from.y + (to.y - from.y) * gone + (to.x - from.x) * aside };
      const [x, y] = ["x", "y"].map((axis) => {
        const off = to.off?.[axis] ?? 0;
        return Math.round((at[axis] + off) * to.ratio) / to.ratio - off;
      });
      if (x === this.pointer?.x && y === this.pointer?.y && this.pointer.page === page) continue;
      await page.mouse.move(x, y);
      this.pointer = { page, x, y };
    }
  }

  /** These keys would open the list that has the focus. */
  async onList(page, event) {
    const frame = this.frame(page, event);
    if (!frame) return false;
    return await (await implOf(frame)._utilityContext()).evaluate(() => {
      let active = document.activeElement;
      while (active?.shadowRoot?.activeElement) active = active.shadowRoot.activeElement;
      return active?.localName === "select" && !active.multiple && active.size < 2;
    });
  }

  /** The click opened the list here as well: the keys go to the option and pick it, as a person can. */
  async choose(page, element, index) {
    const look = () => element.evaluateInUtility(([, node, index]) => {
      const options = [...node.options].filter((option) => !option.disabled && !option.parentElement.disabled && getComputedStyle(option).display !== "none");
      return {
        same: [...node.options].every((option, at) => option.selected === index.includes(at)),
        open: CSS.supports("selector(:open)") && node.matches(":open") && !node.multiple,
        way: options.indexOf(node.options[index[0]]) - options.indexOf(node.options[node.selectedIndex]),
      };
    }, index);
    const { same, open, way } = await look();
    if (!open || this.firefox) return same;
    for (let turn = 0; turn < Math.abs(way); turn++) await page.keyboard.press(way > 0 ? "ArrowDown" : "ArrowUp");
    await page.keyboard.press("Enter");
    return (await look()).same;
  }

  /** The user's clipboard is this profile's as well, so the same keys paste the same thing, also a picture. */
  async paste(page, event) {
    const frame = this.frame(page, event);
    if (!frame || (event.text && this.firefox)) return false; // Firefox's own text input is such a paste.
    const world = await implOf(frame)._utilityContext();
    await world.evaluate((text) => {
      const lines = (value) => value.replace(/\r\n?/g, "\n");
      const state = globalThis.__aliasmodePaste = {};
      window.addEventListener("paste", (paste) => {
        state.same = lines(paste.clipboardData?.getData("text/plain") ?? "") === lines(text);
        if (!state.same) { paste.preventDefault(); paste.stopImmediatePropagation(); }
      }, { capture: true, once: true });
    }, event.text);
    // The command key can be down already, and stays down then.
    const before = this.held ?? 0;
    const command = process.platform === "darwin" ? 4 : 2;
    await this.modifiers(page.keyboard, before | command);
    if (!(before & command)) await sleep(60 + Math.random() * 80);
    await page.keyboard.press("v", { delay: 40 + Math.random() * 50 });
    await this.modifiers(page.keyboard, before);
    return !!await world.evaluate(() => globalThis.__aliasmodePaste?.same);
  }

  /** Scrolls with the wheel, as the user did. A wheel turns in steps, so the last part of one is left out. */
  async wheelTo(page, element, to) {
    const read = () => element.evaluateInUtility(([, node, to]) => {
      const sides = [["scrollTop", "scrollHeight", "clientHeight", "overflowY", to.y], ["scrollLeft", "scrollWidth", "clientWidth", "overflowX", to.x]];
      // The wheel turns the nearest box around the pointer that can still go that way.
      const turns = (box) => sides.some(([side, all, seen, overflow, goal]) => {
        const rest = goal > node[side] ? box[all] - box[seen] - box[side] : goal < node[side] ? box[side] : 0;
        return rest >= 1 && /auto|scroll/.test(getComputedStyle(box)[overflow]);
      });
      const under = (scope) => {
        const box = [...scope.querySelectorAll(":hover")].at(-1);
        return box?.shadowRoot ? under(box.shadowRoot) ?? box : box;
      };
      const root = document.scrollingElement;
      let box = under(document);
      while (box && box !== root && !turns(box)) box = box.parentElement ?? box.getRootNode().host;
      return {
        x: node.scrollLeft, y: node.scrollTop, endX: node.scrollWidth - node.clientWidth, endY: node.scrollHeight - node.clientHeight,
        over: (box ?? root) === node,
        step: /Windows/.test(navigator.userAgent) ? 100 : /Mac/.test(navigator.userAgent) ? 40 : 120,
      };
    }, { x: to.x, y: to.y });
    let at = await read();
    const box = JSON.stringify([to.page, to.frame, to.el]);
    const step = this.firefox ? 100 : to.notch ?? at.step;
    let ways;
    for (let round = 0; round < 4; round++) {
      // In Firefox a step is three lines of the box's text: the first one tells how far that is.
      const goes = !this.firefox ? step : this.lines?.box === box ? this.lines.step : Infinity;
      const turns = ["x", "y"].map((axis) => {
        const end = at[axis === "x" ? "endX" : "endY"];
        const goal = Math.min(end, to[axis]);
        const left = Math.abs(goal - at[axis]) / goes;
        return Math.sign(goal - at[axis]) * (goes === Infinity ? 1 : goal <= 0 || goal >= end - 1 ? Math.ceil(left - 0.01) : Math.round(left));
      });
      ways ??= turns.map(Math.sign);
      const [x, y] = turns.map((value, axis) => Math.sign(value) === ways[axis] ? value : 0);
      const count = Math.max(Math.abs(x), Math.abs(y));
      if (!count) return true;
      // Each step goes to the box around the pointer. Firefox stays with the first one for a while.
      if (count > 40 || (!at.over && !(round && this.firefox))) return false;
      if (this.firefox && this.pointer && this.box !== box && Date.now() - this.wheeled < 1_500) {
        await sleep(this.wheeled + 150 - Date.now());
        await this.aim(page, { x: this.pointer.x + 1, y: this.pointer.y, ratio: 1 });
        await sleep(150);
        at = await read();
        if (!at.over) return false;
      }
      this.box = box;
      const from = at;
      for (let turn = 0; turn < count; turn++) {
        if (turn && !this.firefox && !(await read()).over) break;
        await page.mouse.wheel(...[x, y].map((value) => turn < Math.abs(value) ? Math.sign(value) * step : 0));
        this.wheeled = Date.now();
        if (!this.late()) await sleep(12 + Math.random() * 25);
        // The first step shows whether the wheel reaches this box at all.
        for (let wait = 0; !round && !turn && at.x === from.x && at.y === from.y; wait++) {
          if (wait === 8) return false;
          await sleep(30);
          at = await read();
        }
      }
      // The page glides to its place, and can take a moment to start.
      const there = () => goes !== Infinity && [[from.x + x * goes, at.x, at.endX], [from.y + y * goes, at.y, at.endY]]
        .every(([value, now, end]) => Math.abs(Math.min(end, Math.max(0, value)) - now) < 1);
      for (let last = at, since = Date.now(); !there() && Date.now() - since < 160;) {
        await sleep(30);
        at = await read();
        if (at.x !== last.x || at.y !== last.y) { last = at; since = Date.now(); }
      }
      const gone = Math.max(Math.abs(at.x - from.x), Math.abs(at.y - from.y));
      if (!gone) return false;
      if (this.firefox && at.y > 0 && at.y < at.endY - 1) this.lines = { box, step: gone / count };
    }
    return true;
  }

  async modifiers(keyboard, wanted) {
    this.keyboard = keyboard;
    for (const [bit, key] of [[1, "Alt"], [2, "Control"], [4, "Meta"], [8, "Shift"]]) {
      if (!!(wanted & bit) === !!((this.held ?? 0) & bit)) continue;
      if (wanted & bit) await keyboard.down(key); else await keyboard.up(key);
    }
    const command = this.held & 4 && !(wanted & 4);
    this.held = wanted;
    // A Mac sends no keyup for a key that is let go while Command is down: those keys come up after it.
    if (command) for (const code of [...this.pressed.keys()]) await this.lift(code);
  }

  async focus(page, event) {
    if (!event.el) return;
    const element = await this.find(page, event, FIND_MS);
    await element.evaluateInUtility(([, node]) => {
      const active = node.getRootNode().activeElement;
      if (active !== node && !(active?.isContentEditable && active.contains(node))) node.focus();
    });
  }

  frame(page, event) {
    if (!event.frame) return page.mainFrame();
    const all = page.frames();
    const same = all.filter((frame) => frameKey(frame) === event.frame.key);
    return same[event.frame.nth] ?? same[0];
  }

  async find(page, event, ms) {
    const end = Date.now() + ms;
    for (;;) {
      try {
        const frame = this.frame(page, event);
        if (frame) {
          const world = await implOf(frame)._utilityContext();
          const handle = await world.evaluateHandle(findElement, [await world.injectedScript(), { ...event.el, hidden: event.k === "files" }]);
          const element = handle.asElement();
          if (element) return element;
          handle.dispose();
        }
      } catch {}
      if (this.stopped || Date.now() >= end) throw new Error("the same element is not on this page");
      await sleep(100);
    }
  }

  /** Each profile presses its own spot near the user's, and the same one again for a double click. */
  spot(event) {
    const element = event.el.css ?? event.el.sel;
    const last = this.lastSpot;
    if (last?.element === element && Math.hypot(last.at.x - event.at.x, last.at.y - event.at.y) < 5) return last.by;
    const by = { x: Math.random() * 2 - 1, y: Math.random() * 2 - 1 };
    this.lastSpot = { element, at: event.at, by };
    return by;
  }

  /** Where the event happened, in this window: the same place of the same element, on the screen's pixels. */
  async point(page, event, ms) {
    const element = await this.find(page, event, ms);
    const exact = event.drag || event.k === "up";
    const by = exact || event.exact ? null : this.spot(event);
    const look = async (hidden) => {
      const spot = await element.evaluateInUtility(([, node, { at, exact, by, show, hidden }]) => {
        const inBox = () => {
          const box = node.getBoundingClientRect();
          // Keep the exact distance from the corner while it fits, so sliders and drawings match.
          const inside = (value, size, from) => exact || Math.abs(size - from) < 2 ? value : from ? Math.min(size - 1, Math.max(1, value * size / from)) : size / 2;
          let x = inside(at.x, box.width, at.w), y = inside(at.y, box.height, at.h);
          if (by) {
            const near = (value, size, way, reach) => Math.min(size - 1, Math.max(1, value + way * Math.min(reach, size / 4)));
            const own = { x: near(x, box.width, by.x, 12), y: near(y, box.height, by.y, 8) };
            const there = node.getRootNode().elementFromPoint?.(box.left + own.x, box.top + own.y);
            if (there === node) ({ x, y } = own);
          }
          return { x, y, left: box.left + x, top: box.top + y };
        };
        const hit = () => {
          const { left, top } = inBox();
          const found = document.elementFromPoint(left, top);
          return !!found && (found.contains(node) || node.contains(found));
        };
        if (show && (hidden || !hit())) {
          node.scrollIntoView({ block: "nearest", inline: "nearest", behavior: "instant" });
          const { top } = inBox();
          if (top < 0 || top >= innerHeight) window.scrollBy({ top: top - innerHeight / 2, behavior: "instant" });
        }
        // Where the page stands on the screen. The first pointer move tells it exactly.
        const edge = (outerWidth - innerWidth) / 2;
        const stand = globalThis.__aliasmodeStand ??= { x: screenX + edge, y: screenY + outerHeight - innerHeight - edge };
        if (!stand.known) {
          stand.known = true;
          window.addEventListener("pointermove", (move) => { stand.x = move.screenX - move.clientX; stand.y = move.screenY - move.clientY; }, { capture: true, passive: true });
        }
        const { left, top } = node.getBoundingClientRect();
        return { ...inBox(), ratio: devicePixelRatio, screen: { x: stand.x + left, y: stand.y + top } };
      }, { at: event.at, exact, by, show: event.k !== "move", hidden });
      const box = await element.boundingBox();
      if (!box) throw new Error("the same element is not visible");
      return { x: box.x + spot.x, y: box.y + spot.y, ratio: spot.ratio, off: this.firefox ? undefined : { x: spot.screen.x - box.x, y: spot.screen.y - box.y } };
    };
    const to = await look(false);
    if (!event.frame || exact || event.k === "move") return to;
    // The frame around the element can be out of sight itself.
    const world = await implOf(page.mainFrame())._utilityContext();
    const [width, height] = await world.evaluate(() => [innerWidth, innerHeight]);
    return to.x >= 0 && to.y >= 0 && to.x < width && to.y < height ? to : look(true);
  }

  async stop() {
    this.stopped = true;
    this.queue.length = 0;
    await within(Promise.resolve(this.running), 1_000).catch(() => {});
    await within(this.release(), 1_000).catch(() => {});
    this.keepActive(false);
    await this.awake?.session.detach().catch(() => {});
    for (const off of this.offs.splice(0)) off();
  }
}

/** The Firefox owner's half: `record` waits for actions, `play` queues them. */
export function createSyncOwner(context) {
  let recorder;
  let player;
  let events = [];
  let wake;
  let last;
  return {
    async handle(payload) {
      if (payload.do === "record-start") {
        await recorder?.stop();
        events = [];
        recorder = new SyncRecorder(context);
        recorder.start((event) => { events.push(event); wake?.(); });
        return { pages: recorder.current() };
      }
      if (payload.do === "record") {
        if (!recorder) return { ended: true };
        if (!events.length) await Promise.race([new Promise((done) => { wake = done; }), sleep(10_000)]);
        wake = undefined;
        return { events: events.splice(0) };
      }
      if (payload.do === "front") { await recorder?.front(payload.page); return null; }
      if (payload.do === "play") {
        player ??= new SyncPlayer(context, (value) => { last = value; }, payload.profile);
        for (const event of payload.events) player.play(event);
        return { missed: player.missed, last };
      }
      if (payload.do === "stop") {
        await recorder?.stop();
        await player?.stop();
        recorder = player = last = undefined;
        wake?.();
        return null;
      }
      throw new Error("unknown synchronizer request");
    },
  };
}

async function ownerCall(owner, payload) {
  const response = await fetch(owner.endpoint, {
    method: "POST",
    headers: { authorization: `Bearer ${owner.token}`, "content-type": "application/json" },
    body: JSON.stringify({ version: 1, operation: "synchronize", payload: { ownerGeneration: owner.generation, ...payload } }),
  });
  const value = await response.json();
  if (!value.ok) throw new Error(value.error?.message ?? "Firefox did not answer");
  return value.result;
}

async function attach(chromium, target) {
  const browser = await connectChromium(chromium, target.endpoint, 30_000);
  const context = browser.contexts()[0];
  if (!context) throw new Error("the browser has no open window");
  return { browser, context };
}

async function leaderOf(chromium, target, emit, ended) {
  if (target.owner) {
    const { pages } = await ownerCall(target.owner, { do: "record-start" });
    let live = true;
    void (async () => {
      while (live) {
        try {
          const result = await ownerCall(target.owner, { do: "record" });
          if (result.ended) break;
          for (const event of result.events) emit(event);
        } catch { break; }
      }
      if (live) ended();
    })();
    return {
      pages,
      front: (page) => ownerCall(target.owner, { do: "front", page }).catch(() => {}),
      stop: async () => { live = false; await ownerCall(target.owner, { do: "stop" }).catch(() => {}); },
    };
  }
  const { browser, context } = await attach(chromium, target);
  browser.on("disconnected", ended);
  const recorder = new SyncRecorder(context);
  recorder.start(emit);
  return { pages: recorder.current(), front: (page) => recorder.front(page), stop: async () => { await recorder.stop(); await browser.close().catch(() => {}); } };
}

async function followerOf(chromium, target, report, gone) {
  if (target.owner) {
    let pending = [];
    let sending;
    let missed = 0;
    let live = true;
    const play = (events) => ownerCall(target.owner, { do: "play", profile: target.id, events });
    const send = async () => {
      while (live && pending.length) {
        const result = await play(pending.splice(0));
        if (result.missed > missed) { missed = result.missed; report({ ...result.last, missed }); }
      }
    };
    const push = (events) => {
      pending.push(...events);
      sending ??= send().catch(() => { if (live) { live = false; gone(); } }).finally(() => { sending = undefined; });
    };
    await play([]);
    // Misses are known only after the actions ran.
    const timer = setInterval(() => {
      if (live && !sending) void play([]).then((result) => {
        if (result.missed > missed) { missed = result.missed; report({ ...result.last, missed }); }
      }, () => { if (live) { live = false; gone(); } });
    }, 2_000);
    return { play: (event) => push([event]), stop: async () => { live = false; clearInterval(timer); await ownerCall(target.owner, { do: "stop" }).catch(() => {}); } };
  }
  const { browser, context } = await attach(chromium, target);
  browser.on("disconnected", gone);
  const player = new SyncPlayer(context, report, target.id);
  return { play: (event) => player.play(event), stop: async () => { await player.stop(); await browser.close().catch(() => {}); } };
}

async function main() {
  const say = (value) => process.stdout.write(`${JSON.stringify(value)}\n`);
  const lines = (await import("node:readline")).createInterface({ input: process.stdin });
  const request = JSON.parse((await lines[Symbol.asyncIterator]().next()).value);
  const root = dirname(fileURLToPath(import.meta.url));
  const { chromium } = await import(pathToFileURL(join(root, "node_modules", "playwright-core", "index.mjs")).href);
  const followers = new Map();
  let leader;
  let ending;
  const end = (reason) => ending ??= (async () => {
    await Promise.race([Promise.all([leader?.stop(), ...[...followers.values()].map((item) => item.stop())]), sleep(5_000)]);
    say({ type: "ended", reason });
    process.exit(0);
  })();
  // The app closes this pipe to stop, and the system closes it when the app is gone.
  process.stdin.on("end", () => void end("stopped"));
  process.stdin.on("close", () => void end("stopped"));
  const gone = (id) => {
    if (ending || !followers.delete(id)) return;
    say({ type: "gone", id });
    if (!followers.size) void end("no profiles left");
  };
  await Promise.all(request.followers.map(async (target) => {
    try { followers.set(target.id, await followerOf(chromium, target, (value) => say({ type: "missed", id: target.id, ...value }), () => gone(target.id))); }
    catch (error) { say({ type: "gone", id: target.id, reason: String(error?.message ?? error).split("\n")[0] }); }
  }));
  if (!followers.size) return end("no profiles left");
  let active;
  const all = (event) => { for (const follower of followers.values()) follower.play(event); };
  leader = await leaderOf(chromium, request.leader, (event) => {
    if (event.k === "close" && active === event.page) active = undefined;
    const acts = event.page && !["open", "close", "goto", "at", "release"].includes(event.k);
    if (acts && active !== event.page) {
      const changed = active !== undefined;
      active = event.page;
      if (changed) {
        all({ k: "front", page: event.page });
        // Showing another tab can raise that window. The user keeps working in this one.
        setTimeout(() => { if (!ending) void leader.front(event.page); }, 700);
      }
    }
    all(event);
  }, () => void end("main profile closed"));
  const first = leader.pages.find((page) => webUrl(page.url)) ?? leader.pages[0];
  if (first) { active = first.page; all({ k: "start", ...first }); }
  say({ type: "ready", followers: [...followers.keys()] });
}

if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1] && process.argv.includes("--synchronize")) {
  main().catch((error) => {
    process.stdout.write(`${JSON.stringify({ type: "ended", reason: String(error?.message ?? error).split("\n")[0] })}\n`);
    process.exit(1);
  });
}
