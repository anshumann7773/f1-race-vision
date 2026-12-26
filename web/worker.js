// Runs the simulations beside the page, so that dragging stays smooth.
import { bestPlans, drive, random, simulate } from "./sim.js";

onmessage = ({ data: { id, kind, race, options, driver } }) => {
  if (kind === "simulate") postMessage({ id, result: simulate(race, options) });
  if (kind === "best") postMessage({ id, result: bestPlans(race, driver, options) });
  if (kind === "map")
    postMessage({
      id,
      result: options.plans.map((plan) => {
        const { place, podium } = simulate(race, { runs: options.runs, seed: options.seed, plans: { [driver]: plan } })[
          driver
        ];
        return { place, podium };
      }),
    });
  if (kind === "show") {
    // one race of the many, to be shown on the track
    const record = [];
    const finish = drive(race, random(options.seed), options.plans, record);
    postMessage({ id, result: { record, finish: finish.map((c) => c.i) } });
  }
};
