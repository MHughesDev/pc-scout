"""Compile one reviewed, operator-supplied Happy Endpoint edition. No networking."""
import argparse
import csv
from datetime import date
from decimal import Decimal
import hashlib
import json
from pathlib import Path
import re

HERE = Path(__file__).resolve().parent
SOURCE = json.loads((HERE / "source.json").read_text())
SELECT = {
    "3400079457": ("Laptops", "chromebook", "storage-conflict"),
    "3216399795": ("Headphones", "headset", "quarantined-identity"),
}


def require(ok):
    if not ok:
        raise ValueError("Unexpected price series, schema or edition")


def table(root, name):
    # Hash the exact byte stream consumed by the parser, including line endings.
    digest = hashlib.sha256()

    def lines(stream):
        size = 0
        while raw := stream.readline(8193):
            size += len(raw)
            require(len(raw) <= 8192 and size <= 500_000)
            digest.update(raw)
            yield raw.decode("utf-8")

    with (root / name).open("rb") as stream:
        if name.endswith(".csv"):
            yield from csv.DictReader(lines(stream), strict=True)
        else:
            require("license: cc-by-4.0" in "".join(lines(stream)))
    require(digest.hexdigest() == SOURCE["sha256"][name])


def build(root):
    list(table(root, "README.md"))
    catalog, points = {}, {}
    for row in table(root, "products.csv"):
        key = row["productId"]
        require(key not in catalog and re.fullmatch(r"[0-9]{10}", key))
        catalog[key], points[key] = row, {}
    require(len(catalog) == 10)
    for row in table(root, "daily_prices.csv"):
        key, day, shop, price = (row[k] for k in ("productId", "day", "shop", "price_usd"))
        require(key in catalog and day not in points[key] and len(row) == 4)
        require(date.fromisoformat(day).isoformat() == day <= SOURCE["published"][:10])
        require(shop.isprintable() and 0 < len(shop.strip()) <= 100)
        require(re.fullmatch(r"\d{1,7}(?:\.\d{1,2})?", price))
        amount = int(Decimal(price) * 100)
        require(amount > 0)
        points[key][day] = [amount, shop]
    series = []
    for key, row in catalog.items():
        days = sorted(points[key])
        require(len(days) == int(row["days_recorded"]) and days[0] == row["first_recorded"][:10]
                and days[-1] == row["last_recorded"][:10])
        if key in SELECT:
            category, local, flag = SELECT[key]
            require(row["categoryName"] == category)
            series.append(dict(id=key, label=row["name"], category=local, flag=flag,
                               days=[[d, *points[key][d]] for d in days]))
    count = sum(map(len, points.values()))
    require(count == 5930 and len(series) == 2)
    return (json.dumps(dict(revision=SOURCE["revision"], input=count, series=series), separators=(",", ":")) + "\n").encode()


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("folder", type=Path)
    parser.add_argument("--create", action="store_true")
    args = parser.parse_args()
    data = build(args.folder)
    target = HERE / "daily.json"
    if args.create and not target.exists():
        with target.open("xb") as out:
            out.write(data)
    require(target.read_bytes().replace(b"\r\n", b"\n") == data)
    print(json.dumps(dict(bytes=len(data), digest=hashlib.sha256(data).hexdigest(), replayAdded=0)))
