// "How good is it?": the results of the tests on past races, from data/proof.json.
const TEAM = { rb: "Racing Bulls", mclaren: "McLaren" };
const f = (v) => v.toFixed(1),
  pc = (v) => `${Math.round(100 * v)}%`;

// Said and happened: with honest chances, all points lie on the line.
export function drawCalibration(box, rows, tip) {
  const s = 420,
    m = 58,
    x = (v) => m + v * (s - m - 12),
    y = (v) => s - m - v * (s - m - 12);
  let svg = "";
  for (const v of [0, 0.25, 0.5, 0.75, 1])
    svg += `<path d="M${x(v)} ${y(0)}V${y(1)}M${x(0)} ${y(v)}H${x(1)}" stroke="var(--line)" stroke-width="1"/><text x="${x(v)}" y="${s - m + 20}" text-anchor="middle">${pc(v)}</text><text x="${m - 8}" y="${y(v) + 4}" text-anchor="end">${v ? pc(v) : ""}</text>`;
  svg += `<path d="M${x(0)} ${y(0)}L${x(1)} ${y(1)}" stroke="var(--ink)" stroke-width="1.5" stroke-dasharray="5 5"/>`;
  rows.forEach((r, i) => {
    const spread = 1.96 * Math.sqrt(Math.max(r.said * (1 - r.said), 1e-4) / r.count);
    svg += `<path d="M${x(r.said)} ${y(Math.max(0, r.said - spread))}V${y(Math.min(1, r.said + spread))}" stroke="var(--mark)" stroke-width="11" opacity=".2"/><circle data-i="${i}" cx="${x(r.said)}" cy="${y(r.happened)}" r="6.5" fill="var(--mark)" stroke="var(--paper)" stroke-width="2"/>`;
  });
  svg += `<text x="${x(0.5)}" y="${s - 6}" text-anchor="middle">Chance that was said</text><text transform="translate(12 ${y(0.5)}) rotate(-90)" text-anchor="middle">How often they won</text>`;
  box.innerHTML = `<svg viewBox="0 0 ${s} ${s}" role="img" aria-label="Said chances against how often it happened">${svg}</svg>`;
  hover(
    box,
    "circle",
    tip,
    (i) => `Said ${pc(rows[i].said)}, happened ${pc(rows[i].happened)}<br>${rows[i].count.toLocaleString("en")} cases`,
  );
}

// lines: [{name, values, colour, bold}]. The error in each fifth of the race; lower is better.
export function drawPhases(box, lines, tip) {
  const w = Math.max(320, Math.min(620, box.clientWidth || 620)),
    h = 330,
    left = 34,
    right = w < 500 ? 118 : 178,
    top = 14,
    bottom = 38,
    most = Math.ceil(5 * Math.max(...lines.flatMap((l) => l.values))) / 5;
  const x = (k) => left + 12 + (k * (w - left - right - 12)) / 4,
    y = (v) => top + (1 - v / most) * (h - top - bottom);
  let svg = "";
  for (let v = 0; v <= most + 1e-9; v += 0.4)
    svg += `<path d="M${left} ${y(v)}H${w - right + 8}" stroke="var(--line)"/><text x="${left - 7}" y="${y(v) + 4}" text-anchor="end">${f(v)}</text>`;
  ["First fifth", "", "Middle", "", "Last fifth"].forEach(
    (t, k) => (svg += `<text x="${x(k)}" y="${h - 12}" text-anchor="middle">${t}</text>`),
  );
  const ends = lines.map((l, i) => ({ i, y: y(l.values[4]) })).sort((a, b) => a.y - b.y);
  ends.forEach((e, k) => {
    if (k) e.y = Math.max(e.y, ends[k - 1].y + 17);
  });
  for (const e of ends) {
    const l = lines[e.i];
    svg += `<path d="M${l.values.map((v, k) => `${f(x(k))} ${f(y(v))}`).join("L")}" fill="none" stroke="${l.colour}" stroke-width="${l.bold ? 4 : 2}" stroke-linejoin="round"/>`;
    svg += l.values
      .map(
        (v, k) =>
          `<circle data-i="${e.i * 5 + k}" cx="${f(x(k))}" cy="${f(y(v))}" r="${l.bold ? 5 : 4}" fill="${l.colour}" stroke="var(--paper)" stroke-width="2"/>`,
      )
      .join("");
    svg += `<text class="${l.bold ? "on" : ""}" x="${w - right + 14}" y="${f(e.y + 4)}">${l.name}</text>`;
  }
  box.innerHTML = `<svg viewBox="0 0 ${w} ${h}" role="img" aria-label="Error of the winning chances during the race">${svg}</svg>`;
  hover(
    box,
    "circle",
    tip,
    (i) => `${lines[Math.floor(i / 5)].name}: ${lines[Math.floor(i / 5)].values[i % 5].toFixed(2)}`,
  );
}

// rows: [{name, value, note}] with values from 0 to 1.
export function drawBars(box, rows) {
  box.classList.add("bars");
  box.innerHTML = rows
    .map(
      (r) =>
        `<div class="bar-row"><span>${r.name}</span><div><i style="--w:${100 * r.value}%"${r.quiet ? ' class="quiet"' : ""}></i><b>${pc(r.value)}</b></div></div>`,
    )
    .join("");
}

function hover(box, what, tip, text) {
  for (const mark of box.querySelectorAll(what)) {
    mark.onpointermove = (e) => tip(text(+mark.dataset.i), e.clientX, e.clientY);
    mark.onpointerleave = () => tip("");
  }
}

const claim = (title, text, small) => {
  const row = document.createElement("div"),
    chart = document.createElement("div"),
    words = document.createElement("div");
  row.className = "claim";
  chart.className = "chart";
  words.innerHTML = `<h3>${title}</h3><p>${text}</p>${small ? `<p class="small">${small}</p>` : ""}`;
  row.append(words, chart);
  const columns = document.getElementById("proofs").children; // the shorter one takes the next
  columns[+(columns[1].childElementCount < columns[0].childElementCount)].append(row);
  return chart;
};

export async function showProof(tip) {
  const p = await (await fetch("data/proof.json")).json();
  const { model, grid, against_pole: apart } = p.before;
  const honest = claim(
    "When it says 40%, it means 40%",
    `A forecast is honest if drivers with a 40% chance win about four times in ten. These are ${p.before.races} races since 2023. The pale bars show how far a dot may lie off by luck, and all but one stay inside.`,
    `Picking only the favourite is no better than picking pole position: the favourite won ${pc(model.favourite_won)} of the races, pole ${pc(grid.favourite_won)}. In ${p.before.races - apart.races} of the ${p.before.races} races they were the same driver. In the other ${apart.races}, the favourite won ${apart.favourite_won} and pole won ${apart.pole_won}. The gain is in knowing how sure to be. The error is ${model.log_loss.toFixed(2)}, against ${grid.log_loss.toFixed(2)} for chances by starting place (log loss, lower is better). But 86% of that gain comes from 2023, when Verstappen won 19 of 22 races. In the 71 races since then, the difference is so small that it can be luck.`,
  );
  honest.classList.add("square");
  drawCalibration(honest, p.before.calibration, tip);

  const m = p.during.models,
    names = [
      ["chances from before the race", "Before the start", "#8d9299"],
      ["model, running order only", "Running order", "#eceae6"],
      ["simulator and model", "Everything", "var(--mark)", true],
    ];
  drawPhases(
    claim(
      "The running order alone says a lot, and a camera can see it",
      `During ${p.during.races} races, the error of the chances falls lap by lap. Someone who only sees who is in front gets most of the way: the average error falls from ${m["chances from before the race"].log_loss.toFixed(2)} to ${m["model, running order only"].log_loss.toFixed(2)}. Gaps, tyres and the simulator bring it down to ${m["simulator and model"].log_loss.toFixed(2)}.`,
      "Error of the chance given to the later winner (log loss). Zero would be perfect.",
    ),
    names.map(([key, name, colour, bold]) => ({ name, colour, bold, values: m[key].phases })),
    tip,
  );

  const s = p.stops;
  drawBars(
    claim(
      "It stops for tyres about as often as real teams do",
      `The simulated teams were never told a plan. In dry races they stopped ${s.average.simulated.toFixed(2)} times on average, the real ones ${s.average.real.toFixed(2)} times.`,
      `How often the likeliest number of stops was the real one, for ${s.cars} cars that finished. Safety cars and team tactics keep this far from 100%.`,
    ),
    [
      { name: "Simulated teams", value: s.right_number },
      { name: "Always the usual number", value: s.always_the_usual, quiet: true },
    ],
  );

  if (p.title) {
    const t = p.title,
      years = Object.entries(t.by_season);
    drawBars(
      claim(
        "It sees champions coming, but not always",
        `After every race of ${t.seasons.length} seasons, its favourite for the title was the later champion in ${pc(t.model.favourite_right)} of ${t.moments} cases. The leader on points was it in ${pc(t.points_rule.favourite_right)}.`,
        `Four seasons are few, and they differ: in 2025 it saw the champion coming long before the points did, in 2026 it trusted the new champion later than the points did.`,
      ),
      years.flatMap(([y, s]) => [
        { name: `${y}, model`, value: s.model.favourite_right },
        { name: "Points", value: s.points_rule.favourite_right, quiet: true },
      ]),
    );
  }

  if (p.undercut) {
    const u = p.undercut,
      when = { 1: "On the next lap", "2 to 3": "After 2 or 3 laps", "4 to 10": "After 4 to 10 laps" };
    drawBars(
      claim(
        "Its undercuts work almost as often as real ones",
        `An undercut is a stop before the car ahead, to get past it on new tyres. How often that works depends on how soon the car ahead answers. The simulator was never shown the ${u.duels} real cases.`,
        "Share of undercuts that worked, for the same gaps between the cars. After a long wait, the simulated ones still work too rarely.",
      ),
      u.simulator_by_answer.flatMap((r) => [
        { name: when[r.answer_after], value: r.simulated },
        { name: "In real races", value: r.real, quiet: true },
      ]),
    );
  }

  if (p.camera) {
    const teams = Object.entries(p.camera.per_team)
      .filter(([t]) => t !== "other")
      .sort((a, b) => b[1].right - a[1].right);
    drawBars(
      claim(
        "It knows the teams from photographers it has never seen",
        `The camera named the right team in ${pc(p.camera.team_right)} of ${p.camera.car_found} photos of 2026 cars. The photos of the photographer being tested were always left out of the training.`,
        "Share of photos with the right team.",
      ),
      teams.map(([t, v]) => ({
        name:
          TEAM[t] ||
          t
            .split("_")
            .map((x) => x[0].toUpperCase() + x.slice(1))
            .join(" "),
        value: v.right,
      })),
    );
    const hard = p.camera.damaged,
      video = hard["all together, like in a video"];
    drawBars(
      claim(
        "Small and blurred cars are harder",
        `In a video, cars are often far away and smeared by their speed. So the same photos were made worse on purpose. A camera that had learned only from clear photos named ${pc(video.learned_from_clear_photos_only)} of the teams under such conditions. This one also learned from damaged copies, and names ${pc(video.right)}.`,
        "Share of cars with the right team. No real race video has been tested yet.",
      ),
      [
        ["60 pixels wide", "Small"],
        ["blurred a lot", "Blurred"],
        ["all together, like in a video", "Like in a video"],
      ].flatMap(([how, name]) => [
        { name, value: hard[how].right },
        { name: "Clear photos only", value: hard[how].learned_from_clear_photos_only, quiet: true },
      ]),
    );
  }
}
