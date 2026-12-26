// What sets a circuit apart: how tyres wear there, and four numbers against the rest of the season.
import { TYRES, tyreLoss } from "./sim.js";

const $ = (id) => document.getElementById(id),
  f = (x) => x.toFixed(1),
  NAME = ["Soft", "Medium", "Hard"],
  INK = ["#e8404a", "#f0c02c", "#e4e7ea"];
const share = (v) => `${Math.round(100 * v)}%`;
const TRAITS = [
  [
    "pit",
    "A pit stop costs",
    (v) => `${v.toFixed(1)} s`,
    ["A stop costs little time here", "A stop costs a lot of time here"],
  ],
  [
    "wear",
    "Medium tyres lose in 15 laps",
    (v) => `${v.toFixed(1)} s a lap`,
    ["The tyres last well", "The tyres wear out fast"],
  ],
  ["pass", "A faster car gets past", (v) => `${share(v)} a lap`, ["Overtaking is hard", "Overtaking is easy"]],
  ["sc", "Races with a safety car", share, ["Safety cars are rare", "Safety cars are common"]],
];
let all = null;

// 0 for the lowest of the season, 1 for the highest.
export function rank(values, value) {
  const below = values.filter((v) => v < value).length,
    same = values.filter((v) => v === value).length;
  return values.length > 1 ? (below + (same - 1) / 2) / (values.length - 1) : 0.5;
}

// The two things that stand out most, in words.
export function standsOut(season, here) {
  const far = TRAITS.map(([key, , , words]) => ({
    words,
    at: rank(
      season.map((c) => c[key]),
      here[key],
    ),
  }))
    .map((t) => ({ ...t, far: Math.abs(t.at - 0.5) }))
    .filter((t) => t.far > 0.24)
    .sort((a, b) => b.far - a.far)
    .slice(0, 2);
  if (!far.length) return "In everything that matters for strategy, this circuit lies in the middle of the season.";
  const said = far.map((t) => t.words[+(t.at > 0.5)]);
  return `${said[0]}${said[1] ? `, and ${said[1][0].toLowerCase()}${said[1].slice(1)}` : ""}, compared with the rest of the season.`;
}

export async function showCircuit(site, { tip, open }) {
  all ??= await (await fetch("data/circuits.json")).json();
  const { race } = site,
    year = Math.floor(race.id / 100),
    season = all.filter((c) => Math.floor(c.id / 100) === year),
    here = season.find((c) => c.id === race.id);
  $("circuit").hidden = !here;
  if (!here) return;
  $("circuit-title").textContent = `What decides in ${site.place}`;
  $("circuit-text").textContent = standsOut(season, here);
  drawWear($("wear"), race, tip);
  drawTraits($("traits"), season, here, tip, open);
}

function drawWear(box, race, tip) {
  const w = Math.max(300, box.clientWidth),
    small = w < 480,
    h = small ? 270 : 330,
    left = 34,
    right = 74,
    foot = 44,
    top = 14,
    most = Math.min(35, Math.round(race.total * 0.6));
  const second = (t, age) => (race.base / 100) * tyreLoss(race.tyres[TYRES[t]], age),
    start = Math.min(...[0, 1, 2].map((t) => second(t, 0)));
  const lost = (t, age) => second(t, age) - start,
    high = Math.max(...[0, 1, 2].map((t) => lost(t, most))),
    step = high > 4 ? 2 : high > 1.6 ? 1 : 0.5;
  const x = (age) => left + (age / most) * (w - left - right),
    y = (v) => h - foot - (v / (high * 1.04)) * (h - foot - top);
  let svg = "";
  for (let v = 0; v <= high * 1.04; v += step)
    svg += `<path d="M${left} ${f(y(v))}H${w - right}" stroke="var(--line)"/><text x="${left - 8}" y="${f(y(v) + 4.5)}" text-anchor="end">${v || step >= 1 ? v : "0"}</text>`;
  for (let age = 0; age <= most; age += 10)
    svg += `<text x="${f(x(age))}" y="${h - foot + 20}" text-anchor="middle">${age}</text>`;
  svg += `<text x="${w - right}" y="${h - 4}" text-anchor="end">Laps on the tyre</text>`;
  const ends = [0, 1, 2].map((t) => ({ t, y: y(lost(t, most)) })).sort((a, b) => a.y - b.y);
  ends.forEach((e, k) => {
    if (k) e.y = Math.max(e.y, ends[k - 1].y + 17);
  });
  const over = Math.max(0, ends[2].y - (h - foot));
  ends.forEach((e) => (e.y -= over));
  for (const { t, y: at } of ends) {
    const path = Array.from(
      { length: most + 1 },
      (_, age) => `${age ? "L" : "M"}${f(x(age))} ${f(y(lost(t, age)))}`,
    ).join("");
    svg += `<path d="${path}" fill="none" stroke="${INK[t]}" stroke-width="2.5" stroke-linejoin="round"/><text class="on" x="${w - right + 10}" y="${f(at + 4.5)}">${NAME[t]}</text>`;
  }
  box.innerHTML = `<svg viewBox="0 0 ${w} ${h}" role="img" aria-label="Seconds lost per lap on soft, medium and hard tyres as they get older">${svg}<path class="cross" d="M0 ${top}V${h - foot}" stroke="var(--ink)" visibility="hidden"/></svg>`;
  const view = box.firstChild,
    cross = view.querySelector(".cross");
  view.onpointermove = (e) => {
    const r = view.getBoundingClientRect(),
      age = Math.max(
        0,
        Math.min(most, Math.round(((((e.clientX - r.left) / r.width) * w - left) / (w - left - right)) * most)),
      );
    cross.setAttribute("transform", `translate(${f(x(age))})`);
    cross.setAttribute("visibility", "visible");
    tip(
      `${age ? `After ${age} ${age === 1 ? "lap" : "laps"}` : "Fresh tyres"}<table>${[0, 1, 2].map((t) => `<tr><td>${NAME[t]}</td><td>+${lost(t, age).toFixed(1)} s</td></tr>`).join("")}</table>`,
      e.clientX,
      e.clientY,
    );
  };
  view.onpointerleave = () => {
    cross.setAttribute("visibility", "hidden");
    tip("");
  };
}

function drawTraits(box, season, here, tip, open) {
  const w = Math.max(300, box.clientWidth),
    row = 76;
  let svg = "";
  TRAITS.forEach(([key, name, unit], k) => {
    const values = season.map((c) => c[key]),
      low = Math.min(...values),
      high = Math.max(...values),
      x = (v) => 8 + ((v - low) / (high - low || 1)) * (w - 16),
      y = k * row + 40;
    svg += `<text x="0" y="${k * row + 16}">${name}</text><text class="on" x="${w}" y="${k * row + 16}" text-anchor="end" style="font-size:15px">${unit(here[key])}</text><path d="M0 ${y}H${w}" stroke="var(--line)" stroke-width="2"/>`;
    for (const c of season)
      if (c !== here)
        svg += `<circle cx="${f(x(c[key]))}" cy="${y}" r="5" fill="#8d949c" fill-opacity=".45" data-id="${c.id}" data-k="${k}"/>`;
    svg += `<circle cx="${f(x(here[key]))}" cy="${y}" r="8" fill="var(--mark)" stroke="#fff" stroke-width="2.5" data-id="${here.id}" data-k="${k}"/>`;
  });
  box.innerHTML = `<svg viewBox="0 0 ${w} ${TRAITS.length * row - 20}" role="img" aria-label="${TRAITS.map(([key, name, unit]) => `${name}: ${unit(here[key])}`).join(". ")}">${svg}</svg>`;
  const view = box.firstChild,
    at = (e) => season.find((c) => c.id === +e.target.dataset?.id);
  view.onpointermove = (e) => {
    const c = at(e);
    if (!c) return tip("");
    const [key, name, unit] = TRAITS[e.target.dataset.k];
    tip(`${c.place}<table><tr><td>${name}</td><td>${unit(c[key])}</td></tr></table>`, e.clientX, e.clientY);
  };
  view.onpointerleave = () => tip("");
  view.onclick = (e) => {
    const c = at(e);
    if (c && c !== here) {
      tip("");
      open(c.id);
    }
  };
}
