"""Regenerate checked-in version mirrors from VERSION (no release publishing)."""
import pathlib
import re

root=pathlib.Path(__file__).resolve().parents[1]
v=(root/"VERSION").read_text(encoding="ascii").strip()
if not re.fullmatch(r"\d+\.\d+\.\d+",v):
    raise ValueError("Invalid VERSION")
for path,patterns in {
    "userscript/Microsoft-Store-Offline.user.js":[(r"(?m)^(// @version\s+)\d+\.\d+\.\d+$",r"\g<1>"+v),(r"(StorePack Offline · )\d+\.\d+\.\d+( · Windows)",r"\g<1>"+v+r"\g<2>")],
    "src/header.jsfrag":[(r"(?m)^(// @version\s+)\d+\.\d+\.\d+$",r"\g<1>"+v)],
    "src/ui/panel.jsfrag":[(r"(StorePack Offline · )\d+\.\d+\.\d+( · Windows)",r"\g<1>"+v+r"\g<2>")],
    "extension/manifest.json":[(r'("version": ")\d+\.\d+\.\d+(")',r"\g<1>"+v+r"\g<2>")],
    "package.json":[(r'(?m)^(  "version": ")\d+\.\d+\.\d+(")',r"\g<1>"+v+r"\g<2>")],
    "README.md":[(r"(?m)^(\*\*)\d+\.\d+\.\d+( RC[1-9][0-9]* —)",r"\g<1>"+v+r"\g<2>")]
}.items():
    p=root/path
    s=p.read_text(encoding="utf-8")
    for pattern,replacement in patterns:
        s,n=re.subn(pattern,replacement,s)
        if n!=1:raise ValueError("Missing or duplicate version mirror: "+path)
    p.write_text(s,encoding="utf-8",newline="\n")

# Synchronize the npm lockfile root mirrors when the lockfile is present.
lock=root/"package-lock.json"
if lock.exists():
    import json
    data=json.loads(lock.read_text(encoding="utf-8"))
    data["version"]=v
    data["packages"][""]["version"]=v
    lock.write_text(json.dumps(data,ensure_ascii=False,indent=2)+"\n",encoding="utf-8",newline="\n")
