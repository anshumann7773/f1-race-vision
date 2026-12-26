// Prints facts about the map of pit stops, the race of the day and the reasons and the strategies, checked in test_strategy.py.
import { readFileSync } from "node:fs";
import { realEvents } from "../tools/pit_walls.mjs";
import { callWords } from "../web/calls.js";
import { rank, standsOut } from "../web/circuits.js";
import { driverOf, keep, raceOf, seedOf, today } from "../web/day.js";
import { oneStop, smooth, twoStopOrders, twoStops, window } from "../web/map.js";
import { bestPlans, continueFrom, drive, random } from "../web/sim.js";
import { rivalOf } from "../web/why.js";

const read = (name) => JSON.parse(readFileSync(new URL(`../web/data/${name}.json`, import.meta.url)));
const { race, laps } = read("202610"),
  races = read("index"),
  me = 4,
  late = continueFrom(race, laps, 25);
const kinds = (c) => new Set([c.plan.start, ...c.plan.stops.map((s) => s.tyre)]).size;
const one = oneStop(race, me),
  two = twoStops(race, me, [1, 2, 1]),
  rest = oneStop(late, me);
const days = Array.from({ length: 400 }, (_, k) => today(new Date(Date.UTC(2026, 11, 23 + k))));
const picked = days.map((d) => raceOf(d, races)),
  drivers = days.map((d) => race.drivers[driverOf(d, race.drivers)].grid);
// Behind a safety car on lap 19: how far back the last car is, and where the search wants to stop.
const behind = {
    ...race,
    events: [{ lap: 19, kind: "SC", laps: 5 }],
    neutral: { sc: { ...race.neutral.sc, rate: 0 }, vsc: { ...race.neutral.vsc, rate: 0 } },
  },
  record = [];
drive(
  behind,
  random(4),
  Object.fromEntries(race.drivers.map((_, i) => [i, { start: 1, stops: [{ lap: 35, tyre: 2 }] }])),
  record,
);
const last = (lap) => record[lap - 1].cars.filter((c) => c.gap < race.base).at(-1).gap;
console.log(
  JSON.stringify({
    field: [last(18), last(19), last(21)],
    stop: bestPlans(behind, me, { runs: 60, keep: 9, final: 2, finalRuns: 400 })[0].plan.stops[0].lap,
    one: one.cells.length === 6 * one.laps.length && one.cells.every((c) => kinds(c) === 2),
    two: two.cells.every((c) => c.plan.stops[0].lap < c.plan.stops[1].lap),
    rest: rest.laps[0] > 25 && rest.cells.every((c) => c.plan.start === late.drivers[me].tyre),
    orders: twoStopOrders(race, me).length,
    smooth: smooth(
      [
        { x: 0, y: 0, place: 4 },
        { x: 1, y: 0, place: 7 },
        { x: 2, y: 0 },
      ],
      true,
    ),
    window: window([9, 5.2, 5, 5.1, 6, 5], 2),
    same:
      raceOf("2026-12-23", races).id === raceOf("2026-12-23", races).id &&
      seedOf("2026-12-23") !== seedOf("2026-12-24"),
    dry: picked.every((r) => r.wet <= 0.05),
    variety: new Set(picked.map((r) => r.id)).size,
    grid: [Math.min(...drivers), Math.max(...drivers)],
    row: [
      ["2026-12-24", 3],
      ["2026-12-24", 1],
      ["2026-12-25", 2],
      ["2026-12-27", 9],
    ]
      .reduce((all, [d, p]) => [...all, keep(all.at(-1) || null, d, p, 0.5)], [])
      .map((k) => [k.place, k.row]),
    rank: [rank([1, 2, 3], 1), rank([1, 2, 3], 3), rank([1, 2, 2, 3], 2)],
    monaco: standsOut(
      read("circuits").filter((c) => c.id > 202600),
      read("circuits").find((c) => c.id === 202606),
    ),
    events: realEvents(["", "SC", "SC", "", "VSC", "SC", "RED"].map((state) => ({ state }))),
    calls: [
      [0.9, -1.24],
      [0.1, -0.1],
      [0.2, -0.6],
    ].map((gains) =>
      callWords(
        gains.map((gain, driver) => ({ gain, driver })),
        [{ last: "Ada" }, { last: "Bo" }],
      ),
    ),
    rival: [rivalOf([0.1, 0.5, 0.4], 1), rivalOf([0.1, 0.5, 0.4], 0)],
  }),
);
