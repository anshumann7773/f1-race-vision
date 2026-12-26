// Counts the undercuts in simulated races, by the same rules as strategy/undercut.py:
//   node tools/duels.mjs web/data/202610.json [...]        one line "gap,wait,won" for every duel
import { readFileSync } from "node:fs";
import { drive, random } from "../web/sim.js";

const NEAR = 5,
  WAIT = 10,
  RUNS = 60;
for (const file of process.argv.slice(2)) {
  const { race } = JSON.parse(readFileSync(file)),
    lines = [];
  for (let run = 0; run < RUNS; run++) {
    const record = [];
    drive(race, random(run + 1), {}, record);
    const at = (lap, i) => record[lap - 1]?.cars.find((c) => c.i === i);
    for (let lap = 2; lap < race.total; lap++)
      for (const { i } of record[lap - 1].cars.filter((c) => c.pit)) {
        const before = record[lap - 2].cars,
          k = before.findIndex((c) => c.i === i);
        if (k < 1) continue;
        const rival = before[k - 1].i,
          gap = before[k].gap - before[k - 1].gap;
        if (gap > NEAR || at(lap, rival)?.pit) continue;
        let answer = lap + 1;
        while (answer <= lap + WAIT && at(answer, rival) && !at(answer, rival).pit) answer++;
        const done = answer + 1,
          [me, he] = [at(done, i), at(done, rival)];
        if (answer > lap + WAIT || !me || !he || !at(answer, rival)?.pit) continue;
        let calm = true;
        for (let l = lap - 1; l <= done; l++) if (record[l - 1].state || (l > lap && at(l, i).pit)) calm = false;
        if (calm) lines.push(`${gap.toFixed(3)},${answer - lap},${me.gap < he.gap ? 1 : 0}`);
      }
  }
  if (lines.length) console.log(lines.join("\n"));
}
