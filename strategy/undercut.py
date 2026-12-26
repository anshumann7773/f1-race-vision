"""The undercut: the car behind stops first and uses its new tyres to get past while the car ahead
is still out on old ones.

Finds every such duel since 2023 and learns how likely the car behind is to come out ahead.
"""

import numpy as np
import pandas as pd

from .laps import DRY

NEAR = 5.0  # seconds behind at the most, one lap before the stop
WAIT = 10  # laps within which the car ahead has to stop too


def duels(laps: pd.DataFrame) -> pd.DataFrame:
    """One row for every pair of neighbours on dry tyres of which the one behind stopped first.

    gap: seconds between them at the end of the lap before the first stop
    wait: laps until the car ahead stopped too
    won: the car behind was ahead once both had finished their first lap on new tyres
    after: seconds the car behind had won or still missed by then"""
    out = []
    for race_id, race in laps.groupby("race_id"):
        facts = race.iloc[0]
        total = race.lap.max()
        end, stop, age, tyre, neutral, wet = (
            race.pivot(index="lap", columns="driver", values=v)
            for v in ("end", "pits", "age", "compound", "neutral", "wet")
        )
        stop = stop.fillna(False).astype(bool)
        # Slow laps under yellow flags count for everybody: they change what a stop costs.
        calm = ~((neutral.fillna("") != "") | wet.fillna(False).astype(bool)).any(axis=1)
        for behind in end:
            for lap in stop.index[stop[behind]]:
                if lap - 1 not in end.index:
                    continue
                before = end.loc[lap - 1].dropna().sort_values()
                place = before.index.get_loc(behind) if behind in before else 0
                if place == 0:
                    continue
                ahead = before.index[place - 1]
                gap = before[behind] - before[ahead]
                later = stop.index[stop[ahead] & (stop.index >= lap)]
                if gap > NEAR or not len(later) or later[0] == lap or later[0] - lap > WAIT:
                    continue
                done = later[0] + 1
                if done > total or not calm.loc[lap - 1 : done].all() or stop.loc[lap + 1 : done, behind].any():
                    continue
                if end.loc[done, [behind, ahead]].isna().any():
                    continue
                kinds = tyre.loc[lap, behind], tyre.loc[lap, ahead], tyre.loc[lap + 1, behind], tyre.loc[done, ahead]
                if not all(k in DRY for k in kinds):
                    continue
                after = end.loc[done, ahead] - end.loc[done, behind]
                out.append(
                    dict(
                        race_id=race_id,
                        season=facts.season,
                        circuit=facts.circuit,
                        lap=lap,
                        total=total,
                        behind=behind,
                        ahead=ahead,
                        place=place,
                        gap=gap,
                        wait=later[0] - lap,
                        age_behind=age.loc[lap, behind],
                        age_ahead=age.loc[lap, ahead],
                        old_behind=kinds[0],
                        old_ahead=kinds[1],
                        new_behind=kinds[2],
                        new_ahead=kinds[3],
                        after=after,
                        won=after > 0,
                    )
                )
    return pd.DataFrame(out)


def facts(gap, wait) -> np.ndarray:
    """The two things that decide it. The first laps on old tyres cost the car ahead the most."""
    gap, wait = np.broadcast_arrays(np.asarray(gap, float), np.asarray(wait, float))
    return np.stack([np.ones(gap.shape), gap, np.log(wait)], -1)


def fit(gap, wait, won, pull: float = 1.0, rounds: int = 25) -> np.ndarray:
    """Logistic regression by Newton's method: three numbers, small enough to write on the page."""
    x, y, w = facts(gap, wait), np.asarray(won, float), np.zeros(3)
    pull = np.diag([0.0, pull, pull])
    for _ in range(rounds):
        p = 1 / (1 + np.exp(-x @ w))
        w = w - np.linalg.solve((x * (p * (1 - p))[:, None]).T @ x + pull, x.T @ (p - y) + pull @ w)
    return w


def chance(w, gap, wait) -> np.ndarray:
    return 1 / (1 + np.exp(-facts(gap, wait) @ w))


def reach(w, wait) -> np.ndarray:
    """The gap from which the undercut works every second time."""
    return -(w[0] + w[2] * np.log(wait)) / w[1]
