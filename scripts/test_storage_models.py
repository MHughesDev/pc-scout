"""Synthetic data only. Run python3 -B -m unittest discover -s scripts -p test_storage_models.py."""
import unittest
from storage_models import aggregate, exclusion


def line(n, maker="Example", model="Drive 12X", size="1 TB"):
    return f"| {maker} | {model} | {size} | {n:012X} | - | - | - |\n".encode()


class StorageModels(unittest.TestCase):
    def test_reconcile_all_classes_before_filtering(self):
        tables = {"HDD": line(1) * 2 + line(2) + line(3) * 2 + line(4, model="Drive 13X"),
                  "SSD": line(3, model="X22") + line(4, model="...")}
        groups, coverage, conflicts = aggregate(tables)
        self.assertEqual(groups, {"HDD": [["Example", "Drive 12X", "1 TB", 2]], "SSD": []})
        self.assertEqual(conflicts, 2)
        self.assertEqual(coverage["HDD"]["duplicates"], 1)
        self.assertEqual(coverage["HDD"]["conflictRows"], 3)
        self.assertEqual(coverage["SSD"]["conflictRows"], 2)

    def test_no_promotion_by_repeats_and_no_alias_guess(self):
        groups, coverage, _ = aggregate({"NVMe": line(1) + line(2) + line(3, maker="Other", model="drive 12X")
                                        + line(4, model="K4") * 2 + line(5, model="K5"),
                                        "SSD": line(6, model="K5") + line(7, model="K5")})
        self.assertFalse(any(groups.values()))
        self.assertEqual(coverage["NVMe"]["reasons"], {"makerConflict": 3, "single": 1, "classConflict": 1})
        self.assertEqual(coverage["SSD"]["reasons"], {"classConflict": 2})

    def test_filter_weak_fields_but_keep_distinct_sizes(self):
        for maker, model, size, reason in [
                ("Example", "Long name...", "1 TB", "malformed"),
                ("OEM", "A1", "1 TB", "makerUnclear"),
                ("Example", "M.2 NVMe 1TB", "1 TB", "generic"),
                ("Example", "X23 1TB", "500 GB", "sizeConflict"),
                ("Example", "X23 1TB", "1000 GB", None),
                ("Example", "X23", "unknown", "malformed")]:
            self.assertEqual(exclusion(maker, model, size), reason)
        groups, _, _ = aggregate({"SSD": line(1) + line(2) + line(3, size="500 GB") + line(4, size="500 GB")})
        self.assertEqual([r[2] for r in groups["SSD"]], ["1 TB", "500 GB"])

    def test_do_not_export_keys_or_accept_damaged_input(self):
        with self.assertRaisesRegex(ValueError, "unsafe model"):
            aggregate({"HDD": line(1) + line(2, model=f"Disk{1:012X}")})
        with self.assertRaisesRegex(ValueError, "table shape"):
            aggregate({"SSD": b"| missing columns |\n"})
