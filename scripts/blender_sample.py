"""Stream a locally downloaded Blender Open Data ZIP into a small public reference."""
import argparse
import collections
from contextlib import contextmanager
import datetime as dt
import hashlib
import json
import math
from pathlib import Path
import re
import sys
import tempfile
import zipfile

ROOT = Path(__file__).resolve().parent.parent
OUTPUT = ROOT / "apps/web/src/data/blender-sample.json"
BASELINE = ROOT / "scripts/blender-baseline.txt"
LICENSE = "7179683e8000e6bdc9bbc60d85edf0a4ac8e76f951857f54fcb775d5886f1309"
SOURCE = "https://opendata.blender.org/snapshots/opendata-latest.zip"
MAX_ARCHIVE = 128 * 1024**2
MAX_DATA = 2400 * 1024**2
MAX_LINE = 64 * 1024
MAX_ROWS = 2000
MAX_BYTES = 340_000
ID = re.compile(r"[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}")
VERSION = re.compile(r"[45]\.\d{1,2}\.\d{1,2}")
SCENES = ("monster", "junkshop", "classroom")
# Keep conventional model strings. Never read user IDs, device serials, driver
# details, platform builds, distribution names or machine identifiers into rows.
DEVICE = re.compile(
    r"(?:(?:AMD )?(?:Ryzen|EPYC|Radeon|Threadripper) |(?:\d+th Gen )?Intel (?:Core|Xeon|Arc) |"
    r"(?:NVIDIA )?(?:GeForce (?:RTX|GTX)|Quadro|RTX) |Apple M)"
    r"(?=[A-Za-z0-9 +.-]*\d)[A-Za-z0-9 +.-]{1,72}", re.I)
OS = {"Windows": "Windows", "Linux": "Linux", "Darwin": "macOS", "macOS": "macOS"}
BACKENDS = {"CPU", "OPTIX", "CUDA", "HIP", "ONEAPI", "METAL"}


def require(condition, error):
    if not condition:
        raise ValueError(error)


def scene_fields(scene):
    info = scene["device_info"]
    devices = info["compute_devices"]
    if len(devices) != 1:
        return None
    device = devices[0]
    backend = info["device_type"]
    platform = scene["system_info"]
    if backend not in BACKENDS or device["type"] != backend or platform["system"] not in OS:
        return None
    if backend == "CPU" and platform.get("num_cpu_sockets") != 1:
        return None
    name = device["name"]
    if not isinstance(name, str) or len(name) > 120 or not name.isprintable():
        return None
    name = name.replace("(R)", "").replace("(TM)", "")
    name = re.sub(r" @ [0-9.]+GHz$", "", name)
    name = " ".join(name.split())
    version = scene["blender_version"]["version"].removesuffix(" LTS")
    if not DEVICE.fullmatch(name) or not VERSION.fullmatch(version):
        return None
    if version != scene["blender_version"]["label"]:
        return None
    return (name, version, OS[platform["system"]], "CPU" if backend == "CPU" else f"GPU ({backend})")


def project(doc, cutoff):
    """One ID and a complete, consistent run or no reference at all."""
    try:
        if doc["schema_version"] != "v4" or not ID.fullmatch(doc["id"]):
            return None
        created = dt.datetime.fromisoformat(doc["created_at"])
        if created.utcoffset() != dt.timedelta(0) or created >= cutoff or created.year < 2023:
            return None
        scenes = doc["data"]
        if len(scenes) != 3 or {s["scene"]["label"] for s in scenes} != set(SCENES):
            return None
        fields = scene_fields(scenes[0])
        if fields is None or any(scene_fields(s) != fields for s in scenes[1:]):
            return None
        scores = [s["stats"]["samples_per_minute"] for s in scenes]
        if not all(type(s) in (int, float) and 0 < s < 100_000_000 for s in scores):
            return None
        score = round(math.fsum(scores), 2)
        if score > 0:
            row = [doc["id"], *fields, created.strftime("%Y-%m-%dT%H:%MZ"), score]
            return (created, row)
    except (KeyError, IndexError, AttributeError, TypeError, ValueError, OverflowError):
        pass
    return None


def select(stream, cutoff, baseline, limit=MAX_ROWS):
    # At most three recent versions per (model, backend, OS). Run round-robin
    # over groups, ordered by recency, without ranking by benchmark score.
    groups = {}
    seen = set()
    kept = []
    count = 0
    while True:
        line = stream.readline(MAX_LINE + 1)
        if not line:
            break
        count += 1
        require(len(line) <= MAX_LINE and count <= 600_000, "Input exceeds record budget")
        doc = json.loads(line)
        result = project(doc, cutoff)
        if not result:
            continue
        created, row = result
        uid, device, version, system, backend = row[:5]
        require(uid not in seen, "Repeated benchmark identifier")
        seen.add(uid)
        if uid in baseline:
            kept.append(result)
            continue
        group = groups.setdefault((device, backend, system), {})
        require(len(groups) <= 20_000, "Too many hardware labels")
        if version not in group or group[version] < result:
            group[version] = result
        if len(group) > 3:
            del group[min(group, key=group.get)]
    require(len(kept) == len(baseline), "An earlier public submission needs review")
    candidates = [sorted(group.values(), reverse=True) for group in groups.values()]
    for i in range(3):
        pool = sorted((group[i] for group in candidates if len(group) > i), reverse=True)
        kept.extend(pool[:max(0, limit - len(kept))])
    require(len(kept) == limit, "Insufficient eligible submissions")
    return [row for _, row in sorted(kept, reverse=True)], count, len(seen)


@contextmanager
def checked_stream(path, cutoff=None):
    """Only an operator-supplied, bounded local ZIP with the reviewed CC0 license."""
    require(path.is_file() and 0 < path.stat().st_size <= MAX_ARCHIVE, "Invalid archive size")
    with path.open("rb") as raw:
        digest = hashlib.sha256()
        for block in iter(lambda: raw.read(1024 * 1024), b""):
            digest.update(block)
        with zipfile.ZipFile(raw) as archive:
            names = archive.namelist()
            require(len(names) == 3 and {"LICENSE.txt", "README.txt"}.issubset(names),
                    "Unexpected Blender archive layout")
            entries = [k for k in names if k.endswith(".jsonl")]
            require(len(entries) == 1, "Missing JSONL")
            name = entries[0]
            match = re.fullmatch(r"opendata-(\d{4}-\d\d-\d\d)-000000\+0000\.jsonl", name)
            require(match, "Unexpected snapshot filename")
            date = dt.datetime.fromisoformat(match.group(1)).replace(tzinfo=dt.timezone.utc)
            require(date <= dt.datetime.now(dt.timezone.utc) and (not cutoff or date >= cutoff),
                    "Unexpected publication date")
            for item in archive.infolist():
                require(item.file_size <= (MAX_DATA if item.filename == name else MAX_LINE) and
                        item.compress_type == zipfile.ZIP_DEFLATED, "Unexpected entry size or encoding")
            require(hashlib.sha256(archive.read("LICENSE.txt")).hexdigest() == LICENSE, "Review license change")
            with archive.open(name) as stream:
                yield stream, digest.hexdigest(), name, date


def build(path, cutoff=None):
    baseline = set(BASELINE.read_text(encoding="ascii").splitlines())
    require(len(baseline) == 90 and all(map(ID.fullmatch, baseline)), "Invalid baseline IDs")
    with checked_stream(path, cutoff) as (stream, digest, name, date):
        rows, count, eligible = select(stream, cutoff or date, baseline)
    return {"source": SOURCE, "license": "CC0-1.0", "sha256": digest, "file": name,
            "date": date.date().isoformat(), "records": count, "eligible": eligible,
            "preserved": len(baseline), "rows": rows}


def encode(sample):
    def compact(value):
        return json.dumps(value, separators=(",", ":"), allow_nan=False)
    header = compact({k: v for k, v in sample.items() if k != "rows"})
    data = (header[:-1] + ',"rows":[\n' + ",\n".join(map(compact, sample["rows"])) + "]}\n").encode()
    require(len(data) <= MAX_BYTES, "Sample exceeds size budget")
    return data


def main():
    args = argparse.ArgumentParser(description=__doc__)
    mode = args.add_mutually_exclusive_group(required=True)
    mode.add_argument("--check", action="store_true")
    mode.add_argument("--check-later", action="store_true")
    mode.add_argument("--write", action="store_true")
    args.add_argument("zip", type=Path)
    options = args.parse_args()
    prior = json.loads(OUTPUT.read_bytes()) if OUTPUT.exists() else None
    cutoff = None
    if options.check_later:
        require(prior, "Missing reference")
        cutoff = dt.datetime.fromisoformat(prior["date"]).replace(tzinfo=dt.timezone.utc)
    sample = build(options.zip, cutoff)
    data = encode(sample)
    if options.write:
        require(not prior or sample["date"] > prior["date"] or sample == prior,
                "Older or conflicting reference")
        with tempfile.NamedTemporaryFile(dir=OUTPUT.parent, delete=False) as temp:
            temp.write(data)
        stage = Path(temp.name)
        try:
            stage.replace(OUTPUT)
        finally:
            stage.unlink(missing_ok=True)
    elif options.check_later:
        require(prior["rows"] == sample["rows"], "Submissions at the original cutoff have changed")
    else:
        require(OUTPUT.read_bytes().replace(b"\r\n", b"\n") == data, "Snapshot does not match")
    rows = sample.pop("rows")
    print(json.dumps({**sample, "selected": len(rows), "devices": len({r[1] for r in rows}),
                      "backends": dict(collections.Counter(r[4] for r in rows)), "bytes": len(data)}))


if __name__ == "__main__":
    try:
        main()
    except (ValueError, OSError, zipfile.BadZipFile, RecursionError) as error:
        sys.exit(str(error))
