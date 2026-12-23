// Reads races as JSON lines, simulates each and writes the chances as JSON lines.
import { createInterface } from "node:readline";
import { simulate } from "../web/sim.js";

const runs = Number(process.argv[2] || 4000);
for await (const line of createInterface({ input: process.stdin })) {
  const race = JSON.parse(line);
  console.log(JSON.stringify({ id: race.id, result: simulate(race, { runs }) }));
}
