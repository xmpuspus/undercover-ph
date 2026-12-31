import gzip
import io
import json
import tempfile
import unittest
from contextlib import redirect_stderr, redirect_stdout
from datetime import datetime, timezone
from pathlib import Path
from unittest.mock import patch

from pipeline import check_shade_payload as c

DATES = ["2026-12-29", "2026-12-30", "2026-12-31", "2027-01-01", "2027-01-02"]
DAY = "shade/2026-12-30.bin"
LOW = "shade/lowconf.bin"
GOOD = b"1234"


class Clock(datetime):
    @classmethod
    def now(cls, tz):
        return datetime(2026, 12, 29, 16, 1, tzinfo=timezone.utc).astimezone(tz)


class TestPayload(unittest.TestCase):
    def setUp(self):
        self.h = dict(per_date=True, n_edges=1, n_dates=5, n_buckets=2)
        self.m = dict(dates=DATES, buckets_min=[600, 630], shade=self.h)

    def run_case(self, want, files, detail="", manifest=None):
        calls = []
        responses = {LOW: b"x", "manifest.json": json.dumps(self.m).encode() if manifest is None else manifest, **files}

        def read(name, limit):
            calls.append(name)
            self.assertEqual(limit, c.META if name == "manifest.json" else c.LIMIT)
            item = responses.get(name, (404, "", b""))
            if isinstance(item, Exception):
                raise item
            if isinstance(item, bytes):
                item = (200, "", item)
            status, mime, data = item
            return status, mime, data[:limit + 1]

        out = io.StringIO()
        with patch.object(c, "datetime", Clock), redirect_stdout(out):
            c.main(["fixture"], reader=lambda root: read)
        self.assertIn(f"metro-core 2026-12-30: {want} ({detail}", out.getvalue())
        self.assertLessEqual(len(calls), 4)
        return calls

    def test_missing_and_unusable(self):
        for value in ((404, "", b""), (410, "", b""), (200, "text/html", GOOD), b"", b"123", b"12345"):
            with self.subTest(value=value):
                self.run_case(c.BAD, {DAY: value, DAY + ".gz": value})

    def test_gzip_and_already_decoded(self):
        for value in (gzip.compress(GOOD), GOOD):
            self.assertNotIn(DAY, self.run_case(c.OK, {DAY + ".gz": value}, "gzip path"))

    def test_matching_length_html(self):
        self.h["n_edges"] = 2
        html = b"  <HTML>"
        packed = gzip.compress(html)
        self.run_case(c.BAD, {LOW: b"xx", DAY: html})
        self.run_case(c.BAD, {LOW: b"xx", DAY + ".gz": packed})
        self.run_case(c.OK, {LOW: b"xx", DAY + ".gz": packed, DAY: b"12345678"}, "plain fallback")

    def test_fallback(self):
        for value in (gzip.compress(GOOD)[:-1], gzip.compress(b"x"), b"\x1f\x8bBAD", TimeoutError(),
                      (200, "text/html", b"oops"), (404, "", b"")):
            self.run_case(c.OK, {DAY + ".gz": value, DAY: GOOD}, "plain fallback")

    def test_custom_and_default_paths(self):
        self.h.update(files=[None, "packed/second.bin"], lowconf="conf.bin")
        self.assertEqual(self.run_case(c.OK, {"packed/second.bin": GOOD, "conf.bin": b"x"}),
                         ["manifest.json", "conf.bin", "packed/second.bin.gz", "packed/second.bin"])
        self.h.update(files=[None], lowconf=None)
        self.run_case(c.OK, {DAY: GOOD})
        self.h.update(files=[None, "unsupported"])
        self.assertEqual(self.run_case(c.UNKNOWN, {}), ["manifest.json"])

    def test_lowconf(self):
        for value in ((404, "", b""), b"xx", b""):
            self.run_case(c.BAD, {LOW: value, DAY: GOOD}, "low confidence")

    def test_legacy(self):
        del self.h["per_date"]
        self.run_case(c.BAD, {})
        self.run_case(c.BAD, {"shade.bin": bytes(20)})
        self.run_case(c.OK, {"shade.bin": bytes(21)})
        self.run_case(c.OK, {"shade.bin.gz": gzip.compress(bytes(21))})

    def test_transport(self):
        for value in (TimeoutError(), (503, "", b""), (206, "", GOOD)):
            self.run_case(c.UNKNOWN, {DAY: value})
            self.run_case(c.UNKNOWN, {DAY + ".gz": value})

    def test_bad_metadata(self):
        for value in (b"{", b"null", b"{}", b"[]"):
            self.run_case(c.BAD, {}, manifest=value)
        for change in ({"n_edges": True}, {"n_dates": 4}, {"n_buckets": 3}, {"n_edges": -1}):
            with patch.dict(self.h, change):
                self.run_case(c.BAD, {})
        with patch.dict(self.m, dates=["bad"] + DATES[1:]):
            self.run_case(c.BAD, {})

    def test_limits(self):
        self.run_case(c.UNKNOWN, {}, manifest=bytes(c.META + 1))
        with patch.object(c, "LIMIT", 64):
            self.run_case(c.UNKNOWN, {DAY: bytes(65)})
            self.run_case(c.UNKNOWN, {DAY + ".gz": gzip.compress(bytes(1000))})
            self.h["n_edges"] = 17
            self.assertEqual(self.run_case(c.UNKNOWN, {}), ["manifest.json"])

    def test_local_entry(self):
        with tempfile.TemporaryDirectory() as folder, patch.object(c, "datetime", Clock):
            root = Path(folder) / "metro-core"
            (root / "shade").mkdir(parents=True)
            (root / "manifest.json").write_text(json.dumps(self.m))
            (root / LOW).write_bytes(b"x")
            for want in (c.BAD, c.OK):
                out = io.StringIO()
                with redirect_stdout(out):
                    c.main([folder])
                self.assertIn(want, out.getvalue())
                (root / DAY).write_bytes(GOOD)

    def test_selected_area_and_day(self):
        self.h["files"] = [None, None, None, "new-year.bin"]
        files = {"manifest.json": json.dumps(self.m).encode(), LOW: b"x",
                 "new-year.bin.gz": gzip.compress(GOOD), "shade/2026-12-31.bin": GOOD}
        with tempfile.TemporaryDirectory() as folder, patch.object(c, "datetime", Clock):
            root = Path(folder) / "cebu-city-centre"
            (root / "shade").mkdir(parents=True)
            for name, data in files.items():
                (root / name).write_bytes(data)
            for day, report in (("2026-12-31", "size matches (plain fallback)"),
                                ("2027-01-01", "size matches (gzip path)"),
                                ("2027-01-03", "missing or unusable (date absent from manifest)")):
                with self.subTest(day=day), redirect_stdout(io.StringIO()) as out:
                    c.main([folder, "--area", root.name, "--date", day])
                    self.assertEqual(out.getvalue(), f"{root.name} {day}: {report}\n")

    def test_invalid_selectors_before_reads(self):
        for flag, values in (("--area", ("", "Cebu", "a--b", "a/", "../foo", "a_b", "a-")),
                             ("--date", ("", "2027-02-29", "20270101", "2027-1-1", "2027-W01-1"))):
            for value in values:
                with self.subTest(value=value), redirect_stderr(io.StringIO()):
                    with self.assertRaises(SystemExit) as error:
                        c.main(["fixture", flag, value], reader=lambda root: self.fail("unexpected read"))
                    self.assertEqual(error.exception.code, 2)

    def test_area_link_outside_root(self):
        with tempfile.TemporaryDirectory() as folder:
            areas = Path(folder) / "areas"
            areas.mkdir()
            (areas / "sample").symlink_to(Path(folder), target_is_directory=True)
            with redirect_stdout(io.StringIO()) as out:
                c.main([str(areas), "--area", "sample", "--date", "2028-02-29"])
            self.assertEqual(out.getvalue(), "sample 2028-02-29: inconclusive (manifest)\n")
