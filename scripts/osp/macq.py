# macq.py <tests folder of the engine> <chrome> <name> <what,...> [flags...]: what a page of this browser reads on this computer
import http.server, json, sys, threading
tests, exe, name, what, *flags = sys.argv[1:]
sys.path.insert(0, tests)
from playwright.sync_api import sync_playwright

class Handler(http.server.BaseHTTPRequestHandler):
    def do_GET(self):
        body = b"<!doctype html><title>x</title><body>"
        self.send_response(200); self.send_header("Content-Type", "text/html"); self.send_header("Content-Length", str(len(body))); self.end_headers(); self.wfile.write(body)
    def log_message(self, *_): pass

server = http.server.ThreadingHTTPServer(("127.0.0.1", 0), Handler); threading.Thread(target=server.serve_forever, daemon=True).start()
MEDIA = """async () => {
  const out = {}, list = async () => (await navigator.mediaDevices.enumerateDevices()).map((d) => d.kind + ':' + d.label);
  out.before = await list();
  for (const [k, c] of [['audio', {audio: true}], ['video', {video: true}]])
    try { const s = await navigator.mediaDevices.getUserMedia(c); out[k] = s.getTracks().map((t) => t.label); s.getTracks().forEach((t) => t.stop()); } catch (e) { out[k] = String(e); }
  out.after = await list(); out.each = {};
  for (const d of await navigator.mediaDevices.enumerateDevices()) {
    if (d.kind === 'audiooutput') continue; const k = d.kind === 'audioinput' ? 'audio' : 'video', n = k + ' ' + d.label + (d.deviceId === 'default' ? ' (default)' : '');
    for (let i = 0; i < 2; i++) { const t0 = performance.now(); let r; try { const s = await navigator.mediaDevices.getUserMedia({[k]: {deviceId: {exact: d.deviceId}, ...(i && k === 'audio' ? {echoCancellation: false, noiseSuppression: false, autoGainControl: false} : {})}}); r = s.getTracks().map((t) => t.label + (t.getSettings().deviceId === d.deviceId ? ' same id' : ' OTHER ID')).join(); s.getTracks().forEach((t) => t.stop()); } catch (e) { r = String(e); } out.each[n + ' #' + i] = r + ' ' + Math.round(performance.now() - t0) + ' ms'; } }
  return out; }"""
with sync_playwright() as playwright:
    browser = playwright.chromium.launch(executable_path=exe, headless="headed" not in what, args=["--use-mock-keychain", "--use-fake-ui-for-media-stream", "--ignore-gpu-blocklist", *flags], ignore_default_args=["--mute-audio", "--hide-scrollbars"])
    page = browser.new_page(no_viewport=True); page.goto(f"http://127.0.0.1:{server.server_port}/")
    out = {"ua": page.evaluate("navigator.userAgent"), "dpr": page.evaluate("devicePixelRatio")}
    if "webgl" in what:
        from test_webgl_geometry import DRAW
        seen = page.evaluate(DRAW); out["exact"] = seen and seen["exact"]
        out["renderer"] = page.evaluate("(() => { const g = document.createElement('canvas').getContext('webgl2'); return g && g.getParameter(g.getExtension('WEBGL_debug_renderer_info').UNMASKED_RENDERER_WEBGL) })()")
        out["copies"] = page.evaluate("""() => { const c = document.createElement('canvas'); c.width = c.height = 4; const g = c.getContext('webgl2', {preserveDrawingBuffer: true}), read = () => { const p = new Uint8Array(64); g.readPixels(0, 0, 4, 4, g.RGBA, g.UNSIGNED_BYTE, p); return [...p.subarray(0, 8)] + ' e' + g.getError(); };
          const s = (t, x) => { const o = g.createShader(t); g.shaderSource(o, '#version 300 es\\n' + x); g.compileShader(o); return o; }, out = {}; const p = g.createProgram(); g.attachShader(p, s(g.VERTEX_SHADER, 'in vec2 p; out vec2 u; void main() { u = p * .5 + .5; gl_Position = vec4(p, 0., 1.); }')); g.attachShader(p, s(g.FRAGMENT_SHADER, 'precision highp float; in vec2 u; uniform sampler2D s; out vec4 c; void main() { c = texture(s, u); }')); g.linkProgram(p); g.useProgram(p);
          g.bindBuffer(g.ARRAY_BUFFER, g.createBuffer()); g.bufferData(g.ARRAY_BUFFER, new Float32Array([-1, -1, 1, -1, -1, 1, 1, 1]), g.STATIC_DRAW); g.enableVertexAttribArray(0); g.vertexAttribPointer(0, 2, g.FLOAT, false, 0, 0);
          const pic = new Uint8Array(64).map((_, i) => i % 4 === 3 ? 255 : 10 + i); g.bindTexture(g.TEXTURE_2D, g.createTexture()); g.texImage2D(g.TEXTURE_2D, 0, g.RGBA, 4, 4, 0, g.RGBA, g.UNSIGNED_BYTE, pic); for (const k of [g.TEXTURE_MIN_FILTER, g.TEXTURE_MAG_FILTER]) g.texParameteri(g.TEXTURE_2D, k, g.NEAREST); for (const k of [g.TEXTURE_WRAP_S, g.TEXTURE_WRAP_T]) g.texParameteri(g.TEXTURE_2D, k, g.CLAMP_TO_EDGE);
          g.drawArrays(g.TRIANGLE_STRIP, 0, 4); out.ramp = read(); out.want = [...pic.subarray(0, 8)] + '';
          g.texImage2D(g.TEXTURE_2D, 0, g.RGBA8, 4, 4, 0, g.RGBA, g.UNSIGNED_BYTE, pic); g.drawArrays(g.TRIANGLE_STRIP, 0, 4); out.sized = read();
          g.texStorage2D && (g.bindTexture(g.TEXTURE_2D, g.createTexture()), g.texStorage2D(g.TEXTURE_2D, 1, g.RGBA8, 4, 4), g.texSubImage2D(g.TEXTURE_2D, 0, 0, 0, 4, 4, g.RGBA, g.UNSIGNED_BYTE, pic), g.texParameteri(g.TEXTURE_2D, g.TEXTURE_MIN_FILTER, g.NEAREST), g.texParameteri(g.TEXTURE_2D, g.TEXTURE_MAG_FILTER, g.NEAREST), g.drawArrays(g.TRIANGLE_STRIP, 0, 4), out.storage = read());
          return out; }""")
    if "media" in what:
        out["media"] = page.evaluate(MEDIA)
    if "popups" in what:
        out["popups"] = {}
        for i in range(12):
            with page.expect_popup() as opening:
                page.evaluate(f"() => void open('/p{i}', '', 'popup,width={500 + i},height={350 + i},left=120,top=60')")
            view = opening.value; view.wait_for_load_state(); view.wait_for_timeout(250)
            out["popups"][f"{500 + i}x{350 + i}"] = view.evaluate("[screenX, screenY, outerWidth, outerHeight, innerWidth, innerHeight].join(' ')"); view.close()
    browser.close()
print("RESULT", name, json.dumps(out))
