"""Check one trusted JFF source test against one alternate module in disposable copies."""

import argparse
import re
import subprocess
import sys
import tempfile
import xml.etree.ElementTree as ET
from pathlib import Path


def snapshot(test, source):
    # Include moved and new modules, omit deleted paths, local config and runtime data.
    paths = subprocess.check_output([
        "git", "ls-files", "-z", "--cached", "--others", "--exclude-standard", "--",
        "app", "worker", "db", "tests/support", "tools/testing", "tools/recipes", "tools/deployment",
        "drizzle/*.sql", "package.json", "service-contracts.json", "wrangler*.jsonc", str(test),
    ]).decode().split("\0")
    files = {}
    for path in map(Path, paths):
        if path.suffix not in {".ts", ".tsx", ".js", ".mjs", ".sql", ".jsonc"} and path.name not in {"package.json", "service-contracts.json"}:
            continue
        if path.is_file() and not path.is_symlink() and path.resolve().is_relative_to(Path.cwd()):
            files[path] = path.read_bytes()
    if test not in files or source not in files or not Path("node_modules/typescript").is_dir():
        raise SystemExit("Check paths and installed dependencies. Run from the JFF root.")
    return files


def run(label, files, args):
    with tempfile.TemporaryDirectory(prefix="ragchef-proof-") as folder:
        root = Path(folder)
        for path, body in files.items():
            target = root / path
            target.parent.mkdir(parents=True, exist_ok=True)
            target.write_bytes(body)
        (root / "node_modules").symlink_to(Path("node_modules").resolve(), target_is_directory=True)
        result = subprocess.run([
            "node", "--test", "--test-reporter=junit", "--test-name-pattern=^" + re.escape(args.name) + "$",
            str(args.test),
        ], cwd=root, capture_output=True, text=True, timeout=90)
        print(f"{label} exit {result.returncode}")
        cases = ET.fromstring(result.stdout).findall(".//testcase")
        selected = [case for case in cases if case.get("name") == args.name and case.find("skipped") is None]
        if len(selected) != 1 or any(c.find("error") is not None for c in cases):
            raise SystemExit("Inconclusive. Expected exactly one running test with this title.")
        failures = [f for case in cases for f in case.findall("failure")]
        if result.returncode == 0 and not failures:
            return "pass"
        failure = selected[0].find("failure")
        if result.returncode == 1 and failure is not None and len(failures) == 1:
            details = "".join(failure.itertext()) or failure.get("message", "")
            print(details[:1000])
            if "ERR_ASSERTION" in details and args.expect in details:
                return "expected assertion"
        return "unverified failure"


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    for option in ("source", "alternate", "test"):
        parser.add_argument("--" + option, required=True, type=Path)
    parser.add_argument("--name", required=True)
    parser.add_argument("--expect", required=True, help="Distinctive text in the predicted assertion failure")
    args = parser.parse_args()
    if not args.expect.strip() or not args.name.strip():
        parser.error("Supply a test title and an expected symptom.")
    if not str(args.test).startswith(("tests/unit/", "tests/integration/source/")) or not args.test.name.endswith(".test.mjs"):
        parser.error("Choose a unit or source integration test.")
    if not str(args.source).startswith(("app/", "worker/", "db/")) or ".." in args.source.parts + args.test.parts:
        parser.error("Choose a relative production module path under app, worker or db.")
    files = snapshot(args.test, args.source)
    alternate = sys.stdin.buffer.read() if str(args.alternate) == "-" else args.alternate.read_bytes()
    if not alternate:
        parser.error("The alternate source is empty.")
    if files[args.source] == alternate:
        parser.error("The alternate must change the source.")
    if run("Current", files, args) != "pass":
        raise SystemExit("Inconclusive. The current test did not pass.")
    middle = run("Alternate", {**files, args.source: alternate}, args)
    final = run("Current again", files, args)
    if final != "pass" or middle != "expected assertion":
        raise SystemExit(f"Unproven. Alternate returned {middle}, final run returned {final}.")
    print("Pass / expected assertion / pass. Inspect the assertion to confirm the cause.")


if __name__ == "__main__":
    try:
        main()
    except (OSError, ET.ParseError, subprocess.SubprocessError) as error:
        raise SystemExit(f"Inconclusive. {error}")
