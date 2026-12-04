from __future__ import annotations

import argparse
import json
import re
import sqlite3
from contextlib import closing
from datetime import datetime, timedelta, timezone
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path
from urllib.parse import urlsplit
from zoneinfo import ZoneInfo

ROOT = Path(__file__).resolve().parent
STATIC = ROOT / "static"
IST = ZoneInfo("Asia/Kolkata")
SLOT_LENGTH = 30 * 60
BOOKING_WINDOW = 7 * 24 * 60 * 60
EMAIL_PATTERN = re.compile(r"^[^\s@]+@[^\s@]+\.[^\s@]+$")


class BookingError(Exception):
    def __init__(self, message: str, status: int = 400):
        super().__init__(message)
        self.status = status


def connect(database: str | Path) -> sqlite3.Connection:
    connection = sqlite3.connect(database, timeout=15, isolation_level=None)
    connection.row_factory = sqlite3.Row
    connection.execute("PRAGMA foreign_keys = ON")
    connection.execute("PRAGMA busy_timeout = 15000")
    return connection


def initialize_database(database: str | Path) -> None:
    Path(database).parent.mkdir(parents=True, exist_ok=True)
    with closing(connect(database)) as connection:
        connection.executescript(
            """
            CREATE TABLE IF NOT EXISTS slots (
                id INTEGER PRIMARY KEY,
                start_at INTEGER NOT NULL UNIQUE,
                end_at INTEGER NOT NULL
            );
            CREATE TABLE IF NOT EXISTS bookings (
                id INTEGER PRIMARY KEY,
                slot_id INTEGER NOT NULL UNIQUE REFERENCES slots(id),
                name TEXT NOT NULL,
                email TEXT NOT NULL,
                created_at INTEGER NOT NULL
            );
            CREATE TABLE IF NOT EXISTS app_meta (
                key TEXT PRIMARY KEY,
                value TEXT NOT NULL
            );
            """
        )
        connection.execute("BEGIN IMMEDIATE")
        seeded = connection.execute(
            "SELECT 1 FROM app_meta WHERE key = 'demo_slots_seeded'"
        ).fetchone()
        if not seeded:
            now = datetime.now(IST)
            examples = ((1, 10, 0), (2, 14, 0), (4, 11, 30))
            for days, hour, minute in examples:
                local_start = (now + timedelta(days=days)).replace(
                    hour=hour, minute=minute, second=0, microsecond=0
                )
                start_at = int(local_start.timestamp())
                connection.execute(
                    "INSERT INTO slots (start_at, end_at) VALUES (?, ?)",
                    (start_at, start_at + SLOT_LENGTH),
                )
            connection.execute(
                "INSERT INTO app_meta (key, value) VALUES ('demo_slots_seeded', '1')"
            )
        connection.commit()


def parse_slot_start(value: object, now: float | None = None) -> int:
    if not isinstance(value, str):
        raise BookingError("Choose a date and start time.")
    try:
        local_start = datetime.strptime(value, "%Y-%m-%dT%H:%M").replace(tzinfo=IST)
    except ValueError as error:
        raise BookingError("Enter a valid date and start time.") from error
    start_at = int(local_start.timestamp())
    current = datetime.now(timezone.utc).timestamp() if now is None else now
    if start_at <= current:
        raise BookingError("That time has already passed.")
    if start_at > current + BOOKING_WINDOW:
        raise BookingError("Choose a time within the next seven days.")
    return start_at


def create_slot(database: str | Path, value: object, now: float | None = None) -> dict:
    start_at = parse_slot_start(value, now)
    end_at = start_at + SLOT_LENGTH
    with closing(connect(database)) as connection:
        connection.execute("BEGIN IMMEDIATE")
        overlap = connection.execute(
            "SELECT 1 FROM slots WHERE start_at < ? AND end_at > ? LIMIT 1",
            (end_at, start_at),
        ).fetchone()
        if overlap:
            connection.rollback()
            raise BookingError("That time overlaps an existing slot.", 409)
        cursor = connection.execute(
            "INSERT INTO slots (start_at, end_at) VALUES (?, ?)",
            (start_at, end_at),
        )
        connection.commit()
        return {"id": cursor.lastrowid, "start_at": start_at, "end_at": end_at}


def list_slots(database: str | Path, available_only: bool) -> list[dict]:
    condition = "WHERE b.id IS NULL AND s.start_at > ?" if available_only else ""
    parameters = (int(datetime.now(timezone.utc).timestamp()),) if available_only else ()
    with closing(connect(database)) as connection:
        rows = connection.execute(
            f"""
            SELECT s.id, s.start_at, s.end_at,
                   b.id AS booking_id, b.name, b.email
            FROM slots s
            LEFT JOIN bookings b ON b.slot_id = s.id
            {condition}
            ORDER BY s.start_at
            """,
            parameters,
        ).fetchall()
    return [
        {
            "id": row["id"],
            "start_at": row["start_at"],
            "end_at": row["end_at"],
            "booked": row["booking_id"] is not None,
            "booking": (
                {"name": row["name"], "email": row["email"]}
                if row["booking_id"] is not None
                else None
            ),
        }
        for row in rows
    ]


def create_booking(
    database: str | Path, slot_id: object, name: object, email: object
) -> dict:
    if not isinstance(name, str) or not name.strip() or len(name.strip()) > 120:
        raise BookingError("Enter your name (up to 120 characters).")
    clean_name = name.strip()
    if not isinstance(email, str) or len(email.strip()) > 254:
        raise BookingError("Enter a valid email address.")
    clean_email = email.strip()
    if not EMAIL_PATTERN.fullmatch(clean_email):
        raise BookingError("Enter a valid email address.")
    if isinstance(slot_id, bool) or not isinstance(slot_id, int) or slot_id < 1:
        raise BookingError("Choose an available time.")

    with closing(connect(database)) as connection:
        connection.execute("BEGIN IMMEDIATE")
        slot = connection.execute(
            "SELECT id, start_at, end_at FROM slots WHERE id = ?", (slot_id,)
        ).fetchone()
        if not slot:
            connection.rollback()
            raise BookingError("That time is no longer available. Choose another.", 409)
        current = int(datetime.now(timezone.utc).timestamp())
        if slot["start_at"] <= current:
            connection.rollback()
            raise BookingError("That time has passed. Choose another.", 409)
        try:
            cursor = connection.execute(
                "INSERT INTO bookings (slot_id, name, email, created_at) VALUES (?, ?, ?, ?)",
                (slot_id, clean_name, clean_email, current),
            )
        except sqlite3.IntegrityError as error:
            connection.rollback()
            raise BookingError(
                "That time was just booked. Choose another available time.", 409
            ) from error
        connection.commit()
    return {
        "id": cursor.lastrowid,
        "slot_id": slot_id,
        "start_at": slot["start_at"],
        "end_at": slot["end_at"],
        "name": clean_name,
        "email": clean_email,
    }


class BookingHandler(BaseHTTPRequestHandler):
    database: str

    def send_json(self, status: int, payload: dict) -> None:
        body = json.dumps(payload).encode()
        self.send_response(status)
        self.send_header("Content-Type", "application/json; charset=utf-8")
        self.send_header("Content-Length", str(len(body)))
        self.send_header("Cache-Control", "no-store")
        self.end_headers()
        self.wfile.write(body)

    def read_json(self) -> dict:
        try:
            length = int(self.headers.get("Content-Length", "0"))
            if length < 1 or length > 16_384:
                raise BookingError("Send a valid request.")
            payload = json.loads(self.rfile.read(length))
        except (ValueError, json.JSONDecodeError) as error:
            raise BookingError("Send valid JSON.") from error
        if not isinstance(payload, dict):
            raise BookingError("Send a valid request.")
        return payload

    def do_GET(self) -> None:
        path = urlsplit(self.path).path
        try:
            if path == "/api/slots":
                self.send_json(200, {"slots": list_slots(self.database, True)})
            elif path == "/api/host":
                self.send_json(200, {"slots": list_slots(self.database, False)})
            elif path in ("/", "/book/demo"):
                self.serve_static("index.html", "text/html; charset=utf-8")
            elif path == "/app.js":
                self.serve_static("app.js", "text/javascript; charset=utf-8")
            elif path == "/styles.css":
                self.serve_static("styles.css", "text/css; charset=utf-8")
            else:
                self.send_json(404, {"error": "Not found."})
        except (OSError, sqlite3.Error):
            self.send_json(500, {"error": "Could not load booking information."})

    def do_POST(self) -> None:
        path = urlsplit(self.path).path
        try:
            payload = self.read_json()
            if path == "/api/slots":
                slot = create_slot(self.database, payload.get("start_local"))
                self.send_json(201, {"slot": slot})
            elif path == "/api/bookings":
                booking = create_booking(
                    self.database,
                    payload.get("slot_id"),
                    payload.get("name"),
                    payload.get("email"),
                )
                self.send_json(201, {"booking": booking})
            else:
                self.send_json(404, {"error": "Not found."})
        except BookingError as error:
            self.send_json(error.status, {"error": str(error)})
        except (OSError, sqlite3.Error):
            self.send_json(500, {"error": "Could not save that change. Please try again."})

    def serve_static(self, filename: str, content_type: str) -> None:
        body = (STATIC / filename).read_bytes()
        self.send_response(200)
        self.send_header("Content-Type", content_type)
        self.send_header("Content-Length", str(len(body)))
        self.end_headers()
        self.wfile.write(body)

    def log_message(self, format: str, *args: object) -> None:
        print(f"{self.address_string()} - {format % args}")


def main() -> None:
    parser = argparse.ArgumentParser(description="Demo appointment booking app")
    parser.add_argument("--host", default="0.0.0.0")
    parser.add_argument("--port", type=int, default=8000)
    parser.add_argument("--database", default="data/bookings.sqlite3")
    args = parser.parse_args()
    database = str(Path(args.database).resolve())
    initialize_database(database)
    handler = type("ConfiguredBookingHandler", (BookingHandler,), {"database": database})
    server = ThreadingHTTPServer((args.host, args.port), handler)
    server.daemon_threads = True
    print(f"Demo booking app listening on http://{args.host}:{args.port}")
    try:
        server.serve_forever()
    except KeyboardInterrupt:
        pass
    finally:
        server.server_close()


if __name__ == "__main__":
    main()
