"""Shared validation for the two distribution formats."""
import base64
import hashlib
import os
import re
import struct
import zlib

from embed_stub import MACHINES


def build_identity(version, commit, run_id, tag=None):
    if not re.fullmatch(r"[0-9a-f]{40}", commit) or not re.fullmatch(r"[1-9][0-9]*", run_id):
        raise ValueError("Invalid build provenance")
    if tag is None:
        return f"{version}-preview-{commit[:12]}", "preview"
    if not re.fullmatch(r"v"+re.escape(version)+r"(?:-rc[1-9][0-9]*)?", tag):
        raise ValueError("Tag does not match VERSION")
    return tag[1:], "release-candidate" if "-rc" in tag else "release"


def ci_tag():
    if os.environ.get("GITHUB_ACTIONS") == "true" and os.environ.get("GITHUB_REF_TYPE") == "tag":
        return os.environ["GITHUB_REF_NAME"]
    return None


def verified_engine(arch, e):
    if not isinstance(e, dict) or set(e) != {"encoding", "base64", "sha256", "size"}:
        raise ValueError("Unexpected embedded engine fields")
    if not isinstance(e["base64"], str) or len(e["base64"]) > 4*((8*1024*1024+2)//3):
        raise ValueError("Invalid encoded engine size")
    packed=base64.b64decode(e["base64"],validate=True)
    if type(e["size"]) is not int or e["encoding"]!="deflate-raw" or not 64<=e["size"]<8*1024*1024 or not 0<len(packed)<=8*1024*1024:
        raise ValueError("Invalid engine metadata")
    dec=zlib.decompressobj(-15)
    binary=dec.decompress(packed,e["size"]+1)
    if not dec.eof or dec.unused_data or dec.unconsumed_tail or len(binary)!=e["size"] or hashlib.sha256(binary).hexdigest()!=e["sha256"]:
        raise ValueError("Engine digest/size mismatch")
    pe=struct.unpack_from("<I",binary,60)[0]
    if binary[:2]!=b"MZ" or not 64<=pe<=len(binary)-26 or binary[pe:pe+4]!=b"PE\0\0" or (struct.unpack_from("<H",binary,pe+4)[0],struct.unpack_from("<H",binary,pe+24)[0])!=MACHINES[arch]:
        raise ValueError("Engine architecture mismatch")
    return packed
