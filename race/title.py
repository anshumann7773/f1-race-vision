"""Chances to win the championship after every race of a season.

The rest of the season is raced thousands of times. Nobody knows the starting grids of those races
yet, so the ranking model behind it uses only the form of drivers and teams. Form also changes
during a season: every driver and every team gets a random change that grows race by race.
"""

import json

import numpy as np
import pandas as pd

from .data import DATA
from .newest import ask
from .ranking import RankingModel

FORM = [
    "driver_form",
    "team_form",
    "team_best_grid",
    "win_rate",
    "mate_gap",
    "driver_finishes",
    "team_finishes",
    "experience",
    "driver_qualifying",
    "team_qualifying",
]
POINTS = np.array([25, 18, 15, 12, 10, 8, 6, 4, 2, 1])
SPRINT = {2021: np.array([3, 2, 1])}  # since 2022 eight drivers score
SPRINT_NOW = np.array([8, 7, 6, 5, 4, 3, 2, 1])
FIRST_SPRINT = 2021
DRIFT = 0.1  # chosen on the seasons 2010 to 2022


def sprint_points(last: int) -> pd.Series:
    """Points from the sprints, by (race_id, driver). Kept in data/sprints.json."""
    path = DATA / "sprints.json"
    rows = json.loads(path.read_text()) if path.exists() else []
    have = {r["race_id"] // 100 for r in rows}
    for season in range(FIRST_SPRINT, last + 1):
        if season in have and season < last:
            continue
        rows = [r for r in rows if r["race_id"] // 100 != season]
        for offset in range(0, 300, 100):
            races = ask(f"{season}/sprint", offset=offset)
            rows += [
                {
                    "race_id": season * 100 + int(race["round"]),
                    "driver": r["Driver"]["driverId"],
                    "points": float(r["points"]),
                }
                for race in races
                for r in race["SprintResults"]
            ]
            if not races:
                break
    path.write_text(json.dumps(rows))
    return pd.DataFrame(rows).set_index(["race_id", "driver"]).points


def finish_season(strength, team, now, races: int, sprints: int, sprint_table, drift=DRIFT, runs=20000, seed=0):
    """now: points and a little for every win. Returns every driver's chance to be champion."""
    rng, n = np.random.default_rng(seed), len(strength)
    total = np.tile(np.asarray(now, float), (runs, 1))
    teams, member = np.unique(team, return_inverse=True)
    form = np.tile(np.asarray(strength, float), (runs, 1))
    prize, small = np.zeros(n), np.zeros(n)
    prize[: min(10, n)] = POINTS[:n]
    prize[0] += 1e-3  # with equal points, more wins count
    small[: len(sprint_table)] = sprint_table[:n]
    row = np.arange(runs)[:, None]
    for k in range(races):
        form += drift * (rng.normal(size=(runs, n)) + rng.normal(size=(runs, len(teams)))[:, member]) / np.sqrt(2)
        for table in (prize, small) if k < sprints else (prize,):
            order = np.argsort(-(form + rng.gumbel(size=(runs, n))), axis=1)
            total[row, order] += table
    return np.bincount(total.argmax(1), minlength=n) / runs


def season_chances(table: pd.DataFrame, season: int, sprints: pd.Series, **options) -> list:
    """table comes from features.build. Returns [{after, race_id, points, chance}], from before the first race to the last."""
    past = table[(table.season < season) & (table.season >= 2008)]
    ids = np.unique(past.race_id)
    model = RankingModel(places=10, ridge=20).fit(
        past.race_id.values, past[FORM], past.finish.values, 0.5 ** ((season - ids // 100) / 4)
    )
    table = table[table.season == season]
    races = np.unique(table.race_id)
    people = table.sort_values("race_id").drop_duplicates("driver", keep="last").set_index("driver")
    points, wins, out = pd.Series(0.0, people.index), pd.Series(0.0, people.index), []
    with_sprint = [r in sprints.index.get_level_values(0) for r in races]
    for k in range(len(races) + 1):
        if k:
            done = table[table.race_id == races[k - 1]].set_index("driver")
            points = points.add(done.points, fill_value=0)
            wins = wins.add((done.finish == 1).astype(float), fill_value=0)
            if with_sprint[k - 1]:
                points = points.add(sprints[races[k - 1]], fill_value=0)
        if k < len(races):
            next_race = table[table.race_id == races[k]].set_index("driver")
            strength = pd.Series(model.strength(next_race[FORM]), next_race.index)
            here = strength.index
            chance = pd.Series(
                finish_season(
                    strength.values,
                    next_race.team.values,
                    (points + 1e-3 * wins)[here],
                    len(races) - k,
                    sum(with_sprint[k:]),
                    SPRINT.get(season, SPRINT_NOW),
                    seed=season * 100 + k,
                    **options,
                ),
                here,
            )
        else:
            chance = pd.Series(0.0, points.index)
            chance[(points + 1e-3 * wins).idxmax()] = 1.0
        out.append(
            {
                "after": k,
                "race_id": int(races[k - 1]) if k else None,
                "points": points.to_dict(),
                "chance": chance.reindex(points.index).fillna(0).to_dict(),
            }
        )
    return out
