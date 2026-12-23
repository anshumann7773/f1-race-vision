"""Follows cars from frame to frame, so that one car stays one car.

The idea is ByteTrack's: match the sure detections first, then use the unsure ones only to keep
cars that are already known, for example while they are partly hidden. A Kalman filter predicts
where each car will be in the next frame.
"""
from dataclasses import dataclass, field

import numpy as np
from scipy.optimize import linear_sum_assignment


def overlap(a, b):
    """Shared area divided by total area, for every pair of boxes (x1, y1, x2, y2)."""
    a, b = np.asarray(a, float).reshape(-1, 4), np.asarray(b, float).reshape(-1, 4)
    low = np.maximum(a[:, None, :2], b[None, :, :2])
    high = np.minimum(a[:, None, 2:], b[None, :, 2:])
    shared = np.clip(high - low, 0, None).prod(2)
    area = lambda box: (box[:, 2] - box[:, 0]) * (box[:, 3] - box[:, 1])
    return shared / (area(a)[:, None] + area(b)[None] - shared + 1e-9)


class Motion:
    """Kalman filter for the box centre and size, and for how fast they change."""

    def __init__(self, box):
        self.state = np.r_[self._centre(box), np.zeros(4)]
        size = max(self.state[2:4])
        self.spread = np.diag(np.r_[np.full(4, 0.1), np.full(4, 0.5)] * size) ** 2

    @staticmethod
    def _centre(box):
        x1, y1, x2, y2 = box
        return np.array([(x1 + x2) / 2, (y1 + y2) / 2, x2 - x1, y2 - y1], float)

    @property
    def box(self):
        x, y, w, h = self.state[:4]
        w, h = max(w, 1), max(h, 1)
        return np.array([x - w / 2, y - h / 2, x + w / 2, y + h / 2])

    def predict(self):
        move = np.eye(8) + np.eye(8, k=4)
        size = max(*self.state[2:4], 1)
        noise = np.diag(np.r_[np.full(4, 0.03), np.full(4, 0.03)] * size) ** 2
        self.state = move @ self.state
        self.spread = move @ self.spread @ move.T + noise

    def correct(self, box):
        size = max(*self.state[2:4], 1)
        see = np.eye(4, 8)
        gain = self.spread @ see.T @ np.linalg.inv(self.spread[:4, :4] + np.eye(4) * (0.05 * size) ** 2)
        self.state = self.state + gain @ (self._centre(box) - self.state[:4])
        self.spread = (np.eye(8) - gain @ see) @ self.spread


@dataclass
class Track:
    id: int
    motion: Motion
    score: float
    seen: int = 1            # frames in which the car was found
    missed: int = 0          # frames since it was last found
    votes: np.ndarray = field(default=None)  # log chances of each team, added up over the frames

    @property
    def box(self):
        return self.motion.box

    def vote(self, chances):
        """Neighbouring frames look alike, so each one counts as a fraction of new evidence."""
        logs = 0.2 * np.log(np.clip(chances, 1e-3, 1))
        self.votes = logs if self.votes is None else self.votes + logs

    @property
    def team(self):
        """(team index, chance), or None before the first vote."""
        if self.votes is None:
            return None
        chance = np.exp(self.votes - self.votes.max())
        return int(chance.argmax()), float(chance.max() / chance.sum())


class Tracker:
    def __init__(self, sure=0.5, unsure=0.15, min_overlap=0.2, forget_after=30, confirm_after=3):
        self.sure, self.unsure, self.min_overlap = sure, unsure, min_overlap
        self.forget_after, self.confirm_after = forget_after, confirm_after
        self.tracks, self._next = [], 1

    def update(self, boxes, scores):
        """Takes the detections of the next frame. Returns the cars seen in it as
        (track, index of its detection)."""
        boxes, scores = np.asarray(boxes, float).reshape(-1, 4), np.asarray(scores, float)
        for track in self.tracks:
            track.motion.predict()
            track.missed += 1

        found, free = [], list(self.tracks)
        sure = np.flatnonzero(scores >= self.sure)
        unsure = np.flatnonzero((scores >= self.unsure) & (scores < self.sure))
        for wanted in (sure, unsure):
            pairs = self._match(free, boxes[wanted])
            for t, d in pairs:
                track, index = free[t], int(wanted[d])
                track.motion.correct(boxes[index])
                track.score, track.missed, track.seen = scores[index], 0, track.seen + 1
                found.append((track, index))
            free = [t for i, t in enumerate(free) if i not in {p[0] for p in pairs}]

        used = {index for _, index in found}
        for index in sure:
            if index not in used:
                track = Track(self._next, Motion(boxes[index]), scores[index])
                self._next += 1
                self.tracks.append(track)
                found.append((track, int(index)))
        # A car seen only once or twice was probably a mistake, so it is forgotten at once.
        self.tracks = [t for t in self.tracks
                       if t.missed <= (self.forget_after if t.seen >= self.confirm_after else 0)]
        return [(t, i) for t, i in found if t.seen >= self.confirm_after]

    def _match(self, tracks, boxes):
        if not tracks or not len(boxes):
            return []
        shared = overlap([t.box for t in tracks], boxes)
        rows, columns = linear_sum_assignment(-shared)
        return [(r, c) for r, c in zip(rows, columns) if shared[r, c] >= self.min_overlap]
