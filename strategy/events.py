"""Learns what happens around the lap times: when teams stop, what they fit, who gets past whom,
how much a stop costs, and how often there is a safety car or a retirement."""

import numpy as np
import pandas as pd
import torch
from torch import nn

from .laps import DRY
from .tyres import CLOSE

PIT_FACTS = [
    "age",
    "age_share",
    "left_share",
    "laps_left",
    "one_kind",
    "stops",
    "soft",
    "hard",
    "sc",
    "vsc",
    "wear_here",
    "sc_x_age",
    "close_x_age",
]


def pit_facts(age, lap, total, one_kind, stops, compound, neutral, wear, close):
    """What the pit wall looks at. `wear`: percent lost per ten laps on this tyre at this track."""
    left = total - lap
    sc = (neutral == "SC") | (neutral == "RED")
    return np.stack(
        [
            age / 20,
            age / total * 2,
            left / total,
            np.minimum(left, 15) / 15,
            one_kind,
            stops / 2,
            compound == "SOFT",
            compound == "HARD",
            sc,
            neutral == "VSC",
            wear,
            sc * age / 20,
            close * age / 20,
        ],
        1,
    ).astype(np.float32)


class PitNet(nn.Module):
    """A small network for the chance of a stop at the end of this lap. It is small enough to run
    for every car and lap of thousands of simulated races in a browser."""

    def __init__(self, inputs=len(PIT_FACTS), hidden=12):
        super().__init__()
        self.a, self.c = nn.Linear(inputs, hidden), nn.Linear(hidden, 1)

    def forward(self, x):
        return self.c(torch.tanh(self.a(x)))[:, 0]

    def export(self):
        return [
            {"w": l.weight.detach().numpy().round(5).tolist(), "b": l.bias.detach().numpy().round(5).tolist()}
            for l in (self.a, self.c)
        ]


def pit_table(laps: pd.DataFrame, tyres) -> pd.DataFrame:
    """Every lap on dry tyres on which a team could have stopped."""
    t = laps.sort_values(["race_id", "driver", "lap"]).copy()
    t["total"] = t.groupby("race_id").lap.transform("max")
    wet = t.groupby("race_id").wet.transform("mean")
    by = t.groupby(["race_id", "driver"])
    first = by.compound.transform("first")
    t["one_kind"] = (t.compound != first).groupby([t.race_id, t.driver]).cummax() == False  # noqa: E712
    t["stops"] = by.pits.cumsum() - t.pits
    order = t.sort_values(["race_id", "lap", "begin"])
    t["close"] = (order.groupby(["race_id", "lap"]).begin.diff() < CLOSE).reindex(t.index).astype(float)
    wear = {
        r: {c: v[1] for c, v in tyres.curves(circuit=g.circuit.iloc[0], season=g.season.iloc[0]).items() if c in DRY}
        for r, g in t.groupby("race_id")
    }
    t["wear"] = [wear[r].get(c, 0.6) for r, c in zip(t.race_id, t.compound)]
    t["next"] = by.compound.shift(-1)
    t = t[t.compound.isin(DRY) & (wet < 0.1) & t.age.notna() & (t.lap < t.total) & (t.neutral != "RED")]
    return t.reset_index(drop=True)


def _x(t):
    return pit_facts(
        t.age.values,
        t.lap.values,
        t.total.values,
        t.one_kind.values,
        t.stops.values,
        t.compound.values,
        t.neutral.values,
        t.wear.values,
        t.close.values,
    )


def fit_pits(table: pd.DataFrame, steps: int = 600, seed: int = 0) -> PitNet:
    torch.manual_seed(seed)
    net, x = PitNet(), torch.from_numpy(_x(table))
    y = torch.from_numpy(table.pits.values.astype(np.float32))
    with torch.no_grad():
        net.c.bias.fill_(float(np.log(y.mean() / (1 - y.mean()))))
    best = torch.optim.AdamW(net.parameters(), lr=0.01, weight_decay=0.02)
    plan = torch.optim.lr_scheduler.CosineAnnealingLR(best, steps)
    for _ in range(steps):
        pick = torch.randint(len(x), (4096,))
        loss = nn.functional.binary_cross_entropy_with_logits(net(x[pick]), y[pick])
        best.zero_grad(), loss.backward(), best.step(), plan.step()
    return net


def pit_chance(net, table):
    with torch.no_grad():
        return torch.sigmoid(net(torch.from_numpy(_x(table)))).numpy()


def next_tyre(table: pd.DataFrame, parts: int = 5) -> list:
    """How often each compound was fitted: [part of the race left][had one kind only][old] -> 3 shares."""
    t = table[table.pits & table.next.isin(DRY)]
    share = np.full((parts, 2, 3, 3), 0.5)
    left = np.minimum((t.total - t.lap) * parts // t.total, parts - 1)
    np.add.at(
        share,
        (
            left.astype(int).values,
            t.one_kind.astype(int).values,
            t.compound.map(DRY.index).values,
            t.next.map(DRY.index).values,
        ),
        1,
    )
    for c in range(3):  # after one kind only, the rules ask for another
        share[:, 1, c, c] *= 0.3
    return (share / share.sum(3, keepdims=True)).round(4).tolist()


def first_tyre(laps: pd.DataFrame, circuit: str) -> list:
    """[front half of the grid, back half] -> 3 shares. Two virtual races stand for the average."""
    t = laps[(laps.lap == 1) & laps.compound.isin(DRY)]
    out = []
    for back in (False, True):
        rows = t[(t.grid > 10) == back]
        general = rows.compound.value_counts(normalize=True).reindex(DRY, fill_value=0) + 0.02
        here = rows[rows.circuit == circuit].compound.value_counts().reindex(DRY, fill_value=0)
        share = here + 20 * general / general.sum()
        out.append((share / share.sum()).round(4).tolist())
    return out


def pit_loss(laps: pd.DataFrame, circuit: str) -> dict:
    """Seconds a stop costs: the lap into and the lap out of the pits against normal ones."""
    t = laps.sort_values(["race_id", "driver", "lap"])
    normal = t[(t.neutral == "") & ~t.pits & ~t.out].groupby(["race_id", "driver"]).time.median()
    t = t.join(normal.rename("normal"), on=["race_id", "driver"])
    t["after"], t["later"] = (
        t.groupby(["race_id", "driver"]).time.shift(-1),
        t.groupby(["race_id", "driver"]).neutral.shift(-1),
    )
    stop = t[t.pits & (t.neutral == "") & (t.later == "") & ~t.wet & (t.lap > 1)]
    cost = stop.time + stop.after - 2 * stop.normal
    cost = cost[(cost > 10) & (cost < 45)]
    every = cost.groupby(stop.circuit).median()
    here = cost[stop.circuit == circuit]
    middle = float((here.sum() + 10 * every.median()) / (len(here) + 10)) if len(here) < 10 else float(here.median())
    spread = float((cost - cost.groupby(stop.circuit).transform("median")).abs().median() * 1.48)
    return {"green": round(middle, 2), "spread": round(min(spread, 3), 2), "sc": 0.55, "vsc": 0.65}


def passing_table(laps: pd.DataFrame, tyres, pace: pd.Series) -> pd.DataFrame:
    """Every lap that one car started right behind another, and whether it got past."""
    t = laps[(laps.neutral == "") & ~laps.wet & laps.compound.isin(DRY) & laps.age.notna()].copy()
    t["total"] = laps.groupby("race_id").lap.max().reindex(t.race_id).values
    t["close"] = 0.0
    t["speed"] = tyres.predict(t) + pace.reindex(pd.MultiIndex.from_frame(t[["race_id", "driver"]])).values
    t = t.sort_values(["race_id", "lap", "begin"])
    by = t.groupby(["race_id", "lap"])
    pair = pd.DataFrame(
        {
            "race_id": t.race_id,
            "circuit": t.circuit,
            "season": t.season,
            "lap": t.lap,
            "gap": by.begin.diff(),
            "faster": -by.speed.diff(),
            "past": t.end < by.end.shift(1),
            "stops": t.pits | by.pits.shift(1, fill_value=False),
        }
    )
    return pair[(pair.gap < CLOSE) & ~pair.stops & (pair.lap > 1) & pair.faster.notna()]


def fit_passing(pairs: pd.DataFrame, ridge: float = 4.0) -> dict:
    """Logistic regression: how much faster, how close, and how hard passing is at this track."""
    circuits, seasons = sorted(pairs.circuit.unique()), sorted(pairs.season.unique())
    x = np.concatenate(
        [
            np.stack([np.ones(len(pairs)), pairs.faster.clip(-3, 3), pairs.gap], 1),
            pairs.circuit.to_numpy(object)[:, None] == np.array(circuits, object),
            pairs.season.to_numpy()[:, None] == np.array(seasons),
        ],
        1,
    ).astype(float)
    y, w = pairs.past.values.astype(float), np.zeros(x.shape[1])
    pull = np.r_[1e-3, 1e-3, 1e-3, np.full(len(circuits) + len(seasons), ridge)]
    for _ in range(20):
        p = 1 / (1 + np.exp(-x @ w))
        w -= np.linalg.solve((x * (p * (1 - p))[:, None]).T @ x + np.diag(pull), x.T @ (p - y) + pull * w)
    k = len(circuits)
    return {
        "base": w[0],
        "faster": w[1],
        "gap": w[2],
        "circuit": dict(zip(circuits, w[3 : 3 + k])),
        "season": {int(s): v for s, v in zip(seasons, w[3 + k :])},
    }


def safety_cars(laps: pd.DataFrame, circuit: str) -> dict:
    """Chance per lap that a safety car or virtual safety car begins, and how long they last."""
    lead = (
        laps.sort_values("begin")
        .groupby(["race_id", "lap"])
        .agg(neutral=("neutral", "first"), circuit=("circuit", "first"))
        .reset_index()
    )
    before = lead.groupby("race_id").neutral.shift(1).fillna("")
    out = {}
    for kind in ("SC", "VSC"):
        is_kind = lead.neutral.isin(["SC", "RED"] if kind == "SC" else ["VSC"])
        begins = is_kind & ~before.isin(["SC", "RED"] if kind == "SC" else ["VSC"])
        rate = begins.mean()
        here = lead.circuit == circuit
        out[kind.lower()] = {
            "rate": round(float((begins[here].sum() + rate * 150) / (here.sum() + 150)), 5),
            "laps": round(float(is_kind.sum() / max(begins.sum(), 1)), 2),
        }
    return out
