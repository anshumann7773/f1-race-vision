"""Writes web/data/circuits.json: what sets the circuits of a season apart, in four numbers each.

    python tools/build_circuits.py        after tools/build_site.py
"""
import json
import math
from pathlib import Path

DATA = Path(__file__).parent.parent / "web" / "data"
LAPS = 15                                   # tyre wear is compared after this many laps


def loss(curve, age):
    """Lap time lost on a tyre, in percent, as in strategy/tyres.py."""
    return curve[0] + curve[1] * age / 10 + curve[2] * (age / 10) ** 2


def facts(race: dict) -> dict:
    p, medium = race["passing"], race["tyres"]["MEDIUM"]
    x = p["base"] + p["faster"] * 1.0 + p["gap"] * 0.5        # one percent faster, half a second behind
    quiet = (1 - race["neutral"]["sc"]["rate"]) ** race["total"]
    return {
        "pit": round(race["pit"]["green"], 1),
        "wear": round(race["base"] / 100 * (loss(medium, LAPS) - loss(medium, 0)), 2),
        "pass": round(1 / (1 + math.exp(-x)), 3),
        "sc": round(1 - quiet, 3),
    }


if __name__ == "__main__":
    out = []
    for file in sorted(DATA.glob("20*.json")):
        site = json.loads(file.read_text())
        out.append({"id": site["race"]["id"], "place": site["place"], **facts(site["race"])})
    (DATA / "circuits.json").write_text(json.dumps(out, separators=(",", ":"), ensure_ascii=False), encoding="utf-8")
    print(f"{len(out)} races")
