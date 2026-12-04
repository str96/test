# Goodtime demo scheduler

A small, single-consultant appointment booking demo. The demo host manages 30-minute availability at `/`; clients book from `/book/demo`. Availability and bookings are stored in a local SQLite database and survive restarts.

## Requirements

- Python 3.10 or newer; the application uses only the Python standard library.

## Run

```sh
python3 app.py --host 0.0.0.0 --port 8000
```

Open `http://localhost:8000/` for the demo host screen and share `http://localhost:8000/book/demo` with a client. The database is created at `data/bookings.sqlite3` on first launch. Use `--database /path/to/bookings.sqlite3` to choose a persistent database path.

This demo has no authentication by design. Do not expose the host screen or client details to an untrusted network; add authentication before using it for real client bookings.

## Tests

```sh
python3 -m unittest discover -s tests -v
```

Tests use temporary SQLite databases and cover validation, time bounds, overlapping availability, persistence, and concurrent attempts to reserve one slot.
