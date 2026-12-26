// The race of the day: the same race, driver and luck for everybody until midnight (UTC).
export const today = (now = new Date()) => now.toISOString().slice(0, 10);

// A number from a text that looks random but is always the same (FNV-1a).
export function numberFrom(text) {
  let h = 0x811c9dc5;
  for (const c of text) h = Math.imul(h ^ c.charCodeAt(0), 0x01000193) >>> 0;
  h = Math.imul(h ^ (h >>> 15), 0x2c1b3c6d) >>> 0;
  return (h ^ (h >>> 13)) >>> 0;
}

// Races in the rain are left out, because the simulator only drives in the dry.
export function raceOf(date, races) {
  const dry = races.filter((r) => !(r.wet > 0.05));
  return dry[numberFrom(`race ${date}`) % dry.length];
}

// Somebody from the places 3 to 14: a win is possible, but not a gift.
export function driverOf(date, drivers) {
  const able = drivers
    .map((d, i) => [d.grid, i])
    .filter(([g]) => g >= 3 && g <= 14)
    .sort((a, b) => a[0] - b[0]);
  return able[numberFrom(`driver ${date}`) % able.length][1];
}

export const seedOf = (date) => numberFrom(`luck ${date}`) % 1e9;

// The first try of a day counts. `kept` is what the browser remembers: { date, place, better, row }.
export function keep(kept, date, place, better) {
  if (kept?.date === date) return kept;
  const before = today(new Date(Date.parse(`${date}T00:00:00Z`) - 864e5));
  return { date, place, better, row: kept?.date === before ? kept.row + 1 : 1 };
}
export const load = () => {
  try {
    return JSON.parse(localStorage.getItem("undercut-day"));
  } catch {
    return null;
  }
};
export const save = (kept) => {
  try {
    localStorage.setItem("undercut-day", JSON.stringify(kept));
  } catch {
    /* private window */
  }
};
