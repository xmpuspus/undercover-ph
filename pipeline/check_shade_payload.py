"""Check one area and day in a trusted local build.

From the repository root:
  python3 -I -B pipeline/check_shade_payload.py app/dist/data/areas
  python3 -I -B pipeline/check_shade_payload.py app/dist/data/areas --area cebu-city-centre --date 2027-01-01
  python3 -B -m unittest discover -s tests -p 'test_shade_payload.py' -v

Check the dated file and low-confidence flags, or legacy shade.bin.
Try .gz first, accepting raw bytes there as already decoded, then try
the plain file if needed. Read one manifest (256 KiB), up to three
binaries (4 MiB each) and decode at most one gzip stream (4 MiB).
Each limit allows one extra byte to detect overflow.

Invalid arguments exit 2. A missing area or date never selects another target.
All reports exit zero: size matches, missing or unusable, inconclusive.
A size match checks length only. It does not prove data integrity.
This offline tool makes no live requests or deployment checks.
"""
import argparse
import json
import re
import zlib
from datetime import date, datetime, timedelta, timezone
from pathlib import Path

AREA = "metro-core"
LIMIT = 4 * 1024 * 1024
META = 256 * 1024
OK, BAD, UNKNOWN = "size matches", "missing or unusable", "inconclusive"


def local_reader(root):
    """Return status, media type and a bounded body from a local build."""
    areas = root.parent.resolve()
    root = areas / root.name

    def read(name, limit):
        if root.is_symlink():
            raise OSError("area directory must be local to the supplied root")
        path = (root / name).resolve()
        if not path.is_relative_to(root):
            raise OSError("outside area")
        try:
            with path.open("rb") as stream:
                return 200, "", stream.read(limit + 1)
        except FileNotFoundError:
            return 404, "", b""
    return read


def looks_like_html(data):
    return data[:256].lstrip().lower().startswith((b"<!doctype html", b"<html"))


def body(read, name, limit):
    try:
        status, mime, data = read(name, limit)
    except OSError:
        return UNKNOWN, b""
    if status in (404, 410):
        return BAD, b""
    if status != 200 or len(data) > limit:
        return UNKNOWN, b""
    if "text/html" in mime.lower() or looks_like_html(data):
        return BAD, b""
    return OK, data


def check_file(read, name, expected, compressed=False):
    state, data = body(read, name, LIMIT)
    if state != OK:
        return state
    # A browser may already have decoded the .gz response.
    if compressed and data.startswith(b"\x1f\x8b"):
        decoder = zlib.decompressobj(16 + zlib.MAX_WBITS)
        try:
            data = decoder.decompress(data, LIMIT + 1)
        except zlib.error:
            return BAD
        if len(data) > LIMIT or decoder.unused_data:
            return UNKNOWN
        if not decoder.eof or looks_like_html(data):
            return BAD
    return OK if len(data) == expected else BAD


class UnsupportedPath(Exception):
    pass


def filename(value, default):
    if value is None:
        return default
    if not isinstance(value, str) or not re.fullmatch(r"(?:[a-zA-Z0-9_-]+/)*[a-zA-Z0-9_.-]+\.bin", value):
        raise UnsupportedPath
    return value


def diagnose(read, target):
    state, raw = body(read, "manifest.json", META)
    if state != OK:
        return state, "manifest"
    try:
        m = json.loads(raw)
        dates, buckets, h = m["dates"], m["buckets_min"], m["shade"]
        if not isinstance(dates, list) or not isinstance(buckets, list) or not isinstance(h, dict):
            return BAD, "manifest"
        if any(date.fromisoformat(d).isoformat() != d for d in dates) or dates != sorted(set(dates)):
            return BAD, "dates"
        n, b, d = h["n_edges"], h["n_buckets"], h["n_dates"]
        if not all(type(x) is int and x > 0 for x in (n, b, d)) or b != len(buckets) or d != len(dates):
            return BAD, "dimensions"
        if target not in dates:
            return BAD, "date absent from manifest"
        i = dates.index(target)
        per_date = h.get("per_date", False)
        if type(per_date) is not bool:
            return UNKNOWN, "layout"
        expected = 2 * n * b if per_date else 2 * n * b * d + n
        if expected > LIMIT:
            return UNKNOWN, "size limit"
        name = "shade.bin"
        if per_date:
            files = h.get("files")
            if files is not None and not isinstance(files, list):
                return UNKNOWN, "files layout"
            custom = files[i] if files and i < len(files) else None
            name = filename(custom, f"shade/{target}.bin")
            low = filename(h.get("lowconf"), "shade/lowconf.bin")
            state = check_file(read, low, n)
            if state != OK:
                return state, "low confidence"
    except UnsupportedPath:
        return UNKNOWN, "unsupported path"
    except (KeyError, ValueError, TypeError, RecursionError):
        return BAD, "invalid manifest"

    packed = check_file(read, name + ".gz", expected, compressed=True)
    if packed == OK:
        return OK, "gzip path"
    plain = check_file(read, name, expected)
    if plain == OK:
        return OK, "plain fallback"
    return (UNKNOWN if UNKNOWN in (packed, plain) else BAD), "shade payload"


def main(argv=None, reader=local_reader):
    parser = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    parser.add_argument("areas", type=Path)
    parser.add_argument("--area", default=AREA, help="area ID such as cebu-city-centre (default: metro-core)")
    parser.add_argument("--date", metavar="YYYY-MM-DD", help="trip date (default: today in Manila)")
    args = parser.parse_args(argv)
    if not re.fullmatch(r"[a-z0-9]+(-[a-z0-9]+)*", args.area):
        parser.error("--area must use lowercase letters or digits with optional single hyphens")
    if args.date is None:
        target = datetime.now(timezone(timedelta(hours=8))).date().isoformat()
    else:
        try:
            target = date.fromisoformat(args.date).isoformat()
        except ValueError:
            target = None
        if target != args.date:
            parser.error("--date must be a real calendar date in YYYY-MM-DD format")
    state, detail = diagnose(reader(args.areas / args.area), target)
    if args.date is None and detail in ("invalid manifest", "date absent from manifest"):
        detail = "invalid manifest or missing date"
    print(f"{args.area} {target}: {state} ({detail})")



if __name__ == "__main__":
    main()
