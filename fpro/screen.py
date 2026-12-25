# screen.py <seconds>: gives this throwaway Windows computer a touch screen for so long
import ctypes, sys, time
from ctypes import wintypes
u = ctypes.WinDLL("user32", use_last_error=True); u.CreateSyntheticPointerDevice.argtypes = [wintypes.DWORD, wintypes.ULONG, wintypes.DWORD]; u.CreateSyntheticPointerDevice.restype = wintypes.HANDLE
h = u.CreateSyntheticPointerDevice(2, 10, 1); print("touch screen", bool(h), "touches", u.GetSystemMetrics(95), flush=True); time.sleep(float(sys.argv[1]))
