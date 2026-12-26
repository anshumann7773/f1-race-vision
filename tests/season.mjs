// Prints facts about "Rewrite the season", checked in test_strategy.py.
import { readFileSync } from "node:fs";
import { orderOf, standings, turningPoints } from "../web/season_sums.js";

const all = JSON.parse(readFileSync(new URL("../web/data/season.json", import.meta.url)));
const race = { in: [3, 1, 2], out: [0] },
  tiny = {
    points: [0, 0, 0],
    races: [
      { race: 1, in: [0, 1, 2], out: [], sprint: { 1: 8 } },
      { race: 2, in: [1, 0, 2], out: [], sprint: {} },
      { race: 3, in: [0, 2], out: [1], sprint: {} },
    ],
  };
const short = (table) => table.map((d) => [d.i, d.points]);
console.log(
  JSON.stringify({
    official: Object.values(all).map((s) => standings(s).every((d) => d.points === s.points[d.i])),
    moved: [orderOf(race, { 2: 1 }), orderOf(race, { 0: 2 }), orderOf(race, { 3: 0 })],
    now: short(standings(tiny)),
    old: short(standings(tiny, { rules: "2003" })),
    off: short(standings(tiny, { off: [3] })),
    turns: turningPoints(tiny).map((t) => [t.driver, t.race, t.was, t.place]),
  }),
);
