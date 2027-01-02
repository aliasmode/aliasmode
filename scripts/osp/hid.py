"""hid.py <c|f> <program> <out.json> <who> [rounds] [flags file]: a hidden browser whose pages use every function that reaches the system's windows; says what each answers and when the browser stops"""
import json, os, re, sys, tempfile, time
from playwright.sync_api import sync_playwright, Error
kind, exe, out, who = sys.argv[1:5]; rounds = int(sys.argv[5]) if len(sys.argv) > 5 else 2; flags = sys.argv[6] if len(sys.argv) > 6 else ""
if kind == "f": sys.argv = [sys.argv[0], "--binary", exe]
VIDEO = """const c = document.createElement('canvas'); [c.width, c.height] = [300, 600]; const x = c.getContext('2d'); setInterval(() => { x.fillStyle = `rgb(${Date.now() % 255}, 0, 0)`; x.fillRect(0, 0, 300, 600); }, 40);
  const v = document.body.appendChild(document.createElement('video')); v.muted = true; v.srcObject = c.captureStream(25); await v.play();"""
WAV = """const rate = 8000, n = rate * 6, b = new DataView(new ArrayBuffer(44 + n * 2)); const s = (o, t) => [...t].forEach((k, i) => b.setUint8(o + i, k.charCodeAt(0))); s(0, 'RIFF'); b.setUint32(4, 36 + n * 2, true); s(8, 'WAVEfmt '); b.setUint32(16, 16, true); b.setUint16(20, 1, true); b.setUint16(22, 1, true); b.setUint32(24, rate, true); b.setUint32(28, rate * 2, true); b.setUint16(32, 2, true); b.setUint16(34, 16, true); s(36, 'data'); b.setUint32(40, n * 2, true); for (let i = 0; i < n; i++) b.setInt16(44 + i * 2, Math.sin(i / 5) * 3000, true);
  const a = new Audio(URL.createObjectURL(new Blob([b.buffer], {type: 'audio/wav'}))); document.body.append(a); await a.play();"""
picker = lambda t: "const i = document.body.appendChild(document.createElement('input')); i.type = '%s'; i.showPicker(); await wait(900); return 'shown ' + i.type" % t
A = {  # each runs in a page of its own, right after a click
 "video window": VIDEO + "const p = await v.requestPictureInPicture(); await wait(300); return [p.width, p.height]",
 "video window closed by page": VIDEO + "const p = await v.requestPictureInPicture(); await wait(200); await document.exitPictureInPicture(); return 'closed'",
 "own window": "if (!globalThis.documentPictureInPicture) return 'no'; const w = await documentPictureInPicture.requestWindow({width: 320, height: 240}); w.document.title = 'small'; await wait(300); const r = [w.innerWidth, w.innerHeight]; w.close(); return r",
 "popup": "const w = open('about:blank', '', 'width=300,height=200,left=40,top=50'); await wait(300); w.moveTo(100, 120); w.resizeTo(500, 400); w.focus(); w.blur(); await wait(300); w.document.title = 'pop'; const r = [w.innerWidth, w.innerHeight]; w.close(); return r",
 "fullscreen": "await document.documentElement.requestFullscreen(); await wait(400); const r = [innerWidth, innerHeight]; await document.exitFullscreen(); return r",
 "fullscreen video": VIDEO + "await v.requestFullscreen(); await wait(400); await document.exitFullscreen(); return 'ok'",
 "pointer lock": "const e = document.body; e.requestPointerLock(); await wait(400); const r = document.pointerLockElement === e; document.exitPointerLock(); return r",
 "keyboard lock": "return navigator.keyboard ? (await navigator.keyboard.lock(['Escape']), navigator.keyboard.unlock(), 'ok') : 'no'",
 "notification": "const n = new Notification('title', {body: 'text', icon: 'data:image/svg+xml,<svg xmlns=\"http://www.w3.org/2000/svg\" width=\"64\" height=\"64\"><rect width=\"64\" height=\"64\" fill=\"red\"/></svg>'}); const r = await Promise.race([new Promise(f => { n.onshow = () => f('show'); n.onerror = () => f('error'); }), wait(1500).then(() => 'silent')]); n.close(); return [Notification.permission, r]",
 "title and icon": "const l = document.head.appendChild(document.createElement('link')); l.rel = 'icon'; for (let i = 0; i < 8; i++) { const c = document.createElement('canvas'); c.width = c.height = [16, 32, 64, 256][i % 4]; const x = c.getContext('2d'); x.fillStyle = `hsl(${i * 40},90%,50%)`; x.fillRect(0, 0, 256, 256); l.href = c.toDataURL(); document.title = 'icon ' + 'x'.repeat(i * 90); await wait(60); } return 'ok'",
 "badge": "if (!navigator.setAppBadge) return 'no'; await navigator.setAppBadge(12); await navigator.clearAppBadge(); return 'ok'",
 "dialogs": "alert('a'); const c = confirm('c'), p = prompt('p', 'x'); return [c, p]",
 "print": "setTimeout(() => print(), 30); return 'asked'",
 "print a frame": "const f = document.body.appendChild(document.createElement('iframe')); f.srcdoc = '<p>text</p>'; await new Promise(r => f.onload = r); setTimeout(() => f.contentWindow.print(), 30); return 'asked'",
 "select": "const s = document.body.appendChild(document.createElement('select')); for (let i = 0; i < 60; i++) s.append(new Option('row ' + i)); s.showPicker?.(); await wait(700); return 'ok'",
 "select in a small window": "const w = open('about:blank', '', 'width=200,height=120'); await wait(200); const s = w.document.body.appendChild(w.document.createElement('select')); for (let i = 0; i < 60; i++) s.append(new w.Option('row ' + i)); try { s.showPicker(); } catch (e) { var m = e.name; } await wait(500); w.close(); return m ?? 'ok'",
 **{"input " + t: picker(t) for t in ("color", "date", "datetime-local", "month", "week", "time", "file")},
 "datalist": "document.body.insertAdjacentHTML('beforeend', '<input id=q list=l><datalist id=l><option>one<option>two</datalist>'); const q = document.getElementById('q'); q.focus(); q.showPicker?.(); await wait(600); return 'ok'",
 "clipboard text": "await navigator.clipboard.writeText('text'); return (await navigator.clipboard.readText()).length",
 "clipboard picture": "const c = new OffscreenCanvas(20, 20); c.getContext('2d').fillRect(0, 0, 9, 9); const b = await c.convertToBlob(); await navigator.clipboard.write([new ClipboardItem({'image/png': b, 'text/html': new Blob(['<b>x</b>'], {type: 'text/html'})})]); return (await navigator.clipboard.read()).map(i => i.types.join()).join('|')",
 "copy by command": "getSelection().selectAllChildren(document.body); return document.execCommand('copy')",
 "open files": "return globalThis.showOpenFilePicker ? (await showOpenFilePicker()).length : 'no'", "save file": "return globalThis.showSaveFilePicker ? (await showSaveFilePicker({suggestedName: 'a.txt'})).name : 'no'", "open folder": "return globalThis.showDirectoryPicker ? (await showDirectoryPicker()).name : 'no'",
 "share": "return navigator.share ? (await navigator.share({title: 't', text: 'x', url: 'https://example.com/'}), 'shared') : 'no'",
 "eye dropper": "if (!globalThis.EyeDropper) return 'no'; const a = new AbortController(); setTimeout(() => a.abort(), 600); return (await new EyeDropper().open({signal: a.signal})).sRGBHex",
 "wake lock": "if (!navigator.wakeLock) return 'no'; const l = await navigator.wakeLock.request('screen'); await wait(200); await l.release(); return 'ok'",
 "capture the screen": "const s = await navigator.mediaDevices.getDisplayMedia({video: true}); const r = s.getVideoTracks()[0].getSettings(); s.getTracks().forEach(t => t.stop()); return [r.width, r.height]",
 "camera and microphone": "const s = await navigator.mediaDevices.getUserMedia({audio: true, video: true}); await wait(300); s.getTracks().forEach(t => t.stop()); return s.getTracks().length",
 "media keys": WAV + "navigator.mediaSession.metadata = new MediaMetadata({title: 'song', artist: 'x', album: 'y', artwork: [{src: 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==', sizes: '1x1', type: 'image/png'}]}); for (const k of ['play', 'pause', 'nexttrack', 'seekto', 'stop']) try { navigator.mediaSession.setActionHandler(k, () => {}); } catch {} navigator.mediaSession.playbackState = 'playing'; navigator.mediaSession.setPositionState({duration: 6, playbackRate: 1, position: 1}); await wait(1500); a.pause(); await wait(300); return 'ok'",
 "speech": "const u = new SpeechSynthesisUtterance('test'); u.volume = 0; const r = await Promise.race([new Promise(f => { u.onend = () => f('end'); u.onerror = (e) => f(e.error); speechSynthesis.speak(u); }), wait(2500).then(() => 'silent')]); speechSynthesis.cancel(); return [speechSynthesis.getVoices().length > 0, r]",
 "idle": "if (!globalThis.IdleDetector) return 'no'; const d = new IdleDetector(); await d.start({threshold: 60000}); return [d.userState, d.screenState]",
 "screens": "return globalThis.getScreenDetails ? (await getScreenDetails()).screens.length : 'no'",
 "payment": "if (!globalThis.PaymentRequest) return 'no'; const p = new PaymentRequest([{supportedMethods: 'https://example.com/pay'}], {total: {label: 'x', amount: {currency: 'USD', value: '1'}}}); return await p.show()",
 "passkey get": "const a = new AbortController(); setTimeout(() => a.abort(), 1500); await navigator.credentials.get({signal: a.signal, publicKey: {challenge: new Uint8Array(32), rpId: location.hostname, userVerification: 'preferred', timeout: 20000}}); return 'got'",
 "passkey create": "const a = new AbortController(); setTimeout(() => a.abort(), 1500); await navigator.credentials.create({signal: a.signal, publicKey: {challenge: new Uint8Array(32), rp: {name: 'x'}, user: {id: new Uint8Array(8), name: 'u', displayName: 'u'}, pubKeyCredParams: [{type: 'public-key', alg: -7}, {type: 'public-key', alg: -257}], timeout: 20000}}); return 'got'",
 "passkey in a form": "const a = new AbortController(); setTimeout(() => a.abort(), 1000); await navigator.credentials.get({mediation: 'conditional', signal: a.signal, publicKey: {challenge: new Uint8Array(32)}}); return 'got'",
 **{"device " + n: f"return navigator.{n} ? (await navigator.{n}.{c}, 'got') : 'no'" for n, c in {"usb": "requestDevice({filters: []})", "hid": "requestDevice({filters: []})", "serial": "requestPort()", "bluetooth": "requestDevice({acceptAllDevices: true})"}.items()},
 "midi": "return navigator.requestMIDIAccess ? (await navigator.requestMIDIAccess({sysex: false})).inputs.size : 'no'",
 "cast": "if (!globalThis.PresentationRequest) return 'no'; await new PresentationRequest(['https://example.com/']).start(); return 'got'",
 "cast a video": VIDEO + "return v.remote ? (await v.remote.prompt(), 'got') : 'no'",
 "touch keyboard": "const i = document.body.appendChild(document.createElement('input')); i.focus(); navigator.virtualKeyboard?.show(); await wait(300); navigator.virtualKeyboard?.hide(); return 'ok'",
 "pen ink": "if (!navigator.ink) return 'no'; await navigator.ink.requestPresenter({presentationArea: document.body}); return 'ok'",
 "link handler": "return navigator.registerProtocolHandler ? (navigator.registerProtocolHandler('web+abc', '/?x=%s'), 'ok') : 'no'",
 "mail link": "const a = document.body.appendChild(document.createElement('a')); a.href = 'mailto:a@example.com'; a.click(); await wait(700); return 'ok'",
 "unknown link": "const a = document.body.appendChild(document.createElement('a')); a.href = 'abcxyz:1'; a.click(); await wait(700); return 'ok'",
 "download": "const a = document.body.appendChild(document.createElement('a')); a.download = 'a.txt'; a.href = URL.createObjectURL(new Blob(['x'.repeat(2e6)])); a.click(); await wait(700); return 'ok'",
 "tooltip": "document.body.innerHTML = '<p title=\"a tool tip\" style=\"height:400px\">text</p>'; return 'hover'",
 "big cursor": "const c = document.createElement('canvas'); c.width = c.height = 128; c.getContext('2d').fillRect(0, 0, 128, 128); document.body.style.cssText = `height:600px;cursor:url(${c.toDataURL()}) 4 4, wait`; return 'move'",
 "language model": "const r = []; for (const n of ['LanguageModel', 'Summarizer', 'Translator', 'LanguageDetector']) r.push(globalThis[n] ? String(await Promise.race([globalThis[n].availability(n === 'Translator' ? {sourceLanguage: 'en', targetLanguage: 'de'} : undefined).catch(e => e.name), wait(1500).then(() => 'silent')])) : 'no'); return r",
 "speech input": "const S = globalThis.SpeechRecognition ?? globalThis.webkitSpeechRecognition; if (!S) return 'no'; const s = new S(); const r = await Promise.race([new Promise(f => { s.onerror = e => f(e.error); s.onstart = () => f('start'); s.start(); }), wait(2500).then(() => 'silent')]); s.abort(); return r",
 "storage of other sites": "return document.requestStorageAccess ? (await document.requestStorageAccess(), 'ok') : 'no'",
 "sensors and battery": "return [navigator.getBattery ? (await navigator.getBattery()).level : 'no', !!globalThis.DeviceMotionEvent]",
 "sign in with": "return globalThis.IdentityCredential ? (await navigator.credentials.get({identity: {providers: [{configURL: 'https://example.com/c.json', clientId: 'x'}]}}), 'got') : 'no'",
}
for name in os.environ.get("SKIP", "").split(","): A.pop(name, None)
AFTER = {"tooltip": "hover", "big cursor": "move", "print": "wait", "print a frame": "wait"}
def launch(p):
    if kind == "f":
        from camoufox.sync_api import Camoufox
        cm = Camoufox(headless=True, os=who, executable_path=exe, i_know_what_im_doing=True, humanize=False, main_world_eval=True); return cm, cm.__enter__()
    args = [l.strip() for l in open(flags) if l.strip()] if flags else []
    return None, p.chromium.launch_persistent_context(tempfile.mkdtemp(prefix="hid-"), executable_path=exe, headless=False, args=["--headless=new", "--use-mock-keychain", *args] + (["--no-sandbox"] if sys.platform == "linux" else []), ignore_default_args=["--enable-automation", "--mute-audio"])
def close(cm, b):
    try: cm.__exit__(None, None, None) if cm else b.close()
    except Exception: pass
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
import threading
class Page(BaseHTTPRequestHandler):
    def do_GET(self):
        body = b"<!doctype html><title>t</title><p style='height:700px'>hidden page</p>"; self.send_response(200); self.send_header("Content-Type", "text/html"); self.send_header("Content-Length", str(len(body))); self.end_headers(); self.wfile.write(body)
    def log_message(self, *a): pass
server = ThreadingHTTPServer(("127.0.0.1", 0), Page); threading.Thread(target=server.serve_forever, daemon=True).start(); URL = f"http://localhost:{server.server_port}/"
result, stops = {}, []
LIMIT = int(os.environ.get("LIMIT", "600")); now = ["start", time.time()]
def save(): json.dump({"who": who, "stops": stops, "result": result}, open(out, "w"), ensure_ascii=False, indent=0)
def watch():
    while time.time() - now[1] < 75: time.sleep(2)
    stops.append(["hang", now[0]]); result.setdefault(now[0], []).append("HANG"); save(); print("HANG at", now[0], flush=True); os._exit(3)
threading.Thread(target=watch, daemon=True).start()
def run(p):
    cm, b = launch(p)
    try:
        for r in range(rounds):
            for name, text in A.items():
                now[:] = [name, time.time()]
                if time.time() - t > LIMIT: return
                try:
                    page = b.new_page(); page.on("dialog", lambda d: d.accept("y")); ctx = page.context
                    if kind == "c" and r == 0: ctx.grant_permissions(["notifications", "clipboard-read", "clipboard-write", "camera", "microphone", "midi"], origin=URL[:-1])
                    page.goto(URL); page.mouse.click(200, 200)
                    got = page.evaluate(("mw:" if kind == "f" else "") + "async () => { const wait = (ms) => new Promise(r => setTimeout(r, ms)); const act = async () => { %s }; try { return await Promise.race([act(), wait(4000).then(() => 'waits')]); } catch (e) { return 'refused ' + (e?.name ?? e) + ': ' + String(e?.message ?? '').slice(0, 110); } }" % text)
                    if name in AFTER:
                        for k in range(12 if AFTER[name] != "wait" else 0): page.mouse.move(100 + k * 9, 150 + k * 7)
                        page.wait_for_timeout(1300)
                    if AFTER.get(name) != "wait": page.mouse.click(150, 180, button="right"); page.keyboard.press("Escape")
                    page.close()
                except Error as e:
                    got = "ERROR " + str(e).split("\n")[0][:150]
                result.setdefault(name, []).append(got); print(f"{time.time() - t:.0f}s", name, json.dumps(got)[:120], file=sys.stderr, flush=True)
                try: q = b.new_page(); ok = q.evaluate("1+1") == 2; q.close()
                except Error as e: ok = False
                if not ok:
                    stops.append([r, name]); print("STOPPED in round", r, "at", name, flush=True); close(cm, b); cm, b = launch(p)
    finally: close(cm, b)
t = time.time()
if kind == "f": run(None)
else:
    with sync_playwright() as p: run(p)
save(); print(who, "stops", len(stops), stops, f"{time.time() - t:.0f}s")
