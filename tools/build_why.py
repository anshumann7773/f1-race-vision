"""Writes web/data/why.json: what made each driver's strength before each race.

    python tools/build_why.py

The ranking model adds up its features, so its opinion can be taken apart exactly. Every number is
how much one group of features moves a driver's strength away from the average driver of that race.
"""

import json
import sys
from concurrent.futures import ProcessPoolExecutor
from functools import partial
from pathlib import Path

import numpy as np
import pandas as pd

ROOT = Path(__file__).parent.parent
sys.path.insert(0, str(ROOT))
from race.before import train
from race.features import NAMES, build
from tools.build_site import OUT, tables

GROUPS = {
    "grid": ["grid_score", "front_row", "pole", "grid_vs_usual", "grid_x_track"],
    "speed": ["qualifying"],
    "driver": ["driver_form", "driver_qualifying", "win_rate", "mate_gap", "experience"],
    "team": ["team_form", "team_best_grid", "team_qualifying"],
    "reliability": ["driver_finishes", "team_finishes"],
}


def parts(table: pd.DataFrame, race_id: int) -> pd.DataFrame:
    """One row per driver, one column per group. The rows add up to the strength, moved to an average of 0."""
    race, model = table[table.race_id == race_id], train(table, race_id)
    each = pd.DataFrame((race[NAMES] - model.mean) / model.scale * model.weights)
    each = each - each.mean()
    out = pd.DataFrame({group: each[names].sum(axis=1) for group, names in GROUPS.items()})
    return out.set_index(race.driver)


if __name__ == "__main__":
    assert sorted(sum(GROUPS.values(), [])) == sorted(NAMES)
    results, before, _ = tables()
    table = build(results)
    races = [json.loads(f.read_text())["race"] for f in sorted(OUT.glob("20*.json"))]
    with ProcessPoolExecutor() as pool:
        found = list(pool.map(partial(parts, table), [r["id"] for r in races]))
    out = {}
    for race, part in zip(races, found):
        known = before[before.race_id == race["id"]].set_index("driver")
        away = part.sum(axis=1) - (known.strength - known.strength.mean())
        assert np.abs(away).max() < 1e-3, race["id"]
        names = [d["name"] for d in race["drivers"]]
        out[race["id"]] = {"win": known.win[names].round(4).tolist(), "parts": part.loc[names].round(2).values.tolist()}
    (OUT / "why.json").write_text(json.dumps({"groups": list(GROUPS), "races": out}, separators=(",", ":")))
    print(f"{len(out)} races, {(OUT / 'why.json').stat().st_size / 1e3:.0f} kB")
