// Reads races as JSON lines and gives them back with the paces adjusted to the ranking model.
import { createInterface } from "node:readline";
import { anchor } from "../web/sim.js";

for await (const line of createInterface({ input: process.stdin })) {
  const { expect, ...race } = JSON.parse(line);
  console.log(JSON.stringify(anchor(race, expect)));
}
