"""Package CI-verified userscripts, never Store payloads or diagnostic EXEs."""
import argparse
import os
import hashlib
import json
import pathlib
import re
import zipfile
from distribution import build_identity, ci_tag, verified_engine

def sha(data):
    return hashlib.sha256(data).hexdigest()

def make_bundle(out, version, commit, run_id, variant, script, archs, guide, source, release_tag):
    label,channel=build_identity(version,commit,run_id,release_tag)
    data=script.read_bytes()
    text=data.decode("utf-8").replace("\r\n","\n")
    match=re.search(r"^  const EMBEDDED_STUB = (.+); // @build-stub$",text,re.M)
    if not match:
        # The build marker has a fixed spelling, irrespective of indentation.
        match=re.search(r"^\s*const EMBEDDED_STUB = (.+); // @build-stub$",text,re.M)
    if not match or re.findall(r"^// @version\s+(\S+)",text,re.M)!=[version]:
        raise ValueError("Missing embedded engines or mismatched userscript version")
    if text[:match.start(1)]+'null'+text[match.end(1):]!=source:
        raise ValueError('Built userscript differs from source outside the embedded engines')
    entries=json.loads(match.group(1))
    if not isinstance(entries,dict) or set(entries)!=set(archs):
        raise ValueError("Unexpected embedded architecture set")
    engines={}
    for arch in archs:
        e=entries[arch]
        verified_engine(arch,e)
        engines[arch]={"bytes":e["size"],"sha256":e["sha256"]}
    info={"version":version,"channel":channel,"releaseTag":release_tag,"sourceCommit":commit,"workflowRun":run_id,
          "variant":variant,"architectures":archs,"engines":engines,"userscriptSHA256":sha(data),
          "outerInstallerSigned":False,"cleanOfflineDeploymentVerified":False,
          "notes":"CI package artifact; manual browser and isolated desktop acceptance required."}
    files={"Microsoft-Store-Offline.user.js":data,"START-HERE.md":guide,
           "LICENSE":(pathlib.Path(__file__).resolve().parents[1]/"LICENSE").read_bytes(),
           "build-info.json":(json.dumps(info,indent=2,sort_keys=True)+"\n").encode()}
    files["SHA256SUMS.txt"]="".join(f"{sha(b)}  {name}\n" for name,b in sorted(files.items())).encode()
    target=out/f"Microsoft-Store-Offline-{label}.zip"
    with zipfile.ZipFile(target,"x",compression=zipfile.ZIP_DEFLATED,compresslevel=9) as z:
        for name,b in sorted(files.items()):
            entry=zipfile.ZipInfo(name,(1980,1,1,0,0,0))
            entry.compress_type=zipfile.ZIP_DEFLATED
            z.writestr(entry,b,compress_type=zipfile.ZIP_DEFLATED,compresslevel=9)
    with zipfile.ZipFile(target) as z:
        if z.testzip() is not None or set(z.namelist())!=set(files):
            raise ValueError("Package archive verification failed")
        for name,b in files.items():
            if z.read(name)!=b:
                raise ValueError("Package archive content mismatch")
    print(target.name, target.stat().st_size, sha(target.read_bytes()))
    return target

def main():
    p=argparse.ArgumentParser()
    p.add_argument("--source",type=pathlib.Path,required=True)
    p.add_argument("--multi",type=pathlib.Path,required=True)
    p.add_argument("--guide",type=pathlib.Path,required=True)
    p.add_argument("--commit",required=True)
    p.add_argument("--run-id",required=True)
    p.add_argument("--out",type=pathlib.Path,required=True)
    p.add_argument("--release-tag",help="Exact vVERSION or vVERSION-rcN tag; untagged builds are previews")
    args=p.parse_args()
    source=args.source.read_text(encoding="utf-8")
    versions=re.findall(r"^// @version\s+(\d+\.\d+\.\d+)\s*$",source,re.M)
    canonical=(pathlib.Path(__file__).resolve().parents[1]/"VERSION").read_text(encoding="ascii").strip()
    if versions!=[canonical]:
        raise ValueError("Source version does not match VERSION")
    tag=args.release_tag if args.release_tag is not None else ci_tag()
    if os.environ.get("GITHUB_ACTIONS")=="true" and (tag!=ci_tag() or args.commit!=os.environ["GITHUB_SHA"] or args.run_id!=os.environ["GITHUB_RUN_ID"]):
        raise ValueError("Package provenance differs from workflow")
    args.out.mkdir(parents=True,exist_ok=True)
    guide=args.guide.read_bytes()
    paths=[make_bundle(args.out,versions[0],args.commit,args.run_id,"universal",args.multi,["x64","x86","arm64"],guide,source,tag)]
    (args.out/"SHA256SUMS.txt").write_bytes("".join(f"{sha(p.read_bytes())}  {p.name}\n" for p in paths).encode())

if __name__=="__main__":
    main()
