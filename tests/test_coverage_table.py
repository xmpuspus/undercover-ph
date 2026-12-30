import json
import shutil
import subprocess
import sys
import tempfile
import unittest
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
TOOL = "pipeline/tools/coverage_table.py"


class CoverageTableTest(unittest.TestCase):
    def test_published_areas(self):
        areas = json.loads((ROOT / "app/public/data/areas.json").read_text())["areas"]
        self.assertTrue(areas)
        self.assertEqual(len({a["id"] for a in areas}), len(areas))
        readme = (ROOT / "README.md").read_text()
        table = readme.split("<!-- coverage:start -->")[1].split("<!-- coverage:end -->")[0]
        rows = table.strip().splitlines()
        self.assertEqual([row.split("|")[1:3] for row in rows[2:-1]],
                         [[f" {a['name']} ", f" {', '.join(a['cities'])} "] for a in areas])
        n = len(areas)
        self.assertTrue(rows[-1].startswith(f"| **{n} areas** |"))
        ncr = sum((a.get("region") or {}).get("id", "ncr") == "ncr" for a in areas)
        html = (ROOT / "app/index.html").read_text()
        self.assertIn(f">{n} walking areas, {ncr} in Metro Manila and {n-ncr} in other cities", html)
        self.assertEqual(html.count(f"in {n} city areas across the Philippines"), 2)
        self.assertEqual(html.count(f". {ncr} of the areas"), 2)

    def test_building_counts(self):
        with tempfile.TemporaryDirectory() as tmp:
            root = Path(tmp)
            data = root / "app/public/data"
            graph = data / "areas/sample/graph.json"
            graph.parent.mkdir(parents=True)
            (root / TOOL).parent.mkdir(parents=True)
            for path in (TOOL, "README.md", "app/index.html"):
                shutil.copyfile(ROOT / path, root / path)
            (data / "areas.json").write_text('{"areas":[{"id":"sample","name":"Sample","cities":["City"]}]}')
            (data / "places_index.json").write_text("[]")
            graph.write_text('{"edges":[{"len_m":1000,"routable":true,"flags":0,"side":null}]}')
            template = root / "pipeline/inputs/areas/sample/manifest_template.json"
            template.parent.mkdir(parents=True)
            def run():
                return subprocess.run([sys.executable, "-B", TOOL], cwd=root,
                                      capture_output=True, text=True)

            def rejected(message):
                outputs = (root / "README.md", root / "app/index.html")
                before = [path.read_bytes() for path in outputs]
                result = run()
                self.assertNotEqual(result.returncode, 0)
                self.assertIn(message, result.stderr)
                self.assertNotIn("Traceback", result.stderr)
                self.assertEqual(before, [path.read_bytes() for path in outputs])

            rejected(str(template))
            for raw in ("{", "null", "[]", '{"counts":null}', '{"counts":[]}', '{"counts":{}}'):
                with self.subTest(raw=raw):
                    template.write_text(raw)
                    rejected(str(template))
            for count in (-1, False, None, 1.5, "0"):
                with self.subTest(count=count):
                    template.write_text(json.dumps({"counts": {"buildings": count}}))
                    rejected(str(template))

            template.write_text('{"counts":{"buildings":12}}')
            readme = root / "README.md"
            valid = readme.read_text()
            for section in ("coverage", "limits"):
                start, end = f"<!-- {section}:start -->", f"<!-- {section}:end -->"
                for marker in (start, end):
                    for copies in (0, 2):
                        with self.subTest(marker=marker, copies=copies):
                            readme.write_text(valid.replace(marker, marker * copies))
                            rejected("README.md")
                with self.subTest(reversed_section=section):
                    readme.write_text(valid.replace(start, "TEMP_MARKER").replace(end, start)
                                      .replace("TEMP_MARKER", end))
                    rejected("README.md")
            readme.write_text(valid.replace("<!-- coverage:end -->", "")
                              .replace("<!-- limits:start -->", "<!-- limits:start --><!-- coverage:end -->"))
            rejected("README.md")
            readme.write_text(valid)

            landing = root / "app/index.html"
            original = landing.read_text()
            for marker in ("walking areas,", "city areas across"):
                with self.subTest(marker=marker):
                    landing.write_text(original.replace(marker, "broken", 1))
                    rejected("index.html")
            landing.write_text(original)

            for count in (0, 12):
                with self.subTest(count=count):
                    template.write_text(json.dumps({"counts": {"buildings": count}}))
                    result = run()
                    self.assertEqual(result.returncode, 0, result.stderr)
                    self.assertEqual(json.loads(result.stdout)["buildings"], count)
                    self.assertIn(f"| Sample | City | 1 | 0 | {count} | not measured |",
                                  (root / "README.md").read_text())
                    self.assertIn(">1 walking areas, 1 in Metro Manila and 0 in other cities", landing.read_text())
