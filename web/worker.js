// Runs the simulations beside the page, so that dragging stays smooth.
import { bestPlans, drive, random, simulate } from "./sim.js";

onmessage = ({ data: { id, kind, race, options, driver } }) => {
  if (kind === "simulate") postMessage({ id, result: simulate(race, options) });
  if (kind === "best") postMessage({ id, result: bestPlans(race, driver, options) });
  if (kind === "show") {                          // one race of the many, to be shown on the track
    const record = [];
    const finish = drive(race, random(options.seed), options.plans, record);
    postMessage({ id, result: { record, finish: finish.map((c) => c.i) } });
  }
};
