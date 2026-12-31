"""Exercise the live-check Python entry point with a fixed Manila clock and offline HTTP."""
import io
import json
import os
import subprocess
import tempfile
import textwrap
import unittest
from contextlib import redirect_stdout
from datetime import datetime, timezone
from pathlib import Path
from unittest.mock import patch
from urllib.parse import urlsplit

WORKFLOW = Path(__file__).resolve().parents[1] / ".github/workflows/live-check.yml"
# Keep the scheduled job checkout-free. Run only its Python heredoc, never the issue step.
HEREDOC = WORKFLOW.read_text().split("python3 - <<'EOF'\n", 1)[1]
SCRIPT = textwrap.dedent(HEREDOC.split("\n          EOF", 1)[0])
DATES = ["2026-12-29", "2026-12-30", "2026-12-31", "2027-01-01", "2027-01-02"]
REGISTRY = {"areas": [{"id": "metro-core"}, {"id": "cebu-city-centre"}]}


class Clock(datetime):
    @classmethod
    def now(cls, tz=None):
        return datetime(2026, 12, 29, 16, 5, tzinfo=timezone.utc).astimezone(tz)


class LiveCheck(unittest.TestCase):
    def check(self, registry=REGISTRY, dates=DATES, marker="text/plain", fault=None, marker_body=b"ready"):
        paths = []

        def get(request, timeout):
            url = urlsplit(request.full_url)
            self.assertEqual(url.netloc, "example.invalid")
            self.assertRegex(url.query, r"^cb=\d+$")
            self.assertEqual(request.get_header("Cache-control"), "no-cache")
            self.assertEqual(timeout, 30)
            path = url.path
            paths.append(path)
            if fault and path == fault[0]:
                if isinstance(fault[1], Exception):
                    raise fault[1]
                response = io.BytesIO(fault[1])
                response.headers = {}
                return response
            bodies = {"/data/areas.json": registry}
            for area in REGISTRY["areas"]:
                prefix = "/data/areas/" + area["id"]
                bodies[prefix + "/manifest.json"] = {"dates": dates if area["id"] == "metro-core" else DATES}
                bodies[prefix + "/READY.shade"] = marker_body if area["id"] == "metro-core" else b"ready"
            self.assertIn(path, bodies)
            body = bodies[path]
            response = io.BytesIO(body if isinstance(body, bytes) else json.dumps(body).encode())
            response.headers = {"content-type": marker if path.endswith("READY.shade") else "application/json"}
            return response

        with tempfile.TemporaryDirectory() as tmp:
            output = Path(tmp) / "output"
            output.touch()
            try:
                with patch.dict(os.environ, SITE="https://example.invalid", GITHUB_OUTPUT=str(output)), patch("datetime.datetime", Clock), \
                        patch("urllib.request.urlopen", get), redirect_stdout(io.StringIO()):
                    exec(compile(SCRIPT, str(WORKFLOW), "exec"), {"__name__": "__main__"})
            finally:
                self.output = output.read_text()
        return paths

    def test_four_manila_days_across_new_year(self):
        for dates in (DATES, DATES[1:]):
            self.assertEqual(self.check(dates=dates), [
                "/data/areas.json", "/data/areas/metro-core/manifest.json", "/data/areas/metro-core/READY.shade",
                "/data/areas/cebu-city-centre/manifest.json", "/data/areas/cebu-city-centre/READY.shade",
            ])

    def test_each_day_required(self):
        for day in DATES[1:]:
            with self.subTest(day=day), self.assertRaisesRegex(SystemExit, "metro-core.*" + day):
                self.check(dates=[d for d in DATES if d != day])

    def test_invalid_registry(self):
        for registry in (None, {}, {"areas": []}, {"areas": {}}, {"areas": [None]}, {"areas": [{}]},
                         {"areas": [{"id": "a"}, {"id": "a"}]},
                         *({"areas": [{"id": x}]} for x in (None, 7, "", " ", "../x"))):
            with self.subTest(registry=registry), self.assertRaisesRegex(SystemExit, "areas.json"):
                self.check(registry=registry)

    def test_bad_dates(self):
        for dates in (None, [], ",".join(DATES), DATES + [None], DATES + ["2027-02-30"], DATES + ["bad"],
                      DATES + DATES[:1], DATES[::-1]):
            with self.subTest(dates=dates), self.assertRaisesRegex(SystemExit, "metro-core"):
                self.check(dates=dates)

    def test_html_marker_fails(self):
        with self.assertRaisesRegex(SystemExit, "has no READY.shade"):
            self.check(marker="text/html; charset=utf-8")

    def test_marker_formats(self):
        path = "/data/areas/metro-core/READY.shade"
        for body in (b"ready", b"2026-12-30 edges=10 runtime_s=0.30\n",
                     b"2026-12-30T08:00:00+08:00 area=metro-core edges=10 per_date=1 runtime_s=0.30\n"):
            with self.subTest(body=body):
                self.assertEqual(len(self.check(fault=(path, body))), 5)

    def test_unusable_markers(self):
        for mime, body in (("text/plain", b""), ("text/plain", b" \r\n"),
                           ("Text/HTML; charset=UTF-8", b"ready"),
                           ("text/plain", b"  <!DOCTYPE html>"),
                           ("application/octet-stream", b"\xef\xbb\xbf<HTML lang='en'>"),
                           ("text/plain", b"area=cebu-city-centre edges=10"),
                           ("text/plain", b"area=metro-core area=other")):
            with self.subTest(mime=mime, body=body):
                with self.assertRaisesRegex(SystemExit, "unverified.*metro-core.*READY.shade"):
                    self.check(marker=mime, marker_body=body)
                self.assertEqual(self.output, "")

    def test_headerless_html_with_date_gap(self):
        with self.assertRaisesRegex(SystemExit, "metro-core missing.*unverified.*READY.shade"):
            self.check(dates=DATES[2:], fault=("/data/areas/metro-core/READY.shade", b"<html>"))
        self.assertEqual(self.output, "missing_dates=true\n")

    def test_confirmed_date_gap(self):
        with self.assertRaisesRegex(SystemExit, "metro-core missing 2026-12-31"):
            self.check(dates=DATES[:2] + DATES[3:])
        self.assertEqual(self.output, "missing_dates=true\n")

    def test_unverified_failures(self):
        for kwargs in ({"registry": {}}, {"dates": ["bad"]}, {"marker": "text/html"},
                       {"fault": ("/data/areas.json", OSError("offline"))},
                       {"fault": ("/data/areas/metro-core/manifest.json", b"{")},
                       {"fault": ("/data/areas/cebu-city-centre/READY.shade", TimeoutError())}):
            with self.subTest(kwargs=kwargs):
                with self.assertRaisesRegex(SystemExit, "unverified"):
                    self.check(**kwargs)
                self.assertEqual(self.output, "")

    def test_incomplete_scan_does_not_set_report_output(self):
        with self.assertRaisesRegex(SystemExit, "unverified.*cebu-city-centre"):
            self.check(dates=[], fault=("/data/areas/cebu-city-centre/manifest.json", TimeoutError()))
        self.assertEqual(self.output, "")

    def test_mixed_findings(self):
        with self.assertRaisesRegex(SystemExit, "metro-core missing.*unverified.*READY.shade"):
            self.check(dates=DATES[2:], marker="text/html")
        self.assertEqual(self.output, "missing_dates=true\n")

    def test_report_wording(self):
        # Only evaluate local title/detail assignments, never the issue command.
        report = WORKFLOW.read_text().split("  report-failure:", 1)[1]
        prefix, separator, _ = report.split("run: |", 1)[1].partition("gh issue create")
        self.assertTrue(separator)
        for flag, expected in (("", "unverified"), ("false", "unverified"), ("true", "dates missing")):
            with self.subTest(flag=flag):
                message = subprocess.check_output(
                    ["bash", "-eu", "-c", prefix + 'echo "$title $detail"'],
                    env={"MISSING_DATES": flag}, text=True,
                )
                self.assertIn(expected, message)
                self.assertNotIn("does not serve today", message)
