// The circuit in 3D: a road with its real hills, the land around it with contour lines, and the cars.
// Heights are known only on the road. The land between is filled in from there and fades out.
import * as T from "./lib/three.js";

const ROAD = 13,
  HILL = 2.4,
  FLOOR = 16,
  STEPS = 1200,
  CAR = 13; // circuits are 1000 units wide
const LAND = 190,
  REACH = 330,
  CONTOUR = 6; // the land: cells per side, how far it reaches, units per line
const FOV = 26,
  TILT = 0.72;
const TYRE = ["#e8404a", "#f0c02c", "#f2f3f5", "#2fa866"];
const up = new T.Vector3(0, 1, 0);
const calm = matchMedia("(prefers-reduced-motion: reduce)").matches;

export class World {
  constructor(canvas, labels) {
    this.canvas = canvas;
    this.labels = labels;
    this.renderer = new T.WebGLRenderer({ canvas, alpha: true, antialias: true, powerPreference: "high-performance" });
    this.renderer.shadowMap.enabled = true;
    this.renderer.shadowMap.type = T.PCFShadowMap;
    this.renderer.setClearColor(0, 0);
    this.scene = new T.Scene();
    this.camera = new T.PerspectiveCamera(FOV, 1, 5, 6000);
    this.scene.add(new T.HemisphereLight("#dfe7f2", "#30343a", 1.5));
    const sun = (this.sun = new T.DirectionalLight("#fff1dc", 3.1));
    sun.position.set(-620, 520, -260);
    sun.castShadow = true;
    sun.shadow.mapSize.set(2048, 2048);
    Object.assign(sun.shadow.camera, { left: -760, right: 760, top: 760, bottom: -760, near: 100, far: 2000 });
    sun.shadow.normalBias = 1.2;
    sun.shadow.radius = 3;
    this.scene.add(sun);
    this.scene.environment = studio(this.renderer);
    this.scene.environmentIntensity = 0.55;
    this.scene.fog = new T.FogExp2("#0a0b0d", 0);
    this.circuit = new T.Group();
    this.scene.add(this.circuit);
    this.wall = new T.MeshLambertMaterial({ color: "#24282d", side: T.DoubleSide });
    this.ground = landMaterial();
    this.trail = trailMaterial();
    this.buildCars();
    this.mode = "circuit";
    this.blend = 0;
    this.lanes = new Map();
    this.spin = 0;
    this.lean = 0;
    this.time = 0;
    this.free = { x: 0, y: 0, w: 1, h: 1 };
    this.drag();
    new ResizeObserver(() => this.resize()).observe(canvas);
  }

  // --- The road ---
  setOutline(points) {
    const xs = points.map((p) => p[0]),
      zs = points.map((p) => p[1]);
    const cx = (Math.max(...xs) + Math.min(...xs)) / 2,
      cz = (Math.max(...zs) + Math.min(...zs)) / 2;
    const n = points.length,
      raw = points.map((p) => p[2] || 0);
    // The heights are measured in steps, so they are smoothed a little.
    const high = raw.map((_, i) => {
      let s = 0,
        w = 0;
      for (let k = -5; k <= 5; k++) {
        const g = 6 - Math.abs(k);
        s += g * raw[(i + k + n) % n];
        w += g;
      }
      return s / w;
    });
    this.points = points.map((p, i) => [p[0] - cx, FLOOR + high[i] * HILL, p[1] - cz]);
    this.bridges();
    this.measure();
    this.build();
    this.aim = null;
    this.fit();
  }

  at(progress) {
    const P = this.points,
      n = P.length,
      f = (((progress % 1) + 1) % 1) * n,
      i = Math.floor(f) % n,
      t = f - Math.floor(f);
    const a = P[i],
      b = P[(i + 1) % n],
      c = P[(i + 2) % n],
      z = P[(i + n - 1) % n];
    const mix = (k) =>
      0.5 *
      (2 * a[k] +
        (b[k] - z[k]) * t +
        (2 * z[k] - 5 * a[k] + 4 * b[k] - c[k]) * t * t +
        (3 * a[k] - z[k] - 3 * b[k] + c[k]) * t ** 3);
    const slope = (k) =>
      0.5 *
      (b[k] - z[k] + 2 * (2 * z[k] - 5 * a[k] + 4 * b[k] - c[k]) * t + 3 * (3 * a[k] - z[k] - 3 * b[k] + c[k]) * t * t);
    return { x: mix(0), y: mix(1), z: mix(2), dx: slope(0), dy: slope(1), dz: slope(2) };
  }

  // Distance along the road for a moment of the lap, and back. A car takes longer for the same
  // distance in a slow corner, so the two differ.
  measure() {
    this.along = [0];
    for (let i = 1, a = this.at(0); i <= STEPS; i++) {
      const b = this.at(i / STEPS);
      this.along.push(this.along[i - 1] + Math.hypot(b.x - a.x, b.y - a.y, b.z - a.z));
      a = b;
    }
  }
  distanceAt(progress) {
    const f = (((progress % 1) + 1) % 1) * STEPS,
      i = Math.floor(f);
    return this.along[i] + (this.along[Math.min(STEPS, i + 1)] - this.along[i]) * (f - i);
  }
  momentAt(distance) {
    const all = this.along.at(-1),
      d = ((distance % all) + all) % all;
    let low = 0,
      high = STEPS;
    while (high - low > 1) {
      const m = (low + high) >> 1;
      if (this.along[m] <= d) low = m;
      else high = m;
    }
    return (low + (d - this.along[low]) / Math.max(1e-6, this.along[high] - this.along[low])) / STEPS;
  }

  // The cars are drawn larger than life, so close ones would stand inside each other. They line up
  // left and right instead, each a good half length behind the one before.
  lineUp(cars) {
    const all = this.along.at(-1),
      rows = cars.map((car) => ({ car, d: this.distanceAt(car.progress) })).sort((a, b) => b.d - a.d),
      n = rows.length;
    if (!n) return rows;
    let first = 0,
      widest = -1;
    for (let i = 0; i < n; i++) {
      const gap = i ? rows[i - 1].d - rows[i].d : rows[n - 1].d + all - rows[0].d;
      if (gap > widest) {
        widest = gap;
        first = i;
      }
    }
    const line = [...rows.slice(first), ...rows.slice(0, first).map((r) => ({ ...r, d: r.d - all }))];
    line.forEach((r, i) => {
      if (i) r.d = Math.min(r.d, line[i - 1].d - CAR * 0.56);
      r.side = i % 2 ? 1 : -1;
    });
    return line;
  }

  // Where the road crosses itself (Suzuka), the upper part becomes a bridge.
  bridges() {
    const P = this.points,
      n = P.length;
    this.open = new Set();
    for (let i = 0; i < n; i++)
      for (let j = i + 12; j < n; j++) {
        if (n - j + i < 12 || Math.hypot(P[i][0] - P[j][0], P[i][2] - P[j][2]) > ROAD * 0.6) continue;
        const top = P[i][1] >= P[j][1] ? i : j,
          low = top === i ? j : i,
          lift = Math.max(0, P[low][1] + 15 - P[top][1]);
        const before = P.map((p) => p[1]);
        for (let k = -22; k <= 22; k++) {
          const q = (top + k + n) % n;
          P[q][1] = Math.max(P[q][1], before[q] + lift * (0.5 + 0.5 * Math.cos((k / 22) * Math.PI)));
        }
        for (let k = -4; k <= 4; k++) this.open.add((top + k + n) % n);
      }
  }

  build() {
    for (const old of [...this.circuit.children]) {
      old.geometry.dispose();
      this.circuit.remove(old);
    }
    const S = Array.from({ length: STEPS }, (_, i) => {
      const p = this.at(i / STEPS),
        l = Math.hypot(p.dx, p.dz) || 1;
      return {
        ...p,
        nx: -p.dz / l,
        nz: p.dx / l,
        head: Math.atan2(p.dz, p.dx),
        open: this.open.has(Math.round((i / STEPS) * this.points.length) % this.points.length),
      };
    });
    // A band between two distances from the middle of the road.
    const band = (from, to, lift, material, pick = () => true, colour, drop = 0) => {
      const at = [],
        tint = [];
      for (let i = 0; i < STEPS; i++) {
        if (!pick(i)) continue;
        const a = S[i],
          b = S[(i + 1) % STEPS],
          p = (s, d) => [s.x + s.nx * d, s.y + (d === to && drop ? drop : lift), s.z + s.nz * d];
        at.push(...p(a, from), ...p(a, to), ...p(b, from), ...p(b, from), ...p(a, to), ...p(b, to));
        if (colour) {
          const c = new T.Color(colour(i));
          for (let k = 0; k < 6; k++) tint.push(c.r, c.g, c.b);
        }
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
    band(-ROAD / 2, ROAD / 2, 0, flat("#5b616a"));
    const line = flat("#dfe2e6");
    band(-ROAD / 2, -ROAD / 2 + 0.38, 0.1, line);
    band(ROAD / 2 - 0.38, ROAD / 2, 0.1, line);
    band(-2.6, 2.6, 0.06, flat("#4d535b", { transparent: true, opacity: 0.55 })); // rubber on the racing line
    this.drawTrail(S);
    this.drawLand();
    // Kerbs on both sides where the road bends.
    const bend = S.map((_, i) => {
      let d = S[(i + 7) % STEPS].head - S[(i + STEPS - 7) % STEPS].head;
      d = Math.atan2(Math.sin(d), Math.cos(d));
      return d;
    });
    const kerb = (this.kerb = flat("#ffffff", { vertexColors: true, transparent: true, opacity: 0 })),
      stripes = (i) => (Math.floor(i / 2) % 2 ? "#b9bdc3" : "#7c2c2f");
    band(-ROAD / 2 - 0.9, -ROAD / 2, 0.1, kerb, (i) => Math.abs(bend[i]) > 0.2, stripes);
    band(ROAD / 2, ROAD / 2 + 0.9, 0.1, kerb, (i) => Math.abs(bend[i]) > 0.2, stripes);
    // Verges, for the view from behind the car. From above they would hide a road that runs close by.
    this.verge = flat("#262b31", { transparent: true, opacity: 0 });
    for (const side of [-1, 1])
      band(side * (ROAD / 2 + 0.9), side * (ROAD / 2 + 15), -0.12, this.verge, (i) => !S[i].open, null, -5);
    for (const side of [-1, 1]) band((side * ROAD) / 2, side * (ROAD / 2 + 0.9), -0.12, this.verge, (i) => !S[i].open);
    // The walls below the road show how high it lies.
    const at = [],
      half = ROAD / 2;
    for (let i = 0; i < STEPS; i++)
      for (const side of [-half, half]) {
        const a = S[i],
          b = S[(i + 1) % STEPS],
          foot = (s) => s.y - (s.open ? 3 : 9),
          p = (s, y) => [s.x + s.nx * side, y, s.z + s.nz * side];
        at.push(
          ...p(a, a.y - 0.1),
          ...p(a, foot(a)),
          ...p(b, b.y - 0.1),
          ...p(b, b.y - 0.1),
          ...p(a, foot(a)),
          ...p(b, foot(b)),
        );
      }
    const g = new T.BufferGeometry();
    g.setAttribute("position", new T.BufferAttribute(new Float32Array(at), 3));
    g.computeVertexNormals();
    const walls = new T.Mesh(g, this.wall);
    walls.castShadow = walls.receiveShadow = true;
    this.circuit.add(walls);
    // The start line.
    const c = document.createElement("canvas");
    c.width = 16;
    c.height = 64;
    const x = c.getContext("2d");
    for (let r = 0; r < 8; r++)
      for (let k = 0; k < 2; k++) {
        x.fillStyle = (r + k) % 2 ? "#17191c" : "#fff";
        x.fillRect(k * 8, r * 8, 8, 8);
      }
    const start = new T.Mesh(
      new T.PlaneGeometry(4, ROAD).rotateX(-Math.PI / 2),
      new T.MeshBasicMaterial({ map: this.texture(c) }),
    );
    start.position.set(S[0].x, S[0].y + 0.5, S[0].z);
    start.rotation.y = -S[0].head;
    this.circuit.add(start);
  }

  texture(canvas) {
    const t = new T.CanvasTexture(canvas);
    t.colorSpace = T.SRGBColorSpace;
    t.anisotropy = 8;
    return t;
  }

  // --- The land around the road ---
  drawLand() {
    const P = this.points.filter((_, i) => i % 3 === 0 && !this.open.has(i)),
      xs = this.points.map((p) => p[0]),
      zs = this.points.map((p) => p[2]);
    const left = Math.min(...xs) - REACH,
      top = Math.min(...zs) - REACH,
      wide = Math.max(...xs) + REACH - left,
      deep = Math.max(...zs) + REACH - top;
    const g = new T.PlaneGeometry(wide, deep, LAND, LAND)
        .rotateX(-Math.PI / 2)
        .translate(left + wide / 2, 0, top + deep / 2),
      at = g.attributes.position,
      far = new Float32Array(at.count),
      high = new Float32Array(at.count);
    for (let i = 0; i < at.count; i++) {
      const x = at.getX(i),
        z = at.getZ(i);
      let sum = 0,
        all = 0,
        near = 1e9;
      for (const p of P) {
        const d = (p[0] - x) ** 2 + (p[2] - z) ** 2,
          w = 1 / (d + 90) ** 1.6;
        sum += w * p[1];
        all += w;
        if (d < near) near = d;
      }
      // Beside the road the land must not rise above it, not even between two corners of a cell.
      let roof = 1e9;
      if (near < 900)
        for (const p of this.points) if ((p[0] - x) ** 2 + (p[2] - z) ** 2 < 560) roof = Math.min(roof, p[1] - 1.6);
      far[i] = Math.sqrt(near);
      high[i] = sum / all;
      at.setY(i, Math.min(sum / all - 1.6, roof));
    }
    g.setAttribute("far", new T.BufferAttribute(far, 1));
    g.setAttribute("high", new T.BufferAttribute(high, 1));
    g.computeVertexNormals();
    const land = new T.Mesh(g, this.ground);
    land.receiveShadow = true;
    land.renderOrder = -1;
    this.circuit.add(land);
  }

  // A line of light behind the chosen car, so that it is found at once.
  drawTrail(S) {
    const at = [],
      along = [],
      all = this.along.at(-1);
    for (let i = 0; i < STEPS; i++) {
      const a = S[i],
        b = S[(i + 1) % STEPS],
        u = this.along[i] / all,
        v = this.along[i + 1] / all,
        p = (s, d) => [s.x + s.nx * d, s.y + 0.16, s.z + s.nz * d],
        h = ROAD / 2 - 0.4;
      at.push(...p(a, -h), ...p(a, h), ...p(b, -h), ...p(b, -h), ...p(a, h), ...p(b, h));
      along.push(u, u, v, v, u, v);
    }
    const g = new T.BufferGeometry();
    g.setAttribute("position", new T.BufferAttribute(new Float32Array(at), 3));
    g.setAttribute("along", new T.BufferAttribute(new Float32Array(along), 1));
    this.circuit.add(new T.Mesh(g, this.trail));
  }

  setDriver(colour) {
    this.trail.uniforms.colour.value.set(colour);
    this.halo.material.color.set(colour);
  }

  // --- The cars: every part exists once and is drawn for all cars together ---
  buildCars() {
    const shape = carShape(),
      most = 24;
    const make = (geometry, material) => {
      const m = new T.InstancedMesh(geometry, material, most);
      m.instanceMatrix.setUsage(T.DynamicDrawUsage);
      m.castShadow = true;
      m.frustumCulled = false;
      m.count = 0;
      this.scene.add(m);
      return m;
    };
    this.bodies = make(shape.body, new T.MeshStandardMaterial({ roughness: 0.32, metalness: 0.45 }));
    this.dark = make(shape.dark, new T.MeshStandardMaterial({ color: "#15171a", roughness: 0.55, metalness: 0.2 }));
    this.rings = make(shape.rings, new T.MeshLambertMaterial());
    this.halo = new T.Mesh(
      new T.TorusGeometry(15, 0.7, 8, 64).rotateX(Math.PI / 2),
      new T.MeshBasicMaterial({ color: "#ffffff" }),
    );
    this.scene.add(this.halo);
    this.dummy = new T.Object3D();
  }

  // --- The camera ---
  resize() {
    const { clientWidth: w, clientHeight: h } = this.canvas;
    if (!w || !h) return;
    this.renderer.setPixelRatio(Math.min(2, devicePixelRatio || 1));
    this.renderer.setSize(w, h, false);
    this.wide = w;
    this.tall = h;
    this.fit();
  }

  setFree(free) {
    this.free = free;
    this.fit();
  }

  // Turns the circuit so that it fills the free part of the page best, and finds the distance.
  fit() {
    if (!this.points || !this.wide) return;
    const { free } = this,
      ratio = free.w / Math.max(1, free.h);
    if (this.aim === null || this.aim === undefined || this.ratio !== ratio) {
      let best = -1;
      for (let a = 0; a < 360; a += 6) {
        const c = Math.cos((a * Math.PI) / 180),
          s = Math.sin((a * Math.PI) / 180),
          box = [1e9, -1e9, 1e9, -1e9];
        for (const [x, y, z] of this.points) {
          const u = x * c - z * s,
            v = (x * s + z * c) * Math.sin(TILT) - y * Math.cos(TILT);
          box[0] = Math.min(box[0], u);
          box[1] = Math.max(box[1], u);
          box[2] = Math.min(box[2], v);
          box[3] = Math.max(box[3], v);
        }
        const k = Math.min(ratio / (box[1] - box[0]), 1 / (box[3] - box[2]));
        if (k > best) {
          best = k;
          this.aim = (a * Math.PI) / 180;
        }
      }
      this.ratio = ratio;
    }
    const cam = new T.PerspectiveCamera(FOV, this.wide / this.tall, 5, 9000),
      p = new T.Vector3();
    const look = (d) => {
      cam.position.set(
        Math.sin(this.aim) * Math.cos(TILT) * d,
        Math.sin(TILT) * d,
        Math.cos(this.aim) * Math.cos(TILT) * d,
      );
      cam.lookAt(0, 0, 0);
      cam.updateMatrixWorld();
      cam.updateProjectionMatrix();
      const b = [1e9, -1e9, 1e9, -1e9];
      for (const [x, y, z] of this.points) {
        p.set(x, y, z).project(cam);
        const u = ((p.x + 1) / 2) * this.wide,
          v = ((1 - p.y) / 2) * this.tall;
        b[0] = Math.min(b[0], u);
        b[1] = Math.max(b[1], u);
        b[2] = Math.min(b[2], v);
        b[3] = Math.max(b[3], v);
      }
      return b;
    };
    let near = 500,
      far = 6000,
      box;
    for (let i = 0; i < 24; i++) {
      const d = (near + far) / 2;
      box = look(d);
      if (box[1] - box[0] > free.w || box[3] - box[2] > free.h) near = d;
      else far = d;
    }
    box = look(far);
    this.distance = far;
    this.shift = [(box[0] + box[1]) / 2 - (free.x + free.w / 2), (box[2] + box[3]) / 2 - (free.y + free.h / 2)];
  }

  drag() {
    const c = this.canvas;
    c.style.touchAction = "pan-y";
    c.addEventListener("pointerdown", (e) => {
      let x = e.clientX,
        y = e.clientY;
      c.setPointerCapture(e.pointerId);
      c.classList.add("held");
      const move = (e) => {
        this.spin -= (e.clientX - x) * 0.006;
        this.lean = Math.max(
          -0.5,
          Math.min(0.7, this.lean + (e.pointerType === "touch" ? 0 : (e.clientY - y) * 0.004)),
        );
        x = e.clientX;
        y = e.clientY;
      };
      const end = () => {
        c.classList.remove("held");
        c.removeEventListener("pointermove", move);
        c.removeEventListener("pointerup", end);
        c.removeEventListener("pointercancel", end);
      };
      c.addEventListener("pointermove", move);
      c.addEventListener("pointerup", end);
      c.addEventListener("pointercancel", end);
    });
  }

  // cars: [{progress, colour, tyre, me, label}] in the order of the race
  draw(cars, step = 0.016) {
    if (!this.points || !this.wide) return;
    this.time += step;
    const follow = this.mode === "car",
      { dummy } = this,
      spots = [];
    let mine = null,
      count = 0;
    this.lineUp(cars).forEach(({ car, d, side: lane }) => {
      const s = this.at(this.momentAt(d)),
        l = Math.hypot(s.dx, s.dz) || 1,
        want = lane * 2.7,
        side = this.lanes.has(car.label)
          ? this.lanes.get(car.label) + (want - this.lanes.get(car.label)) * (1 - Math.exp(-step * 3))
          : want;
      this.lanes.set(car.label, side);
      const size = CAR * (0.68 + (1 - this.blend) * (car.me ? 1.07 : 0.57));
      dummy.position.set(s.x - (s.dz / l) * side, s.y + 0.4, s.z + (s.dx / l) * side);
      dummy.rotation.set(0, -Math.atan2(s.dz, s.dx), Math.atan2(s.dy, l), "YXZ");
      dummy.scale.setScalar(size / 5.5);
      dummy.updateMatrix();
      const i = count++;
      for (const m of [this.bodies, this.dark, this.rings]) m.setMatrixAt(i, dummy.matrix);
      this.bodies.setColorAt(i, this.tint(car.colour));
      this.rings.setColorAt(i, this.tint(TYRE[car.tyre] || "#888888"));
      const spot = {
        car,
        d,
        first: car === cars[0],
        x: dummy.position.x,
        y: dummy.position.y,
        z: dummy.position.z,
        dx: s.dx / l,
        dz: s.dz / l,
        dy: s.dy / l,
      };
      spots.push(spot);
      if (car.me) mine = spot;
    });
    for (const m of [this.bodies, this.dark, this.rings]) {
      m.count = count;
      m.instanceMatrix.needsUpdate = true;
      if (m.instanceColor) m.instanceColor.needsUpdate = true;
    }
    this.halo.visible = !!mine && !follow;
    if (mine) this.halo.position.set(mine.x, mine.y + 1, mine.z);
    this.trail.uniforms.head.value = mine ? mine.d / this.along.at(-1) : -9;
    this.trail.uniforms.strength.value = 1 - this.blend;
    this.scene.fog.density = 0.0042 * this.blend;
    for (const m of [this.kerb, this.verge])
      if (m) {
        m.opacity = this.blend;
        m.visible = this.blend > 0.02;
      }
    this.move(follow ? mine : null, mine, step);
    this.renderer.render(this.scene, this.camera);
    this.place(spots, mine, follow);
  }

  tint(css) {
    this.tints ||= new Map();
    if (!this.tints.has(css)) this.tints.set(css, new T.Color(css));
    return this.tints.get(css);
  }

  // Two places to look from, and a flight between them. The one behind the car is fixed to it and
  // only turns a little late, so the bends can be felt.
  move(car, mine, step) {
    const a = this.aim + (car ? 0 : this.spin) + (calm ? 0 : Math.sin(this.time * 0.22) * 0.05),
      tilt = Math.max(0.2, Math.min(1.5, TILT + (car ? 0 : this.lean))),
      d = this.distance;
    let eye = [Math.sin(a) * Math.cos(tilt) * d, Math.sin(tilt) * d, Math.cos(a) * Math.cos(tilt) * d],
      look = [0, 0, 0],
      shift = this.shift,
      fov = FOV;
    this.blend = calm ? +!!car : Math.max(0, Math.min(1, this.blend + (car ? step : -step) / 1.3));
    if (mine) {
      const head = Math.atan2(mine.dz, mine.dx);
      if (this.blend === 0 || this.head === undefined) this.head = head;
      const off = Math.atan2(Math.sin(head - this.head), Math.cos(head - this.head));
      this.head += off * (1 - Math.exp(-step * 4.5));
      const turn = this.head + (car ? this.spin : 0),
        x = Math.cos(turn),
        z = Math.sin(turn),
        t = this.blend * this.blend * (3 - 2 * this.blend),
        { free } = this;
      const mix = (from, to) => from.map((v, i) => v + (to[i] - v) * t);
      eye = mix(eye, [mine.x - x * 36, mine.y + 11 + (car ? this.lean * 40 : 0), mine.z - z * 36]);
      look = mix(look, [mine.x + x * 30, mine.y + 2, mine.z + z * 30]);
      shift = mix(shift, [this.wide / 2 - (free.x + free.w / 2), this.tall / 2 - (free.y + free.h * 0.5)]);
      fov += (40 - FOV) * t;
    }
    const cam = this.camera;
    cam.position.set(...eye);
    cam.up.copy(up);
    cam.lookAt(...look);
    cam.fov = fov;
    cam.aspect = this.wide / this.tall;
    cam.setViewOffset(this.wide, this.tall, shift[0], shift[1], this.wide, this.tall);
  }

  // The names are ordinary page text above the canvas, so they stay sharp.
  place(spots, mine, follow) {
    const p = new T.Vector3(),
      wanted = spots
        .filter((s) => s === mine || (follow ? mine && Math.hypot(s.x - mine.x, s.z - mine.z) < 150 : s.first))
        .slice(0, 7);
    while (this.labels.children.length < 7) this.labels.append(document.createElement("span"));
    this.shown = []; // for the film, which draws them itself
    [...this.labels.children].forEach((el, i) => {
      const s = wanted[i];
      if (!s) {
        el.hidden = true;
        return;
      }
      p.set(s.x, s.y + (follow ? 3 : s === mine ? 20 : 12), s.z).project(this.camera);
      el.hidden = p.z > 1;
      if (el.textContent !== s.car.label) el.textContent = s.car.label;
      el.className = s === mine ? "me" : "";
      const x = ((p.x + 1) / 2) * this.wide,
        y = ((1 - p.y) / 2) * this.tall;
      if (!el.hidden) this.shown.push({ text: s.car.label, me: s === mine, x, y });
      el.style.transform = `translate(${x}px, ${y}px) translate(-50%, -100%)`;
    });
  }
}

// Soft lights around the cars, so that paint and carbon have something to reflect.
function studio(renderer) {
  const room = new T.Scene(),
    wall = (color, w, h, x, y, z) => {
      const m = new T.Mesh(
        new T.BoxGeometry(w, h, 0.1),
        new T.MeshBasicMaterial({ color: new T.Color(color), side: T.DoubleSide }),
      );
      m.position.set(x, y, z);
      m.lookAt(0, 0, 0);
      room.add(m);
    };
  wall("#3a4048", 60, 60, 0, 30, 0.01);
  wall("#ffffff", 26, 5, -14, 17, -8);
  wall("#cfe0ff", 5, 18, 22, 7, 6);
  wall("#15181c", 80, 30, 0, -12, 1);
  const maker = new T.PMREMGenerator(renderer),
    map = maker.fromScene(room, 0.03).texture;
  maker.dispose();
  return map;
}

// Dark land with contour lines, brighter at every fifth, that fades out away from the road.
function landMaterial() {
  const m = new T.MeshLambertMaterial({ color: "#2a2f36", transparent: true });
  m.onBeforeCompile = (s) => {
    s.vertexShader = s.vertexShader
      .replace(
        "#include <common>",
        "#include <common>\nattribute float far, high; varying float vFar; varying float vHigh;",
      )
      .replace("#include <begin_vertex>", "#include <begin_vertex>\nvFar = far; vHigh = high;");
    s.fragmentShader = s.fragmentShader
      .replace("#include <common>", "#include <common>\nvarying float vFar; varying float vHigh;")
      .replace(
        "#include <dithering_fragment>",
        `#include <dithering_fragment>
      float h = vHigh / ${CONTOUR.toFixed(1)}, step5 = h / 5.0;
      float thin = 1.0 - smoothstep(0.0, 1.3, abs(fract(h - 0.5) - 0.5) / max(1e-4, fwidth(h)));
      float bold = 1.0 - smoothstep(0.0, 1.7, abs(fract(step5 - 0.5) - 0.5) / max(1e-4, fwidth(step5)));
      gl_FragColor.rgb += vec3(0.62, 0.72, 0.85) * (0.10 * thin * smoothstep(0.7, 0.2, fwidth(h)) + 0.12 * bold);
      gl_FragColor.a *= 1.0 - smoothstep(40.0, ${REACH.toFixed(1)}, vFar);`,
      );
  };
  return m;
}

function trailMaterial() {
  return new T.ShaderMaterial({
    transparent: true,
    depthWrite: false,
    side: T.DoubleSide,
    uniforms: { head: { value: 0 }, strength: { value: 1 }, colour: { value: new T.Color("#ffffff") } },
    vertexShader:
      "attribute float along; varying float vAlong; void main() { vAlong = along; gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0); }",
    fragmentShader: `uniform float head, strength; uniform vec3 colour; varying float vAlong;
      void main() { float behind = fract(head - vAlong + 2.0); if (head < -5.0) discard; gl_FragColor = vec4(colour, strength * pow(max(0.0, 1.0 - behind / 0.16), 1.4));
        #include <colorspace_fragment>
      }`,
  });
}

// --- A Formula 1 car in metres: x is forwards, y is up ---
function carShape() {
  const join = (list) => {
    const at = [],
      normals = [];
    for (const g of list) {
      const q = g.index ? g.toNonIndexed() : g;
      at.push(...q.attributes.position.array);
      if (!q.attributes.normal) q.computeVertexNormals();
      normals.push(...q.attributes.normal.array);
    }
    const g = new T.BufferGeometry();
    g.setAttribute("position", new T.BufferAttribute(new Float32Array(at), 3));
    g.setAttribute("normal", new T.BufferAttribute(new Float32Array(normals), 3));
    return g;
  };
  // Faces that meet at a flat angle share their light, so that the bodywork looks round.
  const smooth = (g) => {
    const p = g.attributes.position,
      n = g.attributes.normal,
      near = new Map(),
      out = new Float32Array(n.array.length);
    const key = (i) => [p.getX(i), p.getY(i), p.getZ(i)].map((v) => v.toFixed(3)).join();
    for (let i = 0; i < p.count; i++) near.has(key(i)) ? near.get(key(i)).push(i) : near.set(key(i), [i]);
    for (let i = 0; i < p.count; i++) {
      const sum = [0, 0, 0],
        own = [n.getX(i), n.getY(i), n.getZ(i)];
      for (const j of near.get(key(i))) {
        const o = [n.getX(j), n.getY(j), n.getZ(j)];
        if (own[0] * o[0] + own[1] * o[1] + own[2] * o[2] > 0.5) o.forEach((v, k) => (sum[k] += v));
      }
      const l = Math.hypot(...sum) || 1;
      sum.forEach((v, k) => (out[i * 3 + k] = v / l));
    }
    g.setAttribute("normal", new T.BufferAttribute(out, 3));
    return g;
  };
  const box = (l, h, w, x, y, z = 0) => new T.BoxGeometry(l, h, w).translate(x, y, z);
  // A body through cross-sections [x, half width at the bottom, half width at the top, low, high].
  const loft = (sections, z = 0) => {
    const ring = ([x, b, t, low, high]) => {
      const m = low + (high - low) * 0.62;
      return [
        [x, low, -b],
        [x, m, -Math.max(b, t)],
        [x, high, -t * 0.62],
        [x, high, t * 0.62],
        [x, m, Math.max(b, t)],
        [x, low, b],
      ].map((p) => [p[0], p[1], p[2] + z]);
    };
    const at = [],
      rings = sections.map(ring),
      tri = (a, b, c) => at.push(...a, ...b, ...c);
    for (let s = 0; s < rings.length - 1; s++)
      for (let k = 0; k < 6; k++) {
        const a = rings[s][k],
          b = rings[s][(k + 1) % 6],
          c = rings[s + 1][k],
          d = rings[s + 1][(k + 1) % 6];
        tri(a, c, b);
        tri(b, c, d);
      }
    for (const [r, turn] of [
      [rings[0], 1],
      [rings.at(-1), 0],
    ])
      for (let k = 1; k < 5; k++) turn ? tri(r[0], r[k], r[k + 1]) : tri(r[0], r[k + 1], r[k]);
    const g = new T.BufferGeometry();
    g.setAttribute("position", new T.BufferAttribute(new Float32Array(at), 3));
    g.computeVertexNormals();
    return smooth(g);
  };
  const body = join([
    loft([
      [2.55, 0.1, 0.1, 0.16, 0.3],
      [1.7, 0.2, 0.2, 0.2, 0.52],
      [0.75, 0.36, 0.36, 0.14, 0.68],
      [0.1, 0.42, 0.42, 0.12, 0.62],
    ]),
    loft([
      [-0.55, 0.4, 0.4, 0.12, 0.66],
      [-0.75, 0.38, 0.22, 0.12, 1.02],
      [-1.5, 0.3, 0.14, 0.12, 0.86],
      [-2.5, 0.12, 0.07, 0.2, 0.5],
    ]),
    loft(
      [
        [0.35, 0.2, 0.2, 0.2, 0.58],
        [-0.2, 0.3, 0.32, 0.12, 0.62],
        [-1.2, 0.26, 0.24, 0.12, 0.5],
        [-2, 0.1, 0.1, 0.12, 0.3],
      ],
      0.56,
    ),
    loft(
      [
        [0.35, 0.2, 0.2, 0.2, 0.58],
        [-0.2, 0.3, 0.32, 0.12, 0.62],
        [-1.2, 0.26, 0.24, 0.12, 0.5],
        [-2, 0.1, 0.1, 0.12, 0.3],
      ],
      -0.56,
    ),
    box(0.3, 0.04, 1.86, 2.42, 0.22),
    box(0.36, 0.05, 1.12, -2.55, 0.95),
  ]);
  const wheels = [
    [1.62, 0.34, 0.8, 0.3],
    [1.62, 0.34, -0.8, 0.3],
    [-1.75, 0.36, 0.77, 0.4],
    [-1.75, 0.36, -0.77, 0.4],
  ];
  const dark = join([
    ...wheels.map(([x, r, z, w]) => new T.CylinderGeometry(r, r, w, 20).rotateX(Math.PI / 2).translate(x, r, z)),
    box(3.3, 0.07, 1.5, -0.7, 0.09),
    box(0.5, 0.04, 1.9, 2.52, 0.14),
    box(0.66, 0.24, 0.03, 2.45, 0.22, 0.94),
    box(0.66, 0.24, 0.03, 2.45, 0.22, -0.94),
    box(0.58, 0.58, 0.03, -2.5, 0.72, 0.58),
    box(0.58, 0.58, 0.03, -2.5, 0.72, -0.58),
    box(0.34, 0.05, 1.1, -2.62, 0.78),
    box(0.3, 0.5, 0.06, -2.4, 0.6),
    loft([
      [0.12, 0.3, 0.3, 0.55, 0.64],
      [-0.56, 0.3, 0.3, 0.55, 0.66],
    ]),
    new T.TorusGeometry(0.3, 0.045, 6, 18, Math.PI)
      .rotateX(Math.PI / 2)
      .rotateY(Math.PI / 2)
      .translate(-0.12, 0.88, 0),
    box(0.05, 0.3, 0.05, 0.18, 0.74),
  ]);
  const rings = join(
    wheels.map(([x, r, z, w]) =>
      new T.TorusGeometry(r * 0.74, 0.02, 6, 26).translate(x, r, z + Math.sign(z) * (w / 2 + 0.01)),
    ),
  );
  return { body, dark, rings };
}
