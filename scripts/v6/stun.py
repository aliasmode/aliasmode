"""STUN over UDP on IPv4 and IPv6, port 3478. An IPv4 client reads the address of a home router (81.2.69.160), an IPv6 client its own."""
import socket, struct, threading, sys
def serve(fam, addr):
    s = socket.socket(fam, socket.SOCK_DGRAM)
    if fam == socket.AF_INET6: s.setsockopt(socket.IPPROTO_IPV6, socket.IPV6_V6ONLY, 1)
    s.bind((addr, 3478))
    while True:
        d, a = s.recvfrom(2000)
        if len(d) < 20 or d[:2] != b'\0\1': continue
        ip = socket.inet_pton(fam, a[0]) if fam == socket.AF_INET6 else socket.inet_aton('81.2.69.160')
        port = struct.pack('!H', a[1] ^ 0x2112); key = d[4:20]
        body = b'\0' + (b'\2' if len(ip) == 16 else b'\1') + port + bytes(x ^ y for x, y in zip(ip, key))
        s.sendto(b'\1\1' + struct.pack('!H', 4 + len(body)) + key + b'\0\x20' + struct.pack('!H', len(body)) + body, a); print('asked by', 'IPv6' if len(ip) == 16 else 'IPv4', len(d), flush=True)
for f, a in ((socket.AF_INET, '0.0.0.0'), (socket.AF_INET6, '::')): threading.Thread(target=serve, args=(f, a)).start()
