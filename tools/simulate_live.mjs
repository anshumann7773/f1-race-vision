// Reads {race, laps} as JSON lines and simulates each race from every few laps to the end.
import { createInterface } from "node:readline";
import { continueFrom, simulate } from "../web/sim.js";

const runs = Number(process.argv[2] || 1000),
  step = Number(process.argv[3] || 5);
for await (const line of createInterface({ input: process.stdin })) {
  const { race, laps } = JSON.parse(line),
    chances = [];
  for (let lap = 0; lap < race.total; lap += step)
    chances.push({ lap, win: simulate(continueFrom(race, laps, lap), { runs }).map((r) => r.win) });
  console.log(JSON.stringify({ id: race.id, chances }));
}
