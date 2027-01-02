# allguards.py <firefox repo> <program> <out dir> <part> <parts> [test,test…]: the patch tests one after the other, with a time limit; exit codes in out/summary-<part>.txt (Windows and macOS)
import os, signal, subprocess, sys, time
repo, exe, out, part, parts = sys.argv[1:6]; part, parts = int(part), int(parts); only = [x for x in (sys.argv[6] if len(sys.argv) > 6 else "").split(",") if x]
sys.path.insert(0, repo)
from ci.run_patch_guards import GROUPS
WIN = sys.platform == "win32"
os.environ["CAMOUFOX_EXECUTABLE_PATH"] = exe
# The launcher's ad blocker holds the requests of the first pages back while it loads its lists.
nobo = os.path.join(os.path.dirname(os.path.abspath(__file__)), "nobo.py")
names = only or sorted({name for group in GROUPS.values() for name in group})
end, good, seen = time.time() + 68 * 60, 0, 0
def stop(pid):
    if WIN: subprocess.run(["taskkill", "/F", "/T", "/PID", str(pid)], capture_output=True)
    else:
        try: os.killpg(pid, signal.SIGKILL)
        except OSError: pass
def sweep():
    if WIN:
        for image in ("aliasmode.exe", "plugin-container.exe", "PickerHost.exe"): subprocess.run(["taskkill", "/F", "/IM", image], capture_output=True)
    else: subprocess.run(["pkill", "-9", "-f", "AliasMode.app/Contents"], capture_output=True)
with open(f"{out}/summary-{part}.txt", "w", encoding="utf-8") as summary:
    for name in names[part::parts]:
        if time.time() > end: print(name, "no time left", file=summary, flush=True); continue
        start = time.time(); path = f"{out}/{name}.log"; again = 1
        while os.path.exists(path): again += 1; path = f"{out}/{name}-{again}.log"  # A test that is named more than once keeps all its logs.
        with open(path, "wb") as log:
            p = subprocess.Popen([sys.executable, "-u", nobo, f"{repo}/browser/tests/playwright/patches/{name}.py", "--binary", exe], stdout=log, stderr=subprocess.STDOUT, cwd=repo, **({} if WIN else {"start_new_session": True}))
            try: code = p.wait(300)
            except subprocess.TimeoutExpired: stop(p.pid); code = "TIME OUT"
        sweep(); time.sleep(0.5)
        text = open(path, encoding="utf-8", errors="replace").read()
        open(path, "w", encoding="utf-8").write(text if len(text) < 60000 else text[:20000] + "\n…\n" + text[-40000:])
        seen += 1; good += code == 0; print(name, code, f"{time.time() - start:.0f}s", file=summary, flush=True)
print(f"{good} of {seen} pass")
