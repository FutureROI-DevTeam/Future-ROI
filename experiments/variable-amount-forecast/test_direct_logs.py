from pathlib import Path
import runpy
import tempfile
import unittest


adapter = runpy.run_path(str(Path(__file__).with_name("direct-logs.py")))
convert = adapter["convert"]


def row(day, start="09:00 AM", end="10:00 AM", duration="60 min", task="Homework"):
    return {"Day": f"2021/11/{day}", "Start": start, "End": end, "Duration": duration, "Task": task}


class DirectLogsTest(unittest.TestCase):
    def test_exported_duration_mixed_labels_and_missing_days(self):
        rows = [row(1, end="11:00 AM", duration="75 min"), row(1, task="Work"),
                row(3, task="Personal Growth"), row(4, task="GRE"), {"Day": "Total"}]
        report = convert(rows)
        self.assertEqual(report["days"], [75, None, None, 60])
        self.assertEqual(report["audit"]["excludedTasks"], {"Work": 1, "Personal Growth": 1})
        self.assertEqual(report["audit"]["explicitRestDays"], 0)

    def test_identical_row_and_partially_overlapping_continuous_sessions_count_only_once(self):
        repeat = row(1, "09:00 AM", "10:00 AM", "60 min")
        rows = [repeat, repeat.copy(), row(1, "09:50 AM", "10:20 AM", "30 min", "Thesis"),
                row(1, "10:15 AM", "10:40 AM", "25 min", "GRE"),
                row(1, "10:40 AM", "11:00 AM", "20 min")]
        report = convert(rows)
        self.assertEqual(report["days"], [120])
        self.assertEqual(report["audit"]["duplicateSelectedRows"], 1)
        self.assertEqual(report["audit"]["overlapUnionDays"], 1)

    def test_uncertain_breaks_make_overlapping_net_minutes_unknown(self):
        rows = [row(1, "09:00 AM", "10:00 AM", "45 min"),
                row(1, "09:30 AM", "10:15 AM", "45 min", "GRE"),
                row(2, duration="59 min"), row(3, duration="61 min")]
        report = convert(rows)
        self.assertEqual(report["days"], [None, 59, 61])
        self.assertEqual(report["audit"]["ambiguousDailyTotalDays"], 1)

    def test_overnight_timer_is_unresolved_at_origin_and_splits_at_midnight(self):
        rows = [row(1, "11:40 PM", "12:20 AM", "40 min"), row(2, "12:10 AM", "12:45 AM", "35 min"),
                row(3, "11:00 PM", "12:00 AM", "60 min")]
        report = convert(rows)
        self.assertEqual(report["days"], [None, 45, 60])
        self.assertEqual(report["audit"]["unresolvedAtDayEndDays"], 1)
        self.assertEqual(report["audit"]["overnightRows"], 2)
        broken = convert([row(1, "11:40 PM", "12:20 AM", "35 min")])
        self.assertEqual(broken["days"], [None, None])

    def test_invalid_duration_or_clock_cannot_create_a_zero_or_a_partial_total(self):
        report = convert([row(1), row(1, duration="?"), row(2, start="9-ish"), row(3, duration="0 min")])
        self.assertEqual(report["days"], [None, None, None])
        self.assertEqual(report["audit"]["invalidSessionDays"], 3)
        with self.assertRaises(ValueError):
            convert([dict(row(1), Day="unspecified")])

    def test_release_requires_the_registered_digest(self):
        with tempfile.TemporaryDirectory() as directory:
            path = Path(directory) / "fixture.csv"
            path.write_text("Day,Task\n")
            with self.assertRaisesRegex(ValueError, "SHA-256"):
                adapter["read_release"](path)


if __name__ == "__main__":
    unittest.main()
