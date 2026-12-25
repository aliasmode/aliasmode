"""Windows calls for the bench agent: windows, input, clipboard, screenshot, processes, display. Standard library + Pillow."""
import ctypes as C, ctypes.wintypes as W, os, re, struct, subprocess, sys, time

u, k, g, d = C.WinDLL('user32', use_last_error=True), C.WinDLL('kernel32', use_last_error=True), C.WinDLL('gdi32'), C.WinDLL('dwmapi')
ver, ntdll = C.WinDLL('version'), C.WinDLL('ntdll')
P, H = C.c_void_p, W.HWND
u.SetProcessDpiAwarenessContext.argtypes = [P]; u.SetProcessDpiAwarenessContext(P(-4))   # physical pixels at every desktop scale

def sig(f, res, *a): f.restype, f.argtypes = res, list(a)
sig(u.GetForegroundWindow, H); sig(u.SetForegroundWindow, W.BOOL, H); sig(u.BringWindowToTop, W.BOOL, H); sig(u.ShowWindow, W.BOOL, H, C.c_int)
sig(u.IsWindowVisible, W.BOOL, H); sig(u.IsIconic, W.BOOL, H); sig(u.IsZoomed, W.BOOL, H); sig(u.IsWindow, W.BOOL, H); sig(u.GetWindow, H, H, W.UINT)
sig(u.GetWindowTextW, C.c_int, H, W.LPWSTR, C.c_int); sig(u.GetClassNameW, C.c_int, H, W.LPWSTR, C.c_int)
sig(u.GetWindowThreadProcessId, W.DWORD, H, C.POINTER(W.DWORD)); sig(u.GetWindowRect, W.BOOL, H, C.POINTER(W.RECT)); sig(u.GetClientRect, W.BOOL, H, C.POINTER(W.RECT))
sig(u.ClientToScreen, W.BOOL, H, C.POINTER(W.POINT)); sig(u.SetWindowPos, W.BOOL, H, H, C.c_int, C.c_int, C.c_int, C.c_int, W.UINT); sig(u.WindowFromPoint, H, W.POINT); sig(u.GetAncestor, H, H, W.UINT)
sig(u.SendMessageTimeoutW, C.c_ssize_t, H, W.UINT, C.c_size_t, C.c_ssize_t, W.UINT, W.UINT, C.POINTER(C.c_size_t)); sig(u.PostMessageW, W.BOOL, H, W.UINT, C.c_size_t, C.c_ssize_t)
sig(u.OpenClipboard, W.BOOL, H); sig(u.GetClipboardData, P, W.UINT); sig(u.GetDpiForWindow, W.UINT, H); sig(u.AttachThreadInput, W.BOOL, W.DWORD, W.DWORD, W.BOOL)
sig(u.GetClipboardOwner, H); sig(k.GetSystemTimes, W.BOOL, P, P, P); sig(u.GetDC, W.HDC, H); sig(u.ReleaseDC, C.c_int, H, W.HDC)
sig(k.GlobalLock, P, P); sig(k.GlobalUnlock, W.BOOL, P); sig(k.GlobalSize, C.c_size_t, P); sig(k.OpenProcess, W.HANDLE, W.DWORD, W.BOOL, W.DWORD); sig(k.CloseHandle, W.BOOL, W.HANDLE)
sig(k.QueryFullProcessImageNameW, W.BOOL, W.HANDLE, W.DWORD, W.LPWSTR, C.POINTER(W.DWORD)); sig(k.TerminateProcess, W.BOOL, W.HANDLE, W.UINT)
sig(g.CreateCompatibleDC, W.HDC, W.HDC); sig(g.CreateCompatibleBitmap, W.HBITMAP, W.HDC, C.c_int, C.c_int); sig(g.SelectObject, W.HGDIOBJ, W.HDC, W.HGDIOBJ); sig(g.DeleteObject, W.BOOL, W.HGDIOBJ); sig(g.DeleteDC, W.BOOL, W.HDC)
sig(g.BitBlt, W.BOOL, W.HDC, C.c_int, C.c_int, C.c_int, C.c_int, W.HDC, C.c_int, C.c_int, W.DWORD); sig(g.GetDIBits, C.c_int, W.HDC, W.HBITMAP, W.UINT, W.UINT, P, P, W.UINT)
sig(d.DwmGetWindowAttribute, C.c_long, H, W.DWORD, P, W.DWORD)

# ---------- windows ----------
def pid_of(h): p = W.DWORD(); u.GetWindowThreadProcessId(h, C.byref(p)); return p.value
def text_of(h, f=u.GetWindowTextW): b = C.create_unicode_buffer(512); f(h, b, 512); return b.value
def rect(h):
    """Visible frame without the invisible resize border: [x, y, w, h]."""
    r = W.RECT()
    if d.DwmGetWindowAttribute(h, 9, C.byref(r), C.sizeof(r)): u.GetWindowRect(h, C.byref(r))
    return [r.left, r.top, r.right - r.left, r.bottom - r.top]
def client(h):
    r, p = W.RECT(), W.POINT(); u.GetClientRect(h, C.byref(r)); u.ClientToScreen(h, C.byref(p)); return [p.x, p.y, r.right, r.bottom]
def cloaked(h): v = W.DWORD(); d.DwmGetWindowAttribute(h, 14, C.byref(v), 4); return bool(v.value)
def answers(h, ms=1000): r = C.c_size_t(); return bool(u.SendMessageTimeoutW(h, 0, 0, 0, 2, ms, C.byref(r)))
def exe_of(pid):
    x = k.OpenProcess(0x1000, False, pid)
    if not x: return ''
    b, n = C.create_unicode_buffer(1024), W.DWORD(1024); ok = k.QueryFullProcessImageNameW(x, 0, b, C.byref(n)); k.CloseHandle(x); return b.value if ok else ''
def handles():
    out = []; cb = C.WINFUNCTYPE(W.BOOL, H, W.LPARAM)(lambda h, _: out.append(h) or True); u.EnumWindows(cb, 0); return out
def windows(everything=False):
    fg, out = u.GetForegroundWindow(), []
    for h in handles():
        if not u.IsWindowVisible(h) or cloaked(h): continue
        r = rect(h)
        if not everything and (r[2] < 60 or r[3] < 40 or text_of(h, u.GetClassNameW) in ('Shell_TrayWnd', 'Progman', 'WorkerW')): continue
        p = pid_of(h); out.append({'hwnd': h, 'pid': p, 'exe': exe_of(p), 'class': text_of(h, u.GetClassNameW), 'title': text_of(h), 'rect': r, 'minimized': bool(u.IsIconic(h)), 'front': h == fg})
    return out
def focus(h):
    """Bring a window to the front; True when it has the foreground."""
    if not u.IsWindow(h): return False
    for i in range(6):
        if u.IsIconic(h): u.ShowWindow(h, 9)
        f = u.GetForegroundWindow()
        if f and (f == h or u.GetAncestor(f, 3) == h): return True      # 3 = root owner: a dialog of the window counts
        key(0xE8)                                                       # unassigned key: this process now owns the last input, so Windows lets it change the front window
        me, other = k.GetCurrentThreadId(), u.GetWindowThreadProcessId(f, None) if f else 0
        if i > 1 and other: u.AttachThreadInput(me, other, True)
        u.BringWindowToTop(h); u.SetForegroundWindow(h)
        if i > 1 and other: u.AttachThreadInput(me, other, False)
        time.sleep(0.08 + 0.1 * i)
    return u.GetForegroundWindow() == h
def place(h, x, y, w, ht):
    if u.IsZoomed(h) or u.IsIconic(h): u.ShowWindow(h, 9); time.sleep(0.2)
    for _ in range(2):                                                  # second pass: size changes when the window moves between scales
        a, v = W.RECT(), rect(h); u.GetWindowRect(h, C.byref(a))
        l, t, r, b = v[0] - a.left, v[1] - a.top, a.right - v[0] - v[2], a.bottom - v[1] - v[3]
        u.SetWindowPos(h, None, x - l, y - t, w + l + r, ht + t + b, 0x14); time.sleep(0.15)
    return rect(h)
def close(h): u.PostMessageW(h, 0x10, 0, 0)

# ---------- input ----------
class MI(C.Structure): _fields_ = [('dx', W.LONG), ('dy', W.LONG), ('data', W.DWORD), ('flags', W.DWORD), ('time', W.DWORD), ('extra', P)]
class KI(C.Structure): _fields_ = [('vk', W.WORD), ('scan', W.WORD), ('flags', W.DWORD), ('time', W.DWORD), ('extra', P)]
class IU(C.Union): _fields_ = [('mi', MI), ('ki', KI)]
class INPUT(C.Structure): _fields_ = [('type', W.DWORD), ('u', IU)]
sig(u.SendInput, W.UINT, W.UINT, C.POINTER(INPUT), C.c_int); sig(u.MapVirtualKeyW, W.UINT, W.UINT, W.UINT)
VK = dict(ctrl=0x11, shift=0x10, alt=0x12, win=0x5B, enter=0x0D, tab=0x09, space=0x20, esc=0x1B, backspace=0x08, delete=0x2E, insert=0x2D, home=0x24, end=0x23, pageup=0x21, pagedown=0x22, up=0x26, down=0x28, left=0x25, right=0x27, apps=0x5D, **{f'f{i}': 0x6F + i for i in range(1, 13)})
EXT = {0x5B, 0x2E, 0x2D, 0x24, 0x23, 0x21, 0x22, 0x26, 0x28, 0x25, 0x27, 0x5D}
class FocusLost(RuntimeError): pass
GUARD = None          # set by the agent while it holds the input lock: f(front window) -> bool. No key goes out while another window is in front
def guard():
    if GUARD and not GUARD(u.GetForegroundWindow()): raise FocusLost(f'another window came to the front: {text_of(u.GetForegroundWindow() or 0)[:60]!r}')
def send(i):
    if u.SendInput(1, C.byref(i), C.sizeof(INPUT)) != 1: raise RuntimeError('Windows refused the input (locked screen, or a window with higher rights is in front)')
def key(vk, up=None):
    for f in ((0, 2) if up is None else (2 if up else 0,)):
        i = INPUT(type=1); i.u.ki = KI(vk, u.MapVirtualKeyW(vk, 0), f | (1 if vk in EXT else 0), 0, None); send(i); time.sleep(0.012)
def press(combo):
    codes, down = [VK[x] if x in VK else ord(x.upper()) for x in combo.lower().split('+')], []
    try:
        for c in codes: guard(); down.append(c); key(c, False)
    finally:
        for c in reversed(down): key(c, True)
    time.sleep(0.04); guard()
def type_text(s, pause=0.008):
    for ch in s:
        guard()
        if ch in '\n\t': key(0x0D if ch == '\n' else 0x09); continue
        b = ch.encode('utf-16-le')
        for j in range(0, len(b), 2):
            for f in (4, 6): i = INPUT(type=1); i.u.ki = KI(0, struct.unpack_from('<H', b, j)[0], f, 0, None); send(i)
        time.sleep(pause)
    guard()
def click(x, y, button='left', n=1):
    u.SetCursorPos(int(x) - 3, int(y) - 2); time.sleep(0.03); u.SetCursorPos(int(x), int(y)); time.sleep(0.06)
    a, b = {'left': (2, 4), 'right': (8, 16), 'middle': (32, 64)}[button]
    for _ in range(n):
        for f in (a, b): i = INPUT(type=0); i.u.mi = MI(0, 0, 0, f, 0, None); send(i); time.sleep(0.03)
def scroll(notches): i = INPUT(type=0); i.u.mi = MI(0, 0, (-120 * notches) & 0xFFFFFFFF, 0x800, 0, None); send(i)
sig(u.LoadCursorW, P, P, P); sig(u.GetCursor, P); ARROW = u.LoadCursorW(None, P(32512))
def arrow_over(h):
    """True when window h shows the normal arrow at the mouse position (a hand = link, a beam = text). Works also when Windows hides the pointer."""
    me, t = k.GetCurrentThreadId(), u.GetWindowThreadProcessId(h, None); u.AttachThreadInput(me, t, True); c = u.GetCursor(); u.AttachThreadInput(me, t, False); return c == ARROW
def top_at(x, y): return u.GetAncestor(u.WindowFromPoint(W.POINT(int(x), int(y))), 2)

# ---------- clipboard ----------
CF_HTML = u.RegisterClipboardFormatW('HTML Format')
def clip_owner(): h = u.GetClipboardOwner(); return pid_of(h) if h else 0
def clip_open():
    for _ in range(60):
        if u.OpenClipboard(None): return True
        time.sleep(0.03)
    return False
def clip_clear():
    if clip_open(): u.EmptyClipboard(); u.CloseClipboard()
def clip(html=False):
    """Unicode text, or the HTML of the selection."""
    if not clip_open(): return ''
    try:
        x = u.GetClipboardData(CF_HTML if html else 13)
        if not x: return ''
        p = k.GlobalLock(x)
        try: b = C.string_at(p, k.GlobalSize(x))
        finally: k.GlobalUnlock(x)
    finally: u.CloseClipboard()
    if html: return b.split(b'\0')[0].decode('utf-8', 'replace')
    return b.decode('utf-16-le', 'replace').split('\0')[0]
def copy(wait=3.0, html=False):
    """Ctrl+C, then wait until the clipboard really changes."""
    n, t = u.GetClipboardSequenceNumber(), time.time(); press('ctrl+c')
    while time.time() - t < wait:
        if u.GetClipboardSequenceNumber() != n: time.sleep(0.06); s = clip(); return (s, clip(True)) if html else s
        time.sleep(0.02)
    return ('', '') if html else ''

# ---------- screenshot ----------
def screen(): return [u.GetSystemMetrics(i) for i in (76, 77, 78, 79)]
def shot(box=None):
    from PIL import Image
    x, y, w, h = box or screen(); s = screen(); x2, y2 = min(x + w, s[0] + s[2]), min(y + h, s[1] + s[3]); x, y = max(x, s[0]), max(y, s[1]); w, h = x2 - x, y2 - y
    if w < 1 or h < 1: raise RuntimeError('window is outside the screen')
    dc = u.GetDC(None); m = g.CreateCompatibleDC(dc); b = g.CreateCompatibleBitmap(dc, w, h); old = g.SelectObject(m, b)
    try:
        if not g.BitBlt(m, 0, 0, w, h, dc, x, y, 0x40CC0020): raise RuntimeError('screen copy failed (no signed-in desktop?)')
        head = struct.pack('<IiiHHIIiiII', 40, w, -h, 1, 32, 0, 0, 0, 0, 0, 0); buf = C.create_string_buffer(w * h * 4); g.SelectObject(m, old); g.GetDIBits(m, b, 0, h, buf, head, 0)
    finally: g.SelectObject(m, old); g.DeleteObject(b); g.DeleteDC(m); u.ReleaseDC(None, dc)
    return Image.frombuffer('RGB', (w, h), buf, 'raw', 'BGRX', 0, 1), [x, y, w, h]

# ---------- processes ----------
def processes():
    """{pid: {ppid, name, private (bytes, private working set as in Task Manager), created}}"""
    n = 1 << 20
    while True:
        b, need = C.create_string_buffer(n), W.ULONG(); r = ntdll.NtQuerySystemInformation(5, b, n, C.byref(need)) & 0xFFFFFFFF
        if r == 0: break
        if r != 0xC0000004: raise OSError(hex(r))
        n = need.value + (1 << 18)
    out, o = {}, 0; base = C.addressof(b)
    while True:
        nxt, = struct.unpack_from('<I', b, o); priv, = struct.unpack_from('<q', b, o + 8); created, = struct.unpack_from('<q', b, o + 32); ln, _, ptr = struct.unpack_from('<HH4xQ', b, o + 56); pid, ppid = struct.unpack_from('<QQ', b, o + 80)
        out[pid] = {'ppid': ppid, 'name': C.wstring_at(ptr, ln // 2) if ptr else 'Idle', 'private': priv, 'created': created}
        if not nxt: return out
        o += nxt
def tree(root, ps=None):
    ps = ps or processes(); out = [root] if root in ps else []
    for p in out: out += [c for c, i in ps.items() if i['ppid'] == p and c != p and i['created'] >= ps[p]['created'] and c not in out]
    return out
def cpu(seconds=3):
    """Load of the whole computer in percent, over some seconds."""
    def t(): a = [C.c_uint64() for _ in range(3)]; k.GetSystemTimes(*(C.byref(x) for x in a)); return [x.value for x in a]
    a = t(); time.sleep(seconds); b = t(); d = [y - x for x, y in zip(a, b)]; return round(100 * (1 - d[0] / max(1, d[1] + d[2])), 1)
def kill(pid):
    x = k.OpenProcess(1, False, pid); ok = bool(x) and bool(k.TerminateProcess(x, 1))
    if x: k.CloseHandle(x)
    return ok
def modules(pid):
    out = []; psapi = C.WinDLL('psapi'); x = k.OpenProcess(0x410, False, pid)
    if not x: return out
    arr, need = (W.HMODULE * 1024)(), W.DWORD(); sig(psapi.EnumProcessModulesEx, W.BOOL, W.HANDLE, P, W.DWORD, C.POINTER(W.DWORD), W.DWORD); sig(psapi.GetModuleFileNameExW, W.DWORD, W.HANDLE, W.HMODULE, W.LPWSTR, W.DWORD)
    if psapi.EnumProcessModulesEx(x, arr, C.sizeof(arr), C.byref(need), 3):
        for m in arr[:need.value // C.sizeof(W.HMODULE)]:
            b = C.create_unicode_buffer(1024)
            if psapi.GetModuleFileNameExW(x, m, b, 1024): out.append(b.value)
    k.CloseHandle(x); return out
def file_version(path):
    n = ver.GetFileVersionInfoSizeW(path, None)
    if not n: return {}
    b = C.create_string_buffer(n); ver.GetFileVersionInfoW(path, 0, n, b); p, ln = P(), W.UINT(); out = {}
    if ver.VerQueryValueW(b, '\\', C.byref(p), C.byref(ln)) and ln.value:
        ms, ls = struct.unpack_from('<II', C.string_at(p, ln.value), 8); out['file_version'] = f'{ms >> 16}.{ms & 0xFFFF}.{ls >> 16}.{ls & 0xFFFF}'
    lang = '040904b0'
    if ver.VerQueryValueW(b, '\\VarFileInfo\\Translation', C.byref(p), C.byref(ln)) and ln.value >= 4: lang = '%04x%04x' % struct.unpack('<HH', C.string_at(p, 4))
    for name in ('ProductName', 'ProductVersion', 'CompanyName'):
        if ver.VerQueryValueW(b, f'\\StringFileInfo\\{lang}\\{name}', C.byref(p), C.byref(ln)) and ln.value: out[name] = C.wstring_at(p, ln.value).strip('\0 ')
    return out

# ---------- start a program with the rights of the desktop (not elevated) ----------
class SI(C.Structure): _fields_ = [('cb', W.DWORD), ('r', W.LPWSTR), ('desktop', W.LPWSTR), ('title', W.LPWSTR), ('n', W.DWORD * 8), ('show', W.WORD), ('r2', W.WORD), ('r3', P), ('h', W.HANDLE * 3)]
class SIX(C.Structure): _fields_ = [('si', SI), ('attrs', P)]
class PI(C.Structure): _fields_ = [('process', W.HANDLE), ('thread', W.HANDLE), ('pid', W.DWORD), ('tid', W.DWORD)]
def start(cmdline, env=None, cwd=None):
    """Starts a program with the rights of the desktop user (token of explorer.exe), as after a double click. Returns the PID.
    A child made with explorer.exe as parent process is not enough: with UAC on, Chrome cannot start its GPU process there and closes (rented computer, 2026-12-24)."""
    e = {**os.environ, **(env or {})}; block = C.create_unicode_buffer('\0'.join(f'{a}={b}' for a, b in sorted(e.items(), key=lambda x: x[0].upper())) + '\0')
    pi = PI(); si = SI(); si.cb = C.sizeof(SI); line = C.create_unicode_buffer(cmdline)
    shell = pid_of(u.GetShellWindow()) if u.GetShellWindow() else next((p for p, i in processes().items() if i['name'].lower() == 'explorer.exe'), 0)
    if shell:
        a = C.WinDLL('advapi32', use_last_error=True); proc = W.HANDLE(k.OpenProcess(0x1000, False, shell)); t, d = W.HANDLE(), W.HANDLE()
        sig(a.OpenProcessToken, W.BOOL, W.HANDLE, W.DWORD, C.POINTER(W.HANDLE)); sig(a.DuplicateTokenEx, W.BOOL, W.HANDLE, W.DWORD, P, C.c_int, C.c_int, C.POINTER(W.HANDLE))
        sig(a.CreateProcessWithTokenW, W.BOOL, W.HANDLE, W.DWORD, W.LPCWSTR, W.LPWSTR, W.DWORD, P, W.LPCWSTR, P, C.POINTER(PI))
        ok = a.OpenProcessToken(proc, 0x18F, C.byref(t)) and a.DuplicateTokenEx(t, 0x2000000, None, 2, 1, C.byref(d)) and a.CreateProcessWithTokenW(d, 1, None, line, 0x400, C.cast(block, P), cwd, C.byref(si), C.byref(pi))
        err = C.get_last_error()
        for h in (proc, t, d): h and k.CloseHandle(h)
        if not ok: raise C.WinError(err)
    else:
        sig(k.CreateProcessW, W.BOOL, W.LPCWSTR, W.LPWSTR, P, P, W.BOOL, W.DWORD, P, W.LPCWSTR, P, C.POINTER(PI))
        if not k.CreateProcessW(None, line, None, None, False, 0x400, block, cwd, C.byref(si), C.byref(pi)): raise C.WinError(C.get_last_error())
    k.CloseHandle(pi.process); k.CloseHandle(pi.thread); return pi.pid

# ---------- display ----------
DPI = [100, 125, 150, 175, 200, 225, 250, 300, 350, 400, 450, 500]
def _source():
    n, m = W.UINT(), W.UINT(); u.GetDisplayConfigBufferSizes(2, C.byref(n), C.byref(m)); a, b = C.create_string_buffer(72 * n.value), C.create_string_buffer(64 * m.value)
    if u.QueryDisplayConfig(2, C.byref(n), a, C.byref(m), b, None): raise RuntimeError('no active display path')
    return a.raw[:12]
def _dpi():
    b = C.create_string_buffer(struct.pack('<iI', -3, 32) + _source() + bytes(12), 32); r = u.DisplayConfigGetDeviceInfo(b)
    if r: raise RuntimeError(f'cannot read the scale ({r})')
    lo, cur, hi = struct.unpack_from('<iii', b, 20); return lo, cur, hi
def scale(pct=None):
    lo, cur, hi = _dpi(); now = DPI[cur - lo]
    if pct is None: return {'scale': now, 'possible': DPI[:hi - lo + 1]}
    if pct not in DPI[:hi - lo + 1]: raise RuntimeError(f'{pct}% is not possible at this resolution, possible: {DPI[:hi - lo + 1]}')
    r = u.DisplayConfigSetDeviceInfo(C.create_string_buffer(struct.pack('<iI', -4, 24) + _source() + struct.pack('<i', DPI.index(pct) + lo), 24)); time.sleep(2)
    if r: raise RuntimeError(f'cannot set the scale ({r})')
    return scale()
def only_screen(card='NVIDIA'):
    """Several screens (virtual ones of a streaming program, a basic adapter): keep only the screen of the real graphics card, as main screen at 0,0. No such screen or only one: nothing is changed."""
    act = []; i = 0
    while True:
        d = C.create_string_buffer(840); struct.pack_into('<I', d, 0, 840)
        if not u.EnumDisplayDevicesW(None, i, d, 0): break
        i += 1; name = d.raw[4:68].decode('utf-16-le').split('\0')[0]; text = d.raw[68:324].decode('utf-16-le').split('\0')[0]
        if struct.unpack_from('<I', d, 324)[0] & 1: act.append((name, text))
    keep = [n for n, t in act if card in t]
    if len(act) < 2 or not keep: return [t for n, t in act]
    def mode(n): b = C.create_string_buffer(220); struct.pack_into('<H', b, 68, 220); u.EnumDisplaySettingsW(n, -1, b); return b
    b = mode(keep[0]); struct.pack_into('<I', b, 72, 0x20); struct.pack_into('<ii', b, 76, 0, 0); r = [u.ChangeDisplaySettingsExW(keep[0], b, None, 0x10000011, None)]   # main screen, saved, applied below
    for n, t in act:
        if n != keep[0]: b = mode(n); struct.pack_into('<I', b, 72, 0x180020); struct.pack_into('<ii', b, 76, 0, 0); struct.pack_into('<II', b, 172, 0, 0); r.append(u.ChangeDisplaySettingsExW(n, b, None, 0x10000001, None))   # size 0 = switched off
    r.append(u.ChangeDisplaySettingsExW(None, None, None, 0, None)); time.sleep(3)
    if any(r): raise RuntimeError(f'screens: {r}')
    return [t for n, t in act if n == keep[0]]
def resolution(w=None, h=None):
    b = C.create_string_buffer(220); struct.pack_into('<H', b, 68, 220)                 # DEVMODEW
    if w:
        u.EnumDisplaySettingsW(None, -1, b); struct.pack_into('<I', b, 72, 0x180000); struct.pack_into('<II', b, 172, w, h); r = u.ChangeDisplaySettingsW(b, 1); time.sleep(2)
        if r: raise RuntimeError(f'cannot set {w}x{h} ({r})')
    b = C.create_string_buffer(220); struct.pack_into('<H', b, 68, 220); u.EnumDisplaySettingsW(None, -1, b); return list(struct.unpack_from('<II', b, 172))
def cleartype(on=None):
    if on is not None: u.SystemParametersInfoW(0x4B, 1 if on else 0, None, 3); u.SystemParametersInfoW(0x1049, 0, P(1 if on else 0), 3)
    a, b = W.BOOL(), W.BOOL(); u.SystemParametersInfoW(0x4A, 0, C.byref(a), 0); u.SystemParametersInfoW(0x1048, 0, C.byref(b), 0); return {'font_smoothing': bool(a.value), 'cleartype': bool(b.value)}
