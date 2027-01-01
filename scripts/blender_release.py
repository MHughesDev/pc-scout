"""Stream a permitted local Blender Open Data ZIP to a resumable SQLite release."""
import argparse
from contextlib import closing
import json
from pathlib import Path
import sqlite3
import sys
import zipfile

from blender_sample import checked_stream, project, require, MAX_LINE, SCENES

APP_ID = 0x50434258
BATCH = 2000
MAX_ROWS = 600_000


def initialize(db, digest, date):
    if not db.execute("SELECT 1 FROM sqlite_schema LIMIT 1").fetchone():
        require(db.execute("PRAGMA application_id").fetchone()[0] == 0, "Unrecognized database")
        db.execute(f"PRAGMA application_id = {APP_ID}")
        db.execute("""CREATE TABLE release(
            id INTEGER PRIMARY KEY CHECK(id=1), format INTEGER NOT NULL, sha256 TEXT NOT NULL,
            published TEXT NOT NULL, scanned INTEGER NOT NULL, eligible INTEGER NOT NULL, complete INTEGER NOT NULL
        )""")
        db.execute("INSERT INTO release VALUES (1, 1, ?, ?, 0, 0, 0)", (digest, date))
        db.execute("""CREATE TABLE runs(
            uid TEXT PRIMARY KEY, device TEXT NOT NULL, version TEXT NOT NULL, platform TEXT NOT NULL,
            backend TEXT NOT NULL, utc TEXT NOT NULL, score REAL NOT NULL,
            monster REAL NOT NULL, junkshop REAL NOT NULL, classroom REAL NOT NULL
        ) WITHOUT ROWID""")
    require(db.execute("PRAGMA application_id").fetchone()[0] == APP_ID, "Unrecognized database")
    row = db.execute("SELECT * FROM release WHERE id=1").fetchone()
    require(row and row["format"] == 1 and row["sha256"] == digest and row["published"] == date,
            "Different release. Use a separate SQLite file")
    require(db.execute("SELECT count(*) FROM runs").fetchone()[0] == row["eligible"], "Checkpoint mismatch")
    return row


def checkpoint(db, before, scanned, eligible, done=False):
    updated = db.execute("""UPDATE release SET scanned=?, eligible=?, complete=?
        WHERE scanned=? AND complete=0 AND id=1""", (scanned, eligible, done, before))
    require(updated.rowcount == 1, "Another importer advanced this checkpoint")
    db.commit()


def import_zip(path, target):
    require(target.suffix == ".sqlite" and not target.is_symlink(), "Use a dedicated .sqlite path")
    with checked_stream(path) as (stream, digest, _, date), closing(sqlite3.connect(target)) as db:
        db.row_factory = sqlite3.Row
        db.execute("PRAGMA trusted_schema=OFF")
        db.execute("BEGIN IMMEDIATE")
        release = initialize(db, digest, date.date().isoformat())
        if release["complete"]:
            return dict(release)
        before, eligible = release["scanned"], release["eligible"]
        # Re-inflate the prefix to restore ZIP CRC validation. Do not parse
        # or append it again. A different archive can never resume this file.
        for _ in range(before):
            require(0 < len(stream.readline(MAX_LINE + 1)) <= MAX_LINE, "Checkpoint beyond archive")
        scanned = before
        while line := stream.readline(MAX_LINE + 1):
            scanned += 1
            require(len(line) <= MAX_LINE and scanned <= MAX_ROWS, "Input exceeds record budget")
            doc = json.loads(line)
            measurement = project(doc, date)
            if measurement:
                _, row = measurement
                scores = {scene["scene"]["label"]: scene["stats"]["samples_per_minute"] for scene in doc["data"]}
                try:
                    db.execute("INSERT INTO runs VALUES (?,?,?,?,?,?,?,?,?,?)",
                               [*row, *(scores[scene] for scene in SCENES)])
                except sqlite3.IntegrityError as error:
                    raise ValueError("Repeated eligible benchmark identifier") from error
                eligible += 1
            if scanned % BATCH == 0:
                checkpoint(db, before, scanned, eligible)
                before = scanned
                db.execute("BEGIN IMMEDIATE")
        require(eligible > 0 and scanned >= before, "No eligible submissions")
        # Publish the summaries and the completion marker together.
        db.execute("""CREATE TABLE cohorts AS SELECT device, version, platform, backend, count(*) AS submissions,
            avg(monster) AS monster, avg(junkshop) AS junkshop, avg(classroom) AS classroom,
            min(score) AS lowest, avg(score) AS average, max(score) AS highest
            FROM runs GROUP BY device, version, platform, backend""")
        db.execute("CREATE UNIQUE INDEX by_device ON cohorts(device, version, platform, backend)")
        checkpoint(db, before, scanned, eligible, True)
        return dict(db.execute("SELECT * FROM release WHERE id=1").fetchone())


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("zip", type=Path)
    parser.add_argument("database", type=Path)
    args = parser.parse_args()
    try:
        print(json.dumps(import_zip(args.zip, args.database)))
    except (ValueError, OSError, sqlite3.Error, zipfile.BadZipFile, RecursionError) as error:
        sys.exit(str(error))
