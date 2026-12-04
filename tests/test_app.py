import tempfile
import unittest
from concurrent.futures import ThreadPoolExecutor
from datetime import datetime, timedelta, timezone
from pathlib import Path

import app


class BookingAppTests(unittest.TestCase):
    def setUp(self):
        self.temp_dir = tempfile.TemporaryDirectory()
        self.database = Path(self.temp_dir.name) / "bookings.sqlite3"
        app.initialize_database(self.database)

    def tearDown(self):
        self.temp_dir.cleanup()

    def local_time(self, days=3, hour=3, minute=0):
        return (datetime.now(app.IST) + timedelta(days=days)).replace(
            hour=hour, minute=minute, second=0, microsecond=0
        ).strftime("%Y-%m-%dT%H:%M")

    def test_adds_non_overlapping_slot_and_rejects_overlap(self):
        start = self.local_time()
        created = app.create_slot(self.database, start)
        start_dt = datetime.strptime(start, "%Y-%m-%dT%H:%M").replace(tzinfo=app.IST)
        overlap = (start_dt + timedelta(minutes=15)).strftime("%Y-%m-%dT%H:%M")
        with self.assertRaises(app.BookingError) as caught:
            app.create_slot(self.database, overlap)
        self.assertEqual(caught.exception.status, 409)
        self.assertEqual(len(app.list_slots(self.database, True)), 4)
        self.assertEqual(created["end_at"] - created["start_at"], app.SLOT_LENGTH)

    def test_rejects_past_and_out_of_window_slots(self):
        now = datetime(2025, 1, 1, 12, 0, tzinfo=timezone.utc).timestamp()
        past = datetime.fromtimestamp(now - 60, app.IST).strftime("%Y-%m-%dT%H:%M")
        beyond = datetime.fromtimestamp(now + app.BOOKING_WINDOW + 60, app.IST).strftime("%Y-%m-%dT%H:%M")
        with self.assertRaisesRegex(app.BookingError, "already passed"):
            app.parse_slot_start(past, now)
        with self.assertRaisesRegex(app.BookingError, "seven days"):
            app.parse_slot_start(beyond, now)

    def test_validates_name_and_email(self):
        with self.assertRaisesRegex(app.BookingError, "name"):
            app.create_booking(self.database, 1, "  ", "client@example.com")
        with self.assertRaisesRegex(app.BookingError, "email"):
            app.create_booking(self.database, 1, "Taylor", "not-an-email")

    def test_only_one_simultaneous_booking_succeeds(self):
        slot = app.create_slot(self.database, self.local_time())

        def attempt(index):
            try:
                app.create_booking(
                    self.database,
                    slot["id"],
                    f"Client {index}",
                    f"client{index}@example.com",
                )
                return "booked"
            except app.BookingError as error:
                return error.status

        with ThreadPoolExecutor(max_workers=12) as pool:
            results = list(pool.map(attempt, range(12)))
        self.assertEqual(results.count("booked"), 1)
        self.assertEqual(results.count(409), 11)
        self.assertEqual(len([row for row in app.list_slots(self.database, False) if row["booked"]]), 1)

    def test_data_and_seed_survive_database_reinitialization(self):
        slots_before = app.list_slots(self.database, False)
        app.create_booking(self.database, slots_before[0]["id"], "Casey", "casey@example.com")
        app.initialize_database(self.database)
        slots_after = app.list_slots(self.database, False)
        self.assertEqual(len(slots_after), len(slots_before))
        self.assertTrue(slots_after[0]["booked"])


if __name__ == "__main__":
    unittest.main()
