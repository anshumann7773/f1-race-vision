import assert from "node:assert";
import { readFileSync } from "node:fs";
import { gunzipSync } from "node:zlib";
import { gaps } from "../web/trick.js";
import { gearOf } from "../web/sound.js";
import { Air } from "../web/air.js";

// The undercut in slow motion: the seconds add up, and waiting helps the car that has already stopped.
const { race } = JSON.parse(readFileSync(new URL("../web/data/202610.json", import.meta.url)));
const ends = [1, 2, 3, 4, 5].map((wait) => gaps(race, 1.8, wait).end);
for (let i = 1; i < ends.length; i++) assert(ends[i] < ends[i - 1]);
assert.equal(gaps(race, 3, 2).end - gaps(race, 1, 2).end, 2);
const { out, stop } = gaps(race, 1.8, 2);
assert(Math.abs(out[0][1] - out[0][0] - stop) < 1e-9 && Math.abs(out[2][0] - out[2][1] - stop) < 1e-9);

// Eight gears, and the revs stay in the range of the engine.
assert.deepEqual([gearOf(0).gear, gearOf(150).gear, gearOf(345).gear], [1, 3, 8]);
for (let v = 0; v < 350; v += 5) assert(gearOf(v).rpm >= 6200 && gearOf(v).rpm <= 11800);

// The air: undisturbed far in front, slowed in the wake, pressed together at the nose, mirrored on the left.
for (const mode of ["corner", "straight"]) {
  const bytes = gunzipSync(readFileSync(new URL(`../web/data/air_${mode}.bin`, import.meta.url))), air = new Air(new Int8Array(bytes));
  const at = (...p) => [...air.at(...p)];
  assert(Math.abs(at(3.7, 1.4, 1.2)[0] + 1) < 0.12);
  assert(at(-3.2, 0.5, 0.1)[0] > -0.8);
  assert(at(3.0, 0.25, 0)[3] > 0.3);
  const right = at(1, 0.6, 0.9), left = at(1, 0.6, -0.9);
  assert(Math.abs(right[2] + left[2]) < 1e-6 && right[0] === left[0]);
  if (mode === "corner") assert(at(-2.7, 1.0, 0.2)[1] > 0.05);              // the rear wing throws the air upwards
}
