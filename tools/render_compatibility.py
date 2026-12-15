"""Generate the compatibility matrix from explicit evidence; no live inference."""
import argparse
import json
import pathlib

ROOT = pathlib.Path(__file__).resolve().parents[1]
data = json.loads((ROOT / "docs/compatibility.json").read_text(encoding="utf-8"))
if data.get("schema") != 1:
    raise ValueError("Unsupported compatibility schema")
headers = ["Product","Product ID","Family","Version","Arch","Date (UTC)","Windows / target","Catalog","FE3","Manifest","Dependencies","Download","Archive","Native preflight","Offline deployment","Registration","First launch","Functional","Bytes","Limitations","Evidence"]
keys = ["product","productId","family","version","architecture","testedDate","windows","catalog","fe3","manifest","dependencies","download","archive","nativePreflight","offlineDeployment","registration","firstLaunch","functional","bytes","limitations","evidence"]
statuses = keys[7:18]
intro = "# Compatibility evidence\n\nGenerated from `compatibility.json` using `python tools/render_compatibility.py`. Each row is an exact historical observation, not a guarantee for all versions or systems. PASS for download is evidenced by the successful complete archive writer with SHA-256 and RangeReplay. Native preflight is not deployment, package signature verification or first launch. No current RC3 offline deployment claim.\n\nSource commit: `{SOURCE}`.\n\n".replace("{SOURCE}", data["sourceCommit"])
footer = "\n## Earlier user-reported observations (not RC3 acceptance)\n\n- Calculator 0.5.15: deployment succeeded with five already installed frameworks; absent-framework installation and offline function were not established.\n- Media Player 11.2610.5.0: disconnected Sandbox registration reported successful; first launch failed with licensing errors 0xD0000272 and 0x800704cf. See [offline acceptance](OFFLINE_TEST.md).\n- Photos, Notepad, Snipping Tool, Terminal, Voice Recorder and Clock: not tested in this evidence matrix. Do not infer support from product family alone.\n"
lines = ["| " + " | ".join(headers) + " |", "| " + " | ".join(["---"] * len(keys)) + " |"]
for row in data["records"]:
    if any(row[key] not in ("PASS", "FAIL", "NOT_TESTED") for key in statuses):
        raise ValueError("Unsupported evidence status")
    if row["functional"] == "PASS" and row["firstLaunch"] != "PASS":
        raise ValueError("Functional pass requires first-launch evidence")
    if row["firstLaunch"] == "PASS" and row["registration"] != "PASS":
        raise ValueError("First-launch pass requires registration evidence")
    if row["registration"] == "PASS" and row["offlineDeployment"] != "PASS":
        raise ValueError("Registration pass requires deployment evidence")
    if not row["evidence"].startswith("https://github.com/anutk11/Microsoft-Store-Offline/actions/runs/"):
        raise ValueError("Expected CI evidence link")
    values = [str(row[key]) for key in keys]
    if any("|" in value or "\n" in value or "\r" in value for value in values):
        raise ValueError("Invalid table field")
    values[-1] = "[CI job](" + values[-1] + ")"
    lines.append("| " + " | ".join(values) + " |")
content = intro + "\n".join(lines) + "\n" + footer
parser = argparse.ArgumentParser()
parser.add_argument("--check", action="store_true")
args = parser.parse_args()
output = ROOT / "docs/COMPATIBILITY.md"
if args.check:
    if output.read_text(encoding="utf-8") != content:
        raise SystemExit("Compatibility table differs from evidence data")
else:
    output.write_text(content, encoding="utf-8", newline="\n")
print("COMPATIBILITY_MATRIX_PASS", len(data["records"]))
