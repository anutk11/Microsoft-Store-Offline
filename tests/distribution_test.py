"""Exercise actual packaging with inert synthetic PE headers. Never execute a stub."""
import base64
import hashlib
import json
import os
from pathlib import Path
import struct
import subprocess
import sys
import tempfile
import unittest
import zipfile

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT / "tools"))
from distribution import build_identity, verified_engine
from embed_stub import MACHINES, pack

V = (ROOT / "VERSION").read_text().strip()
SHA = "ab" * 20


class Distribution(unittest.TestCase):
    def test_labels(self):
        for tag, label, channel in [
            (None, V+"-preview-"+SHA[:12], "preview"),
            ("v"+V+"-rc3", V+"-rc3", "release-candidate"),
            ("v"+V, V, "release"),
        ]:
            self.assertEqual(build_identity(V, SHA, "12", tag), (label, channel))
        for tag in ("", "v"+V+"-rc0", "v"+V+"-rc01", "v"+V+"-rc3/extra", "v"+V+".1"):
            with self.assertRaises(ValueError):
                build_identity(V, SHA, "12", tag)
        for sha, run in [(SHA[:-1], "12"), (SHA, "0"), (SHA, "12a")]:
            with self.assertRaises(ValueError):
                build_identity(V, sha, run)

    def test_archives(self):
        with tempfile.TemporaryDirectory() as folder:
            root = Path(folder)
            engines = {}
            for arch, (machine, magic) in MACHINES.items():
                binary = bytearray(128)
                binary[:2] = b"MZ"
                struct.pack_into("<I4sH", binary, 60, 64, b"PE\0\0", machine)
                struct.pack_into("<H", binary, 88, magic)
                stub = root / arch
                stub.write_bytes(binary)
                engines[arch] = pack(arch, stub)
            entry = engines["x64"]
            packed = verified_engine("x64", entry)
            for bad in [dict(entry, sha256="0"*64), dict(entry, size=64), engines["arm64"],
                        dict(entry, base64=base64.b64encode(packed+b"x").decode()),
                        dict(entry, base64=base64.b64encode(packed[:-1]).decode())]:
                with self.assertRaises(ValueError):
                    verified_engine("x64", bad)
            source = ROOT / "userscript/Microsoft-Store-Offline.user.js"
            script = root / "built.js"
            script.write_text(source.read_text(encoding="utf-8").replace(
                "const EMBEDDED_STUB = null;", "const EMBEDDED_STUB = "+json.dumps(engines)+";"),
                encoding="utf-8")
            env = dict(os.environ, GITHUB_ACTIONS="true", GITHUB_REF_TYPE="branch",
                       GITHUB_SHA=SHA, GITHUB_RUN_ID="12")
            for tool, name, extra, prefix in [
                ("package_candidate.py", "Microsoft-Store-Offline-"+V+"-preview-"+SHA[:12]+".zip",
                 ["--source", source, "--multi", script, "--guide", ROOT/"docs/START-HERE.md",
                  "--commit", SHA, "--run-id", "12"], ""),
                ("build_extension.py", "StorePack-Offline-"+V+"-preview-"+SHA[:12]+"-mv3.zip",
                 ["--script", script], "StorePack-Offline/"),
            ]:
                out = root / (tool+"-out")
                cmd = [sys.executable, "-B", ROOT/"tools"/tool, "--out", out, *extra]
                subprocess.run(cmd, check=True, env=env)
                artifact = out / name
                digest = hashlib.sha256(artifact.read_bytes()).hexdigest()
                self.assertEqual((out/"SHA256SUMS.txt").read_text(), digest+"  "+name+"\n")
                with zipfile.ZipFile(artifact) as z:
                    info = json.loads(z.read(prefix+"build-info.json"))
                    self.assertEqual(info["sourceCommit"], SHA)
                    self.assertEqual(info["channel"], "preview")
                    self.assertIsNone(info["releaseTag"])
                    self.assertEqual(info["workflowRun"], "12")
                    self.assertEqual(info["userscriptSHA256"], hashlib.sha256(script.read_bytes()).hexdigest())
                    self.assertFalse(info["cleanOfflineDeploymentVerified"])
                    self.assertFalse(info["outerInstallerSigned"])
                    for arch in MACHINES:
                        self.assertEqual(info["engines"][arch]["sha256"], engines[arch]["sha256"])


if __name__ == "__main__":
    unittest.main()
