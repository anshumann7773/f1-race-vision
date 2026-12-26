// The sums behind "Rewrite the season": other results, other rules, races left out.
export const RULES = {
  now: { name: "Today", points: [25, 18, 15, 12, 10, 8, 6, 4, 2, 1], sprints: true },
  2003: { name: "2003 to 2009", points: [10, 8, 6, 5, 4, 3, 2, 1] },
  1991: { name: "1991 to 2002", points: [10, 6, 4, 3, 2, 1] },
  wins: { name: "Only wins", points: [1] },
};

// The order of a race after the changes. moves: {driver: place}, where 0 means out of the race.
export function orderOf(race, moves = {}) {
  let cars = [...race.in],
    out = [...race.out];
  for (const [who, place] of Object.entries(moves).sort((a, b) => a[1] - b[1])) {
    const i = +who;
    cars = cars.filter((c) => c !== i);
    out = out.filter((c) => c !== i);
    if (place) cars.splice(place - 1, 0, i);
    else out.push(i);
  }
  return { in: cars, out };
}

// season: {races, points}. changes: {race: {driver: place}}, off: the races left out.
// Returns the drivers from first to last: {i, points, places: [place, 0 for out, null for not there]}.
export function standings(season, { rules = "now", changes = {}, off = [] } = {}) {
  const { points, sprints } = RULES[rules],
    n = season.points.length;
  const table = Array.from({ length: n }, (_, i) => ({ i, points: 0, places: [], count: new Array(n + 1).fill(0) }));
  for (const race of season.races) {
    const order = orderOf(race, changes[race.race]),
      counts = !off.includes(race.race);
    for (const d of table) {
      const at = order.in.indexOf(d.i),
        place = at >= 0 ? at + 1 : order.out.includes(d.i) ? 0 : null;
      d.places.push(place);
      if (!counts) continue;
      d.points += (place && points[place - 1]) || 0;
      if (sprints) d.points += race.sprint[d.i] || 0;
      if (place) d.count[place]++;
    }
  }
  // Level on points: more wins, then more second places, and so on.
  return table.sort((a, b) => {
    let d = b.points - a.points;
    for (let p = 1; !d && p <= n; p++) d = b.count[p] - a.count[p];
    return d;
  });
}

// The single results that would have changed the champion: for every race, the smallest improvement
// of a rival that is enough.
export function turningPoints(season, options = {}) {
  const real = standings(season, options),
    champion = real[0].i,
    found = [];
  for (const rival of real.slice(1, 5))
    for (const [k, race] of season.races.entries()) {
      const was = rival.places[k];
      if (was === null || was === 1 || options.off?.includes(race.race)) continue;
      for (let place = (was || race.in.length + 1) - 1; place >= 1; place--) {
        const changes = { ...options.changes, [race.race]: { ...options.changes?.[race.race], [rival.i]: place } };
        if (standings(season, { ...options, changes })[0].i === champion) continue;
        found.push({ driver: rival.i, k, race: race.race, was, place, by: (was || race.in.length + 1) - place });
        break;
      }
    }
  return found.sort((a, b) => a.by - b.by);
}
