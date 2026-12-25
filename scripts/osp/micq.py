# micq.py <chrome> <name> [flags...]: every way to ask for a microphone, each with a limit of 8 s; prints each answer at once
import http.server, json, sys, threading
exe, name, *flags = sys.argv[1:]
from playwright.sync_api import sync_playwright

class Handler(http.server.BaseHTTPRequestHandler):
    def do_GET(self):
        body = b"<!doctype html><title>x</title><body>"
        self.send_response(200); self.send_header("Content-Type", "text/html"); self.send_header("Content-Length", str(len(body))); self.end_headers(); self.wfile.write(body)
    def log_message(self, *_): pass

server = http.server.ThreadingHTTPServer(("127.0.0.1", 0), Handler); threading.Thread(target=server.serve_forever, daemon=True).start()
def say(*what): print(name, *what, flush=True)
ASK = """async ([k, c]) => { const t0 = performance.now(); const late = new Promise((r) => setTimeout(r, 8000, 'NO ANSWER'));
  const ask = navigator.mediaDevices.getUserMedia({[k]: c}).then(async (s) => {
    const t = s.getTracks()[0], q = t.getSettings(); let level = '';
    if (k === 'video') { const v = document.createElement('video'); v.muted = true; v.srcObject = s; await v.play(); const f = await Promise.race([new Promise((r) => v.requestVideoFrameCallback((_, m) => r(m.width + 'x' + m.height))), new Promise((r) => setTimeout(r, 4000, 'NO FRAME'))]); s.getTracks().forEach((x) => x.stop()); return t.label + ' ' + q.width + 'x' + q.height + '@' + q.frameRate + ' frame ' + f + (c === true ? '' : q.deviceId === c.deviceId.exact ? ' same id' : ' OTHER ID'); }
    if (k === 'audio') { const a = new AudioContext(); const n = a.createAnalyser(); a.createMediaStreamSource(s).connect(n); await new Promise((r) => setTimeout(r, 700)); const b = new Float32Array(n.fftSize); n.getFloatTimeDomainData(b); level = ' max ' + Math.max(...b.map(Math.abs)).toExponential(2) + ' ctx ' + a.state + ' ' + a.currentTime.toFixed(2); a.close(); }
    s.getTracks().forEach((x) => x.stop()); return t.label + ' rate ' + q.sampleRate + ' ch ' + q.channelCount + (c === true ? '' : q.deviceId === c.deviceId.exact ? ' same id' : ' OTHER ID') + level; }, (e) => String(e));
  return await Promise.race([ask, late]) + ' ' + Math.round(performance.now() - t0) + ' ms'; }"""
with sync_playwright() as playwright:
    browser = playwright.chromium.launch(executable_path=exe, headless=True, args=["--use-mock-keychain", "--use-fake-ui-for-media-stream", "--autoplay-policy=no-user-gesture-required", *flags], ignore_default_args=["--mute-audio", "--hide-scrollbars"])
    say("version", browser.version)
    page = browser.new_page(no_viewport=True); page.goto(f"http://127.0.0.1:{server.server_port}/"); page.set_default_timeout(15000)
    say("audio: true ->", page.evaluate(ASK, ["audio", True]))
    say("video: true ->", page.evaluate(ASK, ["video", True]))
    devices = page.evaluate("async () => (await navigator.mediaDevices.enumerateDevices()).map((d) => [d.kind, d.label, d.deviceId])")
    say("devices", json.dumps([[k, l, i[:8]] for k, l, i in devices]))
    for kind, label, device in devices:
        if kind == "videoinput":
            for i in range(2): say(f"camera by id {label!r} ->", page.evaluate(ASK, ["video", {"deviceId": {"exact": device}}]))
        if kind != "audioinput": continue
        say(f"by id {label!r} ({device[:8]}) ->", page.evaluate(ASK, ["audio", {"deviceId": {"exact": device}}]))
        say(f"by id, plain sound {label!r} ->", page.evaluate(ASK, ["audio", {"deviceId": {"exact": device}, "echoCancellation": False, "noiseSuppression": False, "autoGainControl": False}]))
    browser.close()
say("done")
