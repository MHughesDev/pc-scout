"""Offline fixtures for the optional Blender archive tool."""
import datetime as dt
import io
import json
import tempfile
import unittest
from pathlib import Path
import zipfile

import blender_sample as sample

CUTOFF = dt.datetime(2027, 1, 1, tzinfo=dt.timezone.utc)


def fixture(number, day=1, version="5.2.0", label="AMD Ryzen 9 9950X 16-Core Processor"):
    return {
        "id": f"e1448f11-8724-4886-8c06-{number:012d}", "schema_version": "v4",
        "created_at": f"2026-12-{day:02d}T12:13:45.000111+00:00", "handle": "sentinel",
        "data": [{
            "scene": {"label": scene},
            "blender_version": {"label": version, "version": version},
            "system_info": {"system": "Linux", "num_cpu_sockets": 1, "machine": "sentinel"},
            "device_info": {"device_type": "CPU", "compute_devices": [{"name": label, "type": "CPU"}]},
            "stats": {"samples_per_minute": (i + 1) * 100.125},
        } for i, scene in enumerate(sample.SCENES)],
    }


def stream(*items):
    return io.BytesIO(b"".join(json.dumps(item).encode() + b"\n" for item in items))


class BlenderSample(unittest.TestCase):
    def test_score_and_field_minimization(self):
        _, row = sample.project(fixture(1), CUTOFF)
        self.assertEqual(row[2:], ["5.2.0", "Linux", "CPU", "2026-12-01T12:13Z", 600.75])
        self.assertNotIn("sentinel", json.dumps(row))

    def test_lts_release_suffix_keeps_the_numeric_version(self):
        doc = fixture(1)
        for run in doc["data"]:
            run["blender_version"]["version"] += " LTS"
        self.assertEqual(sample.project(doc, CUTOFF)[1][2], "5.2.0")

    def test_rejects_ambiguous_and_incomplete_runs(self):
        for alter in (
            lambda d: d.update(schema_version="v3"),
            lambda d: d.update(id="untrusted/id"),
            lambda d: d.update(created_at="2027-01-02T00:00:00+00:00"),
            lambda d: d["data"].pop(),
            lambda d: d["data"][0]["scene"].update(label="classroom"),
            lambda d: d["data"][0]["blender_version"].update(version="4.0.0"),
            lambda d: d["data"][0]["stats"].update(samples_per_minute=float("inf")),
            lambda d: d["data"][0]["stats"].update(samples_per_minute=True),
            lambda d: d["data"][1]["system_info"].update(num_cpu_sockets=2),
            lambda d: d["data"][0]["device_info"]["compute_devices"].append({}),
        ):
            doc = fixture(1)
            alter(doc)
            self.assertIsNone(sample.project(doc, CUTOFF))
        self.assertIsNone(sample.project(fixture(1, label="private@example.org"), CUTOFF))

    def test_selection_preserves_earlier_ids_and_varies_groups(self):
        a, b, c = fixture(1), fixture(2, 2), fixture(3, 3)
        d = fixture(4, 4, version="5.1.0")
        e = fixture(5, 2, label="Intel Core i7-14700K")
        selected = sample.select(stream(a, b, c, d, e), CUTOFF, {a["id"]}, limit=3)
        self.assertEqual(selected, sample.select(stream(e, c, b, d, a), CUTOFF, {a["id"]}, limit=3))
        self.assertEqual([r[0] for r in selected[0]], [d["id"], e["id"], a["id"]])
        self.assertEqual(selected[1:], (5, 5))

    def test_duplicate_missing_and_oversize_inputs_stop_the_run(self):
        doc = fixture(1)
        with self.assertRaisesRegex(ValueError, "Repeated"):
            sample.select(stream(doc, doc), CUTOFF, set(), 1)
        with self.assertRaisesRegex(ValueError, "earlier"):
            sample.select(stream(doc), CUTOFF, {"missing"}, 1)
        with self.assertRaisesRegex(ValueError, "budget"):
            sample.select(io.BytesIO(b"x" * (sample.MAX_LINE + 1)), CUTOFF, set(), 1)
        with self.assertRaisesRegex(ValueError, "size budget"):
            sample.encode({"rows": [["x" * sample.MAX_BYTES]]})

    def test_unknown_license_or_archive_layout_stops_before_reading_data(self):
        with tempfile.TemporaryDirectory() as directory:
            path = Path(directory, "fixture.zip")
            with zipfile.ZipFile(path, "w", zipfile.ZIP_DEFLATED) as f:
                f.writestr("LICENSE.txt", b"other")
                f.writestr("README.txt", b"other")
                f.writestr("opendata-2020-01-01-000000+0000.jsonl", b"invalid")
            with self.assertRaisesRegex(ValueError, "license"):
                sample.build(path)
            with zipfile.ZipFile(path, "a") as f:
                f.writestr("../test.txt", b"other")
            with self.assertRaisesRegex(ValueError, "layout"):
                sample.build(path)


if __name__ == "__main__":
    unittest.main()
