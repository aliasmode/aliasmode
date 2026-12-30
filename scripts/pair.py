"""How the system answers a TCP connection to a port that is unused, only bound, or the local port of a connected socket."""
import platform
import socket
import time


def attempt(family, address, port):
    s = socket.socket(family, socket.SOCK_STREAM)
    s.settimeout(6)
    start = time.perf_counter()
    try:
        s.connect((address, port))
        result = "CONNECTED"
    except OSError as error:
        result = f"{type(error).__name__} {error.errno}"
    s.close()
    return f"{result} {1000 * (time.perf_counter() - start):.1f} ms"


def bound(family, address, port=0):
    s = socket.socket(family, socket.SOCK_STREAM)
    s.bind((address, port))
    return s


print(platform.platform(), platform.machine())
for family, address in ((socket.AF_INET, "127.0.0.1"), (socket.AF_INET6, "::1")):
    for turn in range(3):
        try:
            s = bound(family, address)
        except OSError as error:
            print(address, "cannot be bound:", error)
            break
        port = s.getsockname()[1]
        s.close()
        print(address, "unused          ", attempt(family, address, port))
        s = bound(family, address)
        print(address, "only bound      ", attempt(family, address, s.getsockname()[1]))
        s.close()
        listener = bound(family, address)
        listener.listen(1)
        sink = bound(family, address)
        sink.connect(listener.getsockname()[:2])
        peer, _ = listener.accept()
        listener.close()
        port = sink.getsockname()[1]
        print(address, "connected       ", attempt(family, address, port), "| again", attempt(family, address, port), flush=True)
        try:
            bound(family, address, port).close()
            print(address, "   the port could be bound a second time")
        except OSError as error:
            print(address, "   a second bind:", type(error).__name__, error.errno)
        try:
            any_address = "0.0.0.0" if family == socket.AF_INET else "::"
            bound(family, any_address, port).close()
            print(address, "   the port could be bound on every address")
        except OSError as error:
            print(address, "   a bind on every address:", type(error).__name__, error.errno)
        sink.close()
        peer.close()
