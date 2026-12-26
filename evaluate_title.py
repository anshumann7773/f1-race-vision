"""Tests the championship chances on whole seasons and writes results/title.json.

For every season the model has learned only from the seasons before it.
"""

import json
from concurrent.futures import ProcessPoolExecutor
from functools import partial
from pathlib import Path

import numpy as np
import pandas as pd
from scipy.optimize import minimize_scalar

from race.features import build
from race.score import calibration_table
from race.title import season_chances, sprint_points
from tools.build_site import tables

FIRST, TEST_FROM = 2010, 2023


def one_season(season, table, sprints):
    moments = season_chances(table, season, sprints)
    champion, races = max(moments[-1]["chance"], key=moments[-1]["chance"].get), len(moments) - 1
    return [
        {
            "season": season,
            "after": m["after"],
            "left": races - m["after"],
            "driver": d,
            "chance": m["chance"][d],
            "behind": max(m["points"].values()) - p,
            "champion": d == champion,
        }
        for m in moments[1:-1]
        for d, p in m["points"].items()
    ]


def by_points(t, b):
    """The simple rule to beat: only the points behind the leader and the races left count."""
    raw = np.exp(-b * t.behind / np.sqrt(t.left))
    return raw / raw.groupby([t.season, t.after]).transform("sum")


def score(t, column):
    top = t.groupby(["season", "after"])[column].transform("max")
    won = t[t.champion]
    return {
        "log_loss": float(-np.log(won[column].clip(1e-4)).groupby(won.season).mean().mean()),
        "favourite_right": float((won[column] >= top[t.champion] - 1e-12).groupby(won.season).mean().mean()),
    }


if __name__ == "__main__":
    results = tables()[0]
    sprints, table = sprint_points(int(results.season.max())), build(results)
    with ProcessPoolExecutor() as pool:
        rows = pool.map(partial(one_season, table=table, sprints=sprints), range(FIRST, int(results.season.max()) + 1))
        t = pd.DataFrame([r for season in rows for r in season])
    past, test = t[t.season < TEST_FROM], t[t.season >= TEST_FROM].copy()
    b = minimize_scalar(
        lambda b: score(past.assign(rule=by_points(past, b)), "rule")["log_loss"], bounds=(0.001, 3), method="bounded"
    ).x
    test["rule"] = by_points(test, b)
    out = {
        "seasons": sorted(int(s) for s in test.season.unique()),
        "moments": int(test.champion.sum()),
        "model": score(test, "chance"),
        "points_rule": score(test, "rule"),
        "by_season": {
            int(s): {"model": score(x, "chance"), "points_rule": score(x, "rule")} for s, x in test.groupby("season")
        },
        "earlier_seasons": {
            "model": score(past, "chance"),
            "points_rule": score(past.assign(rule=by_points(past, b)), "rule"),
        },
        "calibration": calibration_table(test.chance, test.champion),
    }
    Path("results/title.json").write_text(json.dumps(out, indent=1))
    print(json.dumps(out, indent=1))
