"""Convert the publisher's pinned results.csv to a credited, local timing table."""
import csv
import hashlib
import io
import json
from pathlib import Path
import sys

REPO = "https://github.com/roangws/local-ai-video-gpu-benchmark"
PIN = "a211df2922a8c94b77a738a9478c14108afcc0b0"
SHA = "a844dfbfeab6b24182ddfd3b15fcb34d65f5f752ce8d255ac345715bf0490aba"


def convert(path):
    if path.stat().st_size > 100_000 or hashlib.sha256(raw := path.read_bytes()).hexdigest() != SHA:
        raise ValueError("Review the source revision and license before changing the release")
    rows = list(csv.DictReader(io.StringIO(raw.decode("utf-8")), strict=True))
    for line, row in enumerate(rows, start=2):
        if row["status"] not in {"ok", "failed"} or bool(row["video"]) != (row["status"] == "ok"):
            raise ValueError("Inconsistent result status")
        for field in ("minutes", "gpu_mem_gib", "ram_gib"):
            row[field] = float(row[field])
            if not 0 < row[field] < 1_000_000:
                raise ValueError("Out-of-range measurement")
        row["line"] = line
    if len(rows) != len(set(tuple(list(r.values())[:-1]) for r in rows)):
        raise ValueError("Duplicate result")
    return {"credit": "Roan Weigert, Local AI Video GPU Benchmark (Nov 2026)", "url": REPO,
            "license": "CC BY 4.0", "terms": "https://creativecommons.org/licenses/by/4.0/",
            "csv": f"{REPO}/blob/{PIN}/data/results.csv", "sha256": SHA,
            "changes": "CSV converted to JSON with numeric measurements and source line numbers.",
            "rows": rows}


if __name__ == "__main__":
    result = convert(Path(sys.argv[1]))
    print(json.dumps({k: v for k, v in result.items() if k != "rows"})[:-1] + ', "rows": [')
    print(",\n".join(map(json.dumps, result["rows"])) + "]}")
