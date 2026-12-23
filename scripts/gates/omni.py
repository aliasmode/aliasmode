"""omni.py <omni.ja> <module file>: puts another version of one module into a Firefox omni.ja (test builds only)."""
import os, struct, sys, zipfile, zlib
jar, module = sys.argv[1:]
data = open(jar, "rb").read()
end = data.rindex(b"PK\x05\x06")
count, _, start = struct.unpack("<HII", data[end + 10:end + 20])
name, put = os.path.basename(module), 0
with zipfile.ZipFile(jar + ".new", "w", zipfile.ZIP_STORED) as out:
    at = start
    for _ in range(count):
        assert data[at:at + 4] == b"PK\x01\x02"
        method, = struct.unpack("<H", data[at + 10:at + 12])
        packed, size, nlen, xlen, clen = struct.unpack("<IIHHH", data[at + 20:at + 34])
        local, = struct.unpack("<I", data[at + 42:at + 46])
        path = data[at + 46:at + 46 + nlen].decode()
        at += 46 + nlen + xlen + clen
        lname, lextra = struct.unpack("<HH", data[local + 26:local + 30])
        begin = local + 30 + lname + lextra
        body = data[begin:begin + packed]
        body = zlib.decompress(body, -15) if method == 8 else body
        assert len(body) == size, path
        if path.endswith("/" + name):
            body = open(module, "rb").read(); put += 1
        out.writestr(zipfile.ZipInfo(path, (2010, 1, 1, 0, 0, 0)), body)
assert put == 1, f"{name}: found {put} times"
os.replace(jar + ".new", jar)
print(f"{count} files, {name} replaced")
