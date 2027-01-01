# deskkeys.py <fifo>: keeps a remote-control session of mutter open and presses Super+Shift+Right or +Left for each line "right" or "left"
import sys, time
from gi.repository import Gio, GLib
bus = Gio.bus_get_sync(Gio.BusType.SESSION)
def call(path, interface, method, args=None):
    return bus.call_sync("org.gnome.Mutter.RemoteDesktop", path, interface, method, args, None, Gio.DBusCallFlags.NONE, 5000, None)
session = call("/org/gnome/Mutter/RemoteDesktop", "org.gnome.Mutter.RemoteDesktop", "CreateSession").unpack()[0]
S = "org.gnome.Mutter.RemoteDesktop.Session"
call(session, S, "Start")
print("session", session, flush=True)
def key(code, down):
    call(session, S, "NotifyKeyboardKeycode", GLib.Variant("(ub)", (code, down)))
    time.sleep(0.05)
ARROW = {"right": 106, "left": 105}
while True:
    with open(sys.argv[1]) as fifo:
        word = fifo.readline().strip()
    if word == "quit":
        break
    if word in ARROW:
        codes = (125, 42, ARROW[word])  # Super, Shift, arrow (evdev)
        for code in codes:
            key(code, True)
        for code in reversed(codes):
            key(code, False)
        print("pressed", word, flush=True)
