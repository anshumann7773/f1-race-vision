"""Writes the title fight of the seasons on the website into web/data/title.json.

python tools/build_title.py        after tools/build_site.py
"""

import json
import sys
from pathlib import Path

ROOT = Path(__file__).parent.parent
sys.path.insert(0, str(ROOT))
from race.features import build
from race.title import season_chances, sprint_points
from tools.build_site import OUT, tables

SHORT = {
    "Austrian": "AUT",
    "British": "GBR",
    "Dutch": "NED",
    "United": "USA",
    "São": "BRA",
    "Las": "LVG",
    "Japanese": "JPN",
    "Chinese": "CHN",
    "Saudi": "KSA",
    "Spanish": "ESP",
    "Singapore": "SGP",
}


def people(season: int) -> dict:
    """Name, colour and team of every driver, as in the last race they started."""
    out = {}
    for path in sorted(OUT.glob(f"{season}*.json")):
        for d in json.loads(path.read_text())["race"]["drivers"]:
            out[d["name"]] = {k: d[k] for k in ("name", "code", "last", "team", "colour")}
    return out


if __name__ == "__main__":
    results = tables()[0]
    table, sprints, out = build(results), sprint_points(int(results.season.max())), {}
    names = results.drop_duplicates("race_id").set_index("race_id").race
    for season in sorted({int(p.stem[:4]) for p in OUT.glob("20*.json")}):
        moments, known = season_chances(table, season, sprints), people(season)
        last = moments[-1]["points"]
        drivers = sorted((d for d in last if d in known), key=lambda d: -last[d])
        out[season] = {
            "drivers": [known[d] for d in drivers],
            "moments": [
                {
                    "race": m["race_id"],
                    "short": m["race_id"]
                    and SHORT.get(names[m["race_id"]].split()[0], names[m["race_id"]][:3].upper()),
                    "name": m["race_id"] and names[m["race_id"]],
                    "points": [int(m["points"][d]) for d in drivers],
                    "chance": [round(float(m["chance"][d]), 4) for d in drivers],
                }
                for m in moments
            ],
        }
    (OUT / "title.json").write_text(json.dumps(out, separators=(",", ":"), ensure_ascii=False))
    for season, s in out.items():
        for m in s["moments"]:
            top = sorted(zip(m["chance"], (d["code"] for d in s["drivers"])), reverse=True)[:4]
            print(season, m["short"], " ".join(f"{c} {p:.0%}" for p, c in top))
