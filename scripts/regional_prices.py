"""Reconcile pinned, locally supplied CostInflation CC0 US price releases."""
import argparse
import csv
from datetime import date, timedelta
from decimal import Decimal
import hashlib
import json
from pathlib import Path
import re

ROOT = Path(__file__).resolve().parents[1] / "apps/server/src/market/regional"
SOURCES = json.loads((ROOT / "sources.json").read_text(encoding="utf8"))
PANEL = json.loads((ROOT / "panel-source.json").read_text(encoding="utf8"))
CATEGORIES = {"ddr5_memory": "ram", "nvme_ssd": "ssd", "internal_hdd": "hdd"}
START = date(2026, 7, 13)
HEADER = ("series_id series_title canonical_url geography_type geography_id geography_label observed_date "
          "product_name quantity_value quantity_unit quantity_name price_amount currency_code "
          "normalized_price_amount normalized_quantity_value normalized_quantity_unit").split()


def require(ok, msg):
    if not ok:
        raise ValueError(msg)


def verify(path, digest, limit):
    require(path.is_file() and path.stat().st_size <= limit, "Missing or oversized file")
    with path.open("rb") as stream:
        require(hashlib.file_digest(stream, "sha256").hexdigest() == digest, "Publisher file changed")


def parse(row, key):
    (series, _, _, level, code, label, day, title, amount, unit, _, price, currency, scaled, target, basis) = row
    category = CATEGORIES.get(series)
    allowed = {"storage": ("ssd", "hdd"), "panel": ("ram", "ssd", "hdd")}
    require(category in allowed.get(key, (key,)), "Unexpected category")
    require(level == "postal_code" and re.fullmatch("[0-9]{5}", code) and label, "Invalid market")
    index = (date.fromisoformat(day) - START).days
    require((8 <= index <= 36 if key in allowed else 0 <= index <= 28)
            and (START + timedelta(days=index)).isoformat() == day, "Invalid date")
    require(0 < len(title) <= 360 and title == title.strip() and not re.search(
        r"[\x00-\x1f\x7f@]|https?://|www\.|^[=+-]", title, re.I), "Invalid title")
    require(currency == "USD" and re.fullmatch(r"[0-9]{1,6}(?:\.[0-9]{1,2}0{0,2})?", price), "Invalid USD")
    cents = int(Decimal(price) * 100)
    require(cents > 0 and Decimal(target) == 1 and
            basis == ("gigabytes" if category == "ram" else "terabytes"), "Invalid price or target")
    quantity = Decimal(amount)
    if unit == "unknown":
        require(quantity == 0 and not scaled, "Unresolved capacity")
        capacity = None
    else:
        require(unit == "gigabytes" or (category != "ram" and unit == "terabytes"), "Invalid units")
        gb = quantity * (1000 if unit == "terabytes" else 1)
        require(0 < gb <= 100000 and gb == int(gb), "Invalid capacity")
        expected = Decimal(price) * (1 if category == "ram" else 1000) / gb
        require(abs(Decimal(scaled) - expected) <= Decimal("0.00005"), "Inconsistent unit price")
        capacity = [float(quantity), "GB" if unit == "gigabytes" else "TB"]
    return category, title, capacity, index, cents, code, label


def compile_panel(folder):
    markets, series = {}, {}
    for key, source in SOURCES.items():
        card, data = folder / (key + ".md"), folder / (key + ".csv")
        verify(card, source["cardSha256"], 100000)
        require(source["license"] == "cc0-1.0" and card.read_text(encoding="utf8").startswith(
            "---\nlicense: cc0-1.0\n"), "Unapproved license")
        verify(data, source["sha256"], 45000000)
        days = set()
        with data.open(encoding="utf8", newline="") as file:
            reader = csv.reader(file, strict=True)
            require(next(reader) == HEADER, "Schema changed")
            count = 0
            for row in reader:
                category, title, capacity, index, cents, code, label = parse(row, key)
                require(markets.setdefault(code, label) == label, "Market name changed")
                days.add((category, index, code))
                saved, prices = series.setdefault((category, title), (capacity, {}))
                require(saved == capacity, "Conflicting capacity on identical title")
                # One set per publication preserves provenance where the two files overlap.
                zones = prices.setdefault((index, cents), (set(), set()))[key == "storage"]
                require(code not in zones, "Unexpected duplicate within publication")
                zones.add(code)
                count += 1
        require(count == source["rows"] and len(markets) == 12 and
                len(days) == 29 * 12 * (2 if key == "storage" else 1), "Incomplete publication")

    markets = dict(sorted(markets.items()))
    bits = {code: 1 << i for i, code in enumerate(markets)}
    files = {}
    for (category, title), (capacity, prices) in sorted(series.items()):
        # Keep generated files small and plain text. A title remains entirely in one partition.
        group = category
        if category == "ssd":
            gb = capacity[0] * (1000 if capacity[1] == "TB" else 1) if capacity else 0
            group += "-small" if gb < 1000 else "-medium" if gb < 2000 else "-large"
        points = [[day, cents, *(sum(bits[z] for z in zones) for zones in source_sets)]
                  for (day, cents), source_sets in sorted(prices.items())]
        files.setdefault(group, []).append([title, capacity, points])

    output = {"markets": markets}
    for name, rows in files.items():
        output[name] = rows
    return output


BASE = ("markets", "ram", "hdd", "ssd-small", "ssd-medium", "ssd-large")


def supplemental_rows(folder):
    card, data = folder / "panel.md", folder / "panel.csv"
    require(re.fullmatch("[0-9a-f]{40}", PANEL["revision"]), "Invalid panel revision")
    verify(card, PANEL["cardSha256"], 100000)
    info = card.read_text(encoding="utf8")
    require(PANEL["license"] == "cc0-1.0" and info.startswith("---\nlicense: cc0-1.0\n")
            and "path: " + PANEL["file"] + "\n" in info, "Unapproved panel card")
    verify(data, PANEL["sha256"], PANEL["bytes"])
    with data.open(encoding="utf8", newline="") as stream:
        reader = csv.reader(stream, strict=True)
        require(next(reader) == HEADER, "Schema changed")
        total = candidates = 0
        for row in reader:
            require(len(row) == len(HEADER), "Unexpected column count")
            total += 1
            if row[0] in CATEGORIES:
                candidates += 1
                yield parse(row, "panel")
        require(total == PANEL["publicationRows"] and candidates == PANEL["candidateRows"],
                "Panel row count changed")


def baseline():
    # Bind the compact overlap representation to these exact normalized UTF-8 partitions.
    base, digests = {}, {}
    for name in BASE:
        raw = (ROOT / (name + ".json")).read_text(encoding="utf8")
        digests[name] = hashlib.sha256(raw.encode("utf8")).hexdigest()
        base[name] = json.loads(raw)
    return base, digests


def whole_system(title):
    # Reviewed exceptions in this pinned DDR5 series. Compatibility text alone is insufficient.
    return bool(re.search(r"\b(?:Mini PC|Desktop Computers|Laptop Computer|NAS)\b", title, re.I)
                and re.search(r"\b(?:SSD|HDMI|NVMe|Diskless)\b", title, re.I))


def reconcile(base, incoming):
    markets = base["markets"]
    bits = {code: 1 << i for i, code in enumerate(sorted(markets))}
    overlap, capacities, additions = {}, {}, {}
    for part in BASE[1:]:
        category = part.split("-")[0]
        for title, capacity, points in base[part]:
            capacities[category, title] = capacity
            for day, cents, individual, storage in points:
                if day >= 8:
                    overlap[category, title, day, cents] = individual | storage

    days = set()
    repeated = excluded = accepted = 0
    for category, title, capacity, day, cents, code, label in incoming:
        require(markets.get(code) == label, "Unknown ZIP or market label")
        if category == "ram" and whole_system(title):
            excluded += 1
            continue
        require(capacities.setdefault((category, title), capacity) == capacity, "Conflicting package capacity")
        days.add((category, day, code))
        accepted += 1
        key = category, title, day, cents
        bit = bits[code]
        if key in overlap:
            require(overlap[key] & bit, "Repeated or changed panel ZIP")
            overlap[key] ^= bit
            repeated += 1
        else:
            # The extension stores only reviewed days after the four-source RAM release.
            require(category == "ram" and 29 <= day <= 36, "Unreviewed historical correction")
            points = additions.setdefault(title, {})
            mask = points.get((day, cents), 0)
            require(not mask & bit, "Repeated panel ZIP")
            points[day, cents] = mask | bit
    require(not any(overlap.values()), "Incomplete regional overlap")
    extension = [[title, capacities["ram", title],
                  [[day, cents, mask] for (day, cents), mask in sorted(points.items())]]
                 for title, points in sorted(additions.items())]
    return extension, {"accepted": accepted, "excluded": excluded, "overlap": repeated,
                       "addedZips": accepted - repeated, "addedPrices": sum(len(row[2]) for row in extension),
                       "marketDays": len(days)}


def compile_extension(folder):
    base, digests = baseline()
    rows, counts = reconcile(base, supplemental_rows(folder))
    require(counts["accepted"] == PANEL["rows"] and counts["marketDays"] == 29 * 12 * 3,
            "Unexpected hardware counts or market calendar")
    print(json.dumps(counts))
    return {"ram-extension": {"baseline": digests, "source": PANEL["sha256"], "rows": rows}}


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("folder", type=Path, nargs="?", help="Directory of pinned cards and CSVs, omit for URLs")
    parser.add_argument("--write", action="store_true", help="Regenerate after validation instead of checking")
    parser.add_argument("--panel", action="store_true", help="Check or rebuild the 57-category extension only")
    args = parser.parse_args()
    if not args.folder:
        for key, src in ({"panel": PANEL} if args.panel else SOURCES).items():
            root = "https://huggingface.co/datasets/" + src["repo"]
            print(key + ".md", root + "/raw/" + src["revision"] + "/README.md")
            print(key + ".csv", root + "/resolve/" + src["revision"] + "/" + src["file"])
        return
    generate = compile_extension if args.panel else compile_panel
    for name, content in generate(args.folder).items():
        path = ROOT / (name + ".json")
        if args.write:
            text = json.dumps(content, separators=(",", ":"), ensure_ascii=False)
            if isinstance(content, list):
                text = "[\n" + ",\n".join(json.dumps(r, separators=(",", ":"), ensure_ascii=False)
                                           for r in content) + "\n]"
            path.write_text(text + "\n", encoding="utf8", newline="\n")
        require(json.loads(path.read_text(encoding="utf8")) == content, "Bundle mismatch in " + name)
        print(name, len(content))


if __name__ == "__main__":
    main()
