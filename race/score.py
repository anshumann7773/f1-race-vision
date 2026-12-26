"""Measures how good winning chances were, once the winner is known."""

import numpy as np


def measure(chance, won, groups) -> dict:
    """log_loss: 0 is perfect, and being sure of the wrong winner costs the most."""
    chance, won, groups = np.asarray(chance), np.asarray(won, bool), np.asarray(groups)
    ids, race = np.unique(groups, return_inverse=True)
    best = np.zeros(len(ids))
    np.maximum.at(best, race, chance)
    winner = np.zeros(len(ids))
    winner[race[won]] = chance[won]
    return {
        "races": len(ids),
        "log_loss": float(-np.log(winner.clip(1e-6)).mean()),
        "favourite_won": float((winner >= best - 1e-12).mean()),
        "brier": float(((chance - won) ** 2).sum() / len(ids)),
        "calibration_error": calibration_error(chance, won),
    }


def calibration_table(chance, won, edges=(0, 0.02, 0.05, 0.1, 0.2, 0.35, 0.5, 0.7, 1.0001)):
    """Groups similar chances and compares them with how often those drivers won."""
    chance, won = np.asarray(chance), np.asarray(won, float)
    bin_of = np.digitize(chance, edges) - 1
    return [
        {
            "said": float(chance[bin_of == b].mean()),
            "happened": float(won[bin_of == b].mean()),
            "count": int((bin_of == b).sum()),
        }
        for b in range(len(edges) - 1)
        if (bin_of == b).any()
    ]


def calibration_error(chance, won) -> float:
    rows = calibration_table(chance, won)
    total = sum(r["count"] for r in rows)
    return sum(r["count"] * abs(r["said"] - r["happened"]) for r in rows) / total


def compare(chance_a, chance_b, won, groups, draws: int = 5000, seed: int = 0):
    """How much lower the log loss of a is than that of b, with a 95% range over the races."""
    won, groups = np.asarray(won, bool), np.asarray(groups)
    order = np.argsort(groups[won])
    a, b = np.asarray(chance_a)[won][order], np.asarray(chance_b)[won][order]
    gain = np.log(a.clip(1e-6)) - np.log(b.clip(1e-6))
    means = np.random.default_rng(seed).choice(gain, (draws, len(gain))).mean(1)
    low, high = np.percentile(means, [2.5, 97.5])
    return {"gain": float(gain.mean()), "low": float(low), "high": float(high)}
