// Whose strategy worked: every real strategy, raced again with the safety cars that really came,
// against the strategies that the others used. The numbers come from tools/build_calls.py.
const $ = (id) => document.getElementById(id),
  f = (x) => x.toFixed(1),
  NAME = ["Soft", "Medium", "Hard"],
  TYRE = ["var(--soft)", "var(--medium)", "var(--hard)"];
let all = null;

export const places = (v) => `${Math.abs(v).toFixed(1)} ${Math.abs(v).toFixed(1) === "1.0" ? "place" : "places"}`;

// The best and the worst call in words. Small differences are within the noise of the simulation.
export function callWords(calls, drivers) {
  const sorted = [...calls].sort((a, b) => b.gain - a.gain),
    best = sorted[0],
    worst = sorted.at(-1),
    name = (c) => drivers[c.driver].last;
  if (best.gain - worst.gain < 0.5) return "Every strategy in this race was worth about the same.";
  const first =
    best.gain > 0.25
      ? `${name(best)} had the best strategy, ${places(best.gain)} better than those of the others. `
      : "Nobody did clearly better than the others. ";
  return (
    first + (worst.gain < -0.25 ? `${name(worst)}’s cost ${places(worst.gain)}.` : `${name(worst)}’s was the weakest.`)
  );
}

const say = (plan) =>
  `${NAME[plan.start]}${plan.stops.map((s) => `, ${NAME[s.tyre].toLowerCase()} from lap ${s.lap}`).join("")}`;

export async function showCalls(site, driver, { tip, pick }) {
  all ??= await (await fetch("data/calls.json")).json();
  const { race, plans } = site,
    calls = all[race.id]?.map(([i, gain, best]) => ({ driver: i, gain, best }));
  $("calls").hidden = !calls;
  if (!calls) return;
  const { drivers, total } = race;
  calls.sort((a, b) => b.gain - a.gain);
  $("calls-text").textContent = callWords(calls, drivers);

  const box = $("calls-chart"),
    w = Math.max(320, box.clientWidth),
    small = w < 700,
    row = small ? 46 : 32,
    top = 30,
    name = small ? 0 : 150,
    value = 52;
  const strip = small ? w * 0.5 : (w - name - value) * 0.5,
    from = small ? strip + 20 : name + strip + 44,
    to = w - value;
  const low = Math.min(-0.5, ...calls.map((c) => c.gain)),
    high = Math.max(0.5, ...calls.map((c) => c.gain)),
    x = (v) => from + ((v - low) / (high - low)) * (to - from),
    lap = (n) => name + (n / total) * strip;
  let svg = `<text x="${name}" y="12">${small ? "Tyres" : "Tyres in the real race"}</text><text x="${w}" y="12" text-anchor="end">${small ? "Places won or lost" : "Places won or lost by the strategy"}</text>`;
  svg += `<path d="M${f(x(0))} ${top - 6}V${top + calls.length * row}" stroke="var(--night-3)" stroke-width="2"/>`;
  calls.forEach((c, k) => {
    const d = drivers[c.driver],
      plan = plans[c.driver],
      me = c.driver === driver,
      y = top + (k + 0.5) * row,
      bar = small ? y + 9 : y,
      a = Math.min(x(0), x(c.gain)),
      long = Math.max(2, Math.abs(x(c.gain) - x(0)));
    svg += `<g data-k="${k}"><rect x="-10" y="${f(y - row / 2 + 1)}" width="${w + 20}" height="${row - 2}" rx="5" fill="${me ? "var(--night-2)" : "transparent"}"/>`;
    svg += `<text class="on" x="0" y="${f(small ? y - 5 : y + 5)}"${me ? ' style="fill:var(--glow);font-weight:600"' : ""}>${d.last}</text>`;
    [{ lap: 0, tyre: plan.start }, ...plan.stops].forEach((s, n, list) => {
      const end = list[n + 1]?.lap ?? total;
      svg += `<rect x="${f(lap(s.lap) + (n ? 1.5 : 0))}" y="${bar - 3}" width="${f(Math.max(1.5, lap(end) - lap(s.lap) - (n ? 1.5 : 0)))}" height="6" rx="1.5" fill="${TYRE[s.tyre]}"/>`;
    });
    svg += `<rect x="${f(a)}" y="${bar - 5}" width="${f(long)}" height="10" rx="2" fill="${me ? "var(--glow)" : "#7b838d"}"/>`;
    svg += `<text class="on" x="${w}" y="${f(bar + 5)}" text-anchor="end">${c.gain >= 0.05 ? "+" : c.gain <= -0.05 ? "−" : ""}${Math.abs(c.gain).toFixed(1)}</text></g>`;
  });
  box.innerHTML = `<svg viewBox="0 0 ${w} ${top + calls.length * row + 4}" role="img" aria-label="Places won or lost by every driver’s strategy. ${calls.map((c) => `${drivers[c.driver].last} ${c.gain.toFixed(1)}`).join(", ")}">${svg}</svg>`;
  const view = box.firstChild,
    at = (e) => calls[e.target.closest?.("[data-k]")?.dataset.k];
  view.onpointermove = (e) => {
    const c = at(e);
    if (!c) return tip("");
    tip(
      `${drivers[c.driver].first} ${drivers[c.driver].last}<p>In the race: ${say(plans[c.driver]).toLowerCase()}.</p><p>The simulator, knowing the safety cars, would choose ${say(c.best).toLowerCase()}.</p>`,
      e.clientX,
      e.clientY,
    );
  };
  view.onpointerleave = () => tip("");
  view.onclick = (e) => {
    const c = at(e);
    if (c && c.driver !== driver) {
      tip("");
      pick(c.driver);
    }
  };
}
