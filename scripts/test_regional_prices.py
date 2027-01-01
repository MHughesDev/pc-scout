"""Offline release parser checks. No download or local dataset needed."""
from hashlib import sha256
from pathlib import Path
import tempfile
import unittest

from regional_prices import parse, verify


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


if __name__ == "__main__":
    unittest.main()
