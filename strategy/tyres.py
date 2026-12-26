"""Learns how lap times change: tyres wear out, fuel burns off, other cars are in the way.

All times are in percent of the race's normal lap, so that short and long tracks can share what is
learned. The model is a ridge regression with layers: what holds everywhere, plus what is special
about a season, a track and a single race. Each layer is pulled towards zero, so a new track starts
from the general behaviour, and laps driven during the race teach the model about that race.
"""

import numpy as np
import pandas as pd

from .laps import DRY

LAYERS = {"all": 1.0, "season": 30.0, "circuit": 60.0, "race_id": 60.0}  # name -> pull towards zero
SHAPES = ("new", "age", "age2")  # level of a new tyre, wear per lap, growth of the wear
CLOSE = 1.5  # seconds behind another car


def clean(laps: pd.DataFrame) -> pd.DataFrame:
    """Normal racing laps on dry tyres, with the columns y (percent) and close."""
    t = laps.sort_values(["race_id", "lap", "begin"])
    ahead = t.groupby(["race_id", "lap"]).begin.diff()
    t = t.assign(close=(ahead < CLOSE).astype(float), ahead=ahead)
    t["total"] = t.groupby("race_id").lap.transform("max")
    wet = t.groupby("race_id").wet.transform("mean")
    good = (
        t.compound.isin(DRY)
        & ~t.wet
        & (wet < 0.3)
        & (t.neutral == "")
        & ~t.pits
        & ~t.out
        & (t.lap > 1)
        & t.time.notna()
        & t.age.notna()
    )
    # The lap after a safety car or an accident is no normal lap either.
    before = t.sort_values(["race_id", "driver", "lap"]).groupby(["race_id", "driver"]).neutral.shift(1).fillna("")
    t = t[good & (before.reindex(t.index) == "")]
    middle = t.groupby(["race_id", "driver"]).time.transform("median")
    t = t[(t.time < middle * 1.04) & (t.time > middle * 0.96)].copy()
    t["y"] = 100 * (t.time / t.groupby("race_id").time.transform("median") - 1)
    return t


class TyreModel:
    def fit(self, t: pd.DataFrame):
        self.values = {k: sorted(t[k].unique()) if k != "all" else [0] for k in LAYERS}
        x, pull = self._design(t)
        group = pd.factorize(t.race_id.astype(str) + t.driver)[0]
        # Every driver's own pace in this race is taken out first.
        count = np.bincount(group)

        def centre(a):
            total = np.zeros((len(count), a.shape[1]))
            np.add.at(total, group, a)
            return a - (total / count[:, None])[group]

        x, y = centre(x), centre(t[["y"]].values)[:, 0]
        weight = np.ones(len(y))
        for _ in range(4):  # laps with mistakes or traffic count less (Huber)
            xw = x * weight[:, None]
            self.w = np.linalg.solve(x.T @ xw + np.diag(pull), xw.T @ y)
            error = np.abs(y - x @ self.w)
            weight = np.minimum(1, 0.4 / np.maximum(error, 1e-9))
        self.noise = float(1.4826 * np.median(error))
        return self

    def _design(self, t):
        age = t.age.values / 10
        shapes = np.stack([np.ones(len(t)), age, age**2], 1)
        columns, pull = [], []
        for layer, strength in LAYERS.items():
            values = [0] * len(t) if layer == "all" else t[layer]
            place = {v: i for i, v in enumerate(self.values[layer])}
            row = np.array([place.get(v, -1) for v in values])
            for c in DRY:
                block = np.zeros((len(t), len(place), 3))
                here = np.flatnonzero((t.compound.values == c) & (row >= 0))
                block[here, row[here]] = shapes[here]
                columns.append(block.reshape(len(t), -1))
                pull += [strength * f for _ in place for f in (1, 1, 4)]
        fuel = (t.lap / t.total).values
        columns.append(np.stack([fuel, t.close.values], 1))
        return np.concatenate(columns, 1), np.array(pull + [1.0, 1.0])

    def predict(self, t):
        """Percent, apart from the driver's own pace."""
        return self._design(t)[0] @ self.w

    def curves(self, race_id=None, circuit=None, season=None) -> dict:
        """{compound: [new, age, age2]} plus the fuel and traffic effects, for the simulator."""
        wanted, out, i = (
            {"all": 0, "season": season, "circuit": circuit, "race_id": race_id},
            {c: np.zeros(3) for c in DRY},
            0,
        )
        for layer in LAYERS:
            for c in DRY:
                for v in self.values[layer]:
                    if v == wanted[layer]:
                        out[c] = out[c] + self.w[i : i + 3]
                    i += 3
        return {**{c: v.tolist() for c, v in out.items()}, "fuel": float(self.w[i]), "traffic": float(self.w[i + 1])}
