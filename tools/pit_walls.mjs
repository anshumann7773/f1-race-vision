// Replays one race for every driver with the safety cars that really came: with the driver's own
// strategy, with the strategies the others used, and with the best one the simulator finds.
//     node tools/pit_walls.mjs web/data/202610.json       prints one JSON line per driver
import { readFileSync } from "node:fs";
import { bestPlans, simulate } from "../web/sim.js";

export function realEvents(laps) {
  const events = [];
  laps.forEach(({ state }, k) => {
    if (state !== "SC" && state !== "VSC") return;
    if (k && laps[k - 1].state === state) events.at(-1).laps++;
    else events.push({ lap: k + 1, kind: state, laps: 1 });
  });
  return events;
}

for (const file of process.argv.slice(2)) {
  const { race, laps, plans } = JSON.parse(readFileSync(file)),
    quiet = { ...race.neutral };
  for (const kind of ["sc", "vsc"]) quiet[kind] = { ...quiet[kind], rate: 0 };
  const known = { ...race, neutral: quiet, events: realEvents(laps) };
  const took = race.drivers.map((d, i) => i).filter((i) => !race.drivers[i].retired && plans[i]?.stops.length);
  const place = (i, plan, runs, seed) => simulate(known, { runs, seed, plans: { [i]: plan } })[i].place;
  for (const i of took) {
    const others = took.filter((j) => j !== i).map((j) => place(i, plans[j], 200, 100 + j));
    const best = bestPlans(known, i, { runs: 250, keep: 12 })[0].plan;
    console.log(
      JSON.stringify({
        driver: race.drivers[i].code,
        team: race.drivers[i].teamName,
        best,
        real: place(i, plans[i], 2000, 21),
        others: others.reduce((a, b) => a + b, 0) / others.length,
      }),
    );
  }
}
