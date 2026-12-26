// A Formula 1 car of 2026, made of nothing but numbers: no model file is loaded.
// Metres. x points forward from the middle between the axles, y up from the road, z to the right.
// Sizes follow the rules of 2026 (3.4 m between the axles, 1.9 m wide), the shapes are our own.
import * as T from "./lib/three.js";

export const AXLE = 1.7,
  WIDE = 0.95;
const TAU = Math.PI * 2;

// --- Tools to shape things ---
// A smooth curve through a table: rows of [x, value, value, ...], x falling.
function table(rows) {
  const n = rows.length,
    m = rows[0].length - 1;
  const slope = Array.from({ length: m }, (_, k) => {
    const d = rows.slice(1).map((r, i) => (r[k + 1] - rows[i][k + 1]) / (r[0] - rows[i][0]));
    return rows.map((_, i) =>
      i === 0 ? d[0] : i === n - 1 ? d[n - 2] : d[i - 1] * d[i] <= 0 ? 0 : (2 * d[i - 1] * d[i]) / (d[i - 1] + d[i]),
    );
  });
  return (x) => {
    let i = 0;
    while (i < n - 2 && x < rows[i + 1][0]) i++;
    const a = rows[i],
      b = rows[i + 1],
      h = b[0] - a[0],
      t = Math.min(1, Math.max(0, (x - a[0]) / h));
    return Array.from(
      { length: m },
      (_, k) =>
        (2 * t ** 3 - 3 * t * t + 1) * a[k + 1] +
        (t ** 3 - 2 * t * t + t) * h * slope[k][i] +
        (3 * t * t - 2 * t ** 3) * b[k + 1] +
        (t ** 3 - t * t) * h * slope[k][i + 1],
    );
  };
}

// A skin over rings of points. ring(x) gives the points around the body at x.
function skin(xs, ring, { closed = true, caps = [false, false] } = {}) {
  const at = [],
    uv = [],
    index = [],
    rings = xs.map(ring),
    n = rings[0].length;
  rings.forEach((r, i) =>
    r.forEach((p, k) => {
      at.push(p[0], p[1], p[2]);
      uv.push(xs[i], k / (closed ? n : n - 1));
    }),
  );
  for (let i = 0; i < rings.length - 1; i++)
    for (let k = 0; k < (closed ? n : n - 1); k++) {
      const a = i * n + k,
        b = i * n + ((k + 1) % n),
        c = a + n,
        d = b + n;
      index.push(a, b, c, b, d, c);
    }
  caps.forEach((cap, e) => {
    if (!cap) return;
    const r = e ? rings.at(-1) : rings[0],
      base = at.length / 3,
      m = [0, 1, 2].map((k) => r.reduce((s, p) => s + p[k], 0) / n);
    r.forEach((p) => {
      at.push(...p);
      uv.push(0, 0);
    });
    at.push(...m);
    uv.push(0, 0);
    for (let k = 0; k < n; k++)
      e ? index.push(base + k, base + ((k + 1) % n), base + n) : index.push(base + ((k + 1) % n), base + k, base + n);
  });
  const g = new T.BufferGeometry();
  g.setAttribute("position", new T.BufferAttribute(new Float32Array(at), 3));
  g.setAttribute("uv", new T.BufferAttribute(new Float32Array(uv), 2));
  g.setIndex(index);
  g.computeVertexNormals();
  return g;
}
const steps = (from, to, n) => Array.from({ length: n + 1 }, (_, i) => from + ((to - from) * i) / n);
const power = (v, e) => Math.sign(v) * Math.abs(v) ** e;

// A rounded box as a ring: half width w, from bottom to top, widest at mid. The exponents say how boxy
// it is above and below, cut how much narrower it gets towards the floor.
function rounded(x, { w, top, bot, mid = 0.5, up = 2.6, down = 2.6, cut = 0, z = 0 }, n = 56) {
  const m = bot + (top - bot) * mid;
  return Array.from({ length: n }, (_, k) => {
    const a = (k / n) * TAU - Math.PI / 2,
      s = Math.sin(a),
      c = Math.cos(a),
      e = s > 0 ? up : down;
    const y = m + (s > 0 ? top - m : m - bot) * power(s, 2 / e),
      low = y < m ? (m - y) / (m - bot || 1) : 0;
    return [x, y, z + w * power(c, 2 / e) * (1 - cut * low)];
  });
}

// A wing: a curved blade from station to station along z.
// Station: z, x and y of the front edge, chord, angle in degrees (back edge up), thickness and bend as shares of the chord.
function blade(stations, { points = 18, spans = 28 } = {}) {
  const f = table(stations.map((s) => [-s.z, s.x, s.y, s.c, s.a, s.t ?? 0.1, s.b ?? 0.08])),
    zs = steps(stations[0].z, stations.at(-1).z, spans);
  const section = (z) => {
    const [x, y, c, angle, thick, bend] = f(-z),
      a = (angle * Math.PI) / 180,
      out = [];
    const put = (t, side) => {
      const h = 5 * thick * (0.2969 * Math.sqrt(t) - 0.126 * t - 0.3516 * t * t + 0.2843 * t ** 3 - 0.1036 * t ** 4),
        y0 = -4 * bend * t * (1 - t) + side * h;
      out.push([x - c * (t * Math.cos(a) + y0 * Math.sin(a) * -1), y + c * (t * Math.sin(a) + y0 * Math.cos(a)), z]);
    };
    for (let i = 0; i <= points; i++) put((1 - Math.cos((Math.PI * i) / points)) / 2, 1);
    for (let i = points - 1; i > 0; i--) put((1 - Math.cos((Math.PI * i) / points)) / 2, -1);
    return out;
  };
  return skin(zs, section, { caps: [true, true] });
}

// A plate cut out in side view (x, y), standing at z.
const soft = (points, n = 90) =>
  new T.CatmullRomCurve3(
    points.map(([x, y]) => new T.Vector3(x, y, 0)),
    true,
    "catmullrom",
    0.32,
  )
    .getPoints(n)
    .slice(0, -1)
    .map((v) => [v.x, v.y]);
function plate(points, z, thick = 0.008, lean = null, bevel = 0.0025) {
  const s = new T.Shape();
  points.forEach(([x, y], i) => (i ? s.lineTo(x, y) : s.moveTo(x, y)));
  s.closePath();
  const g = new T.ExtrudeGeometry(s, {
    depth: thick,
    bevelEnabled: bevel > 0,
    bevelSize: bevel,
    bevelThickness: bevel,
    bevelSegments: 2,
    steps: 1,
  }).translate(0, 0, z - thick / 2);
  if (lean) {
    const p = g.attributes.position;
    for (let i = 0; i < p.count; i++) p.setZ(i, p.getZ(i) + lean(p.getX(i), p.getY(i)));
    g.computeVertexNormals();
  }
  return g;
}
// The same, lying flat: cut out in top view (x, z) at height y. rise(x, z) bends it.
function sheet(points, y, thick, rise = null) {
  const s = new T.Shape();
  points.forEach(([x, z], i) => (i ? s.lineTo(x, z) : s.moveTo(x, z)));
  s.closePath();
  const g = new T.ExtrudeGeometry(s, { depth: thick, bevelEnabled: false, steps: 1, curveSegments: 1 });
  const p = g.attributes.position;
  for (let i = 0; i < p.count; i++) {
    const x = p.getX(i),
      z = p.getY(i),
      h = p.getZ(i);
    p.setXYZ(i, x, y + h + (rise ? rise(x, z) : 0), -z);
  }
  g.computeVertexNormals();
  return g;
}
// A rod with a flat, wing-like section.
function rod(a, b, thick = 0.012, wide = 0.034) {
  const g = new T.CylinderGeometry(1, 1, 1, 14, 1),
    A = new T.Vector3(...a),
    B = new T.Vector3(...b),
    d = B.clone().sub(A),
    l = d.length();
  const y = d.normalize(),
    x = new T.Vector3(1, 0, 0).addScaledVector(y, -y.x).normalize(),
    z = new T.Vector3().crossVectors(x, y);
  return g.applyMatrix4(
    new T.Matrix4()
      .makeBasis(x.multiplyScalar(wide), y.clone().multiplyScalar(l), z.multiplyScalar(thick))
      .setPosition(A.add(B).multiplyScalar(0.5)),
  );
}
const mirror = (g) => {
  const m = g.clone().applyMatrix4(new T.Matrix4().makeScale(1, 1, -1)),
    i = m.index;
  if (i)
    for (let k = 0; k < i.count; k += 3) {
      const a = i.getX(k);
      i.setX(k, i.getX(k + 1));
      i.setX(k + 1, a);
    }
  else
    for (const n of Object.keys(m.attributes)) {
      const q = m.attributes[n],
        s = q.itemSize,
        r = q.array;
      for (let k = 0; k < q.count; k += 3)
        for (let j = 0; j < s; j++) {
          const a = r[k * s + j];
          r[k * s + j] = r[(k + 1) * s + j];
          r[(k + 1) * s + j] = a;
        }
    }
  return m;
};

// --- The shapes ---
const TUB = table([
  // x, half width, top, bottom, boxy above, boxy below, where it is widest
  [2.95, 0.058, 0.3, 0.262, 2.2, 2.2, 0.5],
  [2.9, 0.088, 0.335, 0.245, 2.6, 2.4, 0.5],
  [2.7, 0.108, 0.405, 0.245, 3, 2.6, 0.5],
  [2.35, 0.13, 0.5, 0.285, 3.2, 2.6, 0.55],
  [2.0, 0.155, 0.588, 0.325, 3.4, 2.6, 0.6],
  [1.7, 0.185, 0.645, 0.335, 3.6, 2.6, 0.64],
  [1.3, 0.225, 0.685, 0.27, 3.6, 2.4, 0.66],
  [0.98, 0.275, 0.705, 0.18, 3.4, 2.3, 0.68],
  [0.6, 0.325, 0.725, 0.11, 3.2, 2.4, 0.7],
  [0.2, 0.335, 0.765, 0.09, 3, 2.6, 0.72],
  [-0.1, 0.3, 0.79, 0.09, 2.8, 2.6, 0.72],
  [-0.4, 0.22, 0.79, 0.1, 2.4, 2.4, 0.6],
]);
const COVER = table([
  [-0.015, 0.108, 1.035, 0.8, 2.3, 2.6, 0.5],
  [-0.08, 0.128, 1.043, 0.74, 2.3, 2.6, 0.5],
  [-0.25, 0.165, 1.035, 0.45, 2.1, 2.4, 0.42],
  [-0.5, 0.215, 1.0, 0.2, 1.9, 2.4, 0.36],
  [-0.8, 0.225, 0.925, 0.14, 1.75, 2.4, 0.33],
  [-1.1, 0.19, 0.8, 0.15, 1.75, 2.4, 0.34],
  [-1.4, 0.135, 0.635, 0.18, 1.9, 2.4, 0.4],
  [-1.7, 0.09, 0.5, 0.22, 2.2, 2.4, 0.45],
  [-2.02, 0.062, 0.42, 0.27, 2.4, 2.4, 0.5],
]);
const POD = table([
  // x, outer edge, inner edge, top, bottom, undercut, boxy above
  [0.76, 0.655, 0.24, 0.645, 0.505, 0.02, 4.5],
  [0.72, 0.672, 0.23, 0.655, 0.475, 0.1, 4.4],
  [0.58, 0.695, 0.2, 0.655, 0.37, 0.34, 4],
  [0.32, 0.705, 0.15, 0.635, 0.21, 0.5, 3.6],
  [0, 0.69, 0.1, 0.59, 0.125, 0.46, 3.3],
  [-0.35, 0.655, 0.06, 0.515, 0.095, 0.34, 3],
  [-0.7, 0.575, 0.04, 0.42, 0.09, 0.2, 2.7],
  [-1.0, 0.44, 0.03, 0.335, 0.09, 0.1, 2.5],
  [-1.3, 0.28, 0.02, 0.27, 0.1, 0.05, 2.3],
  [-1.55, 0.15, 0.02, 0.24, 0.12, 0, 2.2],
]);
const cockpit = (x, z) => {
  // how deep the opening for the driver is at this place
  const u = (x - 0.45) / 0.44,
    v = z / (0.235 - 0.05 * Math.max(0, u)),
    r = Math.abs(u) ** 2.8 + Math.abs(v) ** 2.8;
  return r < 1 ? Math.min(1, (1 - r) * 9) : 0;
};

export function shapes() {
  const g = {};
  const tub = skin(
    steps(2.95, -0.4, 190),
    (x) => {
      const [w, top, bot, up, down, mid] = TUB(x);
      return rounded(x, { w, top, bot, up, down, mid }, 120);
    },
    { caps: [true, true] },
  );
  const p = tub.attributes.position,
    dark = new Float32Array(p.count * 3).fill(1);
  for (let i = 0; i < p.count; i++) {
    const y = p.getY(i),
      d = y > 0.5 ? cockpit(p.getX(i), p.getZ(i)) : 0;
    if (d) {
      p.setY(i, y - 0.27 * d);
      const c = Math.max(0.02, 1 - d * 1.6);
      dark.set([c, c, c], i * 3);
    }
  }
  tub.setAttribute("color", new T.BufferAttribute(dark, 3));
  tub.computeVertexNormals();
  g.tub = tub;
  g.cover = skin(
    steps(-0.015, -2.02, 110),
    (x) => {
      const [w, top, bot, up, down, mid] = COVER(x);
      return rounded(x, { w, top, bot, up, down, mid }, 80);
    },
    { caps: [false, true] },
  );
  g.intake = skin(
    [-0.018, -0.03, -0.12],
    (x) => {
      const [w, top, bot] = COVER(-0.015),
        k = x < -0.1 ? 0.55 : x < -0.02 ? 0.86 : 0.97,
        m = (top + bot) / 2;
      return rounded(x, { w: w * k, top: m + (top - m) * k, bot: m - (m - bot) * k, up: 2.3, down: 2.6 }, 80).reverse();
    },
    { caps: [false, true] },
  );
  g.fin = plate(
    [
      [-0.55, 0.96],
      [-0.8, 0.935],
      [-1.28, 0.875],
      [-1.42, 0.845],
      [-1.455, 0.62],
      [-1.2, 0.62],
      [-0.8, 0.8],
    ],
    0,
    0.007,
  );
  const pod = (x) => {
    const [out, inn, top, bot, cut, up] = POD(x);
    return rounded(x, { w: (out - inn) / 2, z: (out + inn) / 2, top, bot, up, down: 2.8, mid: 0.6, cut }, 72);
  };
  // Only the outside of a sidepod is undercut, so its inner half stays where it was.
  const cutOut = (x) => {
    const [out, inn] = POD(x),
      m = (out + inn) / 2;
    return pod(x).map(([a, y, z]) => [a, y, z < m ? m - (m - z) : z]);
  };
  g.pod = skin(steps(0.76, -1.55, 130), cutOut, { caps: [false, true] });
  g.mouth = skin(
    [0.757, 0.74, 0.62],
    (x) => {
      const [out, inn, top, bot, , up] = POD(0.76),
        k = x < 0.7 ? 0.7 : x < 0.75 ? 0.9 : 0.975,
        m = (top + bot) / 2;
      return rounded(
        x,
        {
          w: ((out - inn) / 2) * k,
          z: (out + inn) / 2,
          top: m + (top - m) * k,
          bot: m - (m - bot) * k,
          up,
          down: 2.8,
          mid: 0.6,
        },
        72,
      ).reverse();
    },
    { caps: [false, true] },
  );
  // The halo: a hoop around the driver's head and a pillar in front.
  const hoop = new T.CatmullRomCurve3(
    [
      [-0.03, 0.8, 0.27],
      [0.12, 0.852, 0.292],
      [0.33, 0.894, 0.292],
      [0.55, 0.912, 0.25],
      [0.7, 0.908, 0.16],
      [0.765, 0.903, 0.06],
      [0.775, 0.902, 0],
      [0.765, 0.903, -0.06],
      [0.7, 0.908, -0.16],
      [0.55, 0.912, -0.25],
      [0.33, 0.894, -0.292],
      [0.12, 0.852, -0.292],
      [-0.03, 0.8, -0.27],
    ].map((q) => new T.Vector3(...q)),
  );
  g.halo = new T.TubeGeometry(hoop, 120, 0.026, 18);
  const pillar = new T.CatmullRomCurve3(
    [
      [0.755, 0.895, 0],
      [0.83, 0.862, 0],
      [0.93, 0.775, 0],
      [1.03, 0.69, 0],
    ].map((q) => new T.Vector3(...q)),
  );
  g.pillar = new T.TubeGeometry(pillar, 24, 0.024, 16).scale(1, 1, 0.62);

  // Floor, plank, diffuser
  const half = [
    [1.3, 0.2],
    [1.27, 0.34],
    [1.05, 0.56],
    [0.82, 0.68],
    [0.5, 0.715],
    [-0.95, 0.7],
    [-1.18, 0.66],
    [-1.26, 0.5],
    [-1.42, 0.45],
    [-1.42, 0],
  ];
  g.floor = sheet(
    [
      [1.3, 0],
      ...half,
      ...half
        .slice(0, -1)
        .reverse()
        .map(([x, z]) => [x, -z]),
    ],
    0.062,
    0.014,
  );
  g.lip = skin(
    steps(0.86, -1.1, 60),
    (x) => {
      const k = Math.sin(Math.PI * Math.min(1, Math.max(0, (0.9 - x) / 2))),
        z = x > 0.5 ? 0.715 - (x - 0.5) * 0.1 : 0.712;
      return [
        [x, 0.072, z - 0.05],
        [x, 0.076, z],
        [x, 0.082 + 0.03 * k, z + 0.012],
        [x, 0.076 + 0.03 * k, z + 0.018],
        [x, 0.064, z + 0.002],
      ];
    },
    { closed: true },
  );
  g.plank = sheet(
    [
      [1.22, -0.05],
      [1.12, -0.15],
      [-1.4, -0.15],
      [-1.4, 0.15],
      [1.12, 0.15],
      [1.22, 0.05],
    ],
    0.05,
    0.012,
  );
  const ramp = (x) => 0.066 + 0.2 * Math.min(1, Math.max(0, (-1.4 - x) / 0.62)) ** 1.25;
  g.diffuser = skin(
    steps(-1.4, -2.02, 26),
    (x) => {
      const y = ramp(x),
        w = 0.45 + 0.05 * ((-1.4 - x) / 0.62),
        r = [];
      for (const z of steps(-w, w, 30)) r.push([x, y - 0.02 * Math.abs(z / w) ** 6, z]);
      for (const z of steps(w, -w, 30)) r.push([x, y + 0.012 - 0.02 * Math.abs(z / w) ** 6, z]);
      return r;
    },
    { caps: [true, true] },
  );
  const side = steps(-1.36, -2.02, 10).map((x) => [x, ramp(x) + 0.01]);
  g.strakes = [0.47, 0.3, 0.16].map((z) =>
    plate(
      [...side, [-2.02, z > 0.4 ? 0.055 : 0.11], [-1.4, 0.055]],
      z,
      0.006,
      (x) => (z > 0.4 ? 0.03 : 0.05) * ((-1.36 - x) / 0.66),
    ),
  );
  // The boards in front of the sidepods, which push the dirty air of the front wheel outwards
  g.boards = [0.13, 0.2, 0.27, 0.34].map((y, i) =>
    skin(
      steps(1.2 - i * 0.03, 0.72, 16),
      (x) => {
        const t = (1.2 - x) / 0.48,
          z = 0.5 + 0.19 * Math.sqrt(Math.max(0, t)),
          w = 0.05;
        return [
          [x, y, z - w],
          [x, y + 0.007, z - w],
          [x, y + 0.012, z],
          [x, y + 0.004, z],
        ];
      },
      { caps: [true, true] },
    ),
  );
  g.posts = [
    [1.16, 0.51],
    [0.98, 0.615],
    [0.8, 0.672],
  ].map(([x, z]) =>
    plate(
      [
        [x, 0.07],
        [x + 0.035, 0.36],
        [x - 0.05, 0.37],
        [x - 0.085, 0.07],
      ],
      z - 0.01,
      0.006,
      (a) => (x - a) * 0.4,
    ),
  );

  // Front wing. The two flaps of each side turn around their front edge.
  g.main = blade(
    [
      { z: -0.915, x: 2.6, y: 0.135, c: 0.27, a: 6 },
      { z: -0.7, x: 2.7, y: 0.105, c: 0.31, a: 5 },
      { z: -0.35, x: 2.79, y: 0.1, c: 0.33, a: 4 },
      { z: 0, x: 2.83, y: 0.118, c: 0.31, a: 1, b: 0.03 },
      { z: 0.35, x: 2.79, y: 0.1, c: 0.33, a: 4 },
      { z: 0.7, x: 2.7, y: 0.105, c: 0.31, a: 5 },
      { z: 0.915, x: 2.6, y: 0.135, c: 0.27, a: 6 },
    ],
    { spans: 60 },
  );
  g.flap1 = blade([
    { z: 0.13, x: 2.52, y: 0.178, c: 0.2, a: 17 },
    { z: 0.35, x: 2.515, y: 0.158, c: 0.215, a: 24 },
    { z: 0.7, x: 2.44, y: 0.158, c: 0.2, a: 24 },
    { z: 0.905, x: 2.365, y: 0.178, c: 0.17, a: 20 },
  ]);
  g.flap2 = blade([
    { z: 0.14, x: 2.345, y: 0.25, c: 0.15, a: 24 },
    { z: 0.35, x: 2.335, y: 0.255, c: 0.18, a: 38 },
    { z: 0.7, x: 2.27, y: 0.25, c: 0.165, a: 37 },
    { z: 0.905, x: 2.215, y: 0.248, c: 0.13, a: 30 },
  ]);
  g.endplate = plate(
    soft([
      [2.7, 0.082],
      [2.725, 0.125],
      [2.64, 0.225],
      [2.48, 0.305],
      [2.28, 0.352],
      [2.1, 0.362],
      [2.075, 0.33],
      [2.105, 0.2],
      [2.09, 0.082],
      [2.4, 0.08],
    ]),
    0.922,
    0.007,
  );
  g.foot = blade(
    [
      { z: 0.915, x: 2.66, y: 0.088, c: 0.52, a: 1, t: 0.02, b: 0 },
      { z: 0.965, x: 2.56, y: 0.094, c: 0.4, a: 1, t: 0.02, b: 0 },
    ],
    { spans: 4 },
  );
  g.stay = plate(
    [
      [2.7, 0.27],
      [2.6, 0.3],
      [2.62, 0.11],
      [2.74, 0.115],
    ],
    0.075,
    0.009,
  );

  // Rear wing
  g.rearMain = blade([
    { z: -0.565, x: -1.7, y: 0.835, c: 0.29, a: 7, t: 0.12 },
    { z: 0, x: -1.68, y: 0.8, c: 0.31, a: 8, t: 0.12 },
    { z: 0.565, x: -1.7, y: 0.835, c: 0.29, a: 7, t: 0.12 },
  ]);
  g.rear1 = blade([
    { z: -0.56, x: -1.955, y: 0.868, c: 0.19, a: 26, t: 0.1 },
    { z: 0, x: -1.955, y: 0.848, c: 0.2, a: 28, t: 0.1 },
    { z: 0.56, x: -1.955, y: 0.868, c: 0.19, a: 26, t: 0.1 },
  ]);
  g.rear2 = blade([
    { z: -0.56, x: -2.105, y: 0.94, c: 0.15, a: 44, t: 0.1 },
    { z: 0, x: -2.11, y: 0.93, c: 0.16, a: 46, t: 0.1 },
    { z: 0.56, x: -2.105, y: 0.94, c: 0.15, a: 44, t: 0.1 },
  ]);
  g.rearPlate = plate(
    soft(
      [
        [-1.61, 0.925],
        [-1.6, 0.82],
        [-1.7, 0.69],
        [-1.88, 0.57],
        [-1.955, 0.42],
        [-1.985, 0.285],
        [-2.18, 0.27],
        [-2.25, 0.42],
        [-2.32, 0.62],
        [-2.345, 0.8],
        [-2.345, 0.95],
        [-2.28, 0.965],
        [-1.95, 0.935],
      ],
      120,
    ),
    0.572,
    0.009,
  );
  g.neck = plate(
    [
      [-1.6, 0.42],
      [-1.66, 0.62],
      [-1.64, 0.83],
      [-1.72, 0.9],
      [-1.88, 0.885],
      [-1.88, 0.86],
      [-1.76, 0.86],
      [-1.72, 0.8],
      [-1.74, 0.62],
      [-1.78, 0.42],
    ],
    0.085,
    0.011,
  );

  // Wheels: the tyre is a turned shape. a: half width, r: radius
  const tyre = (a, r) => {
    const q = [
      [0.232, a * 0.86],
      [0.245, a * 0.93],
      [0.285, a * 1.0],
      [0.315, a * 0.985],
      [r - 0.016, a * 0.93],
      [r - 0.004, a * 0.83],
      [r, a * 0.66],
      [r + 0.001, 0],
    ];
    const line = [
      ...q,
      ...q
        .slice(0, -1)
        .reverse()
        .map(([x, y]) => [x, -y]),
    ];
    const c = new T.CatmullRomCurve3(
      line.map(([x, y]) => new T.Vector3(x, y, 0)),
      false,
      "centripetal",
    );
    return new T.LatheGeometry(
      c
        .getPoints(56)
        .reverse()
        .map((v) => new T.Vector2(v.x, v.y)),
      96,
    ).rotateX(Math.PI / 2);
  };
  g.tyreFront = tyre(0.14, 0.3525);
  g.tyreRear = tyre(0.1875, 0.355);
  const rim = (a) =>
    new T.LatheGeometry(
      [
        [0.236, a * 0.88],
        [0.232, a * 0.9],
        [0.224, a * 0.86],
        [0.214, a * 0.5],
        [0.208, 0],
        [0.214, -a * 0.8],
        [0.236, -a * 0.88],
      ].map(([x, y]) => new T.Vector2(x, y)),
      72,
    ).rotateX(Math.PI / 2);
  g.rimFront = rim(0.14);
  g.rimRear = rim(0.1875);
  return g;
}

// --- Pictures on the surfaces ---
const canvas = (w, h) => {
  const c = document.createElement("canvas");
  c.width = w;
  c.height = h;
  return [c, c.getContext("2d")];
};
function image(c, colour = true) {
  const t = new T.CanvasTexture(c);
  if (colour) t.colorSpace = T.SRGBColorSpace;
  t.anisotropy = 8;
  t.wrapS = t.wrapT = T.RepeatWrapping;
  return t;
}

export const TYRES = { soft: "#e8404a", medium: "#f0c02c", hard: "#eef0f2" };
function sidewall(colour, name) {
  const S = 1024,
    [c, x] = canvas(S, S),
    m = S / 2,
    k = S / 2 / 0.36;
  x.fillStyle = "#131415";
  x.fillRect(0, 0, S, S);
  x.translate(m, m);
  x.strokeStyle = "#1d1e20";
  x.lineWidth = 2;
  for (const r of [0.25, 0.262, 0.33]) {
    x.beginPath();
    x.arc(0, 0, r * k, 0, TAU);
    x.stroke();
  }
  x.strokeStyle = colour;
  x.lineWidth = 0.0095 * k;
  for (const s of [0, Math.PI]) {
    x.beginPath();
    x.arc(0, 0, 0.3205 * k, s + 0.62, s + Math.PI - 0.62);
    x.stroke();
  }
  const around = (text, r, size, mid) => {
    x.font = `800 ${size * k}px Mona, sans-serif`;
    x.textAlign = "center";
    x.textBaseline = "middle";
    const w = [...text].map((t) => x.measureText(t).width * 1.1),
      all = w.reduce((a, b) => a + b);
    let a = mid - all / 2 / (r * k);
    [...text].forEach((t, i) => {
      const q = a + w[i] / 2 / (r * k);
      a += w[i] / (r * k);
      x.save();
      x.rotate(q);
      x.translate(0, -r * k);
      x.fillText(t, 0, 0);
      x.restore();
    });
  };
  x.fillStyle = colour;
  for (const s of [0, Math.PI]) around(name, 0.291, 0.036, s);
  x.fillStyle = "#c9ccd0";
  for (const s of [Math.PI / 2, -Math.PI / 2]) around("UNDERCUT", 0.29, 0.02, s);
  return image(c);
}

// The livery. u runs along the car, v around the body from the floor over the right side to the top.
function livery(paint, from, to, draw) {
  const W = 4096,
    H = 2048,
    [c, x] = canvas(W, H);
  x.fillStyle = "#0c0d0f";
  x.fillRect(0, 0, W, H);
  const X = (a) => ((from - a) / (from - to)) * W;
  for (const flip of [false, true]) {
    x.save();
    if (flip) {
      x.translate(0, H);
      x.scale(1, -1);
    }
    draw(x, X, H / 2, paint, flip);
    x.restore();
  }
  return image(c);
}
// Text that reads the right way round on both sides of the car
function words(x, text, at, y, size, colour, flip, weight = 800, stretch = "expanded") {
  x.save();
  x.translate(at, y);
  x.scale(flip ? -1 : 1, -1);
  x.font = `${weight} ${size}px Mona, sans-serif`;
  try {
    x.fontStretch = stretch;
  } catch {}
  x.textAlign = "center";
  x.textBaseline = "middle";
  x.fillStyle = colour;
  x.fillText(text, 0, 0);
  x.restore();
}

// Threads of carbon that cross over and under, calculated from the place on the car, so that no
// picture has to be stretched over the wings. From far away the pattern fades.
function woven(material, strength = 1) {
  material.onBeforeCompile = (s) => {
    s.vertexShader = s.vertexShader
      .replace("#include <common>", "#include <common>\nvarying vec3 vAt; varying vec3 vUpright;")
      .replace("#include <begin_vertex>", "#include <begin_vertex>\nvAt = position; vUpright = abs(normal);");
    s.fragmentShader = s.fragmentShader
      .replace("#include <common>", "#include <common>\nvarying vec3 vAt; varying vec3 vUpright;")
      .replace(
        "#include <roughnessmap_fragment>",
        `#include <roughnessmap_fragment>
      vec2 q = (vUpright.y > max(vUpright.x, vUpright.z) ? vAt.xz : vUpright.z > vUpright.x ? vAt.xy : vAt.zy) * 210.;
      vec2 cell = floor(q), in_ = fract(q) - .5;
      float over = step(mod(cell.x + cell.y, 4.), 1.5), far = clamp(1.4 - 1.6 * max(fwidth(q.x), fwidth(q.y)), 0., 1.);
      float thread = mix(1. - 1.6 * in_.y * in_.y, .62 - .9 * in_.x * in_.x, over);
      roughnessFactor = clamp(roughnessFactor + (over - .5) * .24 * far * ${strength.toFixed(2)}, .05, 1.);
      diffuseColor.rgb *= mix(1., .55 + thread, far * ${strength.toFixed(2)});`,
      );
  };
  return material;
}

// --- The car ---
// Glass that is only seen at its edges.
function glassy() {
  return new T.ShaderMaterial({
    transparent: true,
    depthWrite: false,
    blending: T.AdditiveBlending,
    side: T.DoubleSide,
    uniforms: { alpha: { value: 0 }, colour: { value: new T.Color("#8fb4e8") } },
    vertexShader:
      "varying vec3 n, v; void main() { vec4 p = modelViewMatrix * vec4(position, 1.); n = normalMatrix * normal; v = -p.xyz; gl_Position = projectionMatrix * p; }",
    fragmentShader:
      "uniform float alpha; uniform vec3 colour; varying vec3 n, v; void main() { float e = 1. - abs(dot(normalize(n), normalize(v))); gl_FragColor = vec4(colour * alpha * (.006 + .30 * pow(e, 3.)), 1.); \n#include <colorspace_fragment>\n}",
  });
}
// A brake disc is hottest in the middle of the ring the pads press on.
function embers() {
  const c = Object.assign(document.createElement("canvas"), { width: 512, height: 512 }),
    x = c.getContext("2d"),
    g = x.createRadialGradient(256, 256, 100, 256, 256, 256);
  g.addColorStop(0, "#1a1a1a");
  g.addColorStop(0.22, "#777");
  g.addColorStop(0.55, "#fff");
  g.addColorStop(0.85, "#b5b5b5");
  g.addColorStop(1, "#5a5a5a");
  x.fillStyle = g;
  x.fillRect(0, 0, 512, 512);
  for (let i = 0; i < 70; i++) {
    x.strokeStyle = `rgb(0 0 0 / ${0.04 + 0.16 * ((i * 0.618) % 1)})`;
    x.lineWidth = 1 + ((i * 0.37) % 1) * 2;
    x.beginPath();
    x.arc(256, 256, 118 + ((i * 0.618) % 1) * 136, 0, TAU);
    x.stroke();
  }
  const t = new T.CanvasTexture(c);
  t.anisotropy = 8;
  return t;
}

export class Car {
  constructor({ paint = "#d9dde2", tyre = "medium", number = "73" } = {}) {
    this.number = number;
    this.root = new T.Group();
    this.parts = {};
    this.wheels = [];
    this.flaps = [];
    this.discs = [];
    this.heat = 0;
    this.mode = 0;
    const s = (this.shapes = shapes());
    const M = (this.materials = {
      carbon: woven(
        new T.MeshPhysicalMaterial({
          color: "#1a1c20",
          roughness: 0.46,
          metalness: 0.35,
          clearcoat: 0.55,
          clearcoatRoughness: 0.2,
        }),
      ),
      matt: new T.MeshStandardMaterial({ color: "#0d0e10", roughness: 0.72, metalness: 0.1 }),
      hollow: new T.MeshStandardMaterial({ color: "#020203", roughness: 1, side: T.DoubleSide }),
      tub: new T.MeshPhysicalMaterial({
        vertexColors: true,
        roughness: 0.36,
        metalness: 0.62,
        clearcoat: 1,
        clearcoatRoughness: 0.06,
      }),
      cover: new T.MeshPhysicalMaterial({ roughness: 0.36, metalness: 0.62, clearcoat: 1, clearcoatRoughness: 0.06 }),
      pod: new T.MeshPhysicalMaterial({ roughness: 0.36, metalness: 0.62, clearcoat: 1, clearcoatRoughness: 0.06 }),
      paint: new T.MeshPhysicalMaterial({ roughness: 0.36, metalness: 0.62, clearcoat: 1, clearcoatRoughness: 0.06 }),
      rubber: new T.MeshStandardMaterial({ roughness: 0.82, metalness: 0 }),
      tread: new T.MeshStandardMaterial({ color: "#101112", roughness: 0.9 }),
      rim: new T.MeshPhysicalMaterial({ color: "#1b1d20", roughness: 0.32, metalness: 0.85, clearcoat: 0.4 }),
      metal: new T.MeshStandardMaterial({ color: "#8d9299", roughness: 0.3, metalness: 1 }),
      wood: new T.MeshStandardMaterial({ color: "#5d4a35", roughness: 0.85 }),
      disc: new T.MeshStandardMaterial({
        color: "#26282b",
        roughness: 0.6,
        metalness: 0.3,
        emissive: "#ff4a12",
        emissiveIntensity: 0,
      }),
      visor: new T.MeshPhysicalMaterial({ color: "#0a0b0d", roughness: 0.06, metalness: 0.7, clearcoat: 1 }),
      lamp: new T.MeshStandardMaterial({ color: "#3a0a0c", emissive: "#ff2030", emissiveIntensity: 1.2 }),
    });
    const add = (part, geometry, material, at) => {
      const group = (this.parts[part] ??= Object.assign(new T.Group(), { name: part }));
      if (!group.parent) this.root.add(group);
      const m = new T.Mesh(geometry, material);
      m.castShadow = m.receiveShadow = true;
      if (at) m.position.set(...at);
      group.add(m);
      return m;
    };
    const both = (part, geometry, material) => [add(part, geometry, material), add(part, mirror(geometry), material)];
    // Body
    add("tub", s.tub, M.tub);
    add("halo", s.halo, M.paint);
    add("halo", s.pillar, M.paint);
    add("cover", s.cover, M.cover);
    add("cover", s.intake, M.hollow);
    add("cover", s.fin, M.carbon);
    both("pods", s.pod, M.pod);
    both("pods", s.mouth, M.hollow);
    // Driver
    const head = new T.SphereGeometry(0.128, 40, 28).scale(1.12, 1.02, 0.92).translate(0.21, 0.79, 0);
    add("driver", head, M.paint);
    add(
      "driver",
      new T.SphereGeometry(0.1325, 40, 14, -0.95 + Math.PI, 1.9, 1.14, 0.44)
        .scale(1.12, 1.02, 0.92)
        .translate(0.212, 0.79, 0),
      M.visor,
    );
    add("driver", new T.BoxGeometry(0.02, 0.1, 0.27).rotateZ(0.35).translate(0.63, 0.635, 0), M.matt);
    for (const z of [-1, 1])
      add("tub", new T.SphereGeometry(0.06, 24, 16).scale(3.3, 0.7, 0.62).translate(0.22, 0.755, z * 0.225), M.matt);
    // Camera on top, mirrors, antenna
    add("cover", new T.BoxGeometry(0.1, 0.034, 0.026).translate(-0.12, 1.06, 0), M.matt);
    add("cover", new T.BoxGeometry(0.085, 0.04, 0.19, 1, 1, 1).translate(-0.12, 1.092, 0), M.paint);
    for (const z of [-1, 1]) {
      add("tub", new T.SphereGeometry(1, 28, 18).scale(0.05, 0.034, 0.105).translate(0.66, 0.775, z * 0.63), M.paint);
      add("tub", rod([0.66, 0.765, z * 0.56], [0.7, 0.69, z * 0.28], 0.006, 0.02), M.carbon);
      add("tub", rod([0.64, 0.75, z * 0.63], [0.62, 0.645, z * 0.62], 0.005, 0.02), M.carbon);
    }
    add("tub", rod([1.62, 0.63, 0], [1.6, 0.82, 0], 0.003, 0.006), M.matt);
    add("tub", rod([1.57, 0.815, 0], [1.66, 0.825, 0], 0.003, 0.004), M.matt);
    // Floor
    add("floor", s.floor, M.carbon);
    both("floor", s.lip, M.carbon);
    add("floor", s.plank, M.wood);
    add("floor", s.diffuser, M.carbon);
    s.strakes.forEach((q) => both("floor", q, M.carbon));
    s.boards.forEach((q) => both("floor", q, M.carbon));
    s.posts.forEach((q) => both("floor", q, M.carbon));
    // Front wing
    add("front", s.main, M.carbon);
    both("front", s.endplate, M.carbon);
    both("front", s.foot, M.carbon);
    both("front", s.stay, M.carbon);
    this.turning("front", [s.flap1, mirror(s.flap1)], M.carbon, [2.44, 0.16], -12);
    this.turning("front", [s.flap2, mirror(s.flap2)], M.paint, [2.32, 0.25], -24);
    // Rear wing
    add("rear", s.rearMain, M.carbon);
    both("rear", s.rearPlate, M.paint);
    both("rear", s.neck, M.carbon);
    this.turning("rear", [s.rear1], M.carbon, [-1.965, 0.86], -19);
    this.turning("rear", [s.rear2], M.paint, [-2.0, 0.89], -34);
    // Back end: gearbox, exhaust, light
    add(
      "rear",
      skin(
        steps(-1.5, -2.2, 20),
        (x) => {
          const t = (-1.5 - x) / 0.7;
          return rounded(x, { w: 0.09 - 0.045 * t, top: 0.44 - 0.09 * t, bot: 0.17 + 0.1 * t, up: 3, down: 3 }, 40);
        },
        { caps: [false, true] },
      ),
      M.carbon,
    );
    add(
      "rear",
      new T.CylinderGeometry(0.047, 0.05, 0.3, 28, 1, true).rotateZ(Math.PI / 2 + 0.06).translate(-1.96, 0.475, 0),
      new T.MeshStandardMaterial({ color: "#6d6257", roughness: 0.35, metalness: 1, side: T.DoubleSide }),
    );
    for (let i = 0; i < 3; i++)
      for (const z of [-1, 1])
        add("rear", new T.BoxGeometry(0.008, 0.022, 0.02).translate(-2.206, 0.285 + i * 0.026, z * 0.013), M.lamp);
    for (const z of [-1, 1])
      add("rear", new T.BoxGeometry(0.01, 0.13, 0.008).translate(-2.352, 0.8, z * 0.572), M.lamp);
    // Suspension and wheels
    const arm = (a, b, t, w) => {
      add("arms", rod(a, b, t, w), M.carbon);
      add("arms", rod([a[0], a[1], -a[2]], [b[0], b[1], -b[2]], t, w), M.carbon);
    };
    arm([1.98, 0.555, 0.14], [1.72, 0.49, 0.68], 0.011, 0.034);
    arm([1.46, 0.6, 0.2], [1.68, 0.49, 0.68], 0.011, 0.034);
    arm([1.95, 0.335, 0.1], [1.72, 0.215, 0.68], 0.011, 0.036);
    arm([1.4, 0.32, 0.16], [1.68, 0.215, 0.68], 0.011, 0.036);
    arm([1.72, 0.6, 0.17], [1.7, 0.24, 0.66], 0.011, 0.024);
    arm([1.87, 0.48, 0.14], [1.8, 0.4, 0.68], 0.008, 0.024);
    arm([-1.32, 0.44, 0.13], [-1.68, 0.49, 0.6], 0.011, 0.036);
    arm([-1.82, 0.46, 0.08], [-1.72, 0.49, 0.6], 0.011, 0.036);
    arm([-1.3, 0.24, 0.16], [-1.68, 0.22, 0.6], 0.011, 0.036);
    arm([-1.9, 0.26, 0.07], [-1.72, 0.22, 0.6], 0.011, 0.036);
    arm([-1.45, 0.3, 0.13], [-1.7, 0.46, 0.6], 0.01, 0.024);
    arm([-1.7, 0.31, 0.08], [-1.7, 0.33, 0.62], 0.024, 0.03);
    for (const front of [true, false]) for (const z of [-1, 1]) this.wheel(front, z);
    this.setTyre(tyre);
    this.setPaint(paint);
    document.fonts?.load("800 40px Mona").then(() => {
      this.setTyre(this.tyre);
      this.setPaint(this.paint);
    });
  }

  // Flaps that turn around their front edge: this is the active aerodynamics of 2026.
  turning(part, geometries, material, [x, y], degrees) {
    const pivot = new T.Group();
    pivot.position.set(x, y, 0);
    for (const g of geometries) {
      const m = new T.Mesh(g, material);
      m.position.set(-x, -y, 0);
      m.castShadow = m.receiveShadow = true;
      pivot.add(m);
    }
    this.parts[part].add(pivot);
    this.flaps.push({ pivot, angle: (degrees * Math.PI) / 180, part });
  }

  wheel(front, z) {
    const s = this.shapes,
      M = this.materials,
      a = front ? 0.14 : 0.1875,
      r = front ? 0.3525 : 0.355;
    const hub = new T.Group(),
      spin = new T.Group(),
      out = z;
    hub.position.set(front ? AXLE : -AXLE, r, z * (WIDE - a));
    hub.name = front ? "wheel front" : "wheel rear";
    const add = (to, g, m) => {
      const q = new T.Mesh(g, m);
      q.castShadow = q.receiveShadow = true;
      to.add(q);
      return q;
    };
    const tyre = add(spin, front ? s.tyreFront : s.tyreRear, M.tread);
    const wall = add(spin, new T.RingGeometry(0.24, 0.333, 96, 1), M.rubber);
    wall.position.z = out * (a * 1.0 + 0.0015);
    if (out < 0) wall.rotation.y = Math.PI;
    wall.castShadow = false;
    // The ring lies on the bulge of the tyre, so it is bent the same way.
    {
      const g = (wall.geometry = new T.RingGeometry(0.236, 0.342, 96, 10)),
        p = g.attributes.position,
        uv = g.attributes.uv;
      for (let i = 0; i < p.count; i++) {
        const x = p.getX(i),
          y = p.getY(i),
          q = Math.hypot(x, y);
        uv.setXY(i, 0.5 + x / 0.72, 0.5 + y / 0.72);
        const d = (q - 0.292) / 0.052;
        p.setZ(i, ((-0.0105 * a) / 0.14) * d * d);
      }
      g.computeVertexNormals();
    }
    add(spin, front ? s.rimFront : s.rimRear, M.rim);
    const face = new T.Group();
    face.position.z = out * a * 0.72;
    spin.add(face);
    const lip = add(spin, new T.TorusGeometry(0.2265, 0.0062, 10, 90), M.paint);
    lip.position.z = out * a * 0.9;
    if (front) {
      // a cover like a flat bowl
      const cover = add(
        face,
        new T.LatheGeometry(
          [
            [0.03, 0.02],
            [0.06, 0.018],
            [0.15, 0.006],
            [0.205, -0.004],
            [0.214, -0.012],
          ].map(([x, y]) => new T.Vector2(x, y)),
          64,
        ).rotateX((out * Math.PI) / 2),
        M.matt,
      );
      cover.material = this.materials.wheelCover ??= new T.MeshPhysicalMaterial({
        color: "#121316",
        roughness: 0.38,
        metalness: 0.5,
        clearcoat: 0.5,
        side: T.DoubleSide,
      });
      for (let i = 0; i < 9; i++) {
        const q = add(face, new T.CylinderGeometry(0.0045, 0.0045, 0.006, 10).rotateX(Math.PI / 2), M.metal),
          t = (i / 9) * TAU;
        q.position.set(Math.cos(t) * 0.19, Math.sin(t) * 0.19, out * 0.002);
      }
    } else
      for (let i = 0; i < 7; i++)
        for (const b of [-1, 1]) {
          const t = (i / 7) * TAU,
            hub = [Math.cos(t) * 0.035, Math.sin(t) * 0.035, 0.015 * out],
            edge = [Math.cos(t + b * 0.19) * 0.213, Math.sin(t + b * 0.19) * 0.213, 0];
          add(face, rod(hub, edge, 0.006, 0.0085), M.rim);
        }
    const nut = add(face, new T.CylinderGeometry(0.026, 0.034, 0.045, 24).rotateX((out * Math.PI) / 2), M.metal);
    nut.position.z = out * 0.018;
    const cap = add(face, new T.CylinderGeometry(0.018, 0.018, 0.012, 24).rotateX(Math.PI / 2), M.paint);
    cap.position.z = out * 0.044;
    // Brake: a carbon disc with its caliper, which does not turn
    const disc = add(
      spin,
      new T.CylinderGeometry(front ? 0.164 : 0.14, front ? 0.164 : 0.14, 0.032, 72, 1).rotateX(Math.PI / 2),
      M.disc,
    );
    disc.position.z = out * a * 0.12;
    disc.name = "disc";
    disc.material = [M.matt, M.disc, M.disc];
    this.discs.push(disc);
    const bell = add(spin, new T.CylinderGeometry(0.075, 0.075, 0.05, 40).rotateX(Math.PI / 2), M.rim);
    bell.position.z = out * a * 0.14;
    const caliper = add(hub, new T.TorusGeometry(0.135, 0.036, 12, 24, 1.15).scale(1, 1, 1.15), M.matt);
    caliper.position.z = out * a * 0.12;
    caliper.rotation.z = front ? 2.6 : -0.6;
    hub.add(spin);
    this.root.add(hub);
    this.wheels.push({ hub, spin, front, side: z, r, face, wall, tyre, lip, home: hub.position.clone() });
  }

  setTyre(name) {
    this.tyre = name;
    const m = this.materials.rubber;
    m.map?.dispose();
    m.map = sidewall(TYRES[name], name.toUpperCase());
    m.needsUpdate = true;
  }

  setPaint(paint) {
    this.paint = paint;
    const M = this.materials,
      c = new T.Color(paint),
      light = c.r * 0.3 + c.g * 0.59 + c.b * 0.11 > 0.32,
      ink = light ? "#0c0d0f" : "#f4f5f6";
    M.paint.color.set(paint);
    const put = (m, map) => {
      m.map?.dispose();
      m.map = map;
      m.needsUpdate = true;
    };
    const dark = "#0b0c0e",
      seam = (x, ...q) => {
        x.strokeStyle = "rgb(0 0 0 / .75)";
        x.lineWidth = 5;
        x.beginPath();
        q.forEach(([a, b], i) => (i ? x.lineTo(a, b) : x.moveTo(a, b)));
        x.stroke();
        x.strokeStyle = "rgb(255 255 255 / .13)";
        x.lineWidth = 2;
        x.translate(3, 3);
        x.stroke();
        x.translate(-3, -3);
      };
    const bolts = (x, ...q) => {
      for (const [a, b] of q) {
        x.fillStyle = "rgb(0 0 0 / .7)";
        x.beginPath();
        x.arc(a, b, 7, 0, TAU);
        x.fill();
        x.fillStyle = "#9aa0a8";
        x.beginPath();
        x.arc(a, b, 4.5, 0, TAU);
        x.fill();
      }
    };
    const area = (x, colour, q) => {
      x.fillStyle = colour;
      x.beginPath();
      q.forEach(([a, b], i) => (i ? x.lineTo(a, b) : x.moveTo(a, b)));
      x.fill();
    };
    // Around the tub: 0 is the floor, H the middle of the top.
    put(
      M.tub,
      this.unroll(
        livery(paint, 2.95, -0.4, (x, X, H, p, flip) => {
          area(x, p, [
            [X(2.96), H * 0.34],
            [X(2.2), H * 0.52],
            [X(1.3), H * 0.66],
            [X(0.75), H * 0.62],
            [X(-0.4), H * 0.62],
            [X(-0.4), H],
            [X(2.96), H],
          ]);
          area(x, dark, [
            [X(1.66), H],
            [X(1.62), H * 0.9],
            [X(1.0), H * 0.85],
            [X(1.0), H],
          ]);
          seam(x, [X(2.05), 0], [X(2.05), H]);
          seam(x, [X(1.0), H * 0.4], [X(1.0), H]);
          seam(x, [X(0.95), H * 0.62], [X(-0.4), H * 0.62]);
          bolts(
            x,
            ...[0.55, 0.68, 0.81, 0.94].map((k) => [X(2.09), H * k]),
            ...[1.55, 1.4, 1.25, 1.1].map((k) => [X(k), H * 0.83]),
          );
          words(x, "UNDERCUT", X(1.55), H * 0.74, 84, ink, flip);
          words(x, this.number, X(2.52), H * 0.93, 96, ink, flip, 900);
        }),
        2.95,
        -0.4,
      ),
    );
    put(
      M.cover,
      this.unroll(
        livery(paint, -0.015, -2.02, (x, X, H, p, flip) => {
          area(x, p, [
            [X(-0.01), 0],
            [X(-0.01), H],
            [X(-0.62), H],
            [X(-1.12), H * 0.3],
            [X(-1.12), 0],
          ]);
          area(x, p, [
            [X(-0.71), H],
            [X(-0.755), H],
            [X(-1.255), H * 0.3],
            [X(-1.21), H * 0.3],
          ]);
          area(x, p, [
            [X(-0.82), H],
            [X(-0.84), H],
            [X(-1.34), H * 0.3],
            [X(-1.32), H * 0.3],
          ]);
          seam(x, [X(-0.24), 0], [X(-0.24), H]);
          seam(x, [X(-0.24), H * 0.42], [X(-1.9), H * 0.42]);
          bolts(x, ...[0.5, 0.62, 0.74, 0.86, 0.96].map((k) => [X(-0.265), H * k]));
          words(x, this.number, X(-0.46), H * 0.68, 400, ink, flip, 900);
        }),
        -0.015,
        -2.02,
      ),
    );
    put(
      M.pod,
      this.unroll(
        livery(paint, 0.76, -1.55, (x, X, H, p, flip) => {
          area(x, p, [
            [X(0.77), H * 0.56],
            [X(0.2), H * 0.42],
            [X(-0.55), H * 0.44],
            [X(-0.86), H * 1.0],
            [X(0.77), H],
          ]);
          for (let i = 0; i < 9; i++) {
            const a = X(-0.02 - i * 0.075),
              w = 44 - i * 2;
            area(x, "#030304", [
              [a, H * 0.985],
              [a + w, H * 0.985],
              [a + w - 34, H * (0.8 + i * 0.008)],
              [a - 34, H * (0.8 + i * 0.008)],
            ]);
            area(x, "rgb(255 255 255 / .16)", [
              [a + w, H * 0.985],
              [a + w + 5, H * 0.985],
              [a + w - 29, H * (0.8 + i * 0.008)],
              [a + w - 34, H * (0.8 + i * 0.008)],
            ]);
          }
          seam(x, [X(0.5), H * 0.2], [X(0.5), H]);
          words(x, "UNDERCUT", X(0.06), H * 0.615, 250, ink, flip, 850);
        }),
        0.76,
        -1.55,
      ),
    );
  }
  unroll(map, from, to) {
    map.repeat.set(1 / (to - from), 1);
    map.offset.set(-from / (to - from), 0);
    return map;
  }

  // 0: corner mode, wings up. 1: straight mode, wings flat.
  setMode(v) {
    this.mode = v;
    for (const f of this.flaps) f.pivot.rotation.z = -f.angle * v;
  }
  // Brake discs from cold (0) to about 1,000 degrees (1)
  setHeat(v) {
    this.heat = v;
    const m = this.materials.disc;
    m.emissiveMap ??= ((m.needsUpdate = true), embers());
    m.emissive.setRGB(1, 0.07 + 0.32 * v ** 2.2, 0.01 + 0.07 * v ** 4);
    m.emissiveIntensity = 3.2 * v ** 1.6;
  }
  // Turns some of the meshes to glass, from 0 to 1.
  xray(name, meshes, v) {
    const all = (this.glasses ??= {});
    if (!all[name] && v <= 0.01) return;
    const g = (all[name] ??= {
      m: glassy(),
      pairs: meshes().map((q) => {
        const c = new T.Mesh(q.geometry);
        c.visible = false;
        c.renderOrder = 3;
        q.parent.add(c);
        c.position.copy(q.position);
        c.quaternion.copy(q.quaternion);
        c.scale.copy(q.scale);
        return [q, c];
      }),
    });
    if (g.v === v) return;
    g.v = v;
    g.m.uniforms.alpha.value = v;
    for (const [q, c] of g.pairs) {
      c.material = g.m;
      c.visible = v > 0.01;
      q.visible = v < 0.5;
    }
  }
  shell() {
    const M = this.materials,
      out = [];
    for (const n of ["tub", "cover", "pods", "halo", "floor", "driver", "front", "rear"])
      this.parts[n].traverse((q) => q.isMesh && q.material !== M.lamp && out.push(q));
    return out;
  }
  rubber(i) {
    const w = this.wheels[i],
      out = [w.tyre, w.wall, w.lip];
    w.face.traverse((q) => q.isMesh && out.push(q));
    w.spin.children.forEach(
      (q) =>
        q.isMesh &&
        !out.includes(q) &&
        q.name !== "disc" &&
        q.material === this.materials.rim &&
        q.geometry.type !== "CylinderGeometry" &&
        out.push(q),
    );
    return out;
  }
  // Used tyres lose their fresh sheen and the paint on the sidewall.
  worn(v) {
    const m = this.materials.rubber;
    m.color.setScalar(1 - 0.35 * v);
    m.roughness = 0.6 + 0.4 * v;
  }
  roll(metres) {
    for (const w of this.wheels) w.spin.rotation.z -= metres / w.r;
  }
  steer(angle) {
    for (const w of this.wheels) if (w.front) w.hub.rotation.y = angle;
  }
  // Takes the car apart: 0 together, 1 far apart.
  explode(v) {
    const go = {
      front: [0.85, 0, 0],
      tub: [0.1, 0.05, 0],
      halo: [0.1, 0.5, 0],
      driver: [0.08, 0.28, 0],
      cover: [-0.2, 0.62, 0],
      floor: [0, -0.02, 0],
      rear: [-0.75, 0.25, 0],
      arms: [0, 0, 0],
    };
    for (const [n, d] of Object.entries(go)) this.parts[n]?.position.set(d[0] * v, d[1] * v, d[2] * v);
    this.parts.pods.children.forEach((m, i) => (m.position.z = (i % 2 ? -1 : 1) * 0.55 * v));
    for (const w of this.wheels)
      w.hub.position.set(w.home.x + (w.front ? 0.12 : -0.12) * v, w.home.y, w.home.z + w.side * 0.62 * v);
  }
}
