# dec.py <tests folder of the engine> <stock chrome> <ours> <out.json>: encodes a picture with every codec and decodes it with every wish for a decoder; names the error
import sys, json, http.server, threading, subprocess, tempfile, time, shutil
tests, stock, ours, out = sys.argv[1:]; sys.path.insert(0, tests); import harness
PAGE = b"""<!doctype html><title>x</title><body>x<script type=module>
const codecs = ['avc1.42001f', 'vp8', 'vp09.00.10.08', 'av01.0.04M.08', 'hvc1.1.6.L93.B0'], wishes = ['no-preference', 'prefer-hardware', 'prefer-software'], all = {};
const late = (p, ms = 8000) => Promise.race([p, new Promise((r) => setTimeout(r, ms, 'late'))]);
for (const codec of codecs) {
  const row = all[codec] = {};
  for (const wish of wishes) for (const [w, h] of [[640, 480], [1280, 720]]) {
    const config = {codec, width: w, height: h, bitrate: 5e5, framerate: 30, ...(codec.startsWith('avc1') ? {avc: {format: 'annexb'}} : codec.startsWith('hvc1') ? {hevc: {format: 'annexb'}} : {})};
    const made = await late(new Promise((resolve) => {
      const list = [], e = new VideoEncoder({output: (c) => list.push(c), error: (x) => resolve(x.name + ': ' + x.message)});
      try { e.configure(config); } catch (x) { return resolve('configure ' + x.message); }
      for (let i = 0; i < 4; i++) { const f = new VideoFrame(new Uint8Array(w * h * 4).fill(40 * i + 30), {format: 'RGBA', codedWidth: w, codedHeight: h, timestamp: i * 33333}); try { e.encode(f, {keyFrame: i == 0}); } catch (x) { resolve('encode ' + x.message); } f.close(); }
      e.flush().then(() => resolve(list), (x) => resolve('flush ' + x.message));
    }));
    if (typeof made === 'string') { row[wish + ' ' + w] = 'no encoder: ' + made; continue; }
    const c = {codec, codedWidth: w, codedHeight: h, hardwareAcceleration: wish}, yes = (await VideoDecoder.isConfigSupported(c)).supported, sizes = [];
    row[wish + ' ' + w] = [yes, await late(new Promise((resolve) => {
      const d = new VideoDecoder({output: (f) => { sizes.push(`${f.displayWidth}x${f.displayHeight} ${f.format} ${f.codedWidth}`); f.close(); }, error: (x) => resolve(x.name + ': ' + x.message)});
      d.configure(c); for (const m of made) try { d.decode(m); } catch (x) { return resolve('decode ' + x.message); }
      d.flush().then(() => resolve('done'), (x) => setTimeout(resolve, 300, 'flush ' + x.message));
    })), [...new Set(sizes)].join(', '), sizes.length, made.length];
  }
}
await fetch('/done', {method: 'POST', body: JSON.stringify(all)});
</script>"""
seen = []
class H(http.server.BaseHTTPRequestHandler):
    def do_GET(self): self.send_response(200); self.send_header("Content-Type", "text/html"); self.send_header("Content-Length", str(len(PAGE))); self.end_headers(); self.wfile.write(PAGE)
    def do_POST(self): seen.append(json.loads(self.rfile.read(int(self.headers["Content-Length"])))); self.send_response(204); self.end_headers()
    def log_message(self, *_): pass
srv = http.server.ThreadingHTTPServer(("127.0.0.1", 0), H); threading.Thread(target=srv.serve_forever, daemon=True).start()
FEW = ["--no-sandbox", "--password-store=basic"] if sys.platform == "linux" else ["--use-mock-keychain"]
persona = lambda name, *more: harness.switches(harness.Launch(name, "42", "bare", headed=True, args=list(more)))
result = {}
for name, exe, args in (("stock", stock, []), ("macos", ours, persona("macos")), ("windows", ours, persona("windows")), ("linux", ours, persona("linux")), ("host", ours, persona({"darwin": "macos", "win32": "windows"}.get(sys.platform, "linux"), "--fingerprint-gpu-host"))):
    if exe == "-": continue
    d = tempfile.mkdtemp(); n = len(seen); err = open(d + ".log", "w+")
    p = subprocess.Popen([exe, f"--user-data-dir={d}", "--no-first-run", "--no-default-browser-check", "--enable-logging=stderr", "--v=0", "--vmodule=*video_toolbox*=2,*av1*=2,*decoder*=2", *FEW, *args, f"http://127.0.0.1:{srv.server_port}/"], stdout=subprocess.DEVNULL, stderr=err)
    for _ in range(1200):
        if len(seen) > n: break
        time.sleep(.1)
    result[name] = seen[-1] if len(seen) > n else None
    p.terminate()
    try: p.wait(15)
    except subprocess.TimeoutExpired: p.kill()
    err.seek(0); lines = [x.rstrip()[:300] for x in err if any(k in x.lower() for k in ("av1", "toolbox", "decoder", "decod"))]; result[name + " log"] = lines[:40]
    shutil.rmtree(d, ignore_errors=True)
json.dump(result, open(out, "w"), indent=1)
for name, rows in result.items():
    if name.endswith("log"): continue
    print("==", name)
    for codec, row in (rows or {}).items():
        kinds = {}
        for wish, answer in row.items(): kinds.setdefault(json.dumps([str(a)[:150] for a in answer] if isinstance(answer, list) else answer), []).append(wish)
        for answer, w in kinds.items(): print("  ", codec, ", ".join(w), answer)
