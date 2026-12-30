"""Write the README coverage table from local area data, between the coverage markers in README.md.

Usage: python3 pipeline/tools/coverage_table.py
Counts: walkable km and routable km from each area's graph.json, places from places_index.json (each place once),
buildings from the area's manifest template, the mapped share from pipeline/regions/footprint_cover.json.
The same run writes the area counts into app/index.html, whose landing line and descriptions repeat them.
Requires app data and every area's manifest template. A release fetch with --app alone omits templates.
Rerun after an area is added or rebuilt.
"""

import json
import re
from pathlib import Path

ROOT = Path(__file__).resolve().parents[2]
DATA = ROOT / "app/public/data"
START, END = "<!-- coverage:start -->", "<!-- coverage:end -->"


LSTART, LEND = "<!-- limits:start -->", "<!-- limits:end -->"


def write_limits(s, areas):
    """The cover, access and sidewalk limits, summed over every area's graph."""
    sheltered = gated = side = assumed = 0.0
    for a in areas:
        for e in json.loads((DATA / "areas" / a["id"] / "graph.json").read_text())[
            "edges"
        ]:
            km = e["len_m"] / 1000
            if e["routable"] and e["flags"] & 7:
                sheltered += km
            if not e["routable"]:
                gated += km
            if e["side"] in ("left", "right") and e["routable"]:
                side += km
                if not e["flags"] & 32:
                    assumed += km
    text = "\n".join(
        [
            f"- **Cover data.** OpenStreetMap marks few covered walkways. Across all areas the walk network holds {sheltered:,.1f} km "
            "of sheltered path. Nobody measured how much exists on the street.",
            f"- **Access.** The router leaves out {gated:,.0f} km of paths behind gates and entrances that need a field check.",
            "- **Sidewalks.** Where OpenStreetMap has no sidewalk data, the pipeline assumes one on each side of larger roads. "
            f"Assumed sidewalks make up {assumed:,.0f} km of the {side:,.0f} km of side-of-street paths. "
            'A step on an assumed sidewalk carries a "Sidewalk not mapped" badge.',
        ]
    )
    i, j = s.index(LSTART), s.index(LEND)
    return s[: i + len(LSTART)] + "\n" + text + "\n" + s[j:]


def render_index(s, areas):
    """The area counts in app/index.html, which shows the landing line before the app loads."""
    ncr = sum(1 for a in areas if (a.get("region") or {}).get("id", "ncr") == "ncr")
    n, other = len(areas), len(areas) - ncr
    for pattern, text in (
        (r">\d+ walking areas, \d+ in Metro Manila and \d+ in other cities", f">{n} walking areas, {ncr} in Metro Manila and {other} in other cities"),
        (r"in \d+ city areas across the Philippines(?:, from Laoag to General Santos)?\. \d+ of the areas", None),
    ):
        if text is None:
            s, k = re.subn(r"in \d+ city areas across the Philippines((?:, from \S+ to [^.]+)?)\. \d+ of the areas",
                           lambda m: f"in {n} city areas across the Philippines{m.group(1)}. {ncr} of the areas", s)
            if k != 2:
                raise SystemExit(f"index.html: {k} descriptions matched, expected 2")
        else:
            s, k = re.subn(pattern, text, s)
            if k != 1:
                raise SystemExit(f"index.html: landing line matched {k} times")
    return s


def main():
    areas = json.loads((DATA / "areas.json").read_text())["areas"]
    index = json.loads((DATA / "places_index.json").read_text())
    places = {}
    for p in index:
        places[p["area"]] = places.get(p["area"], 0) + 1
    cover_file = ROOT / "pipeline/regions/footprint_cover.json"
    cover = json.loads(cover_file.read_text()) if cover_file.exists() else {}
    rows, tot = [], {"km": 0.0, "rkm": 0.0, "places": 0, "buildings": 0}
    for a in areas:
        g = json.loads((DATA / "areas" / a["id"] / "graph.json").read_text())
        km = sum(e["len_m"] for e in g["edges"]) / 1000
        rkm = sum(e["len_m"] for e in g["edges"] if e["routable"]) / 1000
        tpl = ROOT / "pipeline/inputs/areas" / a["id"] / "manifest_template.json"
        if not tpl.is_file():
            raise SystemExit(f"Missing {tpl}. Restore the area inputs before generating coverage.")
        try:
            template = json.loads(tpl.read_text(encoding="utf-8"))
        except (ValueError, OSError) as exc:
            raise SystemExit(f"{tpl}: cannot read manifest template ({exc})") from None
        if not isinstance(template, dict):
            raise SystemExit(f"{tpl}: expected a JSON object")
        counts = template.get("counts")
        if not isinstance(counts, dict):
            raise SystemExit(f"{tpl}: expected a counts object")
        b = counts.get("buildings")
        if type(b) is not int or b < 0:
            raise SystemExit(f"{tpl}: expected a nonnegative integer for counts.buildings")
        n = places.get(a["id"], 0)
        share = cover.get(a["id"], {}).get("outline_share_of_google_building_area")
        mapped = f"{share:.0%}" if share is not None else "not measured"
        rows.append(
            f"| {a['name']} | {', '.join(a['cities'])} | {rkm:,.0f} | {n:,} | {b:,} | {mapped} |"
        )
        tot["km"] += km
        tot["rkm"] += rkm
        tot["places"] += n
        tot["buildings"] += b
    table = "\n".join(
        [
            "| Area | Cities | Walkable km in routes | Places | Buildings in the area | Building area with outlines |",
            "| --- | --- | ---: | ---: | ---: | ---: |",
            *rows,
            f"| **{len(areas)} areas** | | **{tot['rkm']:,.0f}** | **{tot['places']:,}** | **{tot['buildings']:,}** | |",
        ]
    )
    readme = ROOT / "README.md"
    s = readme.read_text()
    for start, end in ((START, END), (LSTART, LEND)):
        if s.count(start) != 1 or s.count(end) != 1 or s.index(start) >= s.index(end):
            raise SystemExit(f"README.md: expected exactly one {start} followed by exactly one {end}")
    i, j = s.index(START), s.index(END)
    if not (j < s.index(LSTART) or s.index(LEND) < i):
        raise SystemExit("README.md: keep the coverage and limits sections separate")
    s = s[: i + len(START)] + "\n" + table + "\n" + s[j:]
    s = write_limits(s, areas)
    landing = ROOT / "app/index.html"
    html = render_index(landing.read_text(), areas)
    readme.write_text(s)
    landing.write_text(html)
    print(json.dumps({"areas": len(areas), **{k: round(v) for k, v in tot.items()}}))


if __name__ == "__main__":
    main()
