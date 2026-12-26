// Prints facts about the "what if" parts of the simulator and the live race, checked in test_strategy.py.
import { readFileSync } from "node:fs";
import { drive, random, simulate, startFrom } from "../web/sim.js";
import { Game } from "../web/game.js";

const { race, plans } = JSON.parse(readFileSync(new URL("../web/data/202610.json", import.meta.url)));
const me = 4,
  plan = { [me]: plans[me] };
const moved = startFrom(race, me, 1).drivers.map((d) => d.grid),
  record = [];
drive({ ...race, events: [{ lap: 20, kind: "SC" }] }, random(5), plan, record);
const run = (r) => simulate(r, { runs: 1500, plans: plan, follow: me })[me],
  usual = run(race);

const game = new Game(race, me, 1, 77),
  before = JSON.stringify(game.record.slice(0, 17));
const lap = game.stop(17.3, 2);
console.log(
  JSON.stringify({
    grids: moved,
    state: record[19].state,
    usual: usual.place,
    first: run(startFrom(race, me, 1)).place,
    last: run(startFrom(race, me, 22)).place,
    trace: usual.trace.length,
    bounds: usual.trace.slice(1).every((p) => p.low <= p.mean + 1 && p.high >= p.mean - 1),
    lap,
    past: JSON.stringify(game.record.slice(0, 17)) === before,
    tyre: game.facts(19)?.me?.tyre,
    again: game.stop(19.1, 1),
  }),
);
