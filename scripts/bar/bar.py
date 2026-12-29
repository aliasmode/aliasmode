# bar.py <label> <engine exe> <out dir> <wait s>: what the taskbar button of the browser's window offers, and what a click on it starts
import ctypes, json, os, subprocess, sys, time
from ctypes import POINTER, byref, wintypes as w
import comtypes
from comtypes import GUID, HRESULT, IUnknown, STDMETHOD
import uiautomation as ua
from PIL import ImageGrab
label, exe, out, wait = sys.argv[1], os.path.abspath(sys.argv[2]).lower(), sys.argv[3], float(sys.argv[4])
u32, k32 = ctypes.windll.user32, ctypes.windll.kernel32
res = {}


def procs():
    q = "Get-CimInstance Win32_Process | Where-Object { $_.ExecutablePath } | Select-Object ProcessId,ExecutablePath,CommandLine | ConvertTo-Json -Compress"
    t = subprocess.run(["powershell", "-NoProfile", "-Command", "[Console]::OutputEncoding=[Text.Encoding]::UTF8;" + q], capture_output=True).stdout.decode("utf-8", "replace")
    return {p["ProcessId"]: p["CommandLine"] or "" for p in json.loads(t)
            if p["ExecutablePath"].lower() == exe and not any(k in (p["CommandLine"] or "") for k in (" --type=", "-contentproc", "crashhelper"))}


def windows(pids):
    r = []
    @ctypes.WINFUNCTYPE(w.BOOL, w.HWND, w.LPARAM)
    def cb(h, _):
        p = w.DWORD(); u32.GetWindowThreadProcessId(h, byref(p))
        if p.value in pids and u32.IsWindowVisible(h):
            b = ctypes.create_unicode_buffer(300); u32.GetWindowTextW(h, b, 300)
            if b.value: r.append((h, p.value, b.value))
        return True
    u32.EnumWindows(cb, 0); return r


class KEY(ctypes.Structure): _fields_ = [("fmtid", GUID), ("pid", w.DWORD)]
class VAR(ctypes.Structure): _fields_ = [("vt", ctypes.c_ushort), ("a", ctypes.c_ushort * 3), ("p", ctypes.c_void_p), ("q", ctypes.c_void_p)]
class Store(IUnknown):
    _iid_ = GUID("{886D8EEB-8CF2-4446-8D02-CDBA1DBDCF99}")
    _methods_ = [STDMETHOD(HRESULT, "GetCount", [POINTER(w.DWORD)]), STDMETHOD(HRESULT, "GetAt", [w.DWORD, POINTER(KEY)]),
                 STDMETHOD(HRESULT, "GetValue", [POINTER(KEY), POINTER(VAR)]), STDMETHOD(HRESULT, "SetValue", [POINTER(KEY), POINTER(VAR)]), STDMETHOD(HRESULT, "Commit", [])]
AUM = lambda i: byref(KEY(GUID("{9F4C2855-9F79-4B39-A8D0-E1D42DE1D5F3}"), i))


def props(h):
    s = POINTER(Store)(); r = {}
    ctypes.windll.shell32.SHGetPropertyStoreForWindow(w.HWND(h), byref(Store._iid_), byref(s))
    for n, i in (("RelaunchCommand", 2), ("ID", 5), ("PreventPinning", 9)):
        v = VAR(); s.GetValue(byref(KEY(GUID("{9F4C2855-9F79-4B39-A8D0-E1D42DE1D5F3}"), i)), byref(v))
        r[n] = ctypes.wstring_at(v.p) if v.vt == 31 and v.p else (bool((v.p or 0) & 0xFFFF) if v.vt == 11 else None)
    return r


def prevent(h):  # what the repaired engine would do for its window
    s = POINTER(Store)(); ctypes.windll.shell32.SHGetPropertyStoreForWindow(w.HWND(h), byref(Store._iid_), byref(s))
    old = props(h)["ID"]; u32.ShowWindow(w.HWND(h), 0); time.sleep(1.5); s.SetValue(AUM(5), byref(VAR())); s.Commit()
    v = VAR(); v.vt = 11; v.p = 0xFFFF; s.SetValue(AUM(9), byref(v))
    b = ctypes.create_unicode_buffer(old); v = VAR(); v.vt = 31; v.p = ctypes.addressof(b); s.SetValue(AUM(5), byref(v)); s.Commit(); u32.ShowWindow(w.HWND(h), 5); u32.SetForegroundWindow(w.HWND(h))


def restart(pid):
    h = k32.OpenProcess(0x0410, False, pid); n = w.DWORD(4096); f = w.DWORD(); b = ctypes.create_unicode_buffer(4096)
    k32.GetApplicationRestartSettings.argtypes = [w.HANDLE, ctypes.c_wchar_p, POINTER(w.DWORD), POINTER(w.DWORD)]
    hr = k32.GetApplicationRestartSettings(h, b, byref(n), byref(f)); k32.CloseHandle(h)
    return b.value[:200] if hr == 0 else hex(hr & 0xFFFFFFFF)


def shot(n): ImageGrab.grab().save(f"{out}/{label}-{n}.png")


def buttons():
    r = []
    bar = ua.PaneControl(searchDepth=1, ClassName="Shell_TrayWnd")
    for c, d in ua.WalkControl(bar, maxDepth=14):
        if c.ControlTypeName == "ButtonControl" and c.Name:
            b = c.BoundingRectangle; r.append((c.Name, (b.left + b.right) // 2, (b.top + b.bottom) // 2))
    return r


def started(before, secs=12):
    end = time.time() + secs; new = {}
    while time.time() < end:
        for p, c in procs().items():
            if p not in before: new[p] = c
        time.sleep(0.5)
    r = [{"cmd": c[len(sys.argv[2]):][:260], "alive": p in procs(), "windows": [t for _, q, t in windows({p})]} for p, c in new.items()]
    return new, r


def clean(new):
    for p in new: subprocess.run(["taskkill", "/F", "/T", "/PID", str(p)], capture_output=True)
    time.sleep(2)


def menu():
    r = []
    for c in ua.GetRootControl().GetChildren():
        if c.ClassName in ("Progman", "Shell_TrayWnd", "WorkerW", "Chrome_WidgetWin_1", "MozillaWindowClass", "ConsoleWindowClass", "CASCADIA_HOSTING_WINDOW_CLASS"): continue
        for d, _ in ua.WalkControl(c, maxDepth=12):
            if d.ControlTypeName in ("ListItemControl", "MenuItemControl", "ButtonControl") and d.Name:
                b = d.BoundingRectangle
                if b.right > b.left: r.append((c.ClassName, d.Name, (b.left + b.right) // 2, (b.top + b.bottom) // 2))
    return r


end = time.time() + 60
while time.time() < end and not windows(set(procs())): time.sleep(1)
time.sleep(wait)
own = procs(); mine = windows(set(own)); res["windows"] = [(t, props(h)) for h, _, t in mine]; res["restart"] = {p: restart(p) for p in own}
for turn in (os.environ.get("TURNS") or "as it is,prevented").split(","):
    if turn == "prevented":
        mine = windows(set(own))
        for h, _, _ in mine: prevent(h)
        time.sleep(4); print(turn, json.dumps([(t, props(h)) for h, _, t in mine]), flush=True)
    r = res[turn] = {}; k = turn[:2]
    base = buttons(); r["buttons"] = [b[0] for b in base]; shot(k + "-bar")
    hit = [b for b in base if b[0].startswith({"ours": "Chromium", "ff": "AliasMode"}[label] + " - ") or "7 · Shop" in b[0] or "fflook-windows" in b[0]]
    print(turn, label, json.dumps(res)[:700] if turn == "as it is" else "", "hit", hit[:2], flush=True)
    if not hit: print("no button:", json.dumps(r["buttons"])); continue
    x, y = hit[0][1:]
    u32.SetCursorPos(x - 60, y - 200); time.sleep(0.5); u32.SetCursorPos(x, y); time.sleep(1.5); u32.mouse_event(0x20, 0, 0, 0, 0); time.sleep(0.1); u32.mouse_event(0x40, 0, 0, 0, 0); new, r["middle"] = started(own); shot(k + "-middle"); clean(new)
    print("middle", json.dumps(r["middle"]), flush=True)
    ua.RightClick(x, y); time.sleep(3); m = menu(); r["menu"] = [(a, b) for a, b, _, _ in m]; shot(k + "-menu"); ua.SendKeys("{Esc}"); time.sleep(1)
    print("menu", json.dumps(r["menu"]), flush=True)
    for name in list(dict.fromkeys(b for _, b, _, _ in m if not any(q in b.lower() for q in ("close", "pin ", "end task"))))[:7]:
        ua.RightClick(x, y); time.sleep(3); at = [(a, b) for _, n, a, b in menu() if n == name]
        if not at: ua.SendKeys("{Esc}"); continue
        before = procs(); n0 = len(windows(set(before))); ua.Click(*at[0]); new, q = started(before, 8)
        r.setdefault("items", {})[name] = {"new": q, "windows of the profile": [n0, len(windows(set(before)))]}
        shot(k + "-item-" + "".join(ch for ch in name if ch.isalnum())[:20]); clean(new); print("item", name, json.dumps(r["items"][name]), flush=True)
json.dump(res, open(f"{out}/{label}.json", "w"), indent=1)
