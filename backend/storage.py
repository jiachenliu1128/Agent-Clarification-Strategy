"""Persist submitted study rounds in the SQLite format introduced on main.

The Python API writes the same results table read by the existing Node export
script. Saves are idempotent, reject conflicting resubmissions, and serialize
access to the shared connection across FastAPI worker threads.
"""

import json
import os
from pathlib import Path
import sqlite3
from threading import RLock

from .config import ROOT


class ResultConflict(Exception):
    """An existing participant/scenario has different submitted answers."""


class ResultStore:
    """Own a local connection; callers close it at application shutdown."""

    def __init__(self, path=ROOT / "data/study.sqlite"):
        if str(path) != ":memory:":
            path = Path(path)
            path.parent.mkdir(parents=True, exist_ok=True, mode=0o700)
            # New databases are private; preserve permissions on existing files.
            try:
                fd = os.open(path, os.O_CREAT | os.O_EXCL | os.O_WRONLY, 0o600)
                os.close(fd)
            except FileExistsError:
                pass
        self.lock = RLock()
        self.db = sqlite3.connect(str(path), timeout=5, check_same_thread=False)
        self.db.row_factory = sqlite3.Row
        self.db.executescript("""
            PRAGMA journal_mode=WAL;
            PRAGMA busy_timeout=5000;
            CREATE TABLE IF NOT EXISTS results (
                participant_id TEXT NOT NULL, scenario TEXT NOT NULL,
                condition TEXT NOT NULL, result_json TEXT NOT NULL,
                submitted_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')),
                PRIMARY KEY(participant_id, scenario)
            ) STRICT;
        """)

    def save(self, participant_id, result):
        """Confirm a committed save before the participant advances to the next task."""
        encoded = json.dumps(result, ensure_ascii=False, separators=(",", ":"), allow_nan=False)
        with self.lock, self.db:
            previous = self.db.execute(
                "SELECT result_json FROM results WHERE participant_id=? AND scenario=?",
                (participant_id, result["scenario"]),
            ).fetchone()
            # Compare JSON data so older Node saves remain retry-compatible even
            # if whitespace or object-key ordering differs between serializers.
            if previous and json.loads(previous["result_json"]) != result:
                raise ResultConflict("This scenario was already submitted with different answers.")
            if not previous:
                self.db.execute(
                    "INSERT INTO results(participant_id,scenario,condition,result_json) VALUES (?,?,?,?)",
                    (participant_id, result["scenario"], result["condition"], encoded),
                )
            count = self.db.execute(
                "SELECT count(*) FROM results WHERE participant_id=?", (participant_id,),
            ).fetchone()[0]
        return {"saved": True, "completedScenarios": count}

    def export(self):
        """Read rows for private tooling/tests; no public route exposes this method."""
        with self.lock:
            rows = self.db.execute("SELECT * FROM results ORDER BY submitted_at,participant_id,scenario").fetchall()
        return [{**{k: row[k] for k in row.keys() if k != "result_json"},
                 "result": json.loads(row["result_json"])} for row in rows]

    def close(self):
        with self.lock:
            self.db.close()
