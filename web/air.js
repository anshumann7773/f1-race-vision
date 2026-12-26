// The air around the car, calculated beforehand by tools/air.py: how fast it moves and how hard it presses, everywhere.
import * as T from "./lib/three.js";

const NX = 206,
  NY = 40,
  NZ = 34,
  X0 = 3.8,
  CELL = 0.04;

export class Air {
  static async load(mode) {
    const r = await fetch(`data/air_${mode}.bin`);
    if (!r.ok) throw new Error("no air");
    const bytes = await new Response(r.body.pipeThrough(new DecompressionStream("gzip"))).arrayBuffer();
    return new Air(new Int8Array(bytes));
  }
  constructor(d) {
    this.d = d;
    this.v = new Float32Array(4);
    const t = (this.texture = new T.Data3DTexture(
      new Uint8Array(d.buffer.slice(0)).map((b) => (b + 128) & 255),
      NX,
      NY,
      NZ,
    ));
    t.format = T.RGBAFormat;
    t.minFilter = t.magFilter = T.LinearFilter;
    t.unpackAlignment = 1;
    t.needsUpdate = true;
  }
  // Speed forwards, up and right as shares of the car's speed, and the pressure, at one place. The left half is a mirror image.
  at(x, y, z) {
    const s = z < 0 ? -1 : 1,
      a = Math.min(NX - 1.001, Math.max(0, (X0 - x) / CELL)),
      b = Math.min(NY - 1.001, Math.max(0, y / CELL)),
      c = Math.min(NZ - 1.001, Math.max(0, (z * s) / CELL));
    const i = a | 0,
      j = b | 0,
      k = c | 0,
      p = a - i,
      q = b - j,
      r = c - k,
      d = this.d,
      n = 4 * (i + NX * (j + NY * k)),
      J = 4 * NX,
      K = J * NY,
      v = this.v;
    for (let m = 0; m < 4; m++) {
      const o = n + m;
      v[m] =
        (1 - r) * ((1 - q) * ((1 - p) * d[o] + p * d[o + 4]) + q * ((1 - p) * d[o + J] + p * d[o + J + 4])) +
        r * ((1 - q) * ((1 - p) * d[o + K] + p * d[o + K + 4]) + q * ((1 - p) * d[o + J + K] + p * d[o + J + K + 4]));
    }
    v[0] /= 64;
    v[1] /= 64;
    v[2] *= s / 64;
    v[3] /= 24;
    return v;
  }
  // Follows the air from a place, downstream and upstream, and writes x, y, z, speed for each point.
  line(x, y, z, out, from, points, before = 0.35) {
    const back = Math.round(points * before),
      put = (n, X, Y, Z, s) => {
        const o = (from + n) * 4;
        out[o] = X;
        out[o + 1] = Y;
        out[o + 2] = Z;
        out[o + 3] = s;
      };
    for (const way of [-1, 1]) {
      let X = x,
        Y = y,
        Z = z,
        still = false;
      const count = way < 0 ? back : points - back;
      for (let n = way < 0 ? -1 : 0; n < count; n++) {
        let v = this.at(X, Y, Z),
          s = Math.hypot(v[0], v[1], v[2]);
        if (s < 0.05 || X < -4.35 || X > 3.78) still = true;
        if (n >= 0) put(way < 0 ? back - 1 - n : back + n, X, Y, Z, still ? 0 : s);
        if (still) continue;
        // Half a step to look, a whole step to go. Steps are of equal length, not of equal time.
        const h = (way * 0.045) / Math.max(0.12, s);
        v = this.at(X + (v[0] * h) / 2, Y + (v[1] * h) / 2, Z + (v[2] * h) / 2);
        X += v[0] * h;
        Y = Math.max(0.012, Y + v[1] * h);
        Z += v[2] * h;
      }
    }
  }
}

// Many lines of smoke, drawn as thin bands that always face the camera. The colour says how fast the air is.
export class Smoke {
  constructor(lines, points = 150) {
    this.lines = lines;
    this.points = points;
    this.data = new Float32Array(lines * points * 4);
    const n = lines * points,
      g = (this.geometry = new T.BufferGeometry()),
      index = [];
    this.at = new Float32Array(n * 2 * 4);
    this.next = new Float32Array(n * 2 * 3);
    const extra = new Float32Array(n * 2 * 3);
    for (let l = 0; l < lines; l++)
      for (let p = 0; p < points; p++)
        for (let s = 0; s < 2; s++)
          extra.set([s * 2 - 1, p / (points - 1), (l * 0.618034) % 1], ((l * points + p) * 2 + s) * 3);
    for (let l = 0; l < lines; l++)
      for (let p = 0; p < points - 1; p++) {
        const a = (l * points + p) * 2;
        index.push(a, a + 1, a + 2, a + 1, a + 3, a + 2);
      }
    const put = (name, array, size) => {
      const a = new T.BufferAttribute(array, size);
      a.usage = T.DynamicDrawUsage;
      g.setAttribute(name, a);
    };
    put("place", this.at, 4);
    put("next", this.next, 3);
    put("extra", extra, 3);
    g.setAttribute("position", new T.BufferAttribute(new Float32Array(n * 2 * 3), 3));
    g.setIndex(index);
    this.material = new T.ShaderMaterial({
      transparent: true,
      depthWrite: false,
      blending: T.AdditiveBlending,
      side: T.DoubleSide,
      uniforms: {
        time: { value: 0 },
        alpha: { value: 0 },
        wide: { value: 0.0055 },
        pulse: { value: 0.65 },
        screen: { value: 1 },
      },
      vertexShader: `attribute vec4 place; attribute vec3 next, extra; uniform float wide, screen; varying float vSpeed, vAlong, vSeed, vEdge, vNear;
        void main() { vec4 a = modelViewMatrix * vec4(place.xyz, 1.), b = modelViewMatrix * vec4(next, 1.); vec2 d = b.xy / -b.z - a.xy / -a.z; float l = length(d); d = l > 1e-6 ? d / l : vec2(1., 0.);
          float w = max(wide, -a.z * .0011 * screen); a.xy += vec2(-d.y, d.x) * extra.x * w; vSpeed = place.w; vAlong = extra.y; vSeed = extra.z; vEdge = extra.x; vNear = -a.z; gl_Position = projectionMatrix * a; }`,
      fragmentShader: `uniform float time, alpha, pulse; varying float vSpeed, vAlong, vSeed, vEdge, vNear;
        vec3 heat(float s) { vec3 slow = vec3(.16, .22, .95), car = vec3(.62, .74, .86), fast = vec3(1., .50, .13); return s < 1. ? mix(slow, car, smoothstep(.25, 1., s)) : mix(car, fast, smoothstep(1., 1.45, s)); }
        void main() { if (vSpeed < .04) discard; float run = fract(vAlong * 1.6 - time * .42 + vSeed), comet = pow(run, 5.) * smoothstep(1., .97, run), ends = smoothstep(0., .1, vAlong) * smoothstep(1., .82, vAlong);
          float a = alpha * ends * (1. - vEdge * vEdge * .8) * (1. - pulse + pulse * 2.6 * comet) * smoothstep(.15, .9, vNear); gl_FragColor = vec4(heat(vSpeed) * a, a); \n#include <colorspace_fragment>\n}`,
    });
    this.mesh = new T.Mesh(g, this.material);
    this.mesh.frustumCulled = false;
    this.mesh.renderOrder = 5;
  }
  // Starts the lines at the given places: [x, y, z] each. Missing ones stay empty.
  from(air, seeds, before = 0.35) {
    this.data.fill(0);
    seeds
      .slice(0, this.lines)
      .forEach((s, l) => air.line(s[0], s[1], s[2], this.data, l * this.points, this.points, s[3] ?? before));
    this.show();
  }
  show() {
    const { data, at, next, points } = this,
      n = data.length / 4;
    for (let i = 0; i < n; i++) {
      const last = i % points === points - 1,
        a = i * 4,
        b = (last ? i - 1 : i + 1) * 4,
        f = last ? -1 : 1;
      for (let s = 0; s < 2; s++) {
        const o = (i * 2 + s) * 4,
          q = (i * 2 + s) * 3;
        for (let k = 0; k < 4; k++) at[o + k] = data[a + k];
        for (let k = 0; k < 3; k++) next[q + k] = data[a + k] + f * (data[b + k] - data[a + k]);
      }
    }
    this.geometry.attributes.place.needsUpdate = this.geometry.attributes.next.needsUpdate = true;
  }
}

// Colours the skin of the car by the pressure of the air on it: blue pulls, orange pushes.
export const skinPressure = { field: { value: null }, amount: { value: 0 }, ghost: { value: 0 } };
export function feelPressure(material) {
  const before = material.onBeforeCompile;
  material.onBeforeCompile = (s, r) => {
    before?.call(material, s, r);
    s.uniforms.airField = skinPressure.field;
    s.uniforms.airAmount = skinPressure.amount;
    s.vertexShader = s.vertexShader
      .replace("#include <common>", "#include <common>\nvarying vec3 vFeel;")
      .replace(
        "#include <fog_vertex>",
        "#include <fog_vertex>\nvec3 feelN = normalize(mat3(modelMatrix) * objectNormal); vFeel = (modelMatrix * vec4(transformed, 1.)).xyz + feelN * .035;",
      );
    s.fragmentShader = s.fragmentShader
      .replace(
        "#include <common>",
        "#include <common>\nvarying vec3 vFeel; uniform highp sampler3D airField; uniform float airAmount;",
      )
      .replace(
        "#include <tonemapping_fragment>",
        `if (airAmount > .001) {
        vec3 q = vec3((${X0.toFixed(1)} - vFeel.x) / ${CELL} + .5, vFeel.y / ${CELL} + .5, abs(vFeel.z) / ${CELL} + .5) / vec3(${NX}., ${NY}., ${NZ}.);
        float p = (texture(airField, q).a * 255. - 128.) / 24., light = dot(gl_FragColor.rgb, vec3(.3, .5, .2));
        vec3 pull = mix(vec3(.055, .075, .10), vec3(.05, .16, 1.), smoothstep(-.05, -1.1, p)), push = mix(vec3(.055, .075, .10), vec3(1., .30, .03), smoothstep(.05, .85, p));
        vec3 c = p < 0. ? pull : push; float band = smoothstep(.0, .12, abs(fract(p * 6.) - .5)); 
        gl_FragColor.rgb = mix(gl_FragColor.rgb, c * (.55 + 1.1 * light) * mix(.72, 1., band), airAmount); }
      #include <tonemapping_fragment>`,
      );
  };
  material.customProgramCacheKey = () => `${material.type}${material.uuid}`;
  material.needsUpdate = true;
}
