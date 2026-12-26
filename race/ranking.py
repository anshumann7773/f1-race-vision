"""A model that ranks the drivers of a race (Plackett-Luce).

Every driver gets a strength. The chance to win is exp(strength), divided by the sum over all
drivers. The second place is then a new "win" among the drivers that are left, and so on.
"""

import numpy as np
from scipy.optimize import minimize


def softmax(strength, mask):
    strength = np.where(mask, strength, -np.inf)
    exp = np.exp(strength - strength.max(axis=1, keepdims=True))
    return exp / exp.sum(axis=1, keepdims=True)


def pack(groups, features, finish):
    """Turns rows into (races, drivers, features), sorted by finish and filled up with zeros."""
    ids, race = np.unique(groups, return_inverse=True)
    order = np.lexsort((finish, race))
    sizes = np.bincount(race)
    slot = np.concatenate([np.arange(n) for n in sizes])
    x = np.zeros((len(ids), sizes.max(), features.shape[1]))
    mask = np.zeros(x.shape[:2], bool)
    x[race[order], slot] = features[order]
    mask[race[order], slot] = True
    return x, mask


class RankingModel:
    """places: how many of the first places to learn from. ridge: pulls the weights towards 0."""

    def __init__(self, places: int = 2, ridge: float = 20.0):
        self.places, self.ridge = places, ridge

    def fit(self, groups, features, finish, weight=None):
        """weight: one number per race, in the order of the sorted race ids."""
        features = np.asarray(features, float)
        self.mean, self.scale = features.mean(0), features.std(0) + 1e-9
        x, mask = pack(groups, (features - self.mean) / self.scale, finish)
        weight = np.ones(len(x)) if weight is None else np.asarray(weight, float)

        def loss(w):
            strength, value, slope = x @ w, 0.0, np.zeros_like(w)
            for place in range(self.places):
                left = mask.copy()
                left[:, :place] = False
                chance = softmax(strength, left)
                value -= weight @ np.log(chance[:, place] + 1e-300)
                error = chance.copy()
                error[:, place] -= 1
                slope += np.einsum("r,rd,rdf->f", weight, error, x)
            return value + self.ridge * w @ w / 2, slope + self.ridge * w

        self.weights = minimize(loss, np.zeros(x.shape[2]), jac=True, method="L-BFGS-B").x
        return self

    def strength(self, features):
        return (np.asarray(features, float) - self.mean) / self.scale @ self.weights


def win_chance(strength, groups):
    """Chance to win for every row, among the rows of the same race."""
    _, race = np.unique(groups, return_inverse=True)
    top = np.full(race.max() + 1, -np.inf)
    np.maximum.at(top, race, strength)
    exp = np.exp(strength - top[race])
    return exp / np.bincount(race, exp)[race]


def top_chance(strength, places: int = 3, draws: int = 20000, seed: int = 0):
    """Chance of one race's drivers to finish in the first places, by simulating the race."""
    noise = np.random.default_rng(seed).gumbel(size=(draws, len(strength)))
    first = np.argsort(-(strength + noise), axis=1)[:, :places]
    return np.bincount(first.ravel(), minlength=len(strength)) / draws
