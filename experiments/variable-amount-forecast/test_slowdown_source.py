import importlib.util
from pathlib import Path
import tempfile
import unittest


spec = importlib.util.spec_from_file_location("slowdown_source", Path(__file__).with_name("slowdown-source.py"))
source = importlib.util.module_from_spec(spec)
spec.loader.exec_module(source)


def row(day, start, end_day, end, duration, project="Course"):
    return {"Start date": day, "Start time": start, "End date": end_day,
            "End time": end, "Duration": duration, "Project": project}


class CourseTimerTest(unittest.TestCase):
    def test_calendar_and_academic_time(self):
        rows = [
            row("2023-01-01", "08:00:00", "2023-01-01", "08:10:00", "00:10:00", "Admin"),
            row("2023-01-02", "08:00:00", "2023-01-02", "08:01:29", "00:01:29"),
            row("2023-01-02", "08:01:00", "2023-01-02", "08:01:30", "00:00:30"),
            row("2023-01-02", "08:01:01", "2023-01-02", "08:01:20", "00:00:19"),
            row("2023-01-03", "23:58:00", "2023-01-04", "00:00:01", "00:02:01"),
            row("2023-01-05", "08:00:00", "2023-01-05", "08:00:00", "00:00:00"),
        ]
        _, days, counts = source.semester_days(rows, {"Course"})
        self.assertEqual(days, [None, 2, None, 1, None])
        self.assertEqual(counts["nonCourse"], 1)
        self.assertEqual(counts["overlaps"], 2)

    def test_inconsistent_time_and_unpinned_input(self):
        with self.assertRaisesRegex(ValueError, "Duration"):
            source.semester_days([row("2023-01-01", "12:00:00", "2023-01-01", "12:01:00", "00:02:00")], {"Course"})
        with tempfile.TemporaryDirectory() as directory:
            path = Path(directory) / "changed.csv"
            path.write_bytes(b"changed")
            with self.assertRaisesRegex(ValueError, "Unexpected release"):
                source.verified_rows(path, source.CATALOG)


if __name__ == "__main__":
    unittest.main()
