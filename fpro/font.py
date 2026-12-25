# font.py <new family name>: installs a renamed copy of Consolas for this user of a throwaway runner
import ctypes, os, sys, winreg
from fontTools.ttLib import TTFont
name = sys.argv[1]; f = TTFont(r"C:\Windows\Fonts\consola.ttf")
for r in list(f["name"].names):
    if r.nameID in (1, 16): r.string = name
    elif r.nameID in (4, 3): r.string = name + (" unique" if r.nameID == 3 else "")
    elif r.nameID == 6: r.string = name.replace(" ", "")
folder = os.path.join(os.environ["LOCALAPPDATA"], "Microsoft", "Windows", "Fonts"); os.makedirs(folder, exist_ok=True)
path = os.path.join(folder, name.replace(" ", "") + ".ttf"); f.save(path)
k = winreg.CreateKey(winreg.HKEY_CURRENT_USER, r"Software\Microsoft\Windows NT\CurrentVersion\Fonts"); winreg.SetValueEx(k, name + " (TrueType)", 0, winreg.REG_SZ, path)
print(name, "added", ctypes.windll.gdi32.AddFontResourceW(path)); ctypes.windll.user32.SendMessageTimeoutW(0xFFFF, 0x001D, 0, 0, 2, 2000, None)
