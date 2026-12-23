"""Turns a fixed camera into a timing line: who passes, when, in which lap, with which gaps.

A line is drawn across the track in the picture. When the lower middle of a car crosses it, that
car's time is taken. A camera sees the team, but each team has two almost identical cars, so
`Standings` works out which driver it was.
"""
from collections import deque
from dataclasses import dataclass
from math import exp, log
from statistics import median


@dataclass
class Passing:
    track: int
    team: str
    sure: float   # chance that the team is right
    time: float   # seconds since the start of the video


class TimingLine:
    """start and end: two points of the line, in pixels."""

    def __init__(self, start, end):
        self.start, self.end = start, end
        self._last, self._done = {}, set()

    def _side(self, point):
        (x1, y1), (x2, y2), (x, y) = self.start, self.end, point
        return (x2 - x1) * (y - y1) - (y2 - y1) * (x - x1)

    def _within(self, point):
        (x1, y1), (x2, y2), (x, y) = self.start, self.end, point
        along = ((x - x1) * (x2 - x1) + (y - y1) * (y2 - y1)) / ((x2 - x1) ** 2 + (y2 - y1) ** 2)
        return -0.05 <= along <= 1.05

    def update(self, tracks, time):
        """Returns [(track, time)] for the cars that crossed since the last frame. The time lies
        between the two frames, depending on how far each was from the line."""
        crossed = []
        for track in tracks:
            x1, _, x2, y2 = track.box
            point = ((x1 + x2) / 2, y2)
            side = self._side(point)
            before = self._last.get(track.id)
            self._last[track.id] = (side, time)
            if before is None or track.id in self._done or before[0] * side > 0 or before[0] == 0:
                continue
            if self._within(point):
                part = before[0] / (before[0] - side)
                crossed.append((track, before[1] + part * (time - before[1])))
                self._done.add(track.id)
        return crossed


@dataclass
class Story:
    """One possible explanation of all passings of a team: which car made which."""
    times: dict       # name -> time after each lap (None where the camera missed the car)
    likely: float     # log chance
    last: str = None  # who made the newest passing


class Standings:
    """Laps, order and gaps of all drivers. drivers: {name: team}, listed in starting order.

    Choosing the driver once and for all at each passing goes wrong quickly: after one mix-up, both
    cars stay swapped. So the most likely stories are kept side by side, and later passings decide
    between them. A lap that fits the pace of the field makes a story likelier, and so does what
    the camera saw of the driver (`cue`)."""

    def __init__(self, drivers: dict, shortest_lap: float = 50, stories: int = 24):
        self.drivers, self.shortest_lap, self.stories = dict(drivers), shortest_lap, stories
        teams = {}
        for name, team in self.drivers.items():
            teams.setdefault(team, []).append(name)
        self.teams = {team: [Story({n: [] for n in names}, 0.0)] for team, names in teams.items()}
        self.recent = deque(maxlen=15)  # the newest lap times of all cars
        self.unknown = []

    def add(self, passing: Passing, cue: dict = None):
        """cue: chance of each driver of the team as seen by the camera, for example from the car
        number. Returns the likeliest driver, or None if no car of the team can be back yet."""
        cue, pace = cue or {}, median(self.recent) if self.recent else None
        new = []
        for story in self.teams.get(passing.team, []):
            for place, (name, times) in enumerate(story.times.items()):
                for missed, chance in self._laps(times, passing.time, pace):
                    if not times:  # at the start the better grid place usually stays ahead
                        others = any(story.times[n] for n in story.times if n != name)
                        chance *= 1 if others else (0.75 if place == 0 else 0.25)
                    seen = max(cue.get(name, 0.5), 1e-3)
                    grown = {**story.times, name: times + [None] * missed + [passing.time]}
                    new.append(Story(grown, story.likely + log(chance) + log(seen), name))
        if not new:
            self.unknown.append(passing)
            return None
        new.sort(key=lambda s: -s.likely)
        self.teams[passing.team] = new[:self.stories]
        best = new[0]
        done = [t for t in best.times[best.last] if t is not None]
        if len(done) > 1 and best.times[best.last][-2] is not None:
            self.recent.append(done[-1] - done[-2])
        return best.last

    def _laps(self, times, now, pace):
        """[(laps the camera missed, chance)] for a car that was last seen at times[-1]."""
        if not times:
            return [(0, 1.0)]
        took = now - times[-1]
        if took < self.shortest_lap:
            return []
        if pace is None:
            return [(0, 0.1)]
        out = []
        for missed, share in ((0, 0.97), (1, 0.025), (2, 0.005)):
            late = took - pace * (missed + 1)
            normal = exp(-abs(late) / 1.5) / 3
            pits = 1 / 40 if 10 < late < 50 else 0
            out.append((missed, share * (0.93 * normal + 0.05 * pits + 0.02 / 200)))
        return out

    @property
    def times(self):
        """The best story of each team: {name: [time after each lap]}."""
        return {name: t for stories in self.teams.values() for name, t in stories[0].times.items()}

    @property
    def lap(self):
        return max(len(t) for t in self.times.values())

    def order(self):
        """[(name, laps done, gap to the leader in seconds)]. The gap is measured at the last lap
        both have finished, as in official timing."""
        times = self.times
        names = sorted(self.drivers, key=lambda n: (-len(times[n]), times[n][-1] if times[n] else 0))
        leader, rows = times[names[0]], []
        for name in names:
            laps = len(times[name])
            known = laps and leader[laps - 1] is not None
            rows.append((name, laps, times[name][-1] - leader[laps - 1] if known else None))
        return rows
