"""Build a standalone MV3 extension from the verified universal userscript."""
import argparse
import base64
import struct
import zlib
import hashlib
import importlib.util
import json
import pathlib
import re
import shutil
import zipfile

ROOT=pathlib.Path(__file__).resolve().parents[1]
ARCHS={"x64","x86","arm64"}
STUB=re.compile(r"^  const EMBEDDED_STUB = (.+); // @build-stub$",re.M)

def transform(source):
    def replace(old,new):
        nonlocal source
        if source.count(old)!=1:
            raise ValueError("Missing or ambiguous extension integration marker: "+old[:80])
        source=source.replace(old,new)
    if source.count("location.href")!=4:
        raise ValueError("Unexpected product location references")
    source=source.replace("location.href","globalThis.StorePackProductUrl()")
    replace("    host.style.cssText='position:fixed!important;bottom:24px!important;left:24px!important;z-index:2147483647!important;display:block!important';",
            "    host.style.cssText='display:block';")
    replace("section{width:min(440px,calc(100vw - 48px));max-height:78vh;overflow:auto;",
            "section{width:100%;max-height:none;overflow:visible;")
    replace("    document.documentElement.append(host);",
            """    document.getElementById('workspace').append(host);
    section.hidden=false;
    shadow.querySelector('#toggle').hidden=true;
    shadow.querySelector('#close').hidden=true;
    const httpControl=shadow.querySelector('#allowHttp');
    httpControl.addEventListener('change',()=>{
      if(!httpControl.checked)return;
      httpControl.checked=false;httpControl.disabled=true;
      Promise.resolve(globalThis.StorePackHttpPermission()).then(granted=>{
        httpControl.checked=granted;
        invalidate();
        if(!granted)downloadStatus.textContent=t('הרשאת HTTP לא ניתנה. ההורדה תשתמש ב-HTTPS בלבד.');
      }).catch(()=>{downloadStatus.textContent=t('בקשת הרשאת HTTP נכשלה.');})
        .finally(()=>{httpControl.disabled=false;});
    });""")
    replace("  setInterval(refresh,700);refresh();","  refresh();")
    replace(" אפשר מעבר ל-HTTP מקורי ממיקרוסופט אם HTTPS נכשל בתעבורה. HTTP אינו מוצפן; אימות SHA-256 חובה.</label>",
            " השתמש בקישורי HTTP מקוריים שפורסמו על ידי Microsoft, כאשר קיימים. HTTP אינו מוצפן; אימות SHA-256 חובה. נדרשת הרשאת דפדפן נפרדת.</label>")
    # The original planner is otherwise unchanged. Keep the existing hash,
    # range replay, archive and native-engine validations in both builds.
    return source

def main():
    p=argparse.ArgumentParser()
    p.add_argument("--script",type=pathlib.Path,required=True)
    p.add_argument("--out",type=pathlib.Path,required=True)
    p.add_argument("--fixture",action="store_true",help="Unpacked browser-test fixture only, never a distributable ZIP")
    a=p.parse_args()
    raw=a.script.read_text(encoding="utf-8")
    source=(ROOT/"userscript/Microsoft-Store-Offline.user.js").read_text(encoding="utf-8")
    version=re.findall(r"^// @version\s+(\d+\.\d+\.\d+)\s*$",raw,re.M)
    match=STUB.search(raw)
    canonical=(ROOT/"VERSION").read_text(encoding="ascii").strip()
    if version!=[canonical] or not match:
        raise ValueError("Invalid source/version/engine marker")
    engines=json.loads(match.group(1))
    if a.fixture:
        if raw!=source or engines is not None:raise ValueError("Fixture must be raw source")
    elif not isinstance(engines,dict) or set(engines)!=ARCHS or raw[:match.start(1)]+"null"+raw[match.end(1):]!=source:
        raise ValueError("Release extension requires verified universal source and all engines")
    a.out.mkdir(parents=True,exist_ok=True)
    dest=a.out/"StorePack-Offline"
    dest.mkdir(exist_ok=False)
    for file in ("app.html","app.css","launch.js","worker.js","transport.js"):
        shutil.copyfile(ROOT/"extension"/file,dest/file)
    shutil.copyfile(ROOT/"LICENSE",dest/"LICENSE")
    manifest=json.loads((ROOT/"extension/manifest.json").read_text(encoding="utf-8"))
    if manifest["version"]!=canonical:raise ValueError("Manifest version differs from VERSION")
    manifest["version"]=canonical
    (dest/"manifest.json").write_text(json.dumps(manifest,ensure_ascii=False,indent=2)+"\n",encoding="utf-8")
    # Reuse exactly the same verified compressed native bytes, but store them
    # as private extension resources instead of embedding base64 in JavaScript.
    if not a.fixture:
        (dest/"engines").mkdir()
        resources={}
        machines={"x64":(0x8664,0x20b),"x86":(0x14c,0x10b),"arm64":(0xaa64,0x20b)}
        for arch,e in sorted(engines.items()):
            packed=base64.b64decode(e["base64"],validate=True)
            if e["encoding"]!="deflate-raw" or not 64<=e["size"]<8*1024*1024 or not 0<len(packed)<=8*1024*1024:
                raise ValueError("Invalid engine metadata")
            dec=zlib.decompressobj(-15)
            binary=dec.decompress(packed,e["size"]+1)
            if not dec.eof or dec.unused_data or dec.unconsumed_tail or len(binary)!=e["size"] or hashlib.sha256(binary).hexdigest()!=e["sha256"]:
                raise ValueError("Engine digest/size mismatch")
            pe=struct.unpack_from("<I",binary,60)[0]
            if binary[:2]!=b"MZ" or not 64<=pe<=len(binary)-26 or binary[pe:pe+4]!=b"PE\0\0" or (struct.unpack_from("<H",binary,pe+4)[0],struct.unpack_from("<H",binary,pe+24)[0])!=machines[arch]:
                raise ValueError("Engine architecture mismatch")
            resource=f"engines/{arch}.deflate"
            (dest/resource).write_bytes(packed)
            resources[arch]={"encoding":"deflate-raw","resource":resource,"packedSize":len(packed),"size":e["size"],"sha256":e["sha256"]}
        raw=raw[:match.start(1)]+json.dumps(resources,separators=(",",":"))+raw[match.end(1):]
    (dest/"engine.js").write_text(transform(raw),encoding="utf-8",newline="\n")
    spec=importlib.util.spec_from_file_location("icon",ROOT/"installer/make_icon.py")
    icon=importlib.util.module_from_spec(spec)
    spec.loader.exec_module(icon)
    (dest/"icons").mkdir()
    for size in (16,32,48,128):(dest/"icons"/f"{size}.png").write_bytes(icon.png(size))
    if a.fixture:
        print("EXTENSION_FIXTURE_READY");return
    target=a.out/f"StorePack-Offline-{version[0]}-mv3.zip"
    with zipfile.ZipFile(target,"x",compression=zipfile.ZIP_DEFLATED,compresslevel=9) as z:
        for file in sorted(dest.rglob("*")):
            if file.is_file():
                info=zipfile.ZipInfo(file.relative_to(a.out).as_posix(),(1980,1,1,0,0,0))
                z.writestr(info,file.read_bytes(),compress_type=zipfile.ZIP_DEFLATED,compresslevel=9)
    with zipfile.ZipFile(target) as z:
        if z.testzip() is not None:raise ValueError("Extension ZIP integrity failure")
        for file in dest.rglob("*"):
            if file.is_file() and hashlib.sha256(z.read(file.relative_to(a.out).as_posix())).digest()!=hashlib.sha256(file.read_bytes()).digest():raise ValueError("Extension ZIP content mismatch")
    (a.out/"SHA256SUMS.txt").write_text(hashlib.sha256(target.read_bytes()).hexdigest()+"  "+target.name+"\n",encoding="ascii")
    print("EXTENSION_BUILD_PASS",target.name)

if __name__=="__main__":
    main()
