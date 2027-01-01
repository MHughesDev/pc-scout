"""Reconcile a reviewed HDDHunt Git revision locally, without contacting a retailer."""
from datetime import date, datetime, timezone
from decimal import Decimal
import csv
import hashlib
import io
import json
from pathlib import Path
import re
import subprocess
import sys

PIN = "f89e6084509c331649d60b3e8b39931e934fcda6"
REPO = "https://github.com/AdamDudley/hddhunt-price-index"
TIERS = list(range(4, 25, 2))
EXPECTED_CONFLICTS = {("2026-08-17", 6), ("2026-08-17", 8), ("2026-08-17", 16)}
METRIC = "cheapest_new_internal_3.5in_sata_usd_per_tb"


def check(ok, label):
    if not ok:
        raise ValueError("Review HDDHunt " + label)


def sha(raw):
    return hashlib.sha256(raw).hexdigest()


def cents(value):
    amount = Decimal(str(value)) * 100
    check(amount.is_finite() and 0 < amount == int(amount), "cent precision")
    return int(amount)


def build(clone):
    def git(*args):
        return subprocess.check_output(["git", "--no-replace-objects", *args], cwd=clone)

    entries = git("ls-tree", "-l", PIN).decode().splitlines()
    files = {}
    for line in entries:
        desc, name = line.split("\t")
        mode, kind, _, size = desc.split()
        if name in ("CITATION.cff", "LICENSE") or name.startswith("price-index-"):
            check(mode == "100644" and kind == "blob" and 0 < int(size) < 200_000, "tree")
            files[name] = git("show", PIN + ":" + name)
    check(sha(files["LICENSE"]) == "9ba9550ad48438d0836ddab3da480b3b69ffa0aac7b7878b5a0039e7ab429411"
          and b"license: CC-BY-4.0" in files["CITATION.cff"], "license")
    publication = git("show", "-s", "--format=%cI", PIN).decode().strip()
    series = files["price-index-timeseries.jsonl"]
    history = [json.loads(line) for line in series.splitlines()]
    dates = [r["date"] for r in history]
    check(dates and dates == sorted(set(dates)) and dates[-1] <= publication[:10], "date order")
    for suffix in ("csv", "json"):
        dated = sorted(k[12:-len(suffix)-1] for k in files if re.fullmatch(r"price-index-\d{4}-\d\d-\d\d\." + suffix, k))
        check(dated == dates, "edition coverage")
    check(files["price-index-latest.csv"] == files["price-index-" + dates[-1] + ".csv"], "latest alias")

    labels, days, conflicts = [], [], set()
    for curve in history:
        day = curve["date"]
        name = "price-index-" + day
        raw, detail = files[name + ".csv"], files[name + ".json"]
        rows = list(csv.DictReader(io.StringIO(raw.decode()), strict=True))
        picks = json.loads(detail)
        keys = [str(t) for t in TIERS]
        check(curve["metric"] == METRIC and sorted(curve["per_tier"], key=int) == keys and
              [c["capacity_tb"] for c in rows] == keys and [j["tier"] for j in picks] == TIERS, "tier set")
        tiers = []
        for row, pick in zip(rows, picks, strict=True):
            t = pick["tier"]
            drive = pick["pick"]
            stamp = datetime.fromisoformat(drive["last_updated"])
            check(stamp.utcoffset() == timezone.utc.utcoffset(None) and stamp.date() <= date.fromisoformat(day)
                  and row["listing_last_updated"] == drive["last_updated"] and row["snapshot_date"] == day, "timestamps")
            check(drive["capacity_gb"] == t * 1000 and row["interface"] == drive["interface"] == "SATA"
                  and row["form_factor"] == drive["form_factor"] == 'Internal 3.5"'
                  and row["drive"] == drive["name"] and row["brand"] == drive["brand"], "scope")
            price = cents(row["price_usd"])
            low = cents(row["cheapest_usd_per_tb"])
            check(price == cents(drive["price"]) and abs(drive["price_per_tb"] * t - drive["price"]) < 1e-8
                  and low == cents(round(drive["price_per_tb"], 2)), "USD/TB")
            alternative = cents(curve["per_tier"][str(t)])
            if low != alternative:
                conflicts.add((day, t))
            depth = int(row["new_hdd_listings_in_tier"])
            check(depth == int(pick["tier_new_hdd_listings"]), "depth")
            n = pick.get("tier_median_sample_n")
            median = pick.get("tier_median_price_per_tb")
            check((int(row["median_sample_n"]) if row.get("median_sample_n") else None)
                  == n == curve.get("median_sample_n_per_tier", {}).get(str(t)), "sample size")
            check((float(row["median_usd_per_tb"]) if row.get("median_usd_per_tb") else None)
                  == median == curve.get("median_per_tier", {}).get(str(t)), "median")
            check((median is not None) == (n is not None and n >= 3), "median threshold")
            label = [row["brand"], row["drive"]]
            if label not in labels:
                labels.append(label)
            tiers.append([t, price, low, cents(median) if median is not None else None, n, depth, labels.index(label),
                          drive["last_updated"], alternative if alternative != low else None])
        days.append({"date": day, "csv": sha(raw), "json": sha(detail), "tiers": tiers})
    check(conflicts == EXPECTED_CONFLICTS, "changed disagreements")
    return {"credit": "HDDHunt", "url": "https://hddhunt.com/", "license": "CC BY 4.0",
            "terms": "https://creativecommons.org/licenses/by/4.0/", "source": REPO, "commit": PIN,
            "committed": publication, "series": sha(series), "labels": labels, "days": days}


if __name__ == "__main__":
    data = build(Path(sys.argv[1]))
    daily = data.pop("days")
    print(json.dumps(data, ensure_ascii=False, separators=(",", ":"))[:-1] + ',"days":[')
    print(",\n".join(json.dumps(day, separators=(",", ":")) for day in daily) + "]}")
