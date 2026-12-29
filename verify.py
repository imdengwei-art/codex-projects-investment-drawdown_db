"""Wait for the original Pages URL to serve this exact data release."""
import hashlib
import subprocess
import time
from pathlib import Path

base = "https://imdengwei-art.github.io/codex-projects-investment-drawdown_db/"
release = subprocess.check_output(["git", "-C", "site", "rev-parse", "HEAD"], text=True).strip()
pending = {"deployment.json", "data/manifest.json", "data/history/gold.json",
           "data/history/silver.json", "src/app.js", "data/longwin150.json"}
for attempt in range(25):
    for path in sorted(pending):
        try:
            data = subprocess.check_output([
                "curl", "-fsSL", "--max-time", "25", f"{base}{path}?release={release}-{attempt}"])
        except subprocess.CalledProcessError:
            continue
        if data == (Path("site") / path).read_bytes():
            print(path, hashlib.sha256(data).hexdigest(), flush=True)
            pending.remove(path)
        elif path == "data/manifest.json":
            break
    if not pending:
        break
    time.sleep(12)
if pending:
    raise SystemExit(f"Pages content mismatch or unavailable: {pending}")
