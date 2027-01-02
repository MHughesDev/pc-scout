"""Offline HDDHunt release guards. Run python3 -B scripts/test_hddhunt_index.py."""
from pathlib import Path
import unittest
from unittest.mock import patch

import hddhunt_index as index


class ReleaseTest(unittest.TestCase):
    def test_reject_symbolic_or_abbreviated_revisions_before_git(self):
        with patch.object(index.subprocess, "run") as run:
            for revision in ["main", index.PIN[:10], "-v", "a" * 41, "A" * 40]:
                with self.assertRaisesRegex(ValueError, "full reviewed commit"):
                    index.source_files(Path("."), revision)
            run.assert_not_called()

    def test_reject_duplicate_json_keys(self):
        with self.assertRaisesRegex(ValueError, "duplicate JSON field"):
            index.unique_fields([("16", 35), ("16", 36)])

    def test_distinguish_recovered_days_withdrawals_and_label_reordering(self):
        def day(date, label, price=20000):
            return {"date": date, "tiers": [[4, price, 5000, None, None, 2, label, date, None]]}

        first, middle, last = "2026-12-01", "2026-12-02", "2026-12-03"
        before = dict(commit="old", labels=[["A", "a"], ["B", "b"]], days=[day(first, 0), day(last, 1)])
        after = dict(commit="new", labels=before["labels"][::-1],
                     days=[day(first, 1), day(middle, 0), day(last, 0, 20001)])
        result = index.comparison(before, after)
        self.assertEqual((result["unchanged"], result["added"], result["retained"]), (1, 1, 3))
        self.assertEqual(result["recovered"], [middle])
        self.assertEqual(result["revised"], [(last, 4)])
        self.assertEqual(index.comparison(after, before)["withdrawn"], [(middle, 4)])

    def test_review_each_method(self):
        self.assertEqual(set(index.METHODS), {index.FIRST, index.REVISED, index.PIN})
        self.assertEqual(len(set(index.METHODS.values())), 3)


if __name__ == "__main__":
    unittest.main()
