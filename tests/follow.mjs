// Reads frames and passings from Python, runs the browser's code on them and prints what it says.
import { readFileSync } from "node:fs";
import { separate, Standings, TimingLine, Tracker } from "../web/follow.js";

const { frames, line, drivers, passings, boxes } = JSON.parse(readFileSync(0, "utf8"));
const tracker = new Tracker(),
  timing = new TimingLine(...line),
  standings = new Standings(drivers);
const seen = [],
  crossed = [];
frames.forEach(({ boxes, scores }, i) => {
  const cars = tracker.update(boxes, scores);
  seen.push(cars.map(([t, d]) => [t.id, d, ...t.box]).sort((a, b) => a[0] - b[0]));
  crossed.push(
    ...timing
      .update(
        cars.map(([t]) => t),
        i / 25,
      )
      .map(([t, time]) => [t.id, time]),
  );
});
const names = passings.map(([team, time, cue]) => standings.add(team, time, cue));
const kept = separate(boxes.map((box, i) => ({ box, i }))).map((c) => c.i);
console.log(
  JSON.stringify({ kept, seen, crossed, names, order: standings.order().map((r) => [r.name, r.laps, r.gap]) }),
);
