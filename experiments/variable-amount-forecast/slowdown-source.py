"""Convert the three fixed ClassTimeTrackingAnalysis course timers to one calendar."""
import argparse
import csv
from datetime import datetime, time, timedelta
import hashlib
import io
import json
from pathlib import Path


COMMIT = "f90fe56a47195a103768ee41eba9d972f50fde2b"
CATALOG = "bc10341ac0eba7d269822203a027cacfdc6bd5358c9507b50ef6b503536117fb"
SEMESTERS = [
    ("Spring", "2023", "S2023.csv", "7c4d28c0cf1afba056c12d25c1cb43728cc4ce62c4a3643872201784d02cc8b1"),
    ("Fall", "2023", "F2023.csv", "205f3a029e57c008e012f585b00b4e039e953b07ffa86c68cc301446499c8d04"),
    ("Spring", "2024", "S2024.csv", "28915b07b7b70f8169ce4078fd0e86d8bc96a4ad3f7f6130a1548b167a5f55fb"),
]


def verified_rows(path, digest):
    raw = path.read_bytes()
    if hashlib.sha256(raw).hexdigest() != digest:
        raise ValueError(f"Unexpected release for {path.name}")
    return list(csv.DictReader(io.StringIO(raw.decode("utf-8-sig"))))


def semester_days(rows, courses):
    intervals = {}
    unfinished = set()
    bounds = []
    counts = dict(nonCourse=0, zeroLengthCourse=0, crossMidnight=0, overlaps=0)
    for row in rows:
        start = datetime.fromisoformat(f"{row['Start date']}T{row['Start time']}")
        end = datetime.fromisoformat(f"{row['End date']}T{row['End time']}")
        h, m, s = map(int, row["Duration"].split(":"))
        if not 0 <= m < 60 or not 0 <= s < 60 or h < 0 or end - start != timedelta(hours=h, minutes=m, seconds=s):
            raise ValueError("Duration differs from the exported local timer interval")
        bounds.extend((start.date(), end.date()))
        if row["Project"] not in courses:
            counts["nonCourse"] += 1
            continue
        if end == start:
            counts["zeroLengthCourse"] += 1
            continue
        if start.date() != end.date():
            counts["crossMidnight"] += 1
            # At a day-end forecast origin the session is still running. Withhold
            # each unfinished day. The last partial day uses a completed session.
            while start.date() < end.date():
                unfinished.add(start.date())
                start = datetime.combine(start.date() + timedelta(days=1), time.min)
        if start < end:
            intervals.setdefault(start.date(), []).append((start, end))

    if not bounds:
        raise ValueError("Empty semester export")
    first, last = min(bounds), max(bounds)
    days = [None] * ((last - first).days + 1)
    for day, sessions in intervals.items():
        seconds = 0
        previous_end = None
        for start, end in sorted(sessions):
            if previous_end is not None and start < previous_end:
                counts["overlaps"] += 1
                start = previous_end
            if start < end:
                seconds += int((end - start).total_seconds())
                previous_end = end
        if day not in unfinished:
            days[(day - first).days] = max(1, (seconds + 30) // 60)
    counts.update(rows=len(rows), start=first.isoformat(), end=last.isoformat(),
                  knownDays=sum(value is not None for value in days))
    return first, days, counts


def convert(directory):
    catalog = verified_rows(directory / "ClassInfo.csv", CATALOG)
    days = []
    periods = []
    audit = {}
    first_date = None
    for semester, year, filename, digest in SEMESTERS:
        courses = {row["Toggl Name"] for row in catalog
                   if row["Semester"] == semester and row["Year"] == year}
        if not courses:
            raise ValueError(f"No courses listed for {semester} {year}")
        rows = verified_rows(directory / filename, digest)
        start, segment, counts = semester_days(rows, courses)
        if first_date is None:
            first_date = start
        offset = (start - first_date).days
        if offset < len(days):
            raise ValueError("Overlapping semesters")
        days.extend([None] * (offset - len(days)))
        days.extend(segment)
        periods.append([offset, len(days)])
        audit[filename] = {**counts, "sha256": digest}
    return {"source": "mines-coursework-toggl", "days": days, "periods": periods,
            "audit": {"commit": COMMIT, "catalogSha256": CATALOG, "semesters": audit}}


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("directory", type=Path, help="Directory containing original CSV files and ClassInfo.csv")
    print(json.dumps(convert(parser.parse_args().directory)))
