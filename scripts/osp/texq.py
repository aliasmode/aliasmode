# texq.py <chrome> <name> [flags...]: what WebGL draws with a texture in this browser, and the graphics features it uses
import http.server, json, os, sys, tempfile, threading
exe, name, *flags = sys.argv[1:]
from playwright.sync_api import sync_playwright

class Handler(http.server.BaseHTTPRequestHandler):
    def do_GET(self):
        body = b"<!doctype html><title>x</title><body>"
        self.send_response(200); self.send_header("Content-Type", "text/html"); self.send_header("Content-Length", str(len(body))); self.end_headers(); self.wfile.write(body)
    def log_message(self, *_): pass

server = http.server.ThreadingHTTPServer(("127.0.0.1", 0), Handler); threading.Thread(target=server.serve_forever, daemon=True).start()
TEX = r"""(kind) => {
  const c = document.createElement('canvas'); c.width = c.height = 4; const g = c.getContext(kind, {preserveDrawingBuffer: true, antialias: false}), out = {}; if (!g) return null;
  const two = kind === 'webgl2', px = () => { const p = new Uint8Array(64); g.readPixels(0, 0, 4, 4, g.RGBA, g.UNSIGNED_BYTE, p); return [...p.subarray(0, 8)].join() + ' e' + g.getError(); };
  const prog = (v, f) => { const p = g.createProgram(), logs = []; for (const [t, s] of [[g.VERTEX_SHADER, v], [g.FRAGMENT_SHADER, f]]) { const o = g.createShader(t); g.shaderSource(o, (two ? '#version 300 es\n' : '') + s); g.compileShader(o); logs.push(g.getShaderInfoLog(o)); g.attachShader(p, o); } g.bindAttribLocation(p, 0, 'p'); g.linkProgram(p); logs.push(g.getProgramInfoLog(p), g.getProgramParameter(p, g.LINK_STATUS)); g.useProgram(p); return logs.join('|'); };
  g.bindBuffer(g.ARRAY_BUFFER, g.createBuffer()); g.bufferData(g.ARRAY_BUFFER, new Float32Array([-1, -1, 1, -1, -1, 1, 1, 1]), g.STATIC_DRAW); g.enableVertexAttribArray(0); g.vertexAttribPointer(0, 2, g.FLOAT, false, 0, 0);
  const V = two ? 'in vec2 p; out vec2 u; void main() { u = p * .5 + .5; gl_Position = vec4(p, 0., 1.); }' : 'attribute vec2 p; varying vec2 u; void main() { u = p * .5 + .5; gl_Position = vec4(p, 0., 1.); }';
  const F = (x) => two ? 'precision highp float; in vec2 u; uniform sampler2D s; out vec4 c; void main() { c = ' + x + '; }' : 'precision highp float; varying vec2 u; uniform sampler2D s; void main() { gl_FragColor = ' + x.replace('texture(', 'texture2D(') + '; }';
  const pic = new Uint8Array(64).map((_, i) => i % 4 === 3 ? 255 : 10 + i), clear = () => { g.clearColor(.5, .25, 1, 1); g.clear(g.COLOR_BUFFER_BIT); }, draw = () => { clear(); g.drawArrays(g.TRIANGLE_STRIP, 0, 4); return px(); };
  const params = () => { for (const k of [g.TEXTURE_MIN_FILTER, g.TEXTURE_MAG_FILTER]) g.texParameteri(g.TEXTURE_2D, k, g.NEAREST); for (const k of [g.TEXTURE_WRAP_S, g.TEXTURE_WRAP_T]) g.texParameteri(g.TEXTURE_2D, k, g.CLAMP_TO_EDGE); };
  const fresh = (upload) => { const t = g.createTexture(); g.bindTexture(g.TEXTURE_2D, t); params(); upload(); return t; };
  const attached = (t) => { const f = g.createFramebuffer(); g.bindFramebuffer(g.FRAMEBUFFER, f); g.framebufferTexture2D(g.FRAMEBUFFER, g.COLOR_ATTACHMENT0, g.TEXTURE_2D, t, 0); const s = g.checkFramebufferStatus(g.FRAMEBUFFER), r = px(); g.bindFramebuffer(g.FRAMEBUFFER, null); return s + ' ' + r; };
  out.want = [...pic.subarray(0, 8)].join();
  out.flatLink = prog(V, F('vec4(u, .5, 1.)')); out.flat = draw();
  out.link = prog(V, F('texture(s, u)'));
  let t = fresh(() => g.texImage2D(g.TEXTURE_2D, 0, g.RGBA, 4, 4, 0, g.RGBA, g.UNSIGNED_BYTE, pic)); out.drawn = draw(); out.attached = attached(t); out.drawnAgain = draw();
  t = fresh(() => g.texImage2D(g.TEXTURE_2D, 0, g.RGBA, 4, 4, 0, g.RGBA, g.UNSIGNED_BYTE, pic)); out.attachedFirst = attached(t); out.drawnAfter = draw();
  t = fresh(() => { g.texImage2D(g.TEXTURE_2D, 0, g.RGBA, 4, 4, 0, g.RGBA, g.UNSIGNED_BYTE, null); g.texSubImage2D(g.TEXTURE_2D, 0, 0, 0, 4, 4, g.RGBA, g.UNSIGNED_BYTE, pic); }); out.sub = draw(); out.subAttached = attached(t);
  const two2 = document.createElement('canvas'); two2.width = two2.height = 4; const x = two2.getContext('2d'); x.fillStyle = 'rgb(10,20,30)'; x.fillRect(0, 0, 4, 4);
  t = fresh(() => g.texImage2D(g.TEXTURE_2D, 0, g.RGBA, g.RGBA, g.UNSIGNED_BYTE, two2)); out.canvas = draw(); out.canvasAttached = attached(t);
  t = fresh(() => g.texImage2D(g.TEXTURE_2D, 0, g.RGBA, g.RGBA, g.UNSIGNED_BYTE, x.getImageData(0, 0, 4, 4))); out.imageData = draw(); out.imageDataAttached = attached(t);
  t = fresh(() => { clear(); g.copyTexImage2D(g.TEXTURE_2D, 0, g.RGBA, 0, 0, 4, 4, 0); }); out.copied = draw(); out.copiedAttached = attached(t);
  const f = g.createFramebuffer(); t = fresh(() => g.texImage2D(g.TEXTURE_2D, 0, g.RGBA, 4, 4, 0, g.RGBA, g.UNSIGNED_BYTE, null)); g.bindFramebuffer(g.FRAMEBUFFER, f); g.framebufferTexture2D(g.FRAMEBUFFER, g.COLOR_ATTACHMENT0, g.TEXTURE_2D, t, 0); clear(); g.bindFramebuffer(g.FRAMEBUFFER, null); out.rendered = draw(); out.renderedAttached = attached(t);
  if (two) { out.fetchLink = prog(V, F('texelFetch(s, ivec2(u * 4.), 0)')); t = fresh(() => g.texImage2D(g.TEXTURE_2D, 0, g.RGBA8, 4, 4, 0, g.RGBA, g.UNSIGNED_BYTE, pic)); out.fetch = draw(); out.sizeLink = prog(V, F('vec4(vec2(textureSize(s, 0)) / 8., texture(s, vec2(.1)).a, 1.)')); out.size = draw(); }
  const dbg = g.getExtension('WEBGL_debug_shaders'), i = g.getExtension('WEBGL_debug_renderer_info'); out.renderer = g.getParameter(i.UNMASKED_RENDERER_WEBGL);
  const sh = g.createShader(g.FRAGMENT_SHADER); g.shaderSource(sh, (two ? '#version 300 es\n' : '') + F('texture(s, u)')); g.compileShader(sh); out.text = dbg && dbg.getTranslatedShaderSource(sh);
  return out; }"""
log = tempfile.NamedTemporaryFile(delete=False); saved = os.dup(2); os.environ.get("NOLOG") or os.dup2(log.fileno(), 2)
with sync_playwright() as playwright:
    browser = playwright.chromium.launch(executable_path=exe, headless=True, args=["--use-mock-keychain", "--ignore-gpu-blocklist", "--enable-logging=stderr", *flags])
    page = browser.new_page(); page.goto(f"http://127.0.0.1:{server.server_port}/")
    out = {"flags": flags}
    for kind in ("webgl2", "webgl"):
        try: out[kind] = page.evaluate(TEX, kind)
        except Exception as error: out[kind] = str(error)[:300]
    if os.environ.get("GPU"):
        try:
            page.goto("chrome://gpu"); page.wait_for_timeout(4000)
            out["gpu"] = page.evaluate("() => { const w = (n) => (n.shadowRoot ? w(n.shadowRoot) : '') + [...n.childNodes].map((c) => c.nodeType === 3 ? c.data : c.nodeType === 1 && !/^(STYLE|SCRIPT)$/.test(c.tagName) ? w(c) + '\\n' : '').join(''); return w(document.body); }")
        except Exception as error: out["gpu"] = str(error)[:300]
    browser.close()
os.dup2(saved, 2); out["log"] = [l[:300] for l in open(log.name, errors="replace").read().splitlines() if any(w in l.lower() for w in ("metal", "angle", "gpu", "gl_", "shader", "texture"))][:40]
print("RESULT", name, json.dumps(out))
