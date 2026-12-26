// A small wind tunnel that runs on the graphics chip: the lattice Boltzmann method on 512 by 192 cells.
// Every cell holds nine numbers: how much air moves in each of nine directions. In each step the air
// moves one cell on and collides. Whatever the visitor has drawn throws it back, and that push is the force.
const W = 512,
  H = 192,
  SHARP = 2,
  WIND = 0.09;

const HEAD = `#version 300 es
precision highp float; precision highp int; precision highp sampler2D;
const ivec2 size = ivec2(${W}, ${H}); const float U = ${WIND};
const ivec2 e[9] = ivec2[9](ivec2(0,0), ivec2(1,0), ivec2(0,1), ivec2(-1,0), ivec2(0,-1), ivec2(1,1), ivec2(-1,1), ivec2(-1,-1), ivec2(1,-1));
const float w[9] = float[9](4./9., 1./9., 1./9., 1./9., 1./9., 1./36., 1./36., 1./36., 1./36.);
const int back[9] = int[9](0, 3, 4, 1, 2, 7, 8, 5, 6);
uniform sampler2D a, b, c, solid;
float f(ivec2 p, int i) { return i < 4 ? texelFetch(a, p, 0)[i] : i < 8 ? texelFetch(b, p, 0)[i - 4] : texelFetch(c, p, 0).x; }
bool wall(ivec2 p) { return texelFetch(solid, p, 0).r > .5; }
float rest(int i, float r, vec2 u) { float q = dot(vec2(e[i]), u) * 3.; return w[i] * (r + q + .5 * q * q - 1.5 * dot(u, u)); }
`;
const FLAT = `#version 300 es
in vec2 p; out vec2 at; void main() { at = p * .5 + .5; gl_Position = vec4(p, 0., 1.); }`;

// Numbers are kept as the difference from still air, which keeps them exact.
const STEP =
  HEAD +
  `layout(location = 0) out vec4 A; layout(location = 1) out vec4 B; layout(location = 2) out vec4 C; uniform bool fresh;
void main() {
  ivec2 p = ivec2(gl_FragCoord.xy); float g[9]; vec2 wind = vec2(U, 0.);
  if (fresh || wall(p) || p.x == 0) { float r = fresh || wall(p) ? 0. : texelFetch(c, ivec2(1, p.y), 0).y; for (int i = 0; i < 9; i++) g[i] = rest(i, r, wall(p) ? vec2(0.) : wind); }
  else {
    ivec2 here = p; if (p.x == size.x - 1) here.x--;
    for (int i = 0; i < 9; i++) {
      ivec2 q = here - e[i];
      if (q.y < 0) g[i] = f(ivec2(clamp(q.x, 0, size.x - 1), here.y), i == 2 ? 4 : i == 5 ? 8 : 7);              // the road moves with the wind, so it doesn't slow the air
      else if (q.y >= size.y) g[i] = f(ivec2(clamp(q.x, 0, size.x - 1), here.y), i == 4 ? 2 : i == 7 ? 6 : 5);    // the ceiling is smooth
      else g[i] = wall(q) ? f(here, back[i]) : f(q, i);
    }
    float r = 0.; vec2 u = vec2(0.); for (int i = 0; i < 9; i++) { r += g[i]; u += g[i] * vec2(e[i]); }
    float fast = length(u); if (fast > .28) u *= .28 / fast; r = clamp(r, -.35, .35);
    // Only the part of the disturbance that matters for the flow is kept. Small eddies count as extra thickness.
    float edge = smoothstep(float(size.x) - 60., float(size.x), float(p.x)); r *= 1. - .03 * edge;
    // The first cells and those under the ceiling swallow sound. Otherwise it echoes through the tunnel and shakes the smoke.
    float near = 1. - smoothstep(0., 56., float(p.x)), top = smoothstep(float(size.y) - 14., float(size.y), float(p.y)); r *= 1. - .05 * max(near, top); u = mix(u, wind, .05 * near);
    vec3 s = vec3(0.); for (int i = 0; i < 9; i++) { float d = g[i] - rest(i, r, u); vec2 v = vec2(e[i]); s += d * vec3(v.x * v.x, v.y * v.y, v.x * v.y); }
    float nu = .0022 + .06 * edge, tau = .5 + 3. * nu; float size2 = sqrt(s.x * s.x + s.y * s.y + 2. * s.z * s.z);
    tau = .5 * (tau + sqrt(tau * tau + 18. * 1.4142 * .0225 * size2)); float keep = 1. - 1. / tau;
    for (int i = 0; i < 9; i++) { vec2 v = vec2(e[i]); float h = 4.5 * w[i] * ((v.x * v.x - 1./3.) * s.x + (v.y * v.y - 1./3.) * s.y + 2. * v.x * v.y * s.z); g[i] = rest(i, r, u) + keep * h; }
  }
  float r = 0.; vec2 u = vec2(0.); for (int i = 0; i < 9; i++) { r += g[i]; u += g[i] * vec2(e[i]); }
  A = vec4(g[0], g[1], g[2], g[3]); B = vec4(g[4], g[5], g[6], g[7]); C = vec4(g[8], r, u);
}`;

const FORCE =
  HEAD +
  `out vec4 o; void main() { ivec2 p = ivec2(gl_FragCoord.xy); vec2 s = vec2(0.); float r = 0.; if (p.y < size.y && !wall(p)) r = texelFetch(c, p, 0).y; if (p.y < size.y && !wall(p)) for (int i = 1; i < 9; i++) { ivec2 q = p + e[i]; if (q.x >= 0 && q.y >= 0 && q.x < size.x && q.y < size.y && wall(q)) s += 2. * f(p, i) * vec2(e[i]); } o = vec4(s * 4096., r * 64., 1.); }`;

const SMOKE =
  HEAD +
  `in vec2 at; out vec4 o; uniform sampler2D dye; uniform float steps;
vec2 flow(vec2 x) { x = x * vec2(size) - .5; ivec2 i = ivec2(floor(x)); vec2 t = x - vec2(i), s = vec2(0.); for (int k = 0; k < 4; k++) { ivec2 d = ivec2(k & 1, k >> 1); vec2 h = mix(1. - t, t, vec2(d)); s += texelFetch(c, clamp(i + d, ivec2(0), size - 1), 0).zw * h.x * h.y; } return s; }
void main() { vec2 px = 1. / vec2(size), v = flow(at), m = flow(at - v * px * steps * .5), from = at - m * px * steps; vec4 d = texture(dye, from) * .9994;
  if (from.x < .012 || steps == 0.) { float y = from.y * 26.; float line = smoothstep(.30, .16, abs(fract(y) - .5)); d = vec4(line, 0., 0., 1.); } o = d; }`;

const SHOW =
  HEAD +
  `in vec2 at; out vec4 o; uniform sampler2D dye, shape; uniform int look; uniform vec2 pen; uniform float brush, base;
vec3 heat(float s) { vec3 slow = vec3(.17, .22, .92), car = vec3(.66, .77, .88), fast = vec3(1., .47, .12); return s < 1. ? mix(slow, car, smoothstep(.15, 1., s)) : mix(car, fast, smoothstep(1., 1.7, s)); }
vec4 air(vec2 x) { x = x * vec2(size) - .5; ivec2 i = ivec2(floor(x)); vec2 t = x - vec2(i); vec4 s = vec4(0.); for (int k = 0; k < 4; k++) { ivec2 d = ivec2(k & 1, k >> 1); vec2 h = mix(1. - t, t, vec2(d)); s += texelFetch(c, clamp(i + d, ivec2(0), size - 1), 0) * h.x * h.y; } return s; }
void main() {
  vec4 q = air(at); float s = length(q.zw) / U, p = (q.y - base) / 3. / (.5 * U * U); vec2 px = 1. / vec2(size); float turn = (air(at + vec2(px.x, 0.)).w - air(at - vec2(px.x, 0.)).w - air(at + vec2(0., px.y)).z + air(at - vec2(0., px.y)).z) / U;
  float d = texture(dye, at).r; vec3 k = vec3(.031, .035, .043);
  if (look == 0) k += heat(s) * (d * .92 + .035 * smoothstep(.2, 0., abs(s - 1.) - .2)) + vec3(.10, .12, .30) * .35 * smoothstep(.9, .1, s);
  else if (look == 1) { float v = clamp(p, -2., 1.); k += v < 0. ? vec3(.10, .24, 1.) * pow(-v * .5, .8) * 1.1 : vec3(1., .36, .06) * pow(v, .9); k += .16 * d; float l = abs(fract(p * 5.) - .5); k *= .82 + .18 * smoothstep(.0, .14, l); }
  else { k += turn > 0. ? vec3(1., .42, .10) * min(1., turn * 3.) : vec3(.18, .32, 1.) * min(1., -turn * 3.); k += .10 * d; }
  float body = texture(shape, vec2(at.x, 1. - at.y)).a, rimlight = body - texture(shape, vec2(at.x - .0012, 1. - at.y - .0035)).a; k = mix(k, vec3(.86, .85, .83) + .14 * rimlight - .14 * (1. - at.y), smoothstep(.35, .65, body));
  if (brush > 0.) { float r = length((at - pen) * vec2(size)); k = mix(k, vec3(1.), .8 * smoothstep(1.1, .3, abs(r - brush))); }
  o = vec4(k, 1.);
}`;

// The car seen from the side, in metres from its middle, drawn around the 3D model by tools/car_triangles.mjs
const CAR = [
  [
    [-2.35, 0.95],
    [-2.34, 0.97],
    [-2.32, 0.97],
    [-2.18, 0.96],
    [-2.17, 0.97],
    [-2.21, 1.01],
    [-2.22, 1.05],
    [-2.21, 1.04],
    [-2.16, 0.99],
    [-2.11, 0.95],
    [-1.96, 0.94],
    [-1.72, 0.94],
    [-1.61, 0.93],
    [-1.58, 0.9],
    [-1.58, 0.85],
    [-1.6, 0.81],
    [-1.64, 0.75],
    [-1.64, 0.71],
    [-1.56, 0.69],
    [-1.46, 0.63],
    [-1.42, 0.85],
    [-1.27, 0.88],
    [-0.74, 0.94],
    [-0.56, 0.99],
    [-0.37, 1.02],
    [-0.17, 1.04],
    [-0.16, 1.11],
    [-0.08, 1.11],
    [-0.07, 1.05],
    [-0.02, 1.03],
    [-0.01, 0.84],
    [0.1, 0.87],
    [0.15, 0.91],
    [0.2, 0.92],
    [0.28, 0.91],
    [0.39, 0.93],
    [0.55, 0.94],
    [0.78, 0.93],
    [0.8, 0.92],
    [0.81, 0.9],
    [0.86, 0.87],
    [1.05, 0.7],
    [1.54, 0.67],
    [1.6, 0.69],
    [1.6, 0.81],
    [1.57, 0.81],
    [1.57, 0.82],
    [1.66, 0.83],
    [1.66, 0.82],
    [1.61, 0.81],
    [1.62, 0.7],
    [1.74, 0.71],
    [1.79, 0.69],
    [1.88, 0.66],
    [1.96, 0.6],
    [2.15, 0.56],
    [2.77, 0.39],
    [2.92, 0.32],
    [2.95, 0.3],
    [2.95, 0.26],
    [2.9, 0.25],
    [2.71, 0.25],
    [2.71, 0.23],
    [2.74, 0.13],
    [2.83, 0.12],
    [2.81, 0.1],
    [2.73, 0.07],
    [2.12, 0.07],
    [2.09, 0.08],
    [2.08, 0.1],
    [2.1, 0.19],
    [2.1, 0.22],
    [2.08, 0.31],
    [2.06, 0.32],
    [2.03, 0.22],
    [1.96, 0.11],
    [1.92, 0.07],
    [1.83, 0.02],
    [1.74, 0.0],
    [1.67, 0.0],
    [1.56, 0.03],
    [1.49, 0.07],
    [1.41, 0.15],
    [1.38, 0.22],
    [1.35, 0.28],
    [1.25, 0.26],
    [1.19, 0.24],
    [1.17, 0.15],
    [1.2, 0.14],
    [1.2, 0.13],
    [1.17, 0.13],
    [1.17, 0.08],
    [1.3, 0.08],
    [1.3, 0.06],
    [1.22, 0.06],
    [1.22, 0.05],
    [-1.51, 0.05],
    [-1.56, 0.03],
    [-1.62, 0.01],
    [-1.73, 0.0],
    [-1.84, 0.03],
    [-1.88, 0.05],
    [-2.02, 0.05],
    [-2.02, 0.21],
    [-2.04, 0.25],
    [-2.21, 0.28],
    [-2.21, 0.31],
    [-2.32, 0.59],
    [-2.34, 0.73],
    [-2.36, 0.73],
  ],
];

export class Tunnel {
  constructor(canvas, says) {
    this.canvas = canvas;
    this.says = says;
    const gl = (this.gl = canvas.getContext("webgl2", {
      antialias: false,
      alpha: false,
      powerPreference: "high-performance",
    }));
    if (!gl || !gl.getExtension("EXT_color_buffer_float")) throw new Error("no float pictures");
    gl.getExtension("OES_texture_float_linear");
    this.programs = Object.fromEntries(
      Object.entries({ step: STEP, force: FORCE, smoke: SMOKE, show: SHOW }).map(([k, s]) => [k, this.program(s)]),
    );
    const quad = gl.createBuffer();
    gl.bindBuffer(gl.ARRAY_BUFFER, quad);
    gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([-1, -1, 3, -1, -1, 3]), gl.STATIC_DRAW);
    gl.enableVertexAttribArray(0);
    gl.vertexAttribPointer(0, 2, gl.FLOAT, false, 0, 0);
    this.air = [0, 1].map(() =>
      this.board([0, 1, 2].map(() => this.texture(W, H, gl.RGBA32F, gl.RGBA, gl.FLOAT, gl.NEAREST))),
    );
    this.dye = [0, 1].map(() =>
      this.board([this.texture(W * SHARP, H * SHARP, gl.RGBA16F, gl.RGBA, gl.HALF_FLOAT, gl.LINEAR)]),
    );
    // The sum over all cells comes from averaging the picture down to one pixel.
    const sum = this.texture(512, 256, gl.RGBA16F, gl.RGBA, gl.HALF_FLOAT, gl.NEAREST);
    this.sum = this.board([sum]);
    gl.bindTexture(gl.TEXTURE_2D, sum);
    gl.generateMipmap(gl.TEXTURE_2D);
    this.one = gl.createFramebuffer();
    gl.bindFramebuffer(gl.FRAMEBUFFER, this.one);
    gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, sum, 9);
    this.solid = this.texture(W, H, gl.R8, gl.RED, gl.UNSIGNED_BYTE, gl.NEAREST);
    this.shape = this.texture(W * 3, H * 3, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, gl.LINEAR);
    this.paper = Object.assign(document.createElement("canvas"), { width: W * 3, height: H * 3 });
    this.pen = this.paper.getContext("2d", { willReadFrequently: true });
    this.small = Object.assign(document.createElement("canvas"), { width: W, height: H });
    this.look = 0;
    this.brush = 5;
    this.force = [0, 0];
    this.age = 0;
    this.clear();
    this.fresh();
  }
  program(source) {
    const gl = this.gl,
      p = gl.createProgram();
    for (const [t, s] of [
      [gl.VERTEX_SHADER, FLAT],
      [gl.FRAGMENT_SHADER, source],
    ]) {
      const x = gl.createShader(t);
      gl.shaderSource(x, s);
      gl.compileShader(x);
      if (!gl.getShaderParameter(x, gl.COMPILE_STATUS)) throw new Error(gl.getShaderInfoLog(x));
      gl.attachShader(p, x);
    }
    gl.bindAttribLocation(p, 0, "p");
    gl.linkProgram(p);
    if (!gl.getProgramParameter(p, gl.LINK_STATUS)) throw new Error(gl.getProgramInfoLog(p));
    const u = {};
    for (let i = 0; i < gl.getProgramParameter(p, gl.ACTIVE_UNIFORMS); i++) {
      const n = gl.getActiveUniform(p, i).name;
      u[n] = gl.getUniformLocation(p, n);
    }
    return { p, u };
  }
  texture(w, h, inner, format, type, filter) {
    const gl = this.gl,
      t = gl.createTexture();
    gl.bindTexture(gl.TEXTURE_2D, t);
    gl.texImage2D(gl.TEXTURE_2D, 0, inner, w, h, 0, format, type, null);
    for (const k of [gl.TEXTURE_MIN_FILTER, gl.TEXTURE_MAG_FILTER]) gl.texParameteri(gl.TEXTURE_2D, k, filter);
    for (const k of [gl.TEXTURE_WRAP_S, gl.TEXTURE_WRAP_T]) gl.texParameteri(gl.TEXTURE_2D, k, gl.CLAMP_TO_EDGE);
    return Object.assign(t, { w, h });
  }
  board(textures) {
    const gl = this.gl,
      f = gl.createFramebuffer();
    gl.bindFramebuffer(gl.FRAMEBUFFER, f);
    textures.forEach((t, i) => gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0 + i, gl.TEXTURE_2D, t, 0));
    gl.drawBuffers(textures.map((_, i) => gl.COLOR_ATTACHMENT0 + i));
    if (gl.checkFramebufferStatus(gl.FRAMEBUFFER) !== gl.FRAMEBUFFER_COMPLETE) throw new Error("no board");
    return { f, textures };
  }
  run(name, target, w, h, textures, numbers = {}) {
    const gl = this.gl,
      { p, u } = this.programs[name];
    gl.useProgram(p);
    gl.bindFramebuffer(gl.FRAMEBUFFER, target);
    gl.viewport(0, 0, w, h);
    Object.entries(textures).forEach(([k, t], i) => {
      if (!u[k]) return;
      gl.activeTexture(gl.TEXTURE0 + i);
      gl.bindTexture(gl.TEXTURE_2D, t);
      gl.uniform1i(u[k], i);
    });
    for (const [k, v] of Object.entries(numbers))
      if (u[k])
        Array.isArray(v)
          ? gl.uniform2f(u[k], ...v)
          : ["look", "fresh"].includes(k)
            ? gl.uniform1i(u[k], v)
            : gl.uniform1f(u[k], v);
    gl.drawArrays(gl.TRIANGLES, 0, 3);
  }
  get now() {
    const [a, b, c] = this.air[0].textures;
    return { a, b, c, solid: this.solid };
  }
  step(n) {
    for (let i = 0; i < n; i++) {
      this.run("step", this.air[1].f, W, H, this.now, { fresh: 0 });
      this.air.reverse();
    }
    this.run("smoke", this.dye[1].f, W * SHARP, H * SHARP, { ...this.now, dye: this.dye[0].textures[0] }, { steps: n });
    this.dye.reverse();
    this.age += n;
  }
  fresh() {
    for (const t of this.air)
      this.run(
        "step",
        t.f,
        W,
        H,
        {
          ...this.air.find((o) => o !== t).textures.reduce((o, x, i) => ({ ...o, ["abc"[i]]: x }), {}),
          solid: this.solid,
        },
        { fresh: 1 },
      );
    this.run("smoke", this.dye[1].f, W * SHARP, H * SHARP, { ...this.now, dye: this.dye[0].textures[0] }, { steps: 0 });
    this.dye.reverse();
    this.age = 0;
    this.mean = null;
  }
  measure() {
    const gl = this.gl;
    this.run("force", this.sum.f, 512, 256, this.now);
    gl.activeTexture(gl.TEXTURE0);
    gl.bindTexture(gl.TEXTURE_2D, this.sum.textures[0]);
    gl.generateMipmap(gl.TEXTURE_2D);
    gl.bindFramebuffer(gl.FRAMEBUFFER, this.one);
    const v = new Float32Array(4);
    gl.readPixels(0, 0, 1, 1, gl.RGBA, gl.FLOAT, v);
    const k = (512 * 256) / 4096 / (0.5 * WIND * WIND * 40),
      now = [v[0] * k, -v[1] * k]; // as a coefficient for a height of 40 cells
    if (!now.every(Number.isFinite)) return this.fresh();
    this.base = (v[2] * 512 * 256) / 64 / Math.max(1, W * H - this.cells);
    this.mean ??= [...now];
    const t = this.age < 2500 ? 0.12 : 0.025;
    this.mean = this.mean.map((m, i) => m + (now[i] - m) * t);
    this.force = this.mean;
  }
  draw() {
    const c = this.canvas,
      r = Math.min(devicePixelRatio, 2),
      w = Math.round(c.clientWidth * r),
      h = Math.round(c.clientHeight * r);
    if (c.width !== w || c.height !== h) {
      c.width = w;
      c.height = h;
    }
    this.run(
      "show",
      null,
      w,
      h,
      { ...this.now, dye: this.dye[0].textures[0], shape: this.shape },
      { look: this.look, base: this.base || 0, pen: this.at || [-1, -1], brush: this.at ? this.brush : 0 },
    );
  }

  // --- What stands in the wind ---
  changed() {
    const gl = this.gl,
      x = this.small.getContext("2d", { willReadFrequently: true });
    x.clearRect(0, 0, W, H);
    x.drawImage(this.paper, 0, 0, W, H);
    const d = x.getImageData(0, 0, W, H).data,
      m = new Uint8Array(W * H);
    let n = 0;
    for (let j = 0; j < H; j++)
      for (let i = 6; i < W - 6; i++)
        if (d[4 * ((H - 1 - j) * W + i) + 3] > 127) {
          m[j * W + i] = 255;
          n++;
        }
    this.cells = n;
    gl.bindTexture(gl.TEXTURE_2D, this.solid);
    gl.pixelStorei(gl.UNPACK_ALIGNMENT, 1);
    gl.texSubImage2D(gl.TEXTURE_2D, 0, 0, 0, W, H, gl.RED, gl.UNSIGNED_BYTE, m);
    gl.bindTexture(gl.TEXTURE_2D, this.shape);
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, this.paper);
    this.age = Math.min(this.age, 600);
  }
  clear() {
    this.pen.clearRect(0, 0, W * 3, H * 3);
    this.changed();
  }
  line(from, to, rub) {
    const x = this.pen;
    x.globalCompositeOperation = rub ? "destination-out" : "source-over";
    x.strokeStyle = "#fff";
    x.lineCap = "round";
    x.lineWidth = this.brush * 6;
    x.beginPath();
    x.moveTo(from[0] * W * 3, (1 - from[1]) * H * 3);
    x.lineTo(to[0] * W * 3 + 0.01, (1 - to[1]) * H * 3);
    x.stroke();
    x.globalCompositeOperation = "source-over";
    this.changed();
  }
  put(kind, angle = 12, word = "") {
    const x = this.pen;
    x.clearRect(0, 0, W * 3, H * 3);
    x.save();
    x.scale(3, 3);
    x.fillStyle = "#fff";
    const road = (cx, k) => {
      x.save();
      x.translate(cx, H - 1);
      x.scale(-k, -k);
      for (const part of CAR) {
        x.beginPath();
        part.forEach(([a, b], i) => (i ? x.lineTo(a, b) : x.moveTo(a, b)));
        x.fill();
      }
      x.restore();
    };
    if (kind === "ball") {
      x.beginPath();
      x.arc(150, 96, 22, 0, 7);
      x.fill();
    }
    if (kind === "brick") x.fillRect(130, 76, 44, 40);
    if (kind === "car") road(190, 44);
    if (kind === "tow") {
      road(112, 30);
      road(318, 30);
    }
    if (kind === "wing") {
      // a wing with a flap, upside down compared with an aeroplane's
      const blade = (cx, cy, l, turn) => {
        x.save();
        x.translate(cx, cy);
        x.rotate((-turn * Math.PI) / 180);
        x.beginPath();
        const y = (t, s) => {
          const th = 0.6 * (0.2969 * Math.sqrt(t) - 0.126 * t - 0.3516 * t * t + 0.2843 * t ** 3 - 0.1036 * t ** 4),
            camber = 0.32 * t * (1 - t);
          return (camber + s * th) * l;
        };
        for (let i = 0; i <= 40; i++) x.lineTo((i / 40) * l, y(i / 40, 1));
        for (let i = 40; i >= 0; i--) x.lineTo((i / 40) * l, y(i / 40, -1));
        x.fill();
        x.restore();
      };
      const r = (angle * Math.PI) / 180;
      blade(130, 108, 74, angle);
      blade(130 + 74 * Math.cos(r) - 3, 108 - 74 * Math.sin(r) - 7, 34, angle * 1.5 + 20);
    }
    if (kind === "word") {
      let s = 92;
      x.font = `800 ${s}px Mona`;
      x.fontStretch = "expanded";
      s = Math.min(92, (s * 300) / Math.max(1, x.measureText(word).width));
      x.font = `800 ${s}px Mona`;
      x.textBaseline = "middle";
      x.textAlign = "center";
      x.fillText(word, 210, 98);
    }
    x.restore();
    this.kind = kind;
    this.changed();
  }
}

// --- The section on the page ---
const $ = (id) => document.getElementById(id),
  KINDS = { wing: "F1 wing", car: "Car", tow: "Two cars", ball: "Ball", brick: "Brick", word: "Your name" };
export function setupTunnel() {
  const canvas = $("tunnel-canvas"),
    t = new Tunnel(canvas);
  let shown = false,
    running = false,
    last = null,
    rub = false,
    steps = 10,
    slow = 0,
    before = 0,
    count = 0;
  const mark = (box, on) => [...box.children].forEach((b) => b.setAttribute("aria-pressed", b === on)),
    kinds = $("tunnel-kinds");
  kinds.innerHTML = Object.entries(KINDS)
    .map(([k, n]) => `<button type="button" data-kind="${k}" aria-pressed="false">${n}</button>`)
    .join("");
  const own = () => {
    mark(kinds, null);
    t.kind = "own";
    $("tunnel-hint").hidden = true;
    tools();
  };
  const tools = () => {
    $("tunnel-angle").hidden = t.kind !== "wing";
    $("tunnel-word").hidden = t.kind !== "word";
  };
  const put = (k) => {
    mark(kinds, kinds.querySelector(`[data-kind=${k}]`));
    t.put(k, +$("wing-angle").value, $("wing-word").value || "you");
    $("tunnel-hint").hidden = true;
    tools();
  };
  kinds.addEventListener("click", (e) => {
    const b = e.target.closest("button");
    if (b) put(b.dataset.kind);
  });
  $("wing-angle").addEventListener("input", () => {
    $("wing-angle-says").textContent = `${$("wing-angle").value}°`;
    put("wing");
  });
  $("wing-word").addEventListener("input", () => put("word"));
  $("tunnel-look").addEventListener("click", (e) => {
    const b = e.target.closest("button");
    if (b) {
      mark($("tunnel-look"), b);
      t.look = +b.dataset.look;
    }
  });
  $("tunnel-rub").addEventListener("click", () => {
    rub = !rub;
    $("tunnel-rub").setAttribute("aria-pressed", rub);
  });
  $("tunnel-clear").addEventListener("click", () => {
    t.clear();
    own();
    $("tunnel-hint").hidden = false;
  });
  const at = (e) => {
    const r = canvas.getBoundingClientRect();
    return [(e.clientX - r.left) / r.width, 1 - (e.clientY - r.top) / r.height];
  };
  canvas.addEventListener("pointerdown", (e) => {
    if (e.button) return;
    e.preventDefault();
    canvas.setPointerCapture(e.pointerId);
    last = t.at = at(e);
    t.line(last, last, rub);
    own();
  });
  canvas.addEventListener("pointermove", (e) => {
    t.at = at(e);
    if (last) {
      t.line(last, t.at, rub);
      last = t.at;
    }
  });
  for (const n of ["pointerup", "pointercancel"]) canvas.addEventListener(n, () => (last = null));
  canvas.addEventListener("pointerleave", () => {
    if (!last) t.at = null;
  });
  const numbers = () => {
    const [drag, down] = t.force,
      none = !t.cells,
      ready = t.age > 900 && !none;
    $("tunnel-drag").textContent = none ? "0" : Math.max(0, drag).toFixed(1);
    $("tunnel-down").textContent = none ? "0" : Math.abs(down).toFixed(1);
    $("tunnel-down-name").textContent = down < -0.05 ? "Lift" : "Downforce";
    for (const [id, v] of [
      ["tunnel-drag", drag],
      ["tunnel-down", Math.abs(down)],
    ])
      $(id).parentElement.style.setProperty("--v", Math.min(1, Math.max(0, v) / 6));
    const share = drag > 0.02 ? down / drag : 0;
    $("tunnel-says").textContent = none
      ? "Draw something. The wind comes from the left."
      : !ready
        ? "The air is still settling…"
        : t.kind === "tow"
          ? "The second car drives in slow air. That is the tow: it needs less power, but its wings get less to work with."
          : t.kind === "car"
            ? "As a flat slice, a car is only a bump in the road, and the fast air above lifts it. The slice also blocks the air through the wings and under the floor, which holds the real car down."
            : down < -1
              ? "That would take off. Tilt it the other way, so that the air is thrown upwards."
              : share > 3
                ? `For each unit of drag you get ${share.toFixed(1)} of downforce. An engineer would hire you.`
                : share > 1.2
                  ? `For each unit of drag you get ${share.toFixed(1)} of downforce. That is a wing.`
                  : drag > 2.2
                    ? "Mostly drag. Look at the slow blue air behind it: a smooth tail would close that hole."
                    : "Neat, but it hardly pushes down. Try a curved plate that throws the air upwards.";
  };
  const frame = (now) => {
    if (!shown || document.hidden) return (running = false);
    requestAnimationFrame(frame);
    const dt = now - before;
    before = now;
    // The number of steps follows the speed of the graphics chip.
    slow = slow * 0.9 + 0.1 * Math.min(60, dt);
    if (count > 40 && slow > 24 && steps > 4) {
      steps -= 1;
      count = 0;
    } else if (count > 90 && slow < 18 && steps < 14) {
      steps += 1;
      count = 0;
    }
    t.step(steps);
    if (++count % 5 === 0) t.measure();
    if (count % 15 === 0) numbers();
    t.draw();
  };
  new IntersectionObserver(([e]) => {
    shown = e.isIntersecting;
    if (shown && !running) {
      running = true;
      before = performance.now();
      requestAnimationFrame(frame);
    }
  }).observe(canvas);
  document.addEventListener("visibilitychange", () => {
    if (shown && !document.hidden && !running) {
      running = true;
      requestAnimationFrame(frame);
    }
  });
  canvas.addEventListener("webglcontextlost", () => {
    $("tunnel").hidden = true;
  });
  put("wing");
  return Object.assign(t, { numbers });
}
