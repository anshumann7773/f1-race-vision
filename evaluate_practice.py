"""Do long runs in practice improve the winning chances? Writes results/practice.json.

One number is learned: how much the practice pace counts next to the strength from the ranking
model. It is learned again before every race, from the races before it that have practice data.
"""

import json
from pathlib import Path

import numpy as np
import pandas as pd
from scipy.optimize import minimize_scalar

from race.practice import practice_pace
from race.ranking import win_chance
from race.score import compare, measure
from tools.build_site import tables

FIRST_RACES = 12  # these only teach
PLACES = 3  # how many places of each race are learned from


def loss(weight, race):
    """How badly the strengths, moved by practice, explain the first places. A small pull keeps the weight near 0."""
    total = weight**2 / 2
    for _, r in race.groupby("race_id"):
        strength = (r.strength + weight * r.practice).values[np.argsort(r.finish.values)]
        left = np.logaddexp.accumulate(strength[::-1])[::-1]
        total -= (strength - left)[:PLACES].sum()
    return total


def with_practice(before: pd.DataFrame, pace: pd.Series) -> pd.DataFrame:
    table = before.join(pace.rename("practice"), on=["race_id", "driver"]).reset_index(drop=True)
    races = np.unique(pace.index.get_level_values(0))
    table = table[table.race_id.isin(races)].copy()
    middle = table.groupby("race_id").practice.transform("median")
    table["practice"] = (middle - table.practice).fillna(0).clip(-2, 2)  # positive is faster
    table["new"], table["weight"] = table.win, 0.0
    for race_id in races[FIRST_RACES:]:
        past, now = table[table.race_id < race_id], table.race_id == race_id
        weight = minimize_scalar(loss, bounds=(-1, 3), args=(past,), method="bounded").x
        race = table[now]
        table.loc[now, "new"] = win_chance((race.strength + weight * race.practice).values, race.race_id.values)
        table.loc[now, "weight"] = weight
    return table[table.race_id >= races[FIRST_RACES]]


if __name__ == "__main__":
    results, before, _ = tables()
    table = with_practice(before, practice_pace(results))
    won = table.finish == 1
    out = {
        "races": int(table.race_id.nunique()),
        "weight_at_the_end": float(table.weight.iloc[-1]),
        "without": measure(table.win, won, table.race_id),
        "with_practice": measure(table.new, won, table.race_id),
        "difference": compare(table.new, table.win, won, table.race_id),
    }
    (Path(__file__).parent / "results" / "practice.json").write_text(json.dumps(out, indent=1))
    print(json.dumps(out, indent=1))
