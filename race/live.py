"""Winning chances during a race: the chances from before it, corrected by the running order.

The order can come from the timing data or from the camera. The gaps in seconds help but may be
missing, so there are two models: one with gaps and one that knows the order only.
"""
import numpy as np
import pandas as pd

from .ranking import RankingModel, win_chance

ORDER = ["before", "place", "leads"]
GAPS = ORDER + ["gap", "gap_per_lap"]


def states(laps: pd.DataFrame, before: pd.DataFrame) -> pd.DataFrame:
    """One row for every driver who is still driving after a lap."""
    table = laps.merge(before[["race_id", "driver", "win", "finish"]], on=["race_id", "driver"])
    groups = ["race_id", "lap"]
    table = table.sort_values([*groups, "position"], ignore_index=True)
    table["place"] = table.groupby(groups).cumcount() + 1
    table["gap"] = table.elapsed - table.groupby(groups).elapsed.transform("first")
    table["total"] = table.groupby("race_id").lap.transform("max")
    # After the end nothing is left to predict. A winner who was moved back later stays in.
    return table[table.lap < table.total].reset_index(drop=True)


def describe(before, place, gap, lap, total, columns) -> np.ndarray:
    """Every fact counts differently early and late, so each appears three times."""
    left = (total - lap) / total
    facts = {
        "before": np.log(np.clip(before, 1e-5, 1)),
        "place": np.log(place),
        "leads": np.asarray(place) == 1,
        "gap": np.log1p(np.clip(gap, 0, 120)),
        "gap_per_lap": np.clip(np.clip(gap, 0, 120) / (total - lap), 0, 5),
    }
    return np.stack([np.asarray(facts[c], float) * m for c in columns
                     for m in (np.ones_like(left), left, left ** 2)], axis=1)


class LiveModel:
    def __init__(self, columns=GAPS, ridge: float = 1.0):
        self.columns, self.model = columns, RankingModel(places=1, ridge=ridge)

    def _describe(self, t):
        return describe(t.win.values, t.place.values, t.gap.values, t.lap.values, t.total.values,
                        self.columns)

    def fit(self, table: pd.DataFrame, every: int = 3):
        """The laps of one race are much alike, so a third of them is enough to learn from."""
        t = table[table.lap % every == 0]
        moment = (t.race_id * 1000 + t.lap).values
        ids = np.unique(moment)
        race, count = np.unique(ids // 1000, return_counts=True)
        weight = 1 / count[np.searchsorted(race, ids // 1000)]  # every race counts once
        # The later winner has to come first. A lap without the winner teaches nothing.
        self.model.fit(moment, self._describe(t), t.finish.values, weight)
        return self

    def chance(self, table: pd.DataFrame) -> np.ndarray:
        moment = (table.race_id * 1000 + table.lap).values
        return win_chance(self.model.strength(self._describe(table)), moment)


def leader_baseline(train: pd.DataFrame, test: pd.DataFrame, parts: int = 10) -> np.ndarray:
    """How often each place at this point of the race became the winner in the past."""
    def phase(t):
        return (t.lap * parts // t.total).values
    wins = np.full((parts, 60), 0.3)
    np.add.at(wins, (phase(train), train.place.values), (train.finish == 1).values)
    chance = wins[phase(test), test.place.values]
    _, moment = np.unique((test.race_id * 1000 + test.lap).values, return_inverse=True)
    return chance / np.bincount(moment, chance)[moment]
