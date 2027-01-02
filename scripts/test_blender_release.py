"""Synthetic ZIPs and isolated SQLite databases, never served or counted as source data."""
from contextlib import closing
import hashlib
import json
from pathlib import Path
import sqlite3
import tempfile
import unittest
from unittest.mock import patch
import zipfile

import blender_release as release
import blender_sample
from test_blender_sample import fixture

NOTICE = b"synthetic test notice"


def archive(folder, numbers, filename="fixture.zip"):
    path = Path(folder, filename)
    docs = []
    for n in numbers:
        doc = fixture(n)
        doc["created_at"] = "2023-12-31T12:13:45+00:00"
        if not n:
            doc["data"][0]["stats"]["samples_per_minute"] = 0
        if n % 2:
            doc["data"].reverse()
        docs.append(json.dumps(doc))
    with zipfile.ZipFile(path, "w", zipfile.ZIP_DEFLATED) as zip_file:
        zip_file.writestr("LICENSE.txt", NOTICE)
        zip_file.writestr("README.txt", b"fixture")
        zip_file.writestr("opendata-2024-01-01-000000+0000.jsonl", "\n".join(docs))
    return path


class OfflineImport(unittest.TestCase):
    def setUp(self):
        directory = tempfile.TemporaryDirectory()
        self.addCleanup(directory.cleanup)
        self.folder = Path(directory.name)
        self.db = self.folder / "public.sqlite"

    @patch.object(blender_sample, "LICENSE", hashlib.sha256(NOTICE).hexdigest())
    @patch.object(release, "BATCH", 2)
    def test_reviewed_restart_and_replay(self):
        path = archive(self.folder, [1, 2, 0, 3, 4])
        digest = hashlib.sha256(path.read_bytes()).hexdigest()
        for pin, date in [("0"*64, "2024-01-01"), (digest, "2024-01-02")]:
            with self.assertRaisesRegex(ValueError, "Unapproved"):
                release.rehearse(path, self.db, pin, date)
            self.assertFalse(self.db.exists())
        report = release.rehearse(path, self.db, digest, "2024-01-01")
        self.assertEqual((report["checkpoint"], report["eligible"], report["excluded"], report["replayAdded"]),
                         (2, 4, 1, 0))
        self.assertEqual(report["scenes"], dict(monster=4, junkshop=4, classroom=4))
        with self.assertRaisesRegex(ValueError, "new database"):
            release.rehearse(path, self.db, digest, "2024-01-01")

    @patch.object(blender_sample, "LICENSE", hashlib.sha256(NOTICE).hexdigest())
    def test_changed_zip_cannot_finish(self):
        path = archive(self.folder, [1, 2])
        def swap(doc, date):
            path.write_bytes(b"changed")
            return blender_sample.project(doc, date)
        with patch.object(release, "project", swap), self.assertRaisesRegex(ValueError, "ZIP changed"):
            release.import_zip(path, self.db)

    def test_unapproved_license_leaves_no_database(self):
        with self.assertRaisesRegex(ValueError, "license"):
            release.import_zip(archive(self.folder, [1]), self.db)
        self.assertFalse(self.db.exists())

    @patch.object(blender_sample, "LICENSE", hashlib.sha256(NOTICE).hexdigest())
    @patch.object(release, "BATCH", 2)
    def test_recovery_and_exact_replay_keep_scene_units_labels_and_no_personal_payloads(self):
        path = archive(self.folder, [1, 2, 3, 0, 4])
        def interrupted(doc, date):
            if doc["id"].endswith("3"):
                raise KeyboardInterrupt()
            return blender_sample.project(doc, date)
        with patch.object(release, "project", interrupted):
            with self.assertRaises(KeyboardInterrupt):
                release.import_zip(path, self.db)
        with closing(sqlite3.connect(self.db)) as db:
            self.assertEqual(db.execute("SELECT scanned,eligible,complete FROM release").fetchone(), (2, 2, 0))
            self.assertFalse(db.execute("SELECT 1 FROM sqlite_schema WHERE name='cohorts'").fetchone())
        with self.assertRaisesRegex(ValueError, "Different release"):
            release.import_zip(archive(self.folder, [2, 3], "other.zip"), self.db)
        result = release.import_zip(path, self.db)
        self.assertEqual(result, release.import_zip(path, self.db))
        self.assertEqual((result["scanned"], result["eligible"], result["complete"]), (5, 4, 1))
        with closing(sqlite3.connect(self.db)) as db:
            self.assertEqual(db.execute("SELECT count(*) FROM runs").fetchone(), (4,))
            self.assertEqual(db.execute("SELECT submissions,monster,junkshop,classroom,average FROM cohorts").fetchall(),
                             [(4, 100.125, 200.25, 300.375, 600.75)])
            self.assertNotIn("sentinel", "\n".join(db.iterdump()))

    @patch.object(blender_sample, "LICENSE", hashlib.sha256(NOTICE).hexdigest())
    @patch.object(release, "BATCH", 2)
    def test_duplicate_across_checkpoint_stays_unpublished_and_existing_files_are_protected(self):
        path = archive(self.folder, [1, 2, 3, 1])
        for _ in range(2):
            with self.assertRaisesRegex(ValueError, "Repeated"):
                release.import_zip(path, self.db)
        with closing(sqlite3.connect(self.db)) as db:
            self.assertEqual(db.execute("SELECT scanned,eligible,complete FROM release").fetchone(), (2, 2, 0))
            self.assertEqual(db.execute("SELECT count(*) FROM runs").fetchone(), (2,))
        other = self.folder / "unrelated.sqlite"
        with closing(sqlite3.connect(other)) as db:
            db.execute("CREATE TABLE private(x)")
        before = other.read_bytes()
        with self.assertRaisesRegex(ValueError, "Unrecognized"):
            release.import_zip(path, other)
        self.assertEqual(before, other.read_bytes())


if __name__ == "__main__":
    unittest.main()
