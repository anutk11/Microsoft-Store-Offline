"""Produce deterministic checksums for the exact release asset set."""
import hashlib
import pathlib
import sys

root=pathlib.Path(sys.argv[1])
files=sorted(p for p in root.iterdir() if p.is_file() and p.name!="SHA256SUMS.txt")
if len(files)!=4 or sum(p.suffix==".zip" for p in files)!=2 or sum(p.name.endswith(".user.js") for p in files)!=1 or not (root/"LICENSE").is_file():
    raise ValueError("Unexpected release asset set")
if any(not all(c.isalnum() or c in "._-" for c in p.name) for p in files):
    raise ValueError("Unsafe release file name")
(root/"SHA256SUMS.txt").write_text("".join(f"{hashlib.sha256(p.read_bytes()).hexdigest()}  {p.name}\n" for p in files),encoding="ascii",newline="\n")
