// The opening: the car in the dark. Scrolling moves the camera from part to part, and each part can be tried out.
import * as T from "./lib/three.js";
import { Car, TYRES } from "./car.js";
import { Studio } from "./studio.js";
import { Engine, gearOf } from "./sound.js";
import { Air, Smoke, skinPressure, feelPressure } from "./air.js";

const $ = (id) => document.getElementById(id),
  clamp = (v, a = 0, b = 1) => Math.min(b, Math.max(a, v)),
  mix = (a, b, t) => a + (b - a) * t,
  ease = (t) => t * t * (3 - 2 * t);
const calm = matchMedia("(prefers-reduced-motion: reduce)").matches;
export const PAINTS = [
  ["Silver", "#aab2bd"],
  ["Red", "#c4121f"],
  ["Papaya", "#ff7a00"],
  ["Green", "#0b6b52"],
  ["Blue", "#1d3fd1"],
  ["Pink", "#ff6fae"],
  ["Black", "#17191c"],
];

// Where the camera stands for each chapter: eye, what it looks at, field of view. Narrow: for a phone held upright.
const VIEWS = {
  start: {
    eye: [5.9, 1.05, 5.0],
    look: [0.2, 0.42, 0],
    fov: 30,
    narrow: { eye: [6.6, 1.9, 7.4], look: [0.3, 0.1, 0], fov: 38 },
  },
  apart: {
    eye: [6.6, 3.5, 6.6],
    look: [0, 0.5, 0],
    fov: 32,
    narrow: { eye: [9.4, 6.4, 10.6], look: [0.35, 0.45, 0], fov: 44 },
  },
  smoke: {
    eye: [2.6, 1.7, 8.2],
    look: [0.1, 0.5, 0],
    fov: 33,
    narrow: { eye: [5.4, 2.3, 8.0], look: [0.2, 0.0, 0], fov: 40 },
  },
  wings: {
    eye: [-5.0, 1.75, 3.5],
    look: [-1.55, 0.66, 0.1],
    fov: 27,
    narrow: { eye: [-6.0, 2.2, 4.0], look: [-1.8, 0.35, 0], fov: 36 },
  },
  floor: {
    eye: [4.6, -3.0, 4.4],
    look: [0.1, 0.1, 0],
    fov: 36,
    narrow: { eye: [3.8, -4.4, 3.4], look: [0, -0.2, 0], fov: 46 },
  },
  brakes: {
    eye: [3.0, 0.78, 2.9],
    look: [1.66, 0.4, 0.72],
    fov: 24,
    narrow: { eye: [3.7, 0.9, 3.4], look: [1.68, 0.2, 0.7], fov: 34 },
  },
  power: {
    eye: [-3.4, 2.1, 5.0],
    look: [-0.55, 0.5, 0],
    fov: 27,
    narrow: { eye: [-4.4, 3.0, 6.4], look: [-0.6, 0.1, 0], fov: 36 },
  },
  tyres: {
    eye: [-3.5, 0.9, 4.2],
    look: [-1.62, 0.42, 0.75],
    fov: 25,
    narrow: { eye: [-3.9, 1.0, 4.0], look: [-1.7, 0.18, 0.7], fov: 33 },
  },
  behind: {
    eye: [-7.6, 2.1, 3.7],
    look: [0, 0.5, 0],
    fov: 34,
    narrow: { eye: [-11.5, 2.7, 2.7], look: [0, -0.35, -0.2], fov: 42 },
  },
};
const NAMES = Object.keys(VIEWS);
const HOTSPOTS = [
  ["Front wing", "wings", "front", [2.45, 0.35, 0.55]],
  ["Floor", "floor", "floor", [0.1, 0.05, 0.72]],
  ["Brakes", "brakes", "arms", [1.7, 0.36, 1.45]],
  ["Engine and battery", "power", "cover", [-0.55, 1.6, 0]],
  ["Tyres", "tyres", "arms", [-1.7, 0.75, 1.45]],
  ["Rear wing", "wings", "rear", [-2.05, 0.98, 0]],
  ["Halo", null, "halo", [0.6, 1.42, 0]],
];

export class Inside {
  constructor(section, facts) {
    this.section = section;
    this.facts = facts;
    this.canvas = $("car-canvas");
    this.now = 0;
    this.state = {
      mode: 0,
      speed: 300,
      wear: 12,
      tyre: "medium",
      gap: 10,
      brake: 0,
      boost: 0,
      ghost: 0,
      pressure: 0,
      road: 0,
      apart: 0,
    };
    this.turn = 0;
    this.tilt = 0;
    this.push = 0;
    this.alive = false;
    this.time = 0;
    this.air = {};
    this.want = {};
    this.wand = { x: 0.6, y: 0.62, z: 0.3 };
    this.roll = 40;
    this.studio = new Studio(this.canvas);
    this.studio.sharp = innerWidth < 760 ? 1.75 : 1.8;
    this.studio.reflect = innerWidth >= 760;
    this.studio.resize();
    this.car = new Car({ paint: PAINTS[0][1] });
    this.studio.scene.add(this.car.root);
    this.internals();
    this.roadway();
    for (const m of Object.values(this.car.materials)) if (m.isMeshStandardMaterial) feelPressure(m);
    this.smoke = new Smoke(innerWidth < 760 ? 90 : 170);
    this.studio.scene.add(this.smoke.mesh);
    this.wake = this.wakeLines();
    this.studio.scene.add(this.wake);
    this.engine = new Engine();
    this.controls();
    this.listen();
    new IntersectionObserver(([e]) => {
      this.alive = e.isIntersecting;
      if (this.alive) this.start();
    }).observe(this.canvas);
    Promise.all([Air.load("corner"), Air.load("straight")])
      .then(([a, b]) => {
        this.air = { corner: a, straight: b };
        skinPressure.field.value = a.texture;
        this.seeded = null;
      })
      .catch(() => {});
  }

  // --- Things that are only seen when the skin turns to glass ---
  internals() {
    const g = (this.inner = new T.Group()),
      metal = (c, r = 0.35) => new T.MeshStandardMaterial({ color: c, roughness: r, metalness: 0.9 }),
      glow = (c, v) =>
        new T.MeshStandardMaterial({ color: "#0b0d10", roughness: 0.4, emissive: c, emissiveIntensity: v });
    const steel = metal("#9a9fa6"),
      dark = metal("#2b2e33", 0.5),
      copper = metal("#c0703a", 0.3);
    this.cell = glow("#3f7bff", 1.4);
    this.fire = glow("#ff5a1a", 1.2);
    this.motor = glow("#3f7bff", 1);
    const add = (geo, m, x = 0, y = 0, z = 0) => {
        const q = new T.Mesh(geo, m);
        q.position.set(x, y, z);
        g.add(q);
        return q;
      },
      along = (r, l, x, y, z, m, R = r) => add(new T.CylinderGeometry(r, R, l, 36).rotateZ(Math.PI / 2), m, x, y, z);
    const pipe = (pts, r, m) =>
      add(new T.TubeGeometry(new T.CatmullRomCurve3(pts.map((q) => new T.Vector3(...q))), 26, r, 12), m);
    // Battery: glowing cells between plates
    for (let i = 0; i < 11; i++) add(new T.BoxGeometry(0.026, 0.2, 0.4), dark, -0.06 - i * 0.042, 0.23);
    for (let i = 0; i < 10; i++) add(new T.BoxGeometry(0.013, 0.17, 0.37), this.cell, -0.081 - i * 0.042, 0.23);
    // Engine: six cylinders in a V, trumpets on top, hot pipes at the sides that meet at the turbo
    add(new T.BoxGeometry(0.46, 0.17, 0.2), dark, -0.8, 0.24);
    along(0.045, 0.52, -0.8, 0.165, 0, steel);
    for (const side of [-1, 1]) {
      const bank = add(new T.BoxGeometry(0.44, 0.17, 0.12), steel, -0.8, 0.37, side * 0.105);
      bank.rotation.x = side * 0.78;
      const lid = add(new T.BoxGeometry(0.45, 0.035, 0.135), dark, -0.8, 0.437, side * 0.172);
      lid.rotation.x = side * 0.78;
      for (let i = 0; i < 3; i++) {
        const x = -0.66 - i * 0.14;
        add(
          new T.CylinderGeometry(0.036, 0.024, 0.09, 24, 1, true),
          Object.assign(steel.clone(), { side: T.DoubleSide }),
          x,
          0.5,
          side * 0.05,
        );
        pipe(
          [
            [x, 0.36, side * 0.19],
            [x - 0.02, 0.3, side * 0.27],
            [x - 0.1, 0.27, side * 0.27],
            [-1.06, 0.33, side * 0.2],
            [-1.14, 0.41, side * 0.06],
          ],
          0.0165,
          this.fire,
        );
      }
    }
    along(0.085, 0.1, -1.16, 0.43, 0, steel, 0.06);
    add(new T.TorusGeometry(0.075, 0.028, 14, 40).rotateY(Math.PI / 2), this.fire, -1.23, 0.43);
    pipe(
      [
        [-1.24, 0.43, 0],
        [-1.6, 0.43, 0],
        [-2.1, 0.4, 0],
      ],
      0.045,
      steel,
    );
    // Electric motor beside the engine, then gearbox and shafts to the wheels
    along(0.07, 0.03, -0.55, 0.2, 0.2, steel);
    along(0.07, 0.03, -0.77, 0.2, 0.2, steel);
    for (let i = 0; i < 9; i++)
      add(
        new T.TorusGeometry(0.056, 0.0085, 8, 40).rotateY(Math.PI / 2),
        i % 2 ? this.motor : copper,
        -0.58 - i * 0.02,
        0.2,
        0.2,
      );
    along(0.09, 0.5, -1.34, 0.27, 0, dark, 0.12);
    for (const z of [-1, 1])
      pipe(
        [
          [-1.6, 0.3, 0],
          [-1.65, 0.32, z * 0.3],
          [-1.7, 0.35, z * 0.72],
        ],
        0.016,
        steel,
      );
    this.flow = [
      [
        [-0.3, 0.24, 0.2],
        [-0.4, 0.2, 0.25],
        [-0.55, 0.2, 0.2],
        [-0.77, 0.2, 0.2],
        [-1.05, 0.22, 0.1],
        [-1.6, 0.3, 0],
      ],
      [
        [-0.8, 0.165, 0],
        [-1.2, 0.22, 0],
        [-1.6, 0.3, 0],
      ],
      [
        [-1.6, 0.3, 0],
        [-1.65, 0.32, 0.3],
        [-1.7, 0.35, 0.72],
      ],
      [
        [-1.6, 0.3, 0],
        [-1.65, 0.32, -0.3],
        [-1.7, 0.35, -0.72],
      ],
    ].map((p) => new T.CatmullRomCurve3(p.map((q) => new T.Vector3(...q))));
    this.sparks = new T.InstancedMesh(
      new T.SphereGeometry(0.012, 8, 6),
      new T.MeshBasicMaterial({ color: "#bcd3ff", blending: T.AdditiveBlending, transparent: true, depthTest: false }),
      90,
    );
    this.sparks.frustumCulled = false;
    this.sparks.renderOrder = 7;
    g.add(this.sparks);
    g.visible = false;
    this.car.root.add(g);
    // The glow around a hot brake
    const c = Object.assign(document.createElement("canvas"), { width: 128, height: 128 }),
      x = c.getContext("2d"),
      r = x.createRadialGradient(64, 64, 0, 64, 64, 64);
    r.addColorStop(0, "rgb(255 120 40 / .8)");
    r.addColorStop(0.35, "rgb(255 80 20 / .28)");
    r.addColorStop(1, "rgb(255 60 10 / 0)");
    x.fillStyle = r;
    x.fillRect(0, 0, 128, 128);
    this.halo = new T.Mesh(
      new T.PlaneGeometry(1.5, 1.5),
      new T.MeshBasicMaterial({
        map: new T.CanvasTexture(c),
        transparent: true,
        opacity: 0,
        blending: T.AdditiveBlending,
        depthWrite: false,
        depthTest: false,
      }),
    );
    this.halo.renderOrder = 8;
    this.studio.scene.add(this.halo);
  }

  // The car behind, for the chapter about dirty air
  rival() {
    this.second = new Car({ paint: "#c4121f", tyre: "hard", number: "8" });
    this.second.root.visible = false;
    this.studio.scene.add(this.second.root);
  }

  // Dashes on the road that run past when the car drives
  roadway() {
    const m = (this.dashes = new T.InstancedMesh(
      new T.PlaneGeometry(1, 0.012).rotateX(-Math.PI / 2),
      new T.MeshBasicMaterial({
        color: "#aebccd",
        transparent: true,
        opacity: 0,
        depthWrite: false,
        blending: T.AdditiveBlending,
      }),
      150,
    ));
    m.frustumCulled = false;
    m.renderOrder = 4;
    this.dash = Array.from({ length: 150 }, (_, i) => ({
      x: Math.random() * 30 - 15,
      z: (Math.random() < 0.5 ? -1 : 1) * (1.15 + Math.random() ** 1.6 * 6),
      l: 0.6 + Math.random() * 1.8,
    }));
    this.studio.scene.add(m);
  }

  // The wake: air that the car in front has slowed down and stirred up. It widens and calms down with distance.
  wakeLines() {
    const n = 1500,
      g = new T.InstancedMesh(
        new T.PlaneGeometry(1, 1),
        new T.ShaderMaterial({
          transparent: true,
          depthWrite: false,
          blending: T.AdditiveBlending,
          uniforms: { time: { value: 0 }, alpha: { value: 0 } },
          vertexShader: `attribute vec4 seed; uniform float time; varying vec2 vAt; varying float vFar;
        void main() { float life = fract(seed.x + time * .055), far = life * 24.; float w = .55 + .42 * sqrt(far), h = .5 + .35 * sqrt(far); float swirl = seed.w * 6.28 + time * (2.2 + seed.y * 2.) - far * .5;
          vec3 c = vec3(-2.2 - far, .1 + h * seed.y, (seed.z - .5) * 2. * w); c.yz += vec2(sin(swirl), cos(swirl)) * (.05 + .10 * seed.w) * sqrt(min(1., far)); c.y = max(c.y, .03);
          vec4 a = viewMatrix * vec4(c, 1.), b = viewMatrix * vec4(c + vec3(.5 + .4 * seed.w, .02 * sin(swirl), .1 * cos(swirl)), 1.); vec2 d = normalize(b.xy - a.xy); vec2 p = position.xy; vec4 q = mix(a, b, p.x + .5); q.xy += vec2(-d.y, d.x) * p.y * .014; vAt = p; vFar = far; gl_Position = projectionMatrix * q; }`,
          fragmentShader: `uniform float alpha; varying vec2 vAt; varying float vFar; void main() { float a = alpha * (1. - 4. * vAt.x * vAt.x) * (1. - 4. * vAt.y * vAt.y) * exp(-vFar * .115) * smoothstep(0., .6, vFar); vec3 c = mix(vec3(1., .45, .14), vec3(.35, .5, .95), smoothstep(0., 14., vFar)); gl_FragColor = vec4(c * a, a); }`,
        }),
        n,
      );
    const seed = new Float32Array(n * 4).map(() => Math.random());
    g.geometry.setAttribute("seed", new T.InstancedBufferAttribute(seed, 4));
    g.frustumCulled = false;
    g.renderOrder = 6;
    g.visible = false;
    return g;
  }

  // --- What the visitor can do ---
  controls() {
    const s = this.state;
    $("paints").innerHTML = PAINTS.map(
      ([n, c], i) =>
        `<button type="button" aria-label="${n}" title="${n}" aria-pressed="${!i}" style="--c:${c}"></button>`,
    ).join("");
    [...$("paints").children].forEach((b, i) =>
      b.addEventListener("click", () => {
        this.car.setPaint(PAINTS[i][1]);
        [...$("paints").children].forEach((o) => o.setAttribute("aria-pressed", o === b));
      }),
    );
    const hold = (id, key) => {
      const b = $(id),
        on = (v) => () => {
          this.want[key] = v;
          b.classList.toggle("held", v);
        };
      b.addEventListener("pointerdown", (e) => {
        b.setPointerCapture(e.pointerId);
        on(true)();
      });
      for (const e of ["pointerup", "pointercancel", "lostpointercapture", "blur"]) b.addEventListener(e, on(false));
      b.addEventListener("keydown", (e) => {
        if (e.key === " " || e.key === "Enter") {
          e.preventDefault();
          on(true)();
        }
      });
      b.addEventListener("keyup", on(false));
      b.addEventListener("contextmenu", (e) => e.preventDefault());
    };
    $("sound").addEventListener("click", () => {
      const on = this.engine.toggle();
      $("sound").setAttribute("aria-pressed", on);
      $("sound").textContent = on ? "Sound on" : "Sound off";
    });
    hold("drive", "drive");
    hold("brake", "brake");
    hold("boost", "boost");
    $("mode").addEventListener("click", (e) => {
      const b = e.target.closest("button");
      if (!b) return;
      this.want.mode = +b.dataset.mode;
      [...$("mode").children].forEach((o) => o.setAttribute("aria-pressed", o === b));
      this.says();
    });
    $("pressure").addEventListener("click", () => {
      this.want.pressure = !this.want.pressure;
      $("pressure").setAttribute("aria-pressed", !!this.want.pressure);
    });
    const slide = (id, key) =>
      $(id).addEventListener("input", () => {
        s[key] = +$(id).value;
        this.says();
      });
    slide("floor-speed", "speed");
    slide("tyre-age", "wear");
    slide("gap", "gap");
    $("compound").addEventListener("click", (e) => {
      const b = e.target.closest("button");
      if (!b) return;
      s.tyre = b.dataset.tyre;
      this.car.setTyre(s.tyre);
      [...$("compound").children].forEach((o) => o.setAttribute("aria-pressed", o === b));
      this.says();
    });
    this.says();
  }

  // The words and numbers beside the controls
  says() {
    const s = this.state,
      share = (s.speed / 300) ** 2;
    $("floor-speed-says").textContent = `${s.speed} km/h`;
    $("floor-force").textContent = `${Math.round(100 * share)}%`;
    $("floor-bar").style.setProperty("--v", share);
    $("mode-says").textContent = this.want.mode
      ? "The flaps lie flat. The air slips past, and the car runs faster down the straight. It has little grip now."
      : "The flaps stand up. They throw the air upwards, and the air pushes the car down. It can corner faster.";
    const lost = this.facts?.lost?.(s.tyre, s.wear);
    $("tyre-age-says").textContent = `${s.wear} lap${s.wear === 1 ? "" : "s"}`;
    if (lost != null) $("tyre-lost").textContent = `${lost < 0 ? "−" : "+"}${Math.abs(lost).toFixed(1)} s`;
    $("tyre-where").textContent = this.facts ? `a lap against a new one, in ${this.facts.place}` : "";
    const g = s.gap;
    $("gap-says").textContent = `${g} metres`;
    const kept = g <= 10 ? 80 : Math.min(97, 80 + (g - 10));
    $("gap-force").textContent = g < 10 ? "under 80%" : g <= 20 ? `about ${Math.round(kept)}%` : "over 90%";
    $("gap-bar").style.setProperty("--v", kept / 100);
  }
  know(facts) {
    this.facts = facts;
    this.says();
  }

  listen() {
    const c = this.canvas;
    let from = null;
    c.addEventListener("pointerdown", (e) => {
      if (this.chapter === "smoke") {
        const r = c.getBoundingClientRect();
        this.mouse = [((e.clientX - r.left) / r.width) * 2 - 1, 1 - ((e.clientY - r.top) / r.height) * 2];
        return this.moveWand();
      }
      from = { x: e.clientX, y: e.clientY, turn: this.turn, tilt: this.tilt };
      if (e.pointerType === "mouse") c.setPointerCapture(e.pointerId);
    });
    c.addEventListener("pointermove", (e) => {
      const r = c.getBoundingClientRect();
      this.mouse = [((e.clientX - r.left) / r.width) * 2 - 1, 1 - ((e.clientY - r.top) / r.height) * 2];
      if (this.chapter === "smoke") return this.moveWand();
      if (from) {
        this.turn = from.turn - (e.clientX - from.x) * 0.0062;
        if (e.pointerType === "mouse") this.tilt = clamp(from.tilt + (e.clientY - from.y) * 0.004, -0.25, 0.8);
        this.touched = true;
      }
    });
    for (const n of ["pointerup", "pointercancel"]) c.addEventListener(n, () => (from = null));
    addEventListener("scroll", () => this.scrolled(), { passive: true });
    addEventListener("resize", () => this.scrolled());
    this.chapters = [...this.section.querySelectorAll(".chapter")];
    this.rail = [...$("rail").querySelectorAll("a")];
    $("hotspots").innerHTML = HOTSPOTS.map(([n, to]) => (to ? `<a href="#${to}">${n}</a>` : `<span>${n}</span>`)).join(
      "",
    );
    this.spots = [...$("hotspots").children];
    this.scrolled();
    this.now = this.goal;
  }

  scrolled() {
    const mid = innerHeight / 2,
      r = this.chapters.map((c) => c.getBoundingClientRect()),
      at = r.map((q) => q.top + q.height / 2);
    let g = 0;
    for (let i = 0; i < at.length - 1; i++) if (at[i] <= mid) g = i + clamp((mid - at[i]) / (at[i + 1] - at[i]));
    if (at.at(-1) <= mid) g = at.length - 1;
    // The camera rests on each part and travels in the second half of the way.
    const i = Math.floor(g),
      f = g - i;
    this.goal = i + ease(clamp((f - 0.22) / 0.56));
    const here = NAMES[Math.round(this.goal)];
    if (here !== this.chapter) {
      this.chapter = here;
      this.section.dataset.at = here;
      this.turnBack = true;
      this.rail.forEach((a) => {
        const on = a.hash === `#${here}`;
        a.toggleAttribute("aria-current", on);
        if (on && $("rail").scrollWidth > $("rail").clientWidth)
          $("rail").scrollTo({ left: a.offsetLeft - 60, behavior: calm ? "auto" : "smooth" });
      });
      this.chapters.forEach((c) => c.classList.toggle("on", c.id === here));
      this.canvas.style.touchAction = "pan-y";
    }
  }

  // The wand moves on the plane through the middle of the car that faces the camera.
  moveWand() {
    if (!this.mouse) return;
    const cam = this.studio.camera,
      p = new T.Vector3(this.mouse[0], this.mouse[1], 0.5).unproject(cam).sub(cam.position).normalize(),
      plane = this.wand.depth ?? 0.35,
      t = (plane - cam.position.z) / p.z,
      q = cam.position.clone().addScaledVector(p, t);
    this.wand.x = clamp(q.x, -3.6, 3.4);
    this.wand.y = clamp(q.y, 0.03, 1.4);
    this.wand.z = plane;
    this.used = true;
    this.seeded = null;
  }

  seeds(chapter) {
    const L = this.smoke.lines,
      out = [],
      k = (i) => i / (L - 1);
    if (chapter === "smoke") {
      // a small ring of nozzles where the pointer is, and a few quiet lines around the car
      const n = Math.round(L * 0.55),
        w = this.wand;
      for (let i = 0; i < n; i++) {
        const r = 0.17 * Math.sqrt((i + 0.5) / n),
          a = i * 2.39996;
        out.push([w.x, Math.max(0.02, w.y + r * Math.sin(a)), w.z + r * 1.5 * Math.cos(a), 0.45]);
      }
      for (let i = 0; out.length < L; i++) {
        const t = i / (L - n);
        out.push([3.5, 0.06 + 1.15 * ((i * 0.618034) % 1), -1.1 + 2.2 * t, 0.02]);
      }
    } else if (chapter === "wings")
      for (let i = 0; i < L; i++)
        out.push(
          i % 5 < 4
            ? [-1.42, 0.66 + 0.42 * ((i * 0.618034) % 1), -0.6 + 1.2 * k(i), 0.42]
            : [3.3, 0.05 + 0.4 * ((i * 0.618034) % 1), -0.9 + 1.8 * k(i), 0.02],
        );
    else if (chapter === "floor")
      for (let i = 0; i < L; i++) out.push([0.9, 0.03 + 0.012 * (i % 3), -0.66 + 1.32 * k(i), 0.4]);
    else if (chapter === "behind")
      for (let i = 0; i < L; i++) out.push([3.4, 0.08 + 1.1 * ((i * 0.618034) % 1), -1 + 2 * k(i), 0.02]);
    else
      for (let i = 0; i < L; i++) out.push([3.4, 0.05 + 1.2 * ((i * 0.618034) % 1) ** 1.3, -1.15 + 2.3 * k(i), 0.02]);
    return out;
  }

  start() {
    if (this.running) return;
    this.running = true;
    this.before = performance.now();
    requestAnimationFrame((t) => this.frame(t));
  }
  frame(t) {
    if (!this.alive || document.hidden) {
      this.running = false;
      this.engine.set(0, 0);
      if (document.hidden)
        document.addEventListener("visibilitychange", () => this.alive && this.start(), { once: true });
      return;
    }
    requestAnimationFrame((q) => this.frame(q));
    const dt = clamp((t - this.before) / 1000, 0, 0.05);
    this.before = t;
    this.advance(dt);
    this.draw();
    // On a slow machine the picture gets a little coarser instead of jerky.
    this.slow = (this.slow ?? 0) * 0.95 + (dt > 0.034 ? 0.05 : 0);
    if (this.slow > 0.7 && (this.studio.reflect || this.studio.sharp > 0.8)) {
      if (this.studio.reflect) this.studio.reflect = false;
      else this.studio.sharp *= 0.8;
      this.studio.resize();
      this.slow = 0;
    }
  }

  advance(dt) {
    const s = this.state,
      w = this.want,
      c = this.chapter,
      to = (k, v, rate = 4) => (s[k] += (v - s[k]) * (1 - Math.exp(-rate * dt)));
    this.time += dt;
    this.now += (this.goal - this.now) * (1 - Math.exp(-(calm ? 40 : 5.5) * dt));
    const near = (n) => clamp(1 - Math.abs(this.now - NAMES.indexOf(n)) * 1.6);
    if (this.turnBack) {
      this.turn *= Math.exp(-3 * dt);
      this.tilt *= Math.exp(-3 * dt);
      if (Math.abs(this.turn) < 0.002) this.turnBack = false;
    }
    to("mode", c === "wings" ? (w.mode ?? 0) : c === "start" && this.v > 200 ? 1 : 0, 5);
    s.apart = ease(near("apart"));
    to("ghost", c === "power" ? 1 : 0, 4);
    to("pressure", (c === "smoke" && w.pressure) || c === "floor" ? 1 : 0, 4);
    this.drive(dt, w, c);
    this.stop(dt, w, c);
    this.electric(dt, w, c);
    const running =
      c === "start"
        ? (this.v ?? 0) / 320
        : c === "brakes"
          ? this.b.v / 320
          : ({ smoke: 0.55, wings: 0.75, floor: s.speed / 320, behind: 0.7, power: 0.2 + 0.8 * s.boost }[c] ?? 0);
    to("road", running, 5);
    const metres = s.road * 26 * dt;
    this.car.roll(metres);
    if (this.second?.root.visible) this.second.roll(metres);
    this.metres = metres;
    const pace = c === "brakes" ? this.b.v * (w.brake || this.b.done ? 1 : 0) : c === "start" ? this.v : 0;
    this.push =
      (this.push || 0) +
      (((c === "start" && w.drive) || (c === "brakes" && this.b.done && !w.brake) ? 1 : 0) - (this.push || 0)) * 0.2;
    this.engine.set(pace, this.push);
    this.shake = c === "start" ? running ** 2 : 0;
  }

  // Hold to accelerate: a simple car with 750 kW, 800 kg, grip and drag.
  drive(dt, w, c) {
    this.v ??= 0;
    const v = this.v / 3.6,
      on = w.drive && c === "start";
    const pull = Math.min(800 * 9.81 * (1.25 + 1.6 * (v / 90) ** 2), 750e3 / Math.max(6, v)),
      drag = 0.62 * (this.state.mode > 0.5 ? 0.62 : 1) * v * v;
    this.v = clamp(this.v + ((on ? pull - drag : v > 0.3 ? -drag - 6500 : 0) / 800) * 3.6 * dt, 0, 345);
    const show = c === "start" && this.v > 1;
    $("speedo").classList.toggle("on", show);
    if (show || this.v) {
      $("speedo-v").textContent = Math.round(this.v);
      $("speedo-gear").textContent = gearOf(this.v).gear;
    }
  }

  // Hold to brake: 320 to 80 km/h. How much of the energy goes into the battery and how much into heat.
  stop(dt, w, c) {
    const b = (this.b ??= { v: 320, heat: 0, metres: 0, saved: 0, burnt: 0, time: 0 }),
      v = b.v / 3.6,
      m = 800;
    if (c === "brakes" && w.brake && b.v > 80 && !b.done) {
      const a = 9.81 * (1.7 + 3.5 * (b.v / 320) ** 2),
        next = Math.max(80 / 3.6, v - a * dt),
        lost = 0.5 * m * (v * v - next * next),
        saved = Math.min(350e3 * dt, lost);
      b.metres += ((v + next) / 2) * dt;
      b.time += dt;
      b.v = next * 3.6;
      b.saved += saved;
      b.burnt += lost - saved;
      if (b.v <= 80.01) b.done = true;
    } else if (c === "brakes" && !w.brake && (b.done || b.v < 319.9)) {
      // back up to speed, for the next try
      b.v = Math.min(320, b.v + 95 * dt);
      if (b.v >= 320) Object.assign(b, { done: false, metres: 0, saved: 0, burnt: 0, time: 0 });
      else if (b.v > 110) b.done = true;
    }
    const hot = w.brake && b.v > 80 && c === "brakes";
    b.heat += ((hot ? 1 : 0) - b.heat) * (1 - Math.exp(-(hot ? 1.5 : 0.42) * dt));
    this.car.setHeat(b.heat);
    if (c !== "brakes") return;
    $("brake-v").textContent = Math.round(b.v);
    if (hot || b.done) {
      $("brake-m").textContent = `${Math.round(b.metres)} m`;
      $("brake-saved").textContent = `${(b.saved / 1e6).toFixed(1)} MJ`;
      $("brake-burnt").textContent = `${(b.burnt / 1e6).toFixed(1)} MJ`;
    }
    $("brake-heat").textContent = `${Math.round((450 + 620 * b.heat) / 10) * 10} °C`;
  }

  electric(dt, w, c) {
    const s = this.state;
    this.left ??= 24.3;
    if (c === "power") {
      if (w.boost && this.left > 0) this.left = Math.max(0, this.left - dt * 2);
      else if (!w.boost) this.left = Math.min(24.3, this.left + dt * 5);
    }
    const on = c === "power" && w.boost && this.left > 0;
    s.boost += ((on ? 1 : 0) - s.boost) * (1 - Math.exp(-6 * dt));
    if (c !== "power") return;
    $("boost-kw").textContent = Math.round(400 + 350 * s.boost);
    $("boost-left").textContent = `${this.left.toFixed(1)} s`;
    $("boost-bar").style.setProperty("--v", this.left / 24.3);
  }

  draw() {
    const S = this.studio,
      s = this.state,
      narrow = S.camera.aspect < 0.9,
      i = Math.min(NAMES.length - 2, Math.floor(this.now)),
      f = this.now - i,
      follow = -3.9 - (this.behind ?? 10),
      get = (n) => {
        const v = narrow ? VIEWS[n].narrow : VIEWS[n];
        return n === "behind"
          ? { ...v, eye: [v.eye[0] + follow, v.eye[1], v.eye[2]], look: [follow, v.look[1], v.look[2]] }
          : v;
      },
      a = get(NAMES[i]),
      b = get(NAMES[i + 1]);
    const A = new T.Vector3(...a.eye),
      B = new T.Vector3(...b.eye),
      look = new T.Vector3(...a.look).lerp(new T.Vector3(...b.look), f),
      la = new T.Vector3(...a.look),
      lb = new T.Vector3(...b.look);
    // Around the car on a circle, not straight through it.
    const pa = A.clone().sub(la),
      pb = B.clone().sub(lb),
      ta = Math.atan2(pa.z, pa.x);
    let tb = Math.atan2(pb.z, pb.x);
    if (tb - ta > Math.PI) tb -= 2 * Math.PI;
    if (ta - tb > Math.PI) tb += 2 * Math.PI;
    const ra = Math.hypot(pa.x, pa.z),
      rb = Math.hypot(pb.x, pb.z),
      sway = calm ? 0 : Math.sin(this.time * 0.16) * 0.09 * (this.chapter === "start" ? 2.2 : 0.7),
      t = mix(ta, tb, f) + this.turn + sway,
      r = mix(ra, rb, f),
      h = mix(pa.y, pb.y, f);
    const tilt = clamp(Math.atan2(h, r) + this.tilt, -0.9, 1.35),
      all = Math.hypot(r, h);
    S.eye.set(
      look.x + Math.cos(t) * Math.cos(tilt) * all,
      look.y + Math.sin(tilt) * all,
      look.z + Math.sin(t) * Math.cos(tilt) * all,
    );
    S.look.copy(look);
    if (this.now > NAMES.indexOf("power") - 0.4 && !this.second) this.rival();
    if (this.shake) {
      S.eye.y += (Math.random() - 0.5) * 0.008 * this.shake;
      S.look.y += (Math.random() - 0.5) * 0.006 * this.shake;
    }
    // On a wide screen the words stand on the left, so the car moves to the right.
    const SIDE = { start: 0.13, floor: 0.1, behind: 0.12, smoke: 0.2, brakes: 0.16, power: 0.17, tyres: 0.17 },
      side = narrow ? 0 : mix(SIDE[NAMES[i]] ?? 0.14, SIDE[NAMES[i + 1]] ?? 0.14, f),
      low = narrow ? (i ? 0.17 : mix(-0.04, 0.17, f)) : i ? 0 : mix(-0.13, 0, f);
    const W = this.canvas.clientWidth,
      H = this.canvas.clientHeight;
    S.camera.setViewOffset(W, H, -side * W, low * H, W, H);
    S.camera.fov = mix(a.fov, b.fov, f) * (S.camera.aspect < 1.45 && !narrow ? 1.18 : 1) + 5 * (this.shake || 0);
    S.camera.updateProjectionMatrix();
    const under = clamp(-S.eye.y / 0.6);
    S.floor.visible = S.eye.y > 0.02;
    S.shade.visible = S.eye.y > 0.02;
    S.renderer.toneMappingExposure = 1.05 + 0.75 * under;
    // The car itself
    this.car.setMode(s.mode);
    this.car.explode(s.apart);
    this.glass(s.ghost);
    skinPressure.amount.value = this.air.corner
      ? s.pressure * (this.chapter === "floor" ? mix(0.35, 1, (s.speed / 320) ** 2) : 1)
      : 0;
    this.smokeNow();
    this.dashNow();
    this.sparksNow();
    this.wear();
    const g = clamp(1 - Math.abs(this.now - NAMES.indexOf("behind")) * 1.7);
    if (this.second) this.second.root.visible = g > 0.02;
    this.behind = (this.behind ?? 12) + (s.gap - (this.behind ?? 12)) * 0.12;
    if (this.second) this.second.root.position.x = -4.95 - this.behind;
    this.wake.visible = g > 0.02;
    this.wake.material.uniforms.time.value = this.time;
    this.wake.material.uniforms.alpha.value = 0.6 * g;
    S.scene.fog.density = mix(0.055, 0.022, g);
    const lit = (from, to) => (calm ? 1 : ease(clamp((this.time - from) / (to - from))));
    S.rim.intensity = 80 * lit(0.1, 0.7);
    S.key.intensity = 46 * lit(0.9, 1.7);
    S.scene.environmentIntensity = 0.04 + 0.96 * lit(0.6, 2.4);
    S.render();
    this.label();
  }

  glass(v) {
    this.inner.visible = v > 0.3;
    this.car.xray("shell", () => this.car.shell(), v);
    const open = ease(clamp(1.25 - Math.abs(this.now - NAMES.indexOf("brakes")) * 2.4));
    this.near ??= this.car.wheels.findIndex((w) => w.front && w.side > 0);
    this.car.xray("wheel", () => this.car.rubber(this.near), open);
    const w = this.car.wheels[this.near].hub.position;
    this.halo.position.set(w.x, w.y, w.z + 0.06);
    this.halo.quaternion.copy(this.studio.camera.quaternion);
    this.halo.material.opacity = 0.75 * this.b.heat ** 1.5 * open;
    this.halo.visible = this.halo.material.opacity > 0.01;
  }

  smokeNow() {
    const c = this.chapter,
      on =
        { smoke: 0.5, wings: 0.62, floor: 0.42, behind: 0.32, start: 0.55 * clamp(((this.v ?? 0) - 60) / 200) }[c] ?? 0,
      still = Math.abs(this.now - NAMES.indexOf(c)) < 0.35;
    const u = this.smoke.material.uniforms;
    u.alpha.value += ((still ? on : 0) - u.alpha.value) * 0.09;
    this.smokeTime = (this.smokeTime ?? 0) + (this.metres || 0) * 0.13 + 0.002;
    u.time.value = this.smokeTime;
    this.smoke.mesh.visible = u.alpha.value > 0.01;
    const air = this.state.mode > 0.5 ? this.air.straight : this.air.corner;
    if (!air) return;
    if (c === "smoke" && !this.used) {
      const t = this.time * 0.35;
      this.wand.x = 2.6;
      this.wand.y = 0.42 + 0.34 * Math.sin(t);
      this.wand.z = 0.3 + 0.45 * Math.sin(t * 0.7);
      this.seeded = null;
    }
    const key = `${c}${this.state.mode > 0.5}`;
    if (this.seeded === key || (!still && this.seeded)) return;
    this.seeded = key;
    skinPressure.field.value = air.texture;
    this.smoke.from(air, this.seeds(c));
  }

  dashNow() {
    const m = this.dashes,
      v = this.state.road;
    m.material.opacity = 0.2 * clamp(v * 1.4) * (this.studio.eye.y > 0 ? 1 : 0);
    m.visible = v > 0.01;
    if (!m.visible) return;
    const q = new T.Object3D();
    this.dash.forEach((d, i) => {
      d.x -= this.metres * 1.4;
      if (d.x < -16) d.x += 32;
      q.position.set(d.x, 0.006, d.z);
      q.scale.set(d.l * (0.3 + 2.4 * v), 1, 1);
      q.updateMatrix();
      m.setMatrixAt(i, q.matrix);
    });
    m.instanceMatrix.needsUpdate = true;
  }

  sparksNow() {
    if (!this.inner.visible) return;
    const v = this.state.boost,
      q = new T.Object3D(),
      hot = 0.5 + 0.5 * Math.sin(this.time * 9);
    this.cell.emissiveIntensity = 0.25 + 1.6 * (this.left / 24.3) + 1.2 * v;
    this.motor.emissiveIntensity = 0.3 + 5 * v;
    this.fire.emissiveIntensity = 0.7 + 0.12 * hot + 0.5 * v;
    for (let i = 0; i < 90; i++) {
      const path = i < 45 ? 0 : i < 60 ? 1 : i < 75 ? 2 : 3,
        t = (i * 0.618034 + this.time * (path === 0 ? 0.9 * v : 0.35 + 0.5 * v)) % 1;
      q.position.copy(this.flow[path].getPoint(t));
      q.scale.setScalar(path === 0 ? v * 1.2 : 0.75);
      q.updateMatrix();
      this.sparks.setMatrixAt(i, q.matrix);
    }
    this.sparks.instanceMatrix.needsUpdate = true;
  }

  // Old tyres turn grey and rough.
  wear() {
    const v = this.chapter === "tyres" ? clamp(this.state.wear / 40) : 0;
    if (v === this.worn) return;
    this.worn = v;
    const m = this.car.materials.tread;
    m.color.setRGB(0.055 + 0.16 * v, 0.057 + 0.15 * v, 0.06 + 0.13 * v);
    m.roughness = 0.62 + 0.38 * v;
    this.car.worn(v);
  }

  // Names beside the parts while the car is apart
  label() {
    const v = this.state.apart,
      box = $("hotspots");
    box.style.opacity = clamp((v - 0.75) * 4);
    box.classList.toggle("on", v > 0.85);
    if (v < 0.7) return;
    const w = this.canvas.clientWidth,
      h = this.canvas.clientHeight,
      p = new T.Vector3();
    HOTSPOTS.forEach(([, , part, at], i) => {
      const o = this.car.parts[part].position;
      p.set(
        at[0] + (part === "arms" ? 0 : o.x),
        at[1] + (part === "arms" || part === "halo" || part === "cover" ? 0 : o.y),
        at[2],
      ).project(this.studio.camera);
      const x = ((p.x + 1) / 2) * w,
        left = x > w - 150;
      this.spots[i].classList.toggle("left", left);
      this.spots[i].style.transform =
        `translate(${x}px, ${((1 - p.y) / 2) * h}px)${left ? " translateX(calc(18px - 100%))" : ""}`;
    });
  }
}
export { TYRES };
