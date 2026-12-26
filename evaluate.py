"""Tests both predictors on races they have not seen and writes results/predictor.json."""

import json
from pathlib import Path

import numpy as np

from race.before import grid_baseline, walk_forward
from race.data import load_laps, load_results
from race.live import GAPS, ORDER, LiveModel, leader_baseline, states
from race.newest import add_newest
from race.qualifying import add_gaps
from race.score import calibration_table, compare, measure

TEST_FROM = 2023  # settings were chosen on seasons before this one


def against_pole(test):
    """The races in which the model's favourite was not on pole, and who won those."""
    favourite = test.loc[test.groupby("race_id").win.idxmax()]
    others = test[test.race_id.isin(favourite.race_id[favourite.grid != 1])]
    return {
        "races": int(others.race_id.nunique()),
        "favourite_won": int((favourite[favourite.grid != 1].finish == 1).sum()),
        "pole_won": int(((others.grid == 1) & (others.finish == 1)).sum()),
    }


def before_race(results):
    predicted = walk_forward(results, 201100)
    test = predicted[predicted.season >= TEST_FROM]
    won, race = test.finish == 1, test.race_id
    grid = grid_baseline(results, TEST_FROM * 100).loc[test.index]
    seasons = {
        int(year): {
            "model": measure(t.win, t.finish == 1, t.race_id),
            "grid": measure(grid.loc[t.index], t.finish == 1, t.race_id),
        }
        for year, t in test.groupby("season")
    }
    return predicted, {
        "model": measure(test.win, won, race),
        "grid": measure(grid, won, race),
        "model_against_grid": compare(test.win, grid, won, race),
        "calibration": calibration_table(test.win, won),
        "seasons": seasons,
        "against_pole": against_pole(test),
    }


def log_loss_by_phase(chance, table, phases: int = 5):
    """The average over races, so that a race with many laps does not count more."""
    won = (table.finish == 1).values
    rows = table[won].assign(loss=-np.log(np.clip(chance[won], 1e-6, 1)))
    rows["phase"] = rows.lap * phases // rows.total
    return {
        "all": float(rows.groupby("race_id").loss.mean().mean()),
        "phases": [float(x) for x in rows.groupby(["phase", "race_id"]).loss.mean().groupby("phase").mean()],
    }


def during_race(results, predicted):
    table = states(load_laps(results), predicted)
    train, test = table[table.race_id < TEST_FROM * 100], table[table.race_id >= TEST_FROM * 100]
    running = test.groupby(["race_id", "lap"]).win.transform("sum")
    chances = {
        "chances from before the race": (test.win / running).values,
        "place and lap only": leader_baseline(train, test),
        "model, running order": LiveModel(ORDER).fit(train).chance(test),
        "model, running order and gaps": LiveModel(GAPS).fit(train).chance(test),
    }
    return {
        "races": int(test.race_id.nunique()),
        "log_loss": {name: log_loss_by_phase(c, test) for name, c in chances.items()},
        "calibration": calibration_table(chances["model, running order"], test.finish == 1),
    }


if __name__ == "__main__":
    results = add_gaps(add_newest(load_results()))
    predicted, before = before_race(results)
    during = during_race(results, predicted)
    out = Path(__file__).parent / "results" / "predictor.json"
    out.write_text(json.dumps({"before_race": before, "during_race": during}, indent=1))
    for name in ("model", "grid"):
        print(f"before the race, {name:5}", {k: round(v, 3) for k, v in before[name].items()})
    print("favourite not on pole:", before["against_pole"])
    for name, loss in during["log_loss"].items():
        print(f"during the race, {name:30} {loss['all']:.3f}", [round(x, 2) for x in loss["phases"]])
