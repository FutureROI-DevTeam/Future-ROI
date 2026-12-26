"""Convert the registered VALEDICTION WorkingHours CSV to a local calendar.

Source: https://github.com/drunk3nb0at/VALEDICTION/tree/1bb7c0c972fa41ebc7ba53a67fa89986a60ab6eb
Day is the date printed by the author. Start/End are minute-resolution local
clocks, Duration is the exported net minutes and Task is the activity label.
The file has no explicit full-day rest marker. An empty day remains unknown.
"""

import argparse
from collections import Counter, defaultdict
import csv
from datetime import datetime, timedelta
import hashlib
import io
import json
from pathlib import Path
import re

SHA256 = "7f4bfade31621f8ca29862afd20a5d182724175ef1fcdf3eee2248859f07c8e6"
STUDY = {"Homework", "Thesis", "TOEFL", "Exam Prepare", "GRE"}
ONE_DAY = timedelta(days=1)


def net_minutes(pieces):
    """Disjoint groups use net duration; a continuous overlap uses its union."""
    groups = []
    for start, end, duration in sorted(pieces):
        if not groups or start >= right:
            groups.append([])
            right = end
        else:
            right = max(right, end)
        groups[-1].append((start, end, duration))
    total = 0
    for group in groups:
        if len(group) == 1:
            total += group[0][2]
        elif any(b - a != n for a, b, n in group):
            return None
        else:
            total += max(b for _, b, _ in group) - group[0][0]
    return total


def convert(rows):
    dates, seen, invalid, pending = set(), set(), set(), set()
    active = defaultdict(list)
    excluded = Counter()
    counts = Counter()
    for row in rows:
        if row["Day"] == "Total":
            counts["summaryRows"] += 1
            continue
        # With no recoverable date an unplaced session could affect any day.
        # Reject rather than silently allocating it to another calendar date.
        day = datetime.strptime(row["Day"], "%Y/%m/%d").date()
        dates.add(day)
        counts["sessionRows"] += 1
        if row["Task"] not in STUDY:
            excluded[row["Task"]] += 1
            continue
        counts["selectedRows"] += 1
        key = tuple(row.items())
        if key in seen:
            counts["duplicateSelectedRows"] += 1
            continue
        seen.add(key)
        try:
            clocks = [datetime.strptime(" ".join(row[k].split()), "%I:%M %p").time() for k in ("Start", "End")]
        except (AttributeError, ValueError):
            invalid.add(day)
            counts["invalidClockRows"] += 1
            continue
        start, end = [t.hour * 60 + t.minute for t in clocks]
        next_day = end < start
        if next_day:
            counts["overnightRows"] += 1
            # At midnight the previous day's amount is known only if the timer
            # has ended. End at exactly 00:00 contributes nothing to the new day.
            if end > 0:
                dates.add(day + ONE_DAY)
                pending.add(day)
        duration = re.fullmatch(r"([0-9]+(?:,[0-9]{3})*) min", row["Duration"] or "")
        minutes = int(duration[1].replace(",", "")) if duration else None
        span = end - start + (1440 if next_day else 0)
        if minutes is None or minutes <= 0 or span <= 0 or minutes > span + 1:
            invalid.add(day)
            if next_day and end > 0:
                invalid.add(day + ONE_DAY)
            counts["indeterminateDurationRows"] += 1
            continue
        if minutes != span:
            counts["netDiffersFromClockRows"] += 1
        if next_day and end > 0:
            if minutes != span:
                # Pauses and sub-minute rounding cannot be located on either side of midnight.
                invalid.update((day, day + ONE_DAY))
                continue
            active[day].append((start, 1440, 1440 - start))
            active[day + ONE_DAY].append((0, end, end))
        else:
            active[day].append((start, start + span, minutes))

    if not dates:
        raise ValueError("No dated entries")
    first, last = min(dates), max(dates)
    days = []
    for offset in range((last - first).days + 1):
        day = first + offset * ONE_DAY
        if day in invalid or day in pending:
            amount = None
        elif day not in active:
            amount = None
            counts["noSelectedSessionDays"] += 1
        else:
            pieces = active[day]
            duration = net_minutes(pieces)
            amount = duration if duration is not None and duration <= 1440 else None
            if amount is None:
                counts["ambiguousDailyTotalDays"] += 1
            elif amount < sum(piece[2] for piece in pieces):
                counts["overlapUnionDays"] += 1
        days.append(amount)
    audit = {
        **dict(sorted(counts.items())), "excludedTasks": dict(sorted(excluded.items())),
        "unresolvedAtDayEndDays": len(pending), "invalidSessionDays": len(invalid),
        "calendarDays": len(days), "observedDays": sum(v is not None for v in days),
        "unknownDays": days.count(None), "explicitRestDays": 0,
    }
    return {"source": "valediction", "days": days, "audit": audit}


def read_release(path):
    raw = Path(path).read_bytes()
    if hashlib.sha256(raw).hexdigest() != SHA256:
        raise ValueError("Unexpected WorkingHours release SHA-256")
    rows = csv.DictReader(io.StringIO(raw.decode("utf-8-sig"), newline=""))
    return convert(rows)


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("csv", help="Path to the registered WorkingHours.csv file")
    print(json.dumps(read_release(parser.parse_args().csv), separators=(",", ":")))
