"""Embed compressed, architecture-bound native binaries. Old positional invocation remains supported."""
import argparse
import base64
import hashlib
import json
import pathlib
import re
import struct
import zlib

MACHINES = {"x64": (0x8664, 0x20b), "x86": (0x14c, 0x10b), "arm64": (0xaa64, 0x20b)}
LIMIT = 8 * 1024 * 1024

def pack(arch, path):
    data = path.read_bytes()
    if not 64 <= len(data) < LIMIT or data[:2] != b"MZ":
        raise ValueError("Invalid native stub")
    for marker in ("SELF_TEST_PASS", "--self-test", "local POC", "Unicode URI must preserve UTF-16", "Example.Lib_2.0.0.0_x64__abc"):
        if marker.encode("ascii") in data or marker.encode("utf-16le") in data:
            raise ValueError("Diagnostic build cannot be embedded: " + arch)
    pe, = struct.unpack_from("<I", data, 60)
    if not 64 <= pe <= len(data) - 26 or data[pe:pe+4] != b"PE\0\0":
        raise ValueError("Invalid PE header")
    machine, = struct.unpack_from("<H", data, pe+4)
    magic, = struct.unpack_from("<H", data, pe+24)
    if (machine, magic) != MACHINES[arch]:
        raise ValueError("PE architecture mismatch: " + arch)
    compressor = zlib.compressobj(9, zlib.DEFLATED, -15)
    compressed = compressor.compress(data) + compressor.flush()
    if zlib.decompress(compressed, -15) != data:
        raise ValueError("Compression round trip failed")
    entry = {"encoding": "deflate-raw", "base64": base64.b64encode(compressed).decode("ascii"),
             "size": len(data), "sha256": hashlib.sha256(data).hexdigest()}
    print(f"{arch}: {len(data)} original, {len(compressed)} compressed bytes; SHA256 {entry['sha256']}")
    return entry

def main():
    p = argparse.ArgumentParser()
    p.add_argument("source", type=pathlib.Path)
    p.add_argument("stub", type=pathlib.Path)
    p.add_argument("out", type=pathlib.Path)
    p.add_argument("--x86", type=pathlib.Path)
    p.add_argument("--arm64", type=pathlib.Path)
    args = p.parse_args()
    entries = {"x64": pack("x64", args.stub)}
    for arch in ("x86", "arm64"):
        path = getattr(args, arch)
        if path is not None:
            entries[arch] = pack(arch, path)
    source = args.source.read_text(encoding="utf-8")
    canonical = (pathlib.Path(__file__).resolve().parents[1] / "VERSION").read_text(encoding="ascii").strip()
    if re.findall(r"^// @version\s+(\d+\.\d+\.\d+)\s*$", source, re.M) != [canonical]:
        raise ValueError("Userscript version differs from VERSION")
    marker = "const EMBEDDED_STUB = null; // @build-stub"
    if source.count(marker) != 1:
        raise ValueError("Missing or duplicate build marker")
    value = json.dumps(entries, separators=(",", ":"))
    args.out.parent.mkdir(parents=True, exist_ok=True)
    args.out.write_text(source.replace(marker, "const EMBEDDED_STUB = " + value + "; // @build-stub"), encoding="utf-8")
    print("Userscript size:", args.out.stat().st_size)

if __name__ == "__main__":
    main()
