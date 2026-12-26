// Why the ranking model gives a driver this chance before the start. It adds up its reasons, so they
// can be shown one by one. The numbers come from tools/build_why.py.
const $ = (id) => document.getElementById(id),
  f = (x) => x.toFixed(1);
const REASONS = {
  grid: ["Starting place", "the starting place"],
  speed: ["Qualifying time", "the qualifying time"],
  driver: ["Driver’s form", "the driver’s form"],
  team: ["Team’s form", "the team’s form"],
  reliability: ["Reliability", "reliability"],
};
let all = null;

const times = (x) => (x >= 10 ? Math.round(x) : x >= 1.95 ? +x.toFixed(1) : x.toFixed(2).replace(/0$/, ""));

// The driver to compare with: the favourite, or the second favourite if that's the driver.
export function rivalOf(win, driver) {
  return win
    .map((w, i) => [w, i])
    .filter(([, i]) => i !== driver)
    .sort((a, b) => b[0] - a[0])[0][1];
}

export async function showWhy(site, driver, { tip, pick }) {
  all ??= await (await fetch("data/why.json")).json();
  const race = all.races[site.race.id];
  $("why").hidden = !race;
  if (!race) return;
  const { drivers } = site.race,
    d = drivers[driver],
    other = rivalOf(race.win, driver),
    o = drivers[other],
    { parts, win } = race;
  $("why-title").textContent = `What spoke for ${d.last} before the start`;
  const lead = all.groups.map((_, k) => parts[driver][k] - parts[other][k]),
    least = lead.indexOf(Math.min(...lead)),
    most = lead.indexOf(Math.max(...lead));
  const words = (k) => REASONS[all.groups[k]][1];
  $("why-text").textContent =
    `The ranking model adds up five reasons. ${win[driver] < win[other] ? `${o.last} was its favourite. ` : `${d.last} was its favourite, ahead of ${o.last}. `}` +
    (lead[most] > 0.05
      ? `${d.last}’s largest advantage over ${o.last} is ${words(most)}${lead[least] < -0.05 ? `, the largest disadvantage ${words(least)}` : ""}.`
      : lead[least] < -0.05
        ? `Against ${o.last}, ${words(least)} hurts most.`
        : "The two are almost level in all of them.");

  const box = $("why-chart"),
    w = Math.max(320, box.clientWidth),
    small = w < 700,
    left = small ? 0 : 150,
    right = small ? 58 : 150,
    row = small ? 62 : 54,
    top = 26,
    rows = all.groups.length;
  const span = parts.flat(),
    min = Math.min(-1, ...span) - 0.12,
    max = Math.max(1, ...span) + 0.12,
    x = (v) => left + 10 + ((v - min) / (max - min)) * (w - left - right - 20);
  let svg = "";
  for (const t of [1 / 32, 1 / 8, 1 / 4, 1 / 2, 1, 2, 4, 8, 32]) {
    const v = Math.log(t);
    if (v < min || v > max || (small && [1 / 4, 1 / 32, 4].includes(t))) continue;
    svg += `<path d="M${f(x(v))} ${top}V${top + rows * row}" stroke="var(--night-3)"${t === 1 ? ' stroke-width="2"' : ""}/><text x="${f(x(v))}" y="${top + rows * row + 22}" text-anchor="middle">${t === 1 ? "average" : t < 1 ? `÷${Math.round(1 / t)}` : `×${t}`}</text>`;
  }
  svg += `<text x="${w}" y="12" text-anchor="end">Against ${small ? o.code : o.last}</text>`;
  all.groups.forEach((group, k) => {
    const y = top + (k + 0.5) * row + (small ? 9 : 0),
      dot = (i, r, more) =>
        `<circle cx="${f(x(parts[i][k]))}" cy="${f(y)}" r="${r}" fill="${drivers[i].colour}" data-i="${i}" data-k="${k}" ${more}/>`;
    svg += `<text class="on" x="0" y="${f(small ? y - 17 : y + 5)}">${REASONS[group][0]}</text>`;
    svg += `<path d="M${f(x(parts[driver][k]))} ${f(y)}H${f(x(parts[other][k]))}" stroke="var(--glow)" stroke-width="2"/>`;
    drivers.forEach((_, i) => {
      if (i !== driver && i !== other) svg += dot(i, 4.5, 'opacity=".5"');
    });
    svg +=
      dot(other, 6.5, 'stroke="#fff" stroke-width="1.5"') +
      `<circle cx="${f(x(parts[driver][k]))}" cy="${f(y)}" r="8.5" fill="var(--glow)" stroke="var(--night)" stroke-width="2.5" data-i="${driver}" data-k="${k}"/>`;
    const by = Math.exp(lead[k]);
    svg += `<text class="on" x="${w}" y="${f(y + 5)}" text-anchor="end" style="font-size:16px">${Math.abs(lead[k]) < 0.03 ? "level" : by > 1 ? `×${times(by)}` : `÷${times(1 / by)}`}</text>`;
  });
  box.innerHTML = `<svg viewBox="0 0 ${w} ${top + rows * row + 30}" role="img" aria-label="How much each of five reasons moves every driver’s chance of winning. ${d.last} is compared with ${o.last}.">${svg}</svg>`;
  $("why-legend").innerHTML =
    `<span style="--k:var(--glow)">${d.last}</span><span class="round" style="--k:${o.colour}">${o.last}</span>Every dot is a driver. ×2 means twice as likely to win as the average driver, for this reason alone.`;
  const view = box.firstChild;
  view.onpointermove = (e) => {
    const { i, k } = e.target.dataset || {};
    if (i === undefined) return tip("");
    const v = Math.exp(parts[i][k]);
    tip(
      `${drivers[i].first} ${drivers[i].last}<table><tr><td>${REASONS[all.groups[k]][0]}</td><td>${v >= 1 ? `×${times(v)}` : `÷${times(1 / v)}`}</td></tr></table>`,
      e.clientX,
      e.clientY,
    );
  };
  view.onpointerleave = () => tip("");
  view.onclick = (e) => {
    const i = e.target.dataset?.i;
    if (i !== undefined && +i !== driver) {
      tip("");
      pick(+i);
    }
  };
}
