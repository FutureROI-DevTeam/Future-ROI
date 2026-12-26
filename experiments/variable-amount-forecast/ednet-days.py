"""Read the registered prefix of Choi et al.'s EdNet-KT1 ZIP, without unpacking it to disk."""
import argparse
import csv
import hashlib
import io
import json
import re
import struct
import zlib

COHORTS = {
    "pilot": (0, 4000, 6_422_618, "a6f9d2e1eaa80454804568dcc026e625ce5b195f434918563739d69d5e0a75c7"),
    "replication": (4000, 244000, 353_238_797, "7ec71d31c8e9083b350e72df88413c1b3dbf3d17c2bad3df2afb66d80fb1789f"),
}
DAY_MS = 86_400_000
LOCAL_HEADER = struct.Struct("<4s5H3I2H")


def participant_files(source, cohort):
    skip, end, size_limit, digest = COHORTS[cohort]
    data = source.read(size_limit)
    if hashlib.sha256(data).hexdigest() != digest:
        raise ValueError("Unexpected EdNet-KT1 ZIP prefix")
    pos, seen = 0, set()
    while pos < len(data):
        sig, _, flags, codec, _, _, crc, size, raw_size, name_len, extra = LOCAL_HEADER.unpack_from(data, pos)
        if sig != b"PK\x03\x04" or flags != 0:
            raise ValueError("Unexpected ZIP member header")
        name = data[pos + 30: pos + 30 + name_len]
        start = pos + 30 + name_len + extra
        pos = start + size
        if name == b"KT1/" and size == 0:
            continue
        if codec != 8 or not re.fullmatch(rb"KT1/u\d+\.csv", name) or name in seen:
            raise ValueError("Unexpected or duplicate member")
        seen.add(name)
        if len(seen) <= skip:
            continue
        raw = zlib.decompress(data[start:pos], -15)
        if len(raw) != raw_size or zlib.crc32(raw) != crc:
            raise ValueError("ZIP member integrity check failed")
        yield csv.DictReader(io.StringIO(raw.decode("utf-8")))
    if len(seen) != end or pos != size_limit:
        raise ValueError("Unexpected cohort size")


def days_from_log(rows):
    totals, bad, last_end = {}, set(), {}
    for row in rows:
        stamp = int(row["timestamp"])
        day = stamp // DAY_MS
        totals.setdefault(day, 0)
        value = row["elapsed_time"]
        if not value.isdigit() or int(value) > DAY_MS:
            bad.add(day)
        else:
            duration = int(value)
            totals[day] += duration
            last_end[day] = max(last_end.get(day, 0), stamp + duration)
    if not totals:
        raise ValueError("Empty participant log")
    start, last = min(totals), max(totals)
    days, blank = [], []
    for i in range(42):
        day = start + i
        ms = totals.get(day, 0)
        if day > last or day in bad or ms > DAY_MS:
            minutes = None
        else:
            minutes = max(1, (ms + 30_000) // 60_000) if ms else 0
        days.append(minutes)
        if day not in totals:
            blank.append(i)
    # The origin must be known from its prefix. A return after day 28 cannot qualify a person.
    if 27 in blank:
        days[27] = None
    result = {"days": days, "blank": blank}
    if last_end.get(start + 27, 0) >= (start + 28) * DAY_MS:
        result["crossesOrigin"] = True
    return result


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("archive", help="Full KT1 ZIP or the registered prefix")
    parser.add_argument("cohort", choices=COHORTS)
    args = parser.parse_args()
    meta = {"source": "ednet-kt1-" + args.cohort, "sha256": COHORTS[args.cohort][3], "origin": 28}
    with open(args.archive, "rb") as archive:
        # Write each person as we read them. Never extract the input as one file per user.
        print(json.dumps(meta)[:-1] + ',"people":[', end="")
        for index, rows in enumerate(participant_files(archive, args.cohort)):
            print(("," if index else "") + json.dumps(days_from_log(rows), separators=(",", ":")), end="")
        print("]}")
