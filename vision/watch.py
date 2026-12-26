"""Watches a video or a camera on your computer and times the cars at a line.

    python -m vision.watch race.mp4 --line 640,100,640,700 --race 202623
    python -m vision.watch 0                                 the first camera of the computer

Prints every passing with the driver and the gap, and at the end the running order. --save out.mp4 also writes the video with the names on the cars. The web page does
the same without installing anything; this program is for long videos.
"""

import argparse
import base64
import json
from pathlib import Path

import cv2
import numpy as np
from PIL import Image

from vision.detect import Detector, Features, crop
from vision.line import Passing, Standings, TimingLine
from vision.track import Tracker

WEB = Path(__file__).parent.parent / "web"


class Heads:
    """The trained layers from vision/learn.py."""

    def __init__(self, path=WEB / "models" / "camera.json"):
        heads = json.loads(path.read_text())["heads"]
        self.team, self.drivers = self._open(heads["team"]), {t: self._open(h) for t, h in heads["drivers"].items()}

    @staticmethod
    def _open(head):
        w = np.frombuffer(base64.b64decode(head["w"]), "<f4").reshape(len(head["names"]), -1)
        return head["names"], w, np.array(head["b"])

    @staticmethod
    def apply(head, x) -> np.ndarray:
        s = head[1] @ x + head[2]
        e = np.exp(s - s.max())
        return e / e.sum()


class Watcher:
    """Give it frame after frame. drivers: {name: team} in starting order."""

    def __init__(self, line, drivers: dict):
        self.detector, self.features, self.heads = Detector(), Features(), Heads()
        self.tracker, self.line, self.standings = Tracker(sure=0.45), TimingLine(*line), Standings(drivers)
        self.looks, self.cues = {}, {}

    def see(self, frame: Image.Image, time: float):
        """Returns ([(track, team, chance)], [(driver or None, team, time)] of the new passings)."""
        tracks = [t for t, _ in self.tracker.update(*self.detector(frame))]
        # The cars that were looked at least often come first. After 25 looks a name is settled.
        for t in sorted(tracks, key=lambda t: self.looks.get(t.id, 0))[:3]:
            if self.looks.get(t.id, 0) < 25:
                x = self.features([crop(frame, t.box)])[0]
                t.vote(Heads.apply(self.heads.team, x))
                self.looks[t.id] = self.looks.get(t.id, 0) + 1
                for team, head in self.heads.drivers.items():
                    self.cues.setdefault(t.id, {}).setdefault(team, []).append(np.log(Heads.apply(head, x).clip(1e-3)))
        named = [(t, self.heads.team[0][t.team[0]], t.team[1]) for t in tracks if t.team]
        team_of = {t.id: (team, sure) for t, team, sure in named if team != "other"}
        passed = []
        for t, when in self.line.update([t for t in tracks if t.id in team_of], time):
            team, sure = team_of[t.id]
            passed.append((self.standings.add(Passing(t.id, team, sure, when), self._cue(t.id, team)), team, when))
        return [n for n in named if n[1] != "other"], passed

    def _cue(self, track: int, team: str) -> dict:
        logs = self.cues.get(track, {}).get(team)
        if not logs:
            return {}
        total = 0.2 * np.sum(logs, axis=0)  # neighbouring frames are much alike, as in Track.vote
        e = np.exp(total - total.max())
        return dict(zip(self.heads.drivers[team][0], e / e.sum()))


def draw(frame, named, line):
    cv2.line(frame, *[tuple(map(int, p)) for p in line], (0, 194, 242), 3)
    for t, team, sure in named:
        x1, y1, x2, y2 = map(int, t.box)
        cv2.rectangle(frame, (x1, y1), (x2, y2), (242, 244, 245), 2)
        cv2.putText(
            frame,
            f"{team} {sure:.0%}",
            (x1, max(18, y1 - 8)),
            cv2.FONT_HERSHEY_SIMPLEX,
            0.6,
            (242, 244, 245),
            2,
            cv2.LINE_AA,
        )
    return frame


def main():
    options = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    options.add_argument("source")
    options.add_argument("--line", help="x1,y1,x2,y2 in pixels; without it, an upright line in the middle")
    options.add_argument("--race", type=int, help="season and round, such as 202623; without it, the newest race")
    options.add_argument("--save")
    args = options.parse_args()

    race_id = args.race or json.loads((WEB / "data" / "index.json").read_text())[-1]["id"]
    race = json.loads((WEB / "data" / f"{race_id}.json").read_text())["race"]
    video = cv2.VideoCapture(int(args.source) if args.source.isdigit() else args.source)
    if not video.isOpened():
        raise SystemExit(f"{args.source} could not be opened.")
    wide, high = int(video.get(cv2.CAP_PROP_FRAME_WIDTH)), int(video.get(cv2.CAP_PROP_FRAME_HEIGHT))
    rate = video.get(cv2.CAP_PROP_FPS) or 25
    if args.line:
        a, b, c, d = map(float, args.line.split(","))
        line = ((a, b), (c, d))
    else:
        line = ((wide / 2, 0.05 * high), (wide / 2, 0.95 * high))
    watcher = Watcher(line, {d["name"]: d["team"] for d in race["drivers"]})
    out = cv2.VideoWriter(args.save, cv2.VideoWriter_fourcc(*"mp4v"), rate, (wide, high)) if args.save else None

    number, last = 0, None
    while True:
        fine, frame = video.read()
        if not fine:
            break
        time = (
            video.get(cv2.CAP_PROP_POS_MSEC) / 1000
            if not args.source.isdigit()
            else cv2.getTickCount() / cv2.getTickFrequency()
        )
        named, passed = watcher.see(Image.fromarray(cv2.cvtColor(frame, cv2.COLOR_BGR2RGB)), time)
        for driver, team, when in passed:
            print(
                f"{when:8.2f} s  {driver or '?':18} {team:14} {f'+{when - last:.2f} s' if last is not None else ''}",
                flush=True,
            )
            last = when
        if out:
            out.write(draw(frame, named, line))
        number += 1
    if out:
        out.release()
    print(f"{number} frames")
    for place, (name, laps, gap) in enumerate((r for r in watcher.standings.order() if r[1]), 1):
        print(f"{place:3} {name:18} {laps} times {'' if gap is None else f'+{gap:.2f} s'}")


if __name__ == "__main__":
    main()
