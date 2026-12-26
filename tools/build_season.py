"""Writes every result of the seasons on the website into web/data/season.json, for "Rewrite the season".

python tools/build_season.py       after tools/build_title.py
"""

import json
import sys
from pathlib import Path

ROOT = Path(__file__).parent.parent
sys.path.insert(0, str(ROOT))
from race.title import sprint_points
from tools.build_site import OUT, tables


def season_of(results, sprints, known: list) -> dict:
    """known: the drivers in the order of web/data/title.json. Every race has the cars that were
    classified, in their order, then those that were not, and the points from its sprint."""
    index, races = {d["name"]: i for i, d in enumerate(known)}, []
    for race_id, race in results.groupby("race_id", sort=True):
        race = race[race.driver.isin(index)].sort_values("finish")
        classified = ~race.retired | (race.points > 0)
        sprint = sprints[race_id] if race_id in sprints.index.get_level_values(0) else {}
        races.append(
            {
                "race": int(race_id),
                "in": [index[d] for d in race.driver[classified]],
                "out": [index[d] for d in race.driver[~classified]],
                "sprint": {str(index[d]): int(p) for d, p in dict(sprint).items() if p and d in index},
            }
        )
    return {"races": races}


if __name__ == "__main__":
    results, title = tables()[0], json.loads((OUT / "title.json").read_text(encoding="utf-8"))
    out = {}
    for year, season in title.items():
        mine = results[results.season == int(year)]
        out[year] = season_of(mine, sprint_points(int(results.season.max())), season["drivers"])
        for race, moment in zip(out[year]["races"], season["moments"][1:]):
            assert race["race"] == moment["race"]
            race["short"], race["name"] = moment["short"], moment["name"]
        out[year]["points"] = season["moments"][-1]["points"]
    (OUT / "season.json").write_text(json.dumps(out, separators=(",", ":"), ensure_ascii=False), encoding="utf-8")
    print({year: len(s["races"]) for year, s in out.items()})
