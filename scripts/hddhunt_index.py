"""Reconcile a reviewed HDDHunt Git revision locally, without contacting a retailer."""
import argparse
from datetime import date, datetime, timedelta, timezone
from decimal import Decimal
import csv
import hashlib
import io
import json
import os
from pathlib import Path
import re
import statistics
import subprocess

PIN = "f89e6084509c331649d60b3e8b39931e934fcda6"
REPO = "https://github.com/AdamDudley/hddhunt-price-index"
# The two publications on the day median reporting began have different generation rules.
FIRST = "66eb6d1418f62d1772468539936f1261be41ba83"
REVISED = "ab85cf5a3937ce9518dbe6ccc7aa5c487f4a8510"
METHODS = {
    FIRST: ("80c8401bf0296f509802357dea714af11f802a96065dd800c97febc3c8f50dcc",
            "f39322a5afd355c60fbb7a6e334e6f5853582c82b84f95c5807328dc4827dad0"),
    REVISED: ("0844cfdf68e2b05ad0c45be243856f2e431fcc9a9719d33a1b9c50c5f46044c0",
              "0de1dec93d8e2d93768caf1f4c370b6f510f46c08f7bb3f95a0108de17c501ea"),
    PIN: ("a82c893331406f1482adb3fe311a356e66196ef0ede80c9791811dd48111e29d",
          "e248f5e72b31675894082b37a4ae9285896e3196e60cccdadeebc53cb1b71ae7"),
}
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


def unique_fields(pairs):
    fields = dict(pairs)
    check(len(fields) == len(pairs), "duplicate JSON field")
    return fields


def source_files(clone, revision):
    """Inspect only the requested Git commit. Never execute any publisher code."""
    check(re.fullmatch("[0-9a-f]{40}", revision), "full reviewed commit")

    def git(*args, data=None):
        return subprocess.run(["git", "--no-replace-objects", *args], cwd=clone, input=data,
                              env={**os.environ, "GIT_NO_LAZY_FETCH": "1"}, check=True,
                              capture_output=True, timeout=60).stdout

    check(git("cat-file", "-t", revision) == b"commit\n", "commit object")
    if revision not in METHODS:
        check(git("merge-base", PIN, revision).strip() == PIN.encode(), "unrelated edition")
    generator = "scripts/generate-snapshot.py"
    entries = (git("ls-tree", "-l", revision) +
               git("ls-tree", "-l", revision, "--", generator)).decode().splitlines()
    objects = {}
    total = 0
    for line in entries:
        desc, name = line.split("\t")
        if name not in ("LICENSE", "CITATION.cff", "README.md", generator) and not name.startswith("price-index-"):
            continue
        mode, kind, ref, size = desc.split()
        bound = 4_000_000 if name == "price-index-timeseries.jsonl" else 200_000
        check(mode == ("100755" if name == generator else "100644") and kind == "blob" and 0 < int(size) <= bound, "tree")
        total += int(size)
        check(total <= 48_000_000 and len(objects) < 7500, "source limits")
        objects[name] = (ref, int(size))
    batch = io.BytesIO(git("cat-file", "--batch", data="".join(ref + "\n" for ref, _ in objects.values()).encode()))
    files = {}
    for name, (ref, size) in objects.items():
        check(batch.readline() == f"{ref} blob {size}\n".encode(), "blob header")
        files[name] = batch.read(size)
        check(len(files[name]) == size and batch.read(1) == b"\n", "blob size")
    check(batch.read(1) == b"", "unexpected blob")
    check(sha(files["LICENSE"]) == "9ba9550ad48438d0836ddab3da480b3b69ffa0aac7b7878b5a0039e7ab429411"
          and sha(files["CITATION.cff"]) == "247652db00d0c79424812ec702e2ed0e3c22e0c440a7c98489bb01aaadedce28",
          "license or attribution changed")
    methods = (sha(files["README.md"]), sha(files["scripts/generate-snapshot.py"]))
    check(methods == METHODS.get(revision, METHODS[PIN]), "methodology or generator changed")
    publication = git("show", "-s", "--format=%cI", revision).decode().strip()
    check(datetime.fromisoformat(publication) <= datetime.now(timezone.utc), "future publication")
    return files, publication


def headline(curve):
    """Check publisher extrema against its own curve, including its three divergent lows."""
    rates = {tb: cents(curve["per_tier"][str(tb)]) for tb in TIERS}
    values = []
    for field, extreme in [("cheapest", min), ("dearest", max)]:
        tb = curve[field + "_tier_tb"]
        rate = cents(curve[field + "_usd_per_tb"])
        check(tb in rates and rates[tb] == rate == extreme(rates.values()), field + " curve headline")
        values.extend([tb, rate])
    medians = curve.get("median_per_tier", {})
    counts = curve.get("median_sample_n_per_tier", {})
    keys = {str(t) for t in TIERS} if "median_per_tier" in curve else set()
    check(set(medians) == set(counts) == keys, "median series coverage")
    large = [v for key, v in medians.items() if int(key) >= 16 and v is not None]
    floor = curve.get("median_floor_16tb_plus_usd_per_tb")
    check(floor == (round(statistics.median(large), 2) if large else None), "16 TB+ median")
    return [curve["date"], *values, cents(floor) if floor is not None else None]


def revisions(clone):
    summaries = []
    current = build(clone, PIN, summaries)
    first = build(clone, FIRST)
    revised = build(clone, REVISED)
    check(len(first["days"]) == len(revised["days"]) == 4 and
          first["days"][:3] == revised["days"][:3] and revised["days"] == current["days"][:4] and
          revised["labels"] == current["labels"][:len(revised["labels"])], "unexpected historical revision")
    check(first["days"][-1]["date"] == revised["days"][-1]["date"] == "2026-08-20" and
          datetime.fromisoformat(first["committed"]) < datetime.fromisoformat(revised["committed"]), "revision order")

    def publication(edition):
        return {k: edition[k] for k in ("commit", "committed", "series")} | {
            k: edition["days"][-1][k] for k in ("csv", "json")}

    prior = []
    for tb, price, low, median, n, listings, label, updated, curve in first["days"][-1]["tiers"]:
        check(median is None and n is None and curve is None, "original publication")
        brand, title = first["labels"][label]
        prior.append(dict(tb=tb, price=price, low=low, listings=listings, brand=brand, title=title, updated=updated))
    return {k: current[k] for k in ("credit", "url", "license", "terms", "source", "commit", "series")} | {
        "revision": {"date": "2026-08-20", "original": publication(first),
                     "replacement": publication(revised), "previous": prior}, "headlines": summaries}


def build(clone, revision=PIN, summaries=None):
    files, publication = source_files(clone, revision)
    series = files["price-index-timeseries.jsonl"]
    history = [json.loads(line, object_pairs_hook=unique_fields) for line in series.splitlines()]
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
        reader = csv.DictReader(io.StringIO(raw.decode()), strict=True)
        rows = list(reader)
        columns = ["capacity_tb", "cheapest_usd_per_tb", "price_usd", "drive", "brand", "interface",
                   "form_factor", "new_hdd_listings_in_tier", "listing_last_updated", "snapshot_date"]
        if "median_per_tier" in curve:
            columns[2:2] = ["median_usd_per_tb", "median_sample_n"]
        check(reader.fieldnames == columns and all(None not in r and None not in r.values() for r in rows), "CSV shape")
        picks = json.loads(detail, object_pairs_hook=unique_fields)
        keys = [str(t) for t in TIERS]
        check(curve["metric"] == METRIC and sorted(curve["per_tier"], key=int) == keys and
              [c["capacity_tb"] for c in rows] == keys and [j["tier"] for j in picks] == TIERS, "tier set")
        summary = headline(curve)
        if summaries is not None:
            summaries.append(summary)
        tiers = []
        for row, pick in zip(rows, picks, strict=True):
            t = pick["tier"]
            drive = pick["pick"]
            stamp = datetime.fromisoformat(drive["last_updated"])
            check(stamp.utcoffset() == timezone.utc.utcoffset(None) and stamp.date() <= date.fromisoformat(day)
                  and stamp <= datetime.fromisoformat(publication)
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
            check(0 < depth == int(pick["tier_new_hdd_listings"]), "depth")
            n = pick.get("tier_median_sample_n")
            median = pick.get("tier_median_price_per_tb")
            check(n is None or (type(n) is int and 0 <= n <= depth), "sample bound")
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
            "terms": "https://creativecommons.org/licenses/by/4.0/", "source": REPO, "commit": revision,
            "committed": publication, "series": sha(series), "labels": labels, "days": days}


def comparison(previous, current):
    def cells(edition):
        result = {}
        for day in edition["days"]:
            for row in day["tiers"]:
                # Label indices are local to a release. Compare the resolved text.
                result[day["date"], row[0]] = row[1:6] + edition["labels"][row[6]] + row[7:]
        return result

    def gaps(days):
        first, last = map(date.fromisoformat, [min(days), max(days)])
        return {(first + timedelta(days=i)).isoformat() for i in range((last - first).days)} - days

    old, new = cells(previous), cells(current)
    prior_days, days = {day for day, _ in old}, {day for day, _ in new}
    shared = old.keys() & new.keys()
    changed = sorted(k for k in shared if old[k] != new[k])
    conflicts = [[day, tb, row[1], row[-1]] for (day, tb), row in new.items() if row[-1] is not None]
    return {"from": previous["commit"], "to": current["commit"], "cutoff": max(days),
            "retained": len(new), "unchanged": len(shared) - len(changed),
            "added": len(new.keys() - old.keys()), "withdrawn": sorted(old.keys() - new.keys()),
            "revised": changed, "missing": sorted(gaps(days)), "recovered": sorted(gaps(prior_days) & days),
            "conflicts": conflicts}


if __name__ == "__main__":
    cli = argparse.ArgumentParser(description=__doc__)
    cli.add_argument("clone", type=Path)
    mode = cli.add_mutually_exclusive_group()
    mode.add_argument("--revisions", action="store_true", help="rebuild the reviewed revision and headline supplement")
    mode.add_argument("--compare", nargs=2, metavar=("OLD", "NEW"), help="compare two reviewed local editions")
    mode.add_argument("--revision", default=PIN, help="full reviewed Git commit, local objects only")
    args = cli.parse_args()
    if args.compare:
        print(json.dumps(comparison(*(build(args.clone, rev) for rev in args.compare))))
        raise SystemExit
    key = "headlines" if args.revisions else "days"
    data = revisions(args.clone) if args.revisions else build(args.clone, args.revision)
    daily = data.pop(key)
    print(json.dumps(data, ensure_ascii=False, separators=(",", ":"))[:-1] + f',"{key}":[')
    print(",\n".join(json.dumps(day, separators=(",", ":")) for day in daily) + "]}")
