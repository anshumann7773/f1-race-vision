// The circuit in 3D: a road with its real hills standing on a floor in the colour of the team, and
// the cars on it. The page behind the canvas is the floor, so the canvas itself is transparent.
import * as T from "./lib/three.js";

const ROAD = 17, HILL = 2.4, FLOOR = 16, STEPS = 1200, CAR = 23;       // circuits are 1000 units wide
const FOV = 26, TILT = 0.76;
const TYRE = ["#ff2d3d", "#ffc800", "#ffffff", "#1fae5b"];
const up = new T.Vector3(0, 1, 0);
const calm = matchMedia("(prefers-reduced-motion: reduce)").matches;

export class World {
  constructor(canvas, labels) {
    this.canvas = canvas; this.labels = labels;
    this.renderer = new T.WebGLRenderer({ canvas, alpha: true, antialias: true, powerPreference: "high-performance" });
    this.renderer.shadowMap.enabled = true;
    this.renderer.shadowMap.type = T.PCFShadowMap;
    this.renderer.setClearColor(0, 0);
    this.scene = new T.Scene();
    this.camera = new T.PerspectiveCamera(FOV, 1, 5, 6000);
    this.scene.add(new T.HemisphereLight("#ffffff", "#9a9a9a", 2.1));
    const sun = (this.sun = new T.DirectionalLight("#ffffff", 2.4));
    sun.position.set(-420, 760, -300);
    sun.castShadow = true;
    sun.shadow.mapSize.set(2048, 2048);
    Object.assign(sun.shadow.camera, { left: -760, right: 760, top: 760, bottom: -760, near: 100, far: 2000 });
    sun.shadow.normalBias = 1.2; sun.shadow.radius = 3;
    this.scene.add(sun);
    this.shade = new T.Mesh(new T.PlaneGeometry(6000, 6000).rotateX(-Math.PI / 2), new T.ShadowMaterial({ opacity: 0.26 }));
    this.shade.receiveShadow = true;
    this.scene.add(this.shade);
    this.circuit = new T.Group();
    this.scene.add(this.circuit);
    this.wall = new T.MeshLambertMaterial({ color: "#444", side: T.DoubleSide });
    this.buildNumber();
    this.buildCars();
    this.mode = "circuit"; this.blend = 0; this.lanes = new Map(); this.spin = 0; this.lean = 0; this.time = 0;
    this.free = { x: 0, y: 0, w: 1, h: 1 };
    this.drag();
    new ResizeObserver(() => this.resize()).observe(canvas);
  }

  // --- The road ---
  setOutline(points) {
    const xs = points.map((p) => p[0]), zs = points.map((p) => p[1]);
    const cx = (Math.max(...xs) + Math.min(...xs)) / 2, cz = (Math.max(...zs) + Math.min(...zs)) / 2;
    const n = points.length, raw = points.map((p) => p[2] || 0);
    // The heights are measured in steps, so they are smoothed a little.
    const high = raw.map((_, i) => { let s = 0, w = 0; for (let k = -5; k <= 5; k++) { const g = 6 - Math.abs(k); s += g * raw[(i + k + n) % n]; w += g; } return s / w; });
    this.points = points.map((p, i) => [p[0] - cx, FLOOR + high[i] * HILL, p[1] - cz]);
    this.bridges();
    this.measure();
    this.build();
    this.aim = null;
    this.fit();
  }

  at(progress) {
    const P = this.points, n = P.length, f = (((progress % 1) + 1) % 1) * n, i = Math.floor(f) % n, t = f - Math.floor(f);
    const a = P[i], b = P[(i + 1) % n], c = P[(i + 2) % n], z = P[(i + n - 1) % n];
    const mix = (k) => 0.5 * (2 * a[k] + (b[k] - z[k]) * t + (2 * z[k] - 5 * a[k] + 4 * b[k] - c[k]) * t * t + (3 * a[k] - z[k] - 3 * b[k] + c[k]) * t ** 3);
    const slope = (k) => 0.5 * ((b[k] - z[k]) + 2 * (2 * z[k] - 5 * a[k] + 4 * b[k] - c[k]) * t + 3 * (3 * a[k] - z[k] - 3 * b[k] + c[k]) * t * t);
    return { x: mix(0), y: mix(1), z: mix(2), dx: slope(0), dy: slope(1), dz: slope(2) };
  }

  // Distance along the road for a moment of the lap, and back. A car takes longer for the same
  // distance in a slow corner, so the two differ.
  measure() {
    this.along = [0];
    for (let i = 1, a = this.at(0); i <= STEPS; i++) { const b = this.at(i / STEPS); this.along.push(this.along[i - 1] + Math.hypot(b.x - a.x, b.y - a.y, b.z - a.z)); a = b; }
  }
  distanceAt(progress) { const f = (((progress % 1) + 1) % 1) * STEPS, i = Math.floor(f); return this.along[i] + (this.along[Math.min(STEPS, i + 1)] - this.along[i]) * (f - i); }
  momentAt(distance) {
    const all = this.along.at(-1), d = ((distance % all) + all) % all;
    let low = 0, high = STEPS;
    while (high - low > 1) { const m = (low + high) >> 1; if (this.along[m] <= d) low = m; else high = m; }
    return (low + (d - this.along[low]) / Math.max(1e-6, this.along[high] - this.along[low])) / STEPS;
  }

  // The cars are drawn larger than life, so close ones would stand inside each other. They line up
  // left and right instead, each a good half length behind the one before.
  lineUp(cars) {
    const all = this.along.at(-1), rows = cars.map((car) => ({ car, d: this.distanceAt(car.progress) })).sort((a, b) => b.d - a.d), n = rows.length;
    if (!n) return rows;
    let first = 0, widest = -1;
    for (let i = 0; i < n; i++) { const gap = i ? rows[i - 1].d - rows[i].d : rows[n - 1].d + all - rows[0].d; if (gap > widest) { widest = gap; first = i; } }
    const line = [...rows.slice(first), ...rows.slice(0, first).map((r) => ({ ...r, d: r.d - all }))];
    line.forEach((r, i) => { if (i) r.d = Math.min(r.d, line[i - 1].d - CAR * 0.56); r.side = i % 2 ? 1 : -1; });
    return line;
  }

  // Where the road crosses itself (Suzuka), the upper part becomes a bridge.
  bridges() {
    const P = this.points, n = P.length;
    this.open = new Set();
    for (let i = 0; i < n; i++) for (let j = i + 12; j < n; j++) {
      if (n - j + i < 12 || Math.hypot(P[i][0] - P[j][0], P[i][2] - P[j][2]) > ROAD * 0.6) continue;
      const top = P[i][1] >= P[j][1] ? i : j, low = top === i ? j : i, lift = Math.max(0, P[low][1] + 15 - P[top][1]);
      const before = P.map((p) => p[1]);
      for (let k = -22; k <= 22; k++) { const q = (top + k + n) % n; P[q][1] = Math.max(P[q][1], before[q] + lift * (0.5 + 0.5 * Math.cos((k / 22) * Math.PI))); }
      for (let k = -4; k <= 4; k++) this.open.add((top + k + n) % n);
    }
  }

  build() {
    for (const old of [...this.circuit.children]) { old.geometry.dispose(); this.circuit.remove(old); }
    const S = Array.from({ length: STEPS }, (_, i) => {
      const p = this.at(i / STEPS), l = Math.hypot(p.dx, p.dz) || 1;
      return { ...p, nx: -p.dz / l, nz: p.dx / l, head: Math.atan2(p.dz, p.dx), open: this.open.has(Math.round((i / STEPS) * this.points.length) % this.points.length) };
    });
    // A band between two distances from the middle of the road.
    const band = (from, to, lift, material, pick = () => true, colour) => {
      const at = [], tint = [];
      for (let i = 0; i < STEPS; i++) {
        if (!pick(i)) continue;
        const a = S[i], b = S[(i + 1) % STEPS], p = (s, d) => [s.x + s.nx * d, s.y + lift, s.z + s.nz * d];
        at.push(...p(a, from), ...p(a, to), ...p(b, from), ...p(b, from), ...p(a, to), ...p(b, to));
        if (colour) { const c = new T.Color(colour(i)); for (let k = 0; k < 6; k++) tint.push(c.r, c.g, c.b); }
      }
      if (!at.length) return null;
      const g = new T.BufferGeometry();
      g.setAttribute("position", new T.BufferAttribute(new Float32Array(at), 3));
      if (colour) g.setAttribute("color", new T.BufferAttribute(new Float32Array(tint), 3));
      g.computeVertexNormals();
      const m = new T.Mesh(g, material);
      m.receiveShadow = true;
      this.circuit.add(m);
      return m;
    };
    const flat = (color, more) => new T.MeshLambertMaterial({ color, side: T.DoubleSide, ...more });
    band(-ROAD / 2, ROAD / 2, 0, flat("#17181b"));
    const line = flat("#ffffff");
    band(-ROAD / 2, -ROAD / 2 + 1.1, 0.25, line); band(ROAD / 2 - 1.1, ROAD / 2, 0.25, line);
    // Kerbs on both sides where the road bends.
    const bend = S.map((_, i) => { let d = S[(i + 7) % STEPS].head - S[(i + STEPS - 7) % STEPS].head; d = Math.atan2(Math.sin(d), Math.cos(d)); return d; });
    const kerb = flat("#ffffff", { vertexColors: true }), stripes = (i) => (Math.floor(i / 3) % 2 ? "#ffffff" : "#d4001a");
    band(-ROAD / 2 - 2.6, -ROAD / 2, 0.3, kerb, (i) => Math.abs(bend[i]) > 0.2, stripes);
    band(ROAD / 2, ROAD / 2 + 2.6, 0.3, kerb, (i) => Math.abs(bend[i]) > 0.2, stripes);
    // The walls below the road show how high it lies.
    const at = [], half = ROAD / 2;
    for (let i = 0; i < STEPS; i++) for (const side of [-half, half]) {
      const a = S[i], b = S[(i + 1) % STEPS], foot = (s) => (s.open ? s.y - 4 : 0), p = (s, y) => [s.x + s.nx * side, y, s.z + s.nz * side];
      at.push(...p(a, a.y - 0.1), ...p(a, foot(a)), ...p(b, b.y - 0.1), ...p(b, b.y - 0.1), ...p(a, foot(a)), ...p(b, foot(b)));
    }
    const g = new T.BufferGeometry();
    g.setAttribute("position", new T.BufferAttribute(new Float32Array(at), 3));
    g.computeVertexNormals();
    const walls = new T.Mesh(g, this.wall);
    walls.castShadow = walls.receiveShadow = true;
    this.circuit.add(walls);
    // The start line.
    const c = document.createElement("canvas"); c.width = 16; c.height = 64;
    const x = c.getContext("2d");
    for (let r = 0; r < 8; r++) for (let k = 0; k < 2; k++) { x.fillStyle = (r + k) % 2 ? "#17181b" : "#fff"; x.fillRect(k * 8, r * 8, 8, 8); }
    const start = new T.Mesh(new T.PlaneGeometry(5, ROAD).rotateX(-Math.PI / 2), new T.MeshBasicMaterial({ map: this.texture(c) }));
    start.position.set(S[0].x, S[0].y + 0.5, S[0].z); start.rotation.y = -S[0].head;
    this.circuit.add(start);
  }

  texture(canvas) {
    const t = new T.CanvasTexture(canvas);
    t.colorSpace = T.SRGBColorSpace; t.anisotropy = 8;
    return t;
  }

  // --- The driver's number, painted on the floor ---
  buildNumber() {
    this.digits = document.createElement("canvas"); this.digits.width = 1024; this.digits.height = 768;
    this.number = new T.Mesh(new T.PlaneGeometry(1200, 900).rotateX(-Math.PI / 2), new T.MeshBasicMaterial({ transparent: true, depthWrite: false }));
    this.number.position.y = 0.2; this.number.renderOrder = -1;
    this.scene.add(this.number);
  }

  // colours: {wall, number}: css colours for the walls below the road and the number on the floor
  setDriver(number, colours) {
    this.wall.color.set(colours.wall);
    this.said = [number, colours.number];
    const paint = () => {
      const x = this.digits.getContext("2d"), text = String(this.said[0] ?? "");
      x.clearRect(0, 0, 1024, 768);
      x.font = "italic 900 860px Mona"; x.fontStretch = "condensed"; x.textAlign = "center"; x.textBaseline = "alphabetic";
      const w = x.measureText(text).width, k = Math.min(1, 960 / w);
      x.setTransform(k, 0, 0, 1, 512, 690); x.fillStyle = this.said[1]; x.fillText(text, 0, 0); x.setTransform(1, 0, 0, 1, 0, 0);
      this.number.material.map?.dispose();
      this.number.material.map = this.texture(this.digits);
      this.number.material.needsUpdate = true;
    };
    document.fonts.load("italic 900 100px Mona").then(paint, paint);
  }

  // --- The cars: every part exists once and is drawn for all cars together ---
  buildCars() {
    const shape = carShape(), most = 24;
    const make = (geometry, material) => {
      const m = new T.InstancedMesh(geometry, material, most);
      m.instanceMatrix.setUsage(T.DynamicDrawUsage);
      m.castShadow = true; m.frustumCulled = false; m.count = 0;
      this.scene.add(m);
      return m;
    };
    this.bodies = make(shape.body, new T.MeshStandardMaterial({ roughness: 0.38, metalness: 0.1 }));
    this.dark = make(shape.dark, new T.MeshStandardMaterial({ color: "#101113", roughness: 0.7 }));
    this.rings = make(shape.rings, new T.MeshLambertMaterial());
    this.halo = new T.Mesh(new T.TorusGeometry(17, 1.3, 8, 64).rotateX(Math.PI / 2), new T.MeshBasicMaterial({ color: "#ffffff" }));
    this.scene.add(this.halo);
    this.dummy = new T.Object3D();
  }

  // --- The camera ---
  resize() {
    const { clientWidth: w, clientHeight: h } = this.canvas;
    if (!w || !h) return;
    this.renderer.setPixelRatio(Math.min(2, devicePixelRatio || 1));
    this.renderer.setSize(w, h, false);
    this.wide = w; this.tall = h;
    this.fit();
  }

  setFree(free) { this.free = free; this.fit(); }

  // Turns the circuit so that it fills the free part of the page best, and finds the distance.
  fit() {
    if (!this.points || !this.wide) return;
    const { free } = this, ratio = free.w / Math.max(1, free.h);
    if (this.aim === null || this.aim === undefined || this.ratio !== ratio) {
      let best = -1;
      for (let a = 0; a < 360; a += 6) {
        const c = Math.cos((a * Math.PI) / 180), s = Math.sin((a * Math.PI) / 180), box = [1e9, -1e9, 1e9, -1e9];
        for (const [x, y, z] of this.points) {
          const u = x * c - z * s, v = (x * s + z * c) * Math.sin(TILT) - y * Math.cos(TILT);
          box[0] = Math.min(box[0], u); box[1] = Math.max(box[1], u); box[2] = Math.min(box[2], v); box[3] = Math.max(box[3], v);
        }
        const k = Math.min(ratio / (box[1] - box[0]), 1 / (box[3] - box[2]));
        if (k > best) { best = k; this.aim = (a * Math.PI) / 180; }
      }
      this.ratio = ratio;
    }
    const cam = new T.PerspectiveCamera(FOV, this.wide / this.tall, 5, 9000), p = new T.Vector3();
    const look = (d) => {
      cam.position.set(Math.sin(this.aim) * Math.cos(TILT) * d, Math.sin(TILT) * d, Math.cos(this.aim) * Math.cos(TILT) * d);
      cam.lookAt(0, 0, 0); cam.updateMatrixWorld(); cam.updateProjectionMatrix();
      const b = [1e9, -1e9, 1e9, -1e9];
      for (const [x, y, z] of this.points) {
        p.set(x, y, z).project(cam);
        const u = ((p.x + 1) / 2) * this.wide, v = ((1 - p.y) / 2) * this.tall;
        b[0] = Math.min(b[0], u); b[1] = Math.max(b[1], u); b[2] = Math.min(b[2], v); b[3] = Math.max(b[3], v);
      }
      return b;
    };
    let near = 500, far = 6000, box;
    for (let i = 0; i < 24; i++) {
      const d = (near + far) / 2;
      box = look(d);
      if (box[1] - box[0] > free.w || box[3] - box[2] > free.h) near = d; else far = d;
    }
    box = look(far);
    this.distance = far;
    this.shift = [(box[0] + box[1]) / 2 - (free.x + free.w / 2), (box[2] + box[3]) / 2 - (free.y + free.h / 2)];
    this.number.rotation.y = this.aim;
  }

  drag() {
    const c = this.canvas;
    c.style.touchAction = "pan-y";
    c.addEventListener("pointerdown", (e) => {
      let x = e.clientX, y = e.clientY;
      c.setPointerCapture(e.pointerId); c.classList.add("held");
      const move = (e) => {
        this.spin -= (e.clientX - x) * 0.006; this.lean = Math.max(-0.5, Math.min(0.7, this.lean + (e.pointerType === "touch" ? 0 : (e.clientY - y) * 0.004)));
        x = e.clientX; y = e.clientY;
      };
      const end = () => { c.classList.remove("held"); c.removeEventListener("pointermove", move); c.removeEventListener("pointerup", end); c.removeEventListener("pointercancel", end); };
      c.addEventListener("pointermove", move); c.addEventListener("pointerup", end); c.addEventListener("pointercancel", end);
    });
  }

  // cars: [{progress, colour, tyre, me, label}] in the order of the race
  draw(cars, step = 0.016) {
    if (!this.points || !this.wide) return;
    this.time += step;
    const follow = this.mode === "car", { dummy } = this, spots = [];
    let mine = null, count = 0;
    this.lineUp(cars).forEach(({ car, d, side: lane }) => {
      const s = this.at(this.momentAt(d)), l = Math.hypot(s.dx, s.dz) || 1, want = lane * 3.4, side = this.lanes.has(car.label) ? this.lanes.get(car.label) + (want - this.lanes.get(car.label)) * (1 - Math.exp(-step * 3)) : want;
      this.lanes.set(car.label, side);
      const size = CAR * (car.me && !follow ? 1.5 : 1);
      dummy.position.set(s.x - (s.dz / l) * side, s.y + 0.4, s.z + (s.dx / l) * side);
      dummy.rotation.set(0, -Math.atan2(s.dz, s.dx), Math.atan2(s.dy, l), "YXZ");
      dummy.scale.setScalar(size / 5.5);
      dummy.updateMatrix();
      const i = count++;
      for (const m of [this.bodies, this.dark, this.rings]) m.setMatrixAt(i, dummy.matrix);
      this.bodies.setColorAt(i, this.tint(car.colour));
      this.rings.setColorAt(i, this.tint(TYRE[car.tyre] || "#888888"));
      const spot = { car, first: car === cars[0], x: dummy.position.x, y: dummy.position.y, z: dummy.position.z, dx: s.dx / l, dz: s.dz / l, dy: s.dy / l };
      spots.push(spot);
      if (car.me) mine = spot;
    });
    for (const m of [this.bodies, this.dark, this.rings]) { m.count = count; m.instanceMatrix.needsUpdate = true; if (m.instanceColor) m.instanceColor.needsUpdate = true; }
    this.halo.visible = !!mine && !follow;
    if (mine) this.halo.position.set(mine.x, mine.y + 1, mine.z);
    this.move(follow ? mine : null, mine, step);
    this.renderer.render(this.scene, this.camera);
    this.place(spots, mine, follow);
  }

  tint(css) { this.tints ||= new Map(); if (!this.tints.has(css)) this.tints.set(css, new T.Color(css)); return this.tints.get(css); }

  // Two places to look from, and a flight between them. The one behind the car is fixed to it and
  // only turns a little late, so the bends can be felt.
  move(car, mine, step) {
    const a = this.aim + (car ? 0 : this.spin) + (calm ? 0 : Math.sin(this.time * 0.22) * 0.05), tilt = Math.max(0.2, Math.min(1.5, TILT + (car ? 0 : this.lean))), d = this.distance;
    let eye = [Math.sin(a) * Math.cos(tilt) * d, Math.sin(tilt) * d, Math.cos(a) * Math.cos(tilt) * d], look = [0, 0, 0], shift = this.shift, fov = FOV;
    this.blend = calm ? +!!car : Math.max(0, Math.min(1, this.blend + (car ? step : -step) / 1.3));
    if (mine) {
      const head = Math.atan2(mine.dz, mine.dx);
      if (this.blend === 0 || this.head === undefined) this.head = head;
      const off = Math.atan2(Math.sin(head - this.head), Math.cos(head - this.head));
      this.head += off * (1 - Math.exp(-step * 4.5));
      const turn = this.head + (car ? this.spin : 0), x = Math.cos(turn), z = Math.sin(turn), t = this.blend * this.blend * (3 - 2 * this.blend), { free } = this;
      const mix = (from, to) => from.map((v, i) => v + (to[i] - v) * t);
      eye = mix(eye, [mine.x - x * 74, mine.y + 30 + (car ? this.lean * 60 : 0), mine.z - z * 74]);
      look = mix(look, [mine.x + x * 34, mine.y + 3, mine.z + z * 34]);
      shift = mix(shift, [this.wide / 2 - (free.x + free.w / 2), this.tall / 2 - (free.y + free.h * 0.5)]);
      fov += (40 - FOV) * t;
    }
    const cam = this.camera;
    cam.position.set(...eye); cam.up.copy(up); cam.lookAt(...look);
    cam.fov = fov; cam.aspect = this.wide / this.tall;
    cam.setViewOffset(this.wide, this.tall, shift[0], shift[1], this.wide, this.tall);
  }

  // The names are ordinary page text above the canvas, so they stay sharp.
  place(spots, mine, follow) {
    const p = new T.Vector3(), wanted = spots.filter((s) => s === mine || (follow ? mine && Math.hypot(s.x - mine.x, s.z - mine.z) < 150 : s.first)).slice(0, 7);
    while (this.labels.children.length < 7) this.labels.append(document.createElement("span"));
    this.shown = [];                                                  // for the film, which draws them itself
    [...this.labels.children].forEach((el, i) => {
      const s = wanted[i];
      if (!s) { el.hidden = true; return; }
      p.set(s.x, s.y + (follow ? 8 : s === mine ? 22 : 15), s.z).project(this.camera);
      el.hidden = p.z > 1;
      if (el.textContent !== s.car.label) el.textContent = s.car.label;
      el.className = s === mine ? "me" : "";
      const x = ((p.x + 1) / 2) * this.wide, y = ((1 - p.y) / 2) * this.tall;
      if (!el.hidden) this.shown.push({ text: s.car.label, me: s === mine, x, y });
      el.style.transform = `translate(${x}px, ${y}px) translate(-50%, -100%)`;
    });
  }
}

// --- A Formula 1 car in metres: x is forwards, y is up ---
function carShape() {
  const join = (list) => {
    const at = [], normals = [];
    for (const g of list) { const q = g.index ? g.toNonIndexed() : g; at.push(...q.attributes.position.array); if (!q.attributes.normal) q.computeVertexNormals(); normals.push(...q.attributes.normal.array); }
    const g = new T.BufferGeometry();
    g.setAttribute("position", new T.BufferAttribute(new Float32Array(at), 3));
    g.setAttribute("normal", new T.BufferAttribute(new Float32Array(normals), 3));
    return g;
  };
  const box = (l, h, w, x, y, z = 0) => new T.BoxGeometry(l, h, w).translate(x, y, z);
  // A body through cross-sections [x, half width at the bottom, half width at the top, low, high].
  const loft = (sections, z = 0) => {
    const ring = ([x, b, t, low, high]) => { const m = low + (high - low) * 0.62; return [[x, low, -b], [x, m, -Math.max(b, t)], [x, high, -t * 0.62], [x, high, t * 0.62], [x, m, Math.max(b, t)], [x, low, b]].map((p) => [p[0], p[1], p[2] + z]); };
    const at = [], rings = sections.map(ring), tri = (a, b, c) => at.push(...a, ...b, ...c);
    for (let s = 0; s < rings.length - 1; s++) for (let k = 0; k < 6; k++) {
      const a = rings[s][k], b = rings[s][(k + 1) % 6], c = rings[s + 1][k], d = rings[s + 1][(k + 1) % 6];
      tri(a, c, b); tri(b, c, d);
    }
    for (const [r, turn] of [[rings[0], 1], [rings.at(-1), 0]]) for (let k = 1; k < 5; k++) turn ? tri(r[0], r[k], r[k + 1]) : tri(r[0], r[k + 1], r[k]);
    const g = new T.BufferGeometry();
    g.setAttribute("position", new T.BufferAttribute(new Float32Array(at), 3));
    g.computeVertexNormals();
    return g;
  };
  const body = join([
    loft([[2.55, 0.1, 0.1, 0.16, 0.3], [1.7, 0.2, 0.2, 0.2, 0.52], [0.75, 0.36, 0.36, 0.14, 0.68], [0.1, 0.42, 0.42, 0.12, 0.62]]),
    loft([[-0.55, 0.4, 0.4, 0.12, 0.66], [-0.75, 0.38, 0.22, 0.12, 1.02], [-1.5, 0.3, 0.14, 0.12, 0.86], [-2.5, 0.12, 0.07, 0.2, 0.5]]),
    loft([[0.35, 0.2, 0.2, 0.2, 0.58], [-0.2, 0.3, 0.32, 0.12, 0.62], [-1.2, 0.26, 0.24, 0.12, 0.5], [-2, 0.1, 0.1, 0.12, 0.3]], 0.56),
    loft([[0.35, 0.2, 0.2, 0.2, 0.58], [-0.2, 0.3, 0.32, 0.12, 0.62], [-1.2, 0.26, 0.24, 0.12, 0.5], [-2, 0.1, 0.1, 0.12, 0.3]], -0.56),
    box(0.62, 0.05, 1.9, 2.5, 0.16), box(0.7, 0.28, 0.05, 2.45, 0.24, 0.93), box(0.7, 0.28, 0.05, 2.45, 0.24, -0.93),
    box(0.4, 0.06, 1.12, -2.55, 0.95), box(0.62, 0.62, 0.05, -2.5, 0.72, 0.58), box(0.62, 0.62, 0.05, -2.5, 0.72, -0.58),
  ]);
  const wheels = [[1.62, 0.34, 0.8, 0.3], [1.62, 0.34, -0.8, 0.3], [-1.75, 0.36, 0.77, 0.4], [-1.75, 0.36, -0.77, 0.4]];
  const dark = join([
    ...wheels.map(([x, r, z, w]) => new T.CylinderGeometry(r, r, w, 20).rotateX(Math.PI / 2).translate(x, r, z)),
    box(3.3, 0.07, 1.5, -0.7, 0.09), box(0.3, 0.05, 1.8, 2.25, 0.24), box(0.34, 0.05, 1.1, -2.62, 0.78), box(0.3, 0.5, 0.06, -2.4, 0.6),
    loft([[0.12, 0.3, 0.3, 0.55, 0.64], [-0.56, 0.3, 0.3, 0.55, 0.66]]),
    new T.TorusGeometry(0.3, 0.045, 6, 18, Math.PI).rotateX(Math.PI / 2).rotateY(Math.PI / 2).translate(-0.12, 0.88, 0), box(0.05, 0.3, 0.05, 0.18, 0.74),
  ]);
  const rings = join(wheels.map(([x, r, z, w]) => new T.TorusGeometry(r * 0.76, 0.035, 6, 22).translate(x, r, z + Math.sign(z) * (w / 2 + 0.01))));
  return { body, dark, rings };
}
