r"""
The line breaks a page reads as native follow its identity's OS: CRLF for
Windows, LF for macOS and Linux, in the page and in its workers.

Firefox writes its own build's line break (NS_LINEBREAK) wherever a page asks
for the native one: Blob and File with endings "native", Selection.toString(),
the line break XMLSerializer puts between a document's top-level nodes, and
the text/plain of a dragged selection. A Windows identity on Linux built
new Blob(["a\nb"], {endings: "native"}) of size 3 where Windows Firefox gives
4, and a checker read the device as fake.

The launch identity is Windows, read by a page of the launch's own context
and of a Windows context; macOS and Linux contexts of the same browser must
answer LF, so each answer comes from its own context, not the launch.

    python browser/tests/playwright/patches/native-line-endings.py
"""

import os
import sys
import time
from pathlib import Path

sys.path.insert(0, os.environ["GUARDS"])
T0 = time.time()
def step(name):
    print(f"    {time.time() - T0:.2f} {name}", flush=True)

from helpers import launch_kwargs  # noqa: E402

PAGE = """<body style="margin:0">
<p id="src" style="position:absolute;left:20px;top:20px;margin:0;font:20px/30px monospace">aaaa<br>bbbb</p>
<div id="dst" style="position:absolute;left:300px;top:300px;width:100px;height:100px"></div>
</body>"""

# "crlf", "lf", "mixed" or "none": the kind of line break a string carries.
KIND = """s => s.includes('\\r\\n')
  ? (s.replace(/\\r\\n/g, '').match(/[\\r\\n]/) ? 'mixed' : 'crlf')
  : (s.match(/[\\r\\n]/) ? (s.includes('\\r') ? 'mixed' : 'lf') : 'none')"""

BLOBS = """async () => {
  const sizes = () => [new Blob(['a\\nb'], {endings: 'native'}).size,
                       new File(['a\\nb'], 'f', {endings: 'native'}).size];
  const w = new Worker(URL.createObjectURL(new Blob(['postMessage((' + sizes.toString() + ')())'])));
  const worker = await new Promise(r => { w.onmessage = e => r(e.data); });
  return {window: sizes(), worker};
}"""

TEXT = f"""() => {{
  const kind = {KIND};
  const sel = getSelection();
  sel.selectAllChildren(document.getElementById('src'));
  const xml = new XMLSerializer().serializeToString(
      new DOMParser().parseFromString('<!DOCTYPE r><r/>', 'text/xml'));
  window.__drag = {{}};
  const record = name => e => {{ window.__drag[name] = kind(e.dataTransfer.getData('text/plain')); }};
  addEventListener('dragstart', record('dragstart'));
  const dst = document.getElementById('dst');
  dst.addEventListener('dragover', e => e.preventDefault());
  dst.addEventListener('drop', e => {{ e.preventDefault(); record('drop')(e); }});
  return {{selection: kind(sel.toString()), xml: kind(xml)}};
}}"""


def read(page):
    step("content")
    page.set_content(PAGE)
    step("text")
    seen = page.evaluate(TEXT)
    step("blobs")
    seen.update(page.evaluate(BLOBS))
    step("move")
    # Drag the selected first line onto #dst.
    page.mouse.move(30, 35)
    step("down")
    page.mouse.down()
    step("move 200")
    page.mouse.move(200, 200)
    step("move 350")
    page.mouse.move(350, 350)
    step("up")
    page.mouse.up()
    step("read")
    seen["drag"] = page.evaluate("window.__drag")
    return seen


def main() -> int:
    from camoufox.sync_api import Camoufox, NewContext

    failures = []
    with Camoufox(**launch_kwargs(os="windows", humanize=False, canvas_noise=True,
                                  i_know_what_im_doing=True)) as browser:
        for name in os.environ["SYSTEMS"].split(","):
            step("context " + name)
            context = browser.new_context() if name == "launch" else NewContext(browser, os=name)
            step("page")
            page = context.new_page()
            seen = read(page)
            step("close")
            context.close()
            print(f"  {name:8s} {seen}")

            size, kind = (4, "crlf") if name in ("launch", "windows") else (3, "lf")
            for where in ("window", "worker"):
                if seen[where] != [size, size]:
                    failures.append(f"{name} {where}: Blob and File sizes {seen[where]}, expected {size}")
            for what in ("selection", "xml"):
                if seen[what] != kind:
                    failures.append(f"{name} {what}: {seen[what]} line breaks, expected {kind}")
            for event in ("dragstart", "drop"):
                if seen["drag"].get(event) != kind:
                    failures.append(f"{name} {event} text/plain: {seen['drag'].get(event)}, expected {kind}")

    for failure in failures:
        print(f"FAIL: {failure}")
    if failures:
        return 1
    print("PASS: native line breaks follow each context's OS, in the page, its workers and its drags.")
    return 0


if __name__ == "__main__":
    sys.exit(main())
