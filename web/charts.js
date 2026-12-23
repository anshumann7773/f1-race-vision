// The two charts of the page, as SVG: finishing places as bars, and the chances during the race.
const f = (x) => x.toFixed(1);

export function drawPlaces(box, mine, real, tip) {
  const w = Math.max(320, Math.min(760, box.clientWidth || 760)), h = 270, low = 26, n = mine.places.length, step = w / n;
  const most = Math.max(0.12, ...mine.places, ...(real ? real.places : []));
  const y = (p) => h - low - (p / most) * (h - low - 22);
  let svg = "";
  mine.places.forEach((p, i) => {
    const top = y(p), bottom = h - low, x = i * step + 2, wide = step - 4, r = Math.min(4, (bottom - top) / 2);
    svg += `<path d="M${f(x)} ${bottom}V${f(top + r)}q0-${r} ${r}-${r}H${f(x + wide - r)}q${r} 0 ${r} ${r}V${bottom}z" fill="var(--runoff)"/>`;
    if (real) svg += `<path d="M${f(x - 1)} ${f(y(real.places[i]))}h${f(wide + 2)}" stroke="var(--concrete)" stroke-width="6"/><path d="M${f(x)} ${f(y(real.places[i]))}h${f(wide)}" stroke="var(--ink)" stroke-width="3"/>`;
    if (p === Math.max(...mine.places)) svg += `<text class="on" x="${f(x + wide / 2)}" y="${f(Math.min(top, real ? y(real.places[i]) : top) - 8)}" text-anchor="middle">${Math.round(p * 100)}%</text>`;
    if (step > 20 || i % 2 === 0) svg += `<text x="${f(x + wide / 2)}" y="${h - 6}" text-anchor="middle">${i + 1}</text>`;
    svg += `<rect data-i="${i}" x="${f(i * step)}" y="0" width="${f(step)}" height="${h}" fill="transparent"/>`;
  });
  svg += `<path d="M0 ${h - low}H${w}" stroke="var(--ink)"/>`;
  box.innerHTML = `<svg viewBox="0 0 ${w} ${h}" role="img" aria-label="Chance of each finishing place. Average place ${mine.place.toFixed(1)}${real ? `, with the real strategy ${real.place.toFixed(1)}` : ""}.">${svg}</svg>`;
  box.onpointermove = (e) => {
    const i = e.target.dataset?.i;
    if (i === undefined) return tip("");
    const share = (r) => `${(r.places[i] * 100).toFixed(1)}%`;
    tip(`Place ${+i + 1}<table><tr><td>Your strategy</td><td>${share(mine)}</td></tr>${real ? `<tr><td>The real one</td><td>${share(real)}</td></tr>` : ""}</table>`, e.clientX, e.clientY);
  };
  box.onpointerleave = () => tip("");
}

export function drawRiver(box, site, { onPick, tip }) {
  const { race, chances, laps } = site, total = race.total;
  const small = box.clientWidth < 700, w = small ? Math.max(320, box.clientWidth) : 1320, h = small ? 340 : 430, right = small ? 0 : 132, low = 30, wide = w - right, high = h - low;
  // Everybody who once had a real chance gets a band of their own, the rest share one.
  const peak = race.drivers.map((_, i) => Math.max(...chances.map((c) => c.win[i])));
  const shown = race.drivers.map((_, i) => i).filter((i) => peak[i] >= 0.12).sort((a, b) => peak[b] - peak[a]).slice(0, 7);
  const winner = race.drivers.findIndex((d) => d.finish === 1);
  if (!shown.includes(winner)) shown.push(winner);
  const order = [winner, ...shown.filter((i) => i !== winner)];
  const points = [...chances, { lap: total, win: race.drivers.map((_, i) => +(i === winner)) }];
  const x = (lap) => (lap / total) * wide;
  const bands = [...order, -1], floor = points.map(() => 0);
  let svg = "", labels = [];
  bands.forEach((i) => {
    const value = (p) => (i >= 0 ? p.win[i] : Math.max(0, 1 - order.reduce((s, k) => s + p.win[k], 0)));
    const from = floor.slice(), to = points.map((p, k) => (floor[k] += value(p)));
    const up = points.map((p, k) => `${f(x(p.lap))} ${f(to[k] * high)}`), down = points.map((p, k) => `${f(x(p.lap))} ${f(from[k] * high)}`).reverse();
    const d = race.drivers[i];
    svg += `<path d="M${down.join("L")}L${up.join("L")}z" fill="${d ? d.colour : "#aab4bd"}" ${d?.second ? 'fill-opacity=".62"' : ""} stroke="var(--concrete)" stroke-width="2" stroke-linejoin="round"/>`;
    // The name goes where the band is widest.
    let best = 2;
    points.forEach((p, k) => { if (p.lap > total * 0.04 && p.lap < total * 0.93 && value(p) > value(points[best])) best = k; });
    const size = value(points[best]);
    if (size > (small ? 0.12 : 0.085)) labels.push(`<text x="${f(x(points[best].lap))}" y="${f(((from[best] + to[best]) / 2) * high + 5)}" text-anchor="middle" style="fill:${d && dark(d.colour) && !d.second ? "#fff" : "#14191e"};font-weight:750;font-size:${f(Math.min(small ? 18 : 30, 14 + size * (small ? 8 : 22)))}px">${d ? d.last : "Others"}</text>`);
  });
  const names = { SC: "Safety car", VSC: "Virtual safety car", RED: "Red flag" };
  for (let lap = 0; lap < laps.length;) {
    const kind = laps[lap].state;
    let end = lap;
    while (end < laps.length && laps[end].state === kind) end++;
    if (kind) svg += `<path d="M${f(x(lap))} ${high + 4}H${f(x(end))}" stroke="${kind === "RED" ? "var(--kerb)" : "var(--medium)"}" stroke-width="7"/><path d="M${f(x(lap))} 0V${high}" stroke="var(--ink)" stroke-dasharray="3 4"/><text class="on" x="${f(x(lap) + 5)}" y="${-8}">${small ? kind.replace("RED", "Red") : names[kind]}</text>`;
    lap = end;
  }
  for (let lap = 0; lap <= total - (small ? 4 : 0); lap += small ? 20 : 10) svg += `<text x="${f(x(lap))}" y="${h - 4}" text-anchor="${lap ? "middle" : "start"}">${lap ? lap : "Start"}</text>`;
  const top = race.drivers[winner];
  if (!small) svg += `<text class="on" x="${wide + 12}" y="${high / 2}" style="font-size:20px">${top.last}</text><text x="${wide + 12}" y="${high / 2 + 20}">from ${top.grid === 1 ? "pole" : `place ${top.grid}`}</text>`;
  box.innerHTML = `<svg viewBox="0 -24 ${w} ${h + 24}" role="img" aria-label="Chance of winning during the race. ${top.last} won.">${svg}<g pointer-events="none">${labels.join("")}</g><path id="cross" d="M0 0V${high}" stroke="var(--ink)" stroke-width="2" visibility="hidden" pointer-events="none"/></svg>`;
  const cross = box.querySelector("#cross"), svgBox = box.querySelector("svg");
  const lapAt = (e) => { const r = svgBox.getBoundingClientRect(); return ((e.clientX - r.left) / r.width) * w / wide * total; };
  const near = (e) => { const lap = lapAt(e); return chances.reduce((a, b) => (Math.abs(b.lap - lap) < Math.abs(a.lap - lap) ? b : a)); };
  svgBox.style.cursor = "pointer";
  svgBox.onpointermove = (e) => {
    if (lapAt(e) > total) return svgBox.onpointerleave();
    const p = near(e);
    cross.setAttribute("transform", `translate(${x(p.lap)})`); cross.setAttribute("visibility", "visible");
    const best = p.win.map((v, i) => [v, race.drivers[i]]).sort((a, b) => b[0] - a[0]).slice(0, 5).filter(([v]) => v >= 0.01);
    tip(`${p.lap ? `After lap ${p.lap}` : "Before the start"}<table>${best.map(([v, d]) => `<tr><td><i style="--c:${d.colour}"></i>${d.last}</td><td>${Math.round(v * 100)}%</td></tr>`).join("")}</table>`, e.clientX, e.clientY);
  };
  svgBox.onpointerleave = () => { cross.setAttribute("visibility", "hidden"); tip(""); };
  svgBox.onclick = (e) => { tip(""); onPick(Math.min(near(e).lap, total - 6)); };
}

function dark(hex) {
  const [r, g, b] = [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16) / 255).map((v) => (v <= 0.04 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4));
  return 0.2126 * r + 0.7152 * g + 0.0722 * b < 0.3;
}
