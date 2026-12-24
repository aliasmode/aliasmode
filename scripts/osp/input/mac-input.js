// OS-level input for the gates on macOS (System Events keystrokes and CoreGraphics mouse events; no automation in
// the browser). The calling app needs Accessibility access (GitHub's macOS runners grant it).
// Usage: osascript -l JavaScript mac-input.js <command> [args]   (same commands as linux.sh, minus display-start/stop)
//   activate | open <url> | type <text> | key <combo...> | click <x> <y> | geometry | copytext <out.txt> [xfrac yfrac] | shot <out.png>
// Key names follow xdotool (ctrl+l, Return, Tab, space, Escape); ctrl means Command here, as in the browsers' shortcuts.
ObjC.import("Cocoa");
ObjC.import("CoreGraphics");
const se = Application("System Events");
const app = Application.currentApplication();
app.includeStandardAdditions = true;
const pause = (s) => $.NSThread.sleepForTimeInterval(s);
const CODES = { Return: 36, enter: 36, Tab: 48, space: 49, Escape: 53, BackSpace: 51, Left: 123, Right: 124, Down: 125, Up: 126 };
const MODS = { realctrl: "control down", ctrl: "command down", control: "command down", cmd: "command down", shift: "shift down", alt: "option down" };

function front() { return se.processes.whose({ frontmost: true })[0]; }
function press(combo) {
  const parts = combo.split("+"), key = parts.pop();
  const using = parts.map((p) => MODS[p]).filter(Boolean);
  const opts = using.length ? { using } : {};
  if (key in CODES) se.keyCode(CODES[key], opts);
  else se.keystroke(key.toLowerCase(), opts);
  pause(0.08);
}
function typeText(text) { for (const ch of text) { se.keystroke(ch); pause(0.04); } }
function mouse(type, x, y) {
  const e = $.CGEventCreateMouseEvent(null, type, { x, y }, $.kCGMouseButtonLeft);
  $.CGEventPost($.kCGHIDEventTap, e);
  pause(0.05);
}
function clickAt(x, y) {
  mouse($.kCGEventMouseMoved, x, y); pause(0.2);
  mouse($.kCGEventLeftMouseDown, x, y); mouse($.kCGEventLeftMouseUp, x, y);
}
function geometry() {
  const w = front().windows[0];
  const [x, y] = w.position(), [width, height] = w.size();
  return { x, y, width, height };
}

function run(argv) {
  const [command, ...rest] = argv;
  switch (command) {
    case "activate": {
      const names = /chrom|firefox|aliasmode|camoufox/i;
      const procs = se.processes().filter((p) => { try { return names.test(p.name()) && p.windows.length > 0; } catch { return false; } });
      if (!procs.length) return "none";
      const p = procs.sort((a, b) => a.unixId() - b.unixId()).at(-1);
      p.frontmost = true;
      pause(0.3);
      return String(p.unixId());
    }
    case "open": press("ctrl+l"); pause(0.5); typeText(rest[0]); pause(0.3); press("Return"); return "";
    case "type": typeText(rest.join(" ")); return "";
    case "key": rest.forEach(press); return "";
    case "click": clickAt(Number(rest[0]), Number(rest[1])); return "";
    case "moves": for (let i = 0; i < rest.length; i += 2) { mouse($.kCGEventMouseMoved, Number(rest[i]), Number(rest[i + 1])); pause(0.1); } return "";
    case "button": for (const b of rest) { const p = $.CGEventGetLocation($.CGEventCreate(null)), t = { leftdown: 1, leftup: 2, rightdown: 3, rightup: 4, middledown: 25, middleup: 26 }[b];
      const e = $.CGEventCreateMouseEvent(null, t, p, b.startsWith("left") ? 0 : b.startsWith("right") ? 1 : 2); $.CGEventPost($.kCGHIDEventTap, e); pause(0.03); } pause(0.3); return "";
    case "wheel": { const [unit, n, combo = ""] = rest; const FL = { cmd: 1 << 20, shift: 1 << 17, alt: 1 << 19, control: 1 << 18 };
      const e = $.CGEventCreateScrollWheelEvent2(null, unit === "px" ? 0 : 1, 1, Number(n), 0, 0); let f = 0; for (const m of combo.split("+")) f |= FL[m] || 0; if (f) $.CGEventSetFlags(e, f); $.CGEventPost($.kCGHIDEventTap, e); pause(0.3); return ""; }
    case "seq": { const M = { cmd: [55, 1 << 20], rcmd: [54, 1 << 20], shift: [56, 1 << 17], alt: [58, 1 << 19], control: [59, 1 << 18], caps: [0, 1 << 16] };
      const send = (code, down, flags) => { const e = $.CGEventCreateKeyboardEvent(null, code, down); $.CGEventSetFlags(e, flags); $.CGEventPost($.kCGHIDEventTap, e); pause(0.06); };
      for (const combo of rest) { const parts = combo.split("+"), code = Number(parts.pop()); let flags = 0;
        for (const m of parts) { flags |= M[m][1]; if (M[m][0]) send(M[m][0], true, flags); }
        send(code, true, flags); send(code, false, flags);
        for (const m of parts.reverse()) { flags &= ~M[m][1]; if (M[m][0]) send(M[m][0], false, flags); } pause(0.3); }
      return ""; }
    case "accelclick": { const [x, y] = rest.map(Number); mouse($.kCGEventMouseMoved, x, y); pause(0.2); const cmd = (d) => { const e = $.CGEventCreateKeyboardEvent(null, 55, d); $.CGEventPost($.kCGHIDEventTap, e); pause(0.1); }; cmd(true); for (const t of [$.kCGEventLeftMouseDown, $.kCGEventLeftMouseUp]) { const e = $.CGEventCreateMouseEvent(null, t, { x, y }, $.kCGMouseButtonLeft); $.CGEventSetFlags(e, 1 << 20); $.CGEventPost($.kCGHIDEventTap, e); pause(0.1); } cmd(false); return ""; }
    case "geometry": { const g = geometry(); return `${g.x} ${g.y} ${g.width} ${g.height}`; }
    case "copytext": {
      const [out, fx = "0.004", fy = "0.7"] = rest;
      const g = geometry(), board = $.NSPasteboard.generalPasteboard;
      board.clearContents;
      const x = g.x + g.width * Number(fx) + 2, y = g.y + g.height * Number(fy);
      clickAt(x, y); pause(0.3);
      press("ctrl+a"); pause(0.3); press("ctrl+c"); pause(0.7);
      const text = board.stringForType($.NSPasteboardTypeString);
      $(text.isNil() ? "" : text.js).writeToFileAtomicallyEncodingError(out, true, $.NSUTF8StringEncoding, null);
      mouse($.kCGEventLeftMouseDown, x, y); mouse($.kCGEventLeftMouseUp, x, y);
      return "";
    }
    case "shot": app.doShellScript(`screencapture -x '${rest[0].replace(/'/g, "'\\''")}'`); return "";
    default: throw new Error(`unknown command ${command}`);
  }
}
