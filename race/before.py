"""Winning chances before a race, always from a model that has only seen earlier races."""
import numpy as np
import pandas as pd

from .features import NAMES, build
from .ranking import RankingModel, top_chance, win_chance

FIRST_SEASON = 2008   # two seasons before it only warm up the running averages
SEASONS_HALF = 4      # a race this many seasons ago counts half


def train(table: pd.DataFrame, race_id: int) -> RankingModel:
    past = table[(table.race_id < race_id) & (table.season >= FIRST_SEASON)]
    seasons = np.unique(past.race_id) // 100
    weight = 0.5 ** ((race_id // 100 - seasons) / SEASONS_HALF)
    return RankingModel().fit(past.race_id.values, past[NAMES], past.finish.values, weight)


def walk_forward(results: pd.DataFrame, first_race: int) -> pd.DataFrame:
    """Predicts every race from first_race on. The model is trained again before each one."""
    table = build(results)
    parts = []
    for race_id in np.unique(table.race_id[table.race_id >= first_race]):
        race = table[table.race_id == race_id].copy()
        race["strength"] = train(table, race_id).strength(race[NAMES])
        race["win"] = win_chance(race.strength.values, race.race_id.values)
        race["podium"] = top_chance(race.strength.values)
        parts.append(race)
    return pd.concat(parts)


def grid_baseline(results: pd.DataFrame, first_race: int, seasons: int = 10) -> pd.Series:
    """How often each starting place won in the ten seasons before."""
    parts = []
    for season in range(first_race // 100, results.season.max() + 1):
        past = results[(results.season < season) & (results.season >= season - seasons)]
        wins = np.bincount(past.grid[past.finish == 1], minlength=40) + 0.3
        now = results[(results.season == season) & (results.race_id >= first_race)]
        chance = pd.Series(wins[now.grid], now.index)
        parts.append(chance / chance.groupby(now.race_id).transform("sum"))
    return pd.concat(parts)
