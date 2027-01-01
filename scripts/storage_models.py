"""Aggregate only the three licensed Linux Hardware SMART summary tables offline."""
import argparse
from collections import Counter, defaultdict
from decimal import Decimal
from hashlib import sha256
import json
from pathlib import Path
import re

REVISION = "cd6494d06b41f16820ff4268cb9edbb77565190e"
DIGESTS = {
    "HDD": "02f6d59236c143b668ec35d62ed297674cb60b8e7bf5141c1113f27155ae6fa8",
    "NVMe": "a87bb663821ef2a99f02de5758763ca40748f7456fcb623810534d6a24126ecf",
    "SSD": "c1805904735df166abc8a78b123eac18b58053b6c99e7348d7f66116689b4c4c",
}
LICENSE = "4014722237c90b6f8effc35b6e04a47815c03ef14ee24683d6c1dfd0b9b644d0"
GENERIC = re.compile(r'\b(?:\d+(?:\.\d+)?\s*[GT]B?|M\.2|PCIe|SATA[123]?|2\.5|[23567]mm|G[34]x[24]|'
                     r'Gen ?\d|NVMe|SSD|HDD|PRO|PLUS|ATA|USB)\b', re.I)
CAPACITY = re.compile(r'\b(\d+(?:\.\d+)?)\s*([GT])B\b', re.I)
IDENTIFIER = re.compile(r'[a-fA-F0-9]{12}')


def require(ok, issue):
    if not ok:
        raise ValueError("Review storage publication: " + issue)


def read(path, expected):
    require(path.is_file() and not path.is_symlink() and path.stat().st_size <= 15_000_000, "input size")
    data = path.read_bytes()
    require(sha256(data).hexdigest() == expected, "source or license change")
    return data


def rows(tables):
    for kind, data in tables.items():
        for line in data.splitlines():
            if not line.startswith(b"|") or line.startswith((b"| MFG", b"|---")):
                continue
            require(line.count(b"|") == 8 and line.endswith(b"|"), "table shape")
            # Only use the fourth field for in-memory reconciliation. Ignore all
            # other columns, including reported reliability measurements.
            maker, model, size, key = [v.strip().decode("ascii") for v in line.split(b"|", 5)[1:5]]
            require(IDENTIFIER.fullmatch(key), "report key format")
            yield key.upper(), (kind, maker, model, size)


def exclusion(maker, model, size):
    if ("..." in maker + model + size or not re.fullmatch(r'[1-9]\d*(?:\.\d+)? [GT]B', size)
            or not re.fullmatch(r'[A-Za-z0-9 .+-]{1,9}', maker)
            or not re.fullmatch(r'[A-Za-z0-9 _."()+-]{1,18}', model) or re.search(r'(?<![a-zA-Z0-9])[a-fA-F0-9]{12}(?![a-zA-Z0-9])', model)):
        return "malformed"
    if maker.lower() in {"china", "oem", "satafirm", "satadom", "western", "silicon", "solid"}:
        return "makerUnclear"
    tokens = GENERIC.sub(" ", model)
    if not re.search("[A-Za-z]", tokens) or not re.search("[0-9]", tokens):
        return "generic"
    value, unit = size.split()
    gb = Decimal(value) * (1000 if unit == "TB" else 1)
    if any(Decimal(v) * (1000 if u.upper() == "T" else 1) != gb for v, u in CAPACITY.findall(model)):
        return "sizeConflict"
    return None


def aggregate(tables):
    # Full first pass so a later conflict invalidates even the first report.
    keys = {}
    for key, group in rows(tables):
        if keys.setdefault(key, group) != group:
            keys[key] = None
    # Retain full model strings such as Hitachi part numbers only when no
    # embedded 12-character substring matches a real key from any table.
    for group in set(keys.values()) - {None}:
        name = group[2].upper()
        require(not any(name[i:i+12] in keys for i in range(len(name) - 11)), "unsafe model")
    conflicts = sum(group is None for group in keys.values())
    summaries = {t: dict(kind=t, raw=0, conflictRows=0, duplicates=0, excluded=0, evidence=0, groups=0,
                         reasons=Counter()) for t in tables}
    counts = Counter()
    for key, group in rows(tables):
        summary = summaries[group[0]]
        summary["raw"] += 1
        if key not in keys:
            summary["duplicates"] += 1
        elif keys[key] is None:
            summary["conflictRows"] += 1
        else:
            del keys[key]
            counts[group] += 1
    makers, classes = defaultdict(set), defaultdict(set)
    for kind, maker, model, size in counts:
        if not exclusion(maker, model, size):
            makers[kind, model.lower(), size].add(maker.lower())
            classes[maker.lower(), model.lower(), size].add(kind)
    accepted = {kind: [] for kind in tables}
    for (kind, maker, model, size), support in sorted(counts.items()):
        summary = summaries[kind]
        reason = exclusion(maker, model, size)
        if not reason and len(classes[maker.lower(), model.lower(), size]) > 1:
            reason = "classConflict"
        if not reason and len(makers[kind, model.lower(), size]) > 1:
            reason = "makerConflict"
        if not reason and support < 2:
            reason = "single"
        if reason:
            summary["reasons"][reason] += support
            summary["excluded"] += support
        else:
            accepted[kind].append([maker, model, size, support])
            summary["groups"] += 1
            summary["evidence"] += support
    return accepted, summaries, conflicts


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    for name in ("hdd", "nvme", "ssd", "license", "output"):
        parser.add_argument(name, type=Path)
    args = parser.parse_args()
    read(args.license, LICENSE)
    tables = {kind: read(path, DIGESTS[kind]) for kind, path in
              zip(DIGESTS, (args.hdd, args.nvme, args.ssd), strict=True)}
    accepted, summaries, conflicts = aggregate(tables)
    args.output.mkdir()
    for kind, groups in accepted.items():
        payload = "".join(json.dumps(row, separators=(",", ":")) + "\n" for row in groups).encode("ascii")
        require(groups and not re.search(rb'\b[a-fA-F0-9]{12}\b', payload), "unsafe output")
        (args.output / (kind + ".jsonl")).write_bytes(payload)
        summaries[kind].update(sha256=sha256(payload).hexdigest(), inputSha256=DIGESTS[kind])
    manifest = dict(publisher="Linux Hardware", source="https://github.com/linuxhw/SMART", revision=REVISION,
                    license="CC BY 4.0", terms="https://creativecommons.org/licenses/by/4.0/",
                    conflictKeys=conflicts, classes=list(summaries.values()))
    (args.output / "manifest.json").write_bytes((json.dumps(manifest, indent=2) + "\n").encode())


if __name__ == "__main__":
    main()
