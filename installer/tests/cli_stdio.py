"""CLI regression for GUI PE: preserve redirected handles and exit status, no modal UI."""
import hashlib
import pathlib
import subprocess
import sys
import tempfile

exe=str(pathlib.Path(sys.argv[1]).resolve())
diagnostics="--diagnostics" in sys.argv[2:]

def run(args, expected, marker, **kwargs):
    p=subprocess.run([exe,*args],timeout=30,capture_output=True,text=True,errors="replace",**kwargs)
    assert p.returncode==expected,(args,p.returncode,p.stdout,p.stderr)
    assert marker in p.stdout+p.stderr,(args,p.stdout,p.stderr)
    return p

help_result=run(["--help"],0,"StorePack Offline installer",input="")
assert ("--self-test" in help_result.stdout)==diagnostics
if diagnostics:
    result=run(["--self-test"],0,"SELF_TEST_PASS",input="")
    assert "LICENSE_DIAGNOSTICS_PASS" in result.stdout,result.stdout
else:
    run(["--self-test"],2,"Invalid arguments",input="")
    binary=pathlib.Path(exe).read_bytes()
    for marker in ("SELF_TEST_PASS","--self-test","local POC","Unicode URI must preserve UTF-16","Example.Lib_2.0.0.0_x64__abc"):
        assert marker.encode("ascii") not in binary and marker.encode("utf-16le") not in binary,marker
run(["--inspect",r"\\server\share\test.msix"],2,"absolute local",input="")
p=run(["--install"],2,"Invalid arguments",input="")
assert "Invalid arguments" in p.stderr
with tempfile.TemporaryDirectory() as d:
    bad=pathlib.Path(d)/"bad #%.msix"
    bad.write_bytes(b"abc")
    digest=hashlib.sha256(b"abc").hexdigest()
    identity="Fake_1.0.0.0_x64__fake"
    run(["--check",str(bad),"0"*64,identity],2,"SHA-256 mismatch",input="")
    run(["--check",str(bad),digest,identity],3,"Windows error",input="")
    encrypted=bad.with_suffix(".emsix")
    encrypted.write_bytes(b"abc")
    run(["--check",str(encrypted),digest,identity],2,"encrypted packages rejected",input="")
    out=pathlib.Path(d)/"stdout.txt"
    err=pathlib.Path(d)/"stderr.txt"
    with out.open("wb") as o,err.open("wb") as e:
        p=subprocess.run([exe,"--help"],stdin=subprocess.DEVNULL,stdout=o,stderr=e,timeout=30)
        assert p.returncode==0,p.returncode
    assert b"StorePack Offline installer" in out.read_bytes()
    assert not err.read_bytes()
    with out.open("wb") as o,err.open("wb") as e:
        p=subprocess.run([exe,"--install"],stdin=subprocess.DEVNULL,stdout=o,stderr=e,timeout=30)
        assert p.returncode==2,p.returncode
    assert b"Invalid arguments" in err.read_bytes()
print("GUI_CLI_STDIO_PASS")
