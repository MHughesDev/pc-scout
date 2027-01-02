"""Stream a permitted local Blender Open Data ZIP to a resumable SQLite release."""
import argparse
from contextlib import closing
import hashlib
import json
from time import perf_counter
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


def verify_pin(path, expected, published):
    # Independently reviewed input, never an inferred license from a filename.
    with checked_stream(path) as (_, digest, _, date):
        require(digest == expected and date.date().isoformat() == published, "Unapproved ZIP digest or date")
        return dict(sha256=digest, published=published, license="CC0-1.0", archiveBytes=path.stat().st_size)


def check_bytes(path, digest):
    with path.open("rb") as file:
        require(hashlib.file_digest(file, "sha256").hexdigest() == digest, "ZIP changed while reading")


def import_zip(path, target, *, pin=None, pause=False):
    require(target.suffix == ".sqlite" and not target.is_symlink(), "Use a dedicated .sqlite path")
    with checked_stream(path) as (stream, digest, _, date), closing(sqlite3.connect(target)) as db:
        if pin:
            require((digest, date.date().isoformat()) == pin, "Unapproved ZIP digest or date")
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
                if pause:
                    return dict(db.execute("SELECT * FROM release WHERE id=1").fetchone())
                before = scanned
                db.execute("BEGIN IMMEDIATE")
        require(eligible > 0 and scanned >= before, "No eligible submissions")
        check_bytes(path, digest)
        # Publish the summaries and the completion marker together.
        db.execute("""CREATE TABLE cohorts AS SELECT device, version, platform, backend, count(*) AS submissions,
            avg(monster) AS monster, avg(junkshop) AS junkshop, avg(classroom) AS classroom,
            min(score) AS lowest, avg(score) AS average, max(score) AS highest
            FROM runs GROUP BY device, version, platform, backend""")
        db.execute("CREATE UNIQUE INDEX by_device ON cohorts(device, version, platform, backend)")
        checkpoint(db, before, scanned, eligible, True)
        return dict(db.execute("SELECT * FROM release WHERE id=1").fetchone())


def rehearse(path, target, expected, published):
    require(not target.exists(), "Rehearsal requires a new database")
    start = perf_counter()
    pin = (expected, published)
    report = verify_pin(path, *pin)
    first = import_zip(path, target, pin=pin, pause=True)
    require(not first["complete"], "Not enough rows to rehearse a checkpoint")
    result = import_zip(path, target, pin=pin)
    require(result["complete"] and result == import_zip(path, target, pin=pin), "Replay changed release")
    with closing(sqlite3.connect(target)) as db:
        totals = db.execute("SELECT count(*),sum(submissions) FROM cohorts").fetchone()
        require(totals[1] == result["eligible"], "Workload totals disagree")
    peak = None
    try:
        import resource
        if sys.platform in ("linux", "darwin"):
            peak = resource.getrusage(resource.RUSAGE_SELF).ru_maxrss * (1024 if sys.platform == "linux" else 1)
    except ImportError:
        pass
    return dict(report, checkpoint=first["scanned"], scanned=result["scanned"], eligible=totals[1],
                excluded=result["scanned"] - totals[1], cohorts=totals[0], replayAdded=0,
                scenes={scene: totals[1] for scene in SCENES}, databaseBytes=target.stat().st_size,
                elapsedSeconds=round(perf_counter() - start, 3), peakProcessBytes=peak)


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("zip", type=Path)
    parser.add_argument("database", type=Path)
    parser.add_argument("--rehearse", nargs=2, metavar=("SHA256", "YYYY-MM-DD"))
    args = parser.parse_args()
    try:
        result = (rehearse(args.zip, args.database, *args.rehearse) if args.rehearse
                  else import_zip(args.zip, args.database))
        print(json.dumps(result))
    except (ValueError, OSError, sqlite3.Error, zipfile.BadZipFile, RecursionError) as error:
        sys.exit(str(error))
