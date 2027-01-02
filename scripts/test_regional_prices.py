"""Offline release parser checks. No download or local dataset needed."""
from hashlib import sha256
from pathlib import Path
import tempfile
import unittest

from regional_prices import BASE, baseline, parse, reconcile, verify


class ParseTest(unittest.TestCase):
    sample = ["nvme_ssd", "NVMe SSDs", "", "postal_code", "01234", "Example",
              "2026-07-28", "SSD Model A", "500", "gigabytes", "", "49.9900", "USD", "99.98", "1", "terabytes"]

    def test_exact_units_and_amounts(self):
        self.assertEqual(parse(self.sample, "storage"), ("ssd", "SSD Model A", [500, "GB"], 15, 4999, "01234", "Example"))
        row = self.sample.copy()
        row[8:10], row[13] = ["0", "unknown"], ""
        self.assertIsNone(parse(row, "ssd")[2])

    def test_rejects_ambiguous_scope_and_invalid_fields(self):
        for index, value in [(0, "ddr5_memory"), (3, "city"), (4, "1234"), (6, "2026-07-20"),
                             (7, "https://example.org"), (8, "0"), (9, "unknown"), (11, "0"),
                             (11, "49.999"), (12, "CAD"), (13, "49.99"), (14, "10"), (15, "gigabytes")]:
            with self.subTest(index=index, value=value), self.assertRaises(ValueError):
                parse(self.sample[:index] + [value] + self.sample[index + 1:], "storage")

    def test_wrong_file_or_oversized_release_fails_closed(self):
        with tempfile.TemporaryDirectory() as tmp:
            path = Path(tmp) / "sample"
            path.write_bytes(b"abc")
            digest = sha256(b"abc").hexdigest()
            verify(path, digest, 3)
            with self.assertRaises(ValueError):
                verify(path, digest, 2)
            path.write_bytes(b"def")
            with self.assertRaises(ValueError):
                verify(path, digest, 3)


class PanelTest(unittest.TestCase):
    def setUp(self):
        self.base = {name: [] for name in BASE}
        self.base["markets"] = {"01234": "East", "56789": "West"}
        self.base["ram"] = [["Kit", [32, "GB"], [[8, 9999, 1, 0]]]]
        self.same = ("ram", "Kit", [32, "GB"], 8, 9999, "01234", "East")
        self.new = ("ram", "Kit", [32, "GB"], 29, 12345, "01234", "East")

    def test_existing_archive(self):
        base, digests = baseline()
        self.assertEqual(set(digests), set(BASE))
        points = [point for part in BASE[1:] for _, _, cells in base[part] for point in cells]
        self.assertEqual(len(points), 24478)
        self.assertEqual(sum((a | b).bit_count() for _, _, a, b in points), 174874)

    def test_new_zip_and_system_exclusions(self):
        extra = self.new[:-2] + ("56789", "West")
        system = ("ram", "Mini PC including 1TB SSD", [32, "GB"]) + self.new[3:]
        rows = [self.same, self.new, extra, system]
        delta, counts = reconcile(self.base, rows)
        self.assertEqual(delta, [["Kit", [32, "GB"], [[29, 12345, 3]]]])
        self.assertEqual(counts, {"accepted": 3, "excluded": 1, "overlap": 1,
                                  "addedZips": 2, "addedPrices": 1, "marketDays": 3})
        self.assertEqual(reconcile(self.base, reversed(rows)), (delta, counts))

    def test_invalid_revisions(self):
        for batch in ([], [self.same, self.same], [self.same, self.new, self.new],
                      [self.same, self.new[:2] + ([0.032, "TB"],) + self.new[3:]],
                      [self.same[:4] + (9998,) + self.same[5:]], [self.same[:-1] + ("Moved",)],
                      [self.same[:-2] + ("56789", "West")]):
            with self.subTest(batch=batch), self.assertRaises(ValueError):
                reconcile(self.base, batch)

    def test_panel_calendar_and_comparison_basis(self):
        row = ParseTest.sample.copy()
        row[6] = "2026-08-18"
        self.assertEqual(parse(row, "panel")[3], 36)
        for index, value in [(0, "new_hardware"), (6, "2026-08-19"), (6, "2026-07-20"),
                             (9, "megabytes"), (12, "CAD"), (13, "49.99"), (15, "gigabytes")]:
            with self.subTest(index=index), self.assertRaises(ValueError):
                parse(row[:index] + [value] + row[index + 1:], "panel")


if __name__ == "__main__":
    unittest.main()
