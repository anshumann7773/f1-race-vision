// The dark studio around the car: strips of light that glide over the paint, a floor that mirrors, slow camera moves.
import * as T from "./lib/three.js";

// What the car reflects. Long soft boxes above and beside it, like in a photo studio.
export function lights(renderer) {
  const s = new T.Scene(),
    add = (w, h, x, y, z, v, tint = "#ffffff") => {
      const m = new T.Mesh(
        new T.PlaneGeometry(w, h),
        new T.MeshBasicMaterial({ color: new T.Color(tint).multiplyScalar(v), side: T.DoubleSide }),
      );
      m.position.set(x, y, z);
      m.lookAt(0, 0, 0);
      s.add(m);
    };
  s.add(new T.Mesh(new T.SphereGeometry(40, 24, 16), new T.MeshBasicMaterial({ color: "#040506", side: T.BackSide })));
  for (const [z, v] of [
    [-3.4, 15],
    [0, 24],
    [3.4, 15],
  ])
    add(20, 0.42, 0, 9, z, v); // three long tubes above
  add(16, 0.5, -1, 1.7, 12, 13, "#dbe6ff");
  add(16, 0.5, 1, 1.7, -12, 12, "#ffeedd"); // one low on each side
  add(1.1, 9, 13, 3, 8, 11, "#dfe9ff");
  add(1.1, 9, -13, 3, -8, 12, "#ffe6cf");
  add(1.1, 9, -12, 3, 9, 7);
  const p = new T.PMREMGenerator(renderer),
    map = p.fromScene(s, 0.006).texture;
  p.dispose();
  return map;
}

export class Studio {
  constructor(canvas) {
    this.canvas = canvas;
    const r = (this.renderer = new T.WebGLRenderer({ canvas, antialias: true, powerPreference: "high-performance" }));
    r.toneMapping = T.ACESFilmicToneMapping;
    r.toneMappingExposure = 1.05;
    r.shadowMap.enabled = true;
    r.shadowMap.type = T.PCFShadowMap;
    this.scene = new T.Scene();
    this.scene.background = new T.Color("#08090b");
    this.scene.fog = new T.FogExp2("#08090b", 0.055);
    this.camera = new T.PerspectiveCamera(28, 1, 0.05, 80);
    this.scene.environment = lights(r);
    this.scene.environmentIntensity = 1.0;
    const key = (this.key = new T.SpotLight("#ffffff", 46, 24, 0.5, 0.9, 2));
    key.position.set(3.5, 7, 4.5);
    key.target.position.set(0, 0.3, 0);
    key.castShadow = true;
    key.shadow.mapSize.set(2048, 2048);
    key.shadow.bias = -0.0002;
    key.shadow.normalBias = 0.012;
    key.shadow.camera.near = 3;
    key.shadow.camera.far = 14;
    const rim = (this.rim = new T.SpotLight("#cfe0ff", 80, 24, 0.55, 1, 2));
    rim.position.set(-6, 4.5, -5.5);
    rim.target.position.set(0, 0.4, 0);
    this.scene.add(key, key.target, rim, rim.target);
    // The floor is a dark, thin glass. Below it stands the same car upside down.
    this.floor = new T.Mesh(
      new T.PlaneGeometry(60, 60).rotateX(-Math.PI / 2),
      new T.ShaderMaterial({
        transparent: true,
        uniforms: {
          fogColour: { value: this.scene.background },
          glow: { value: 0.5 },
          mirror: { value: null },
          view: { value: new T.Matrix4() },
          shine: { value: 0 },
        },
        vertexShader:
          "varying vec3 w; varying vec4 m; uniform mat4 view; void main(){ w = (modelMatrix * vec4(position, 1.)).xyz; m = view * vec4(w, 1.); gl_Position = projectionMatrix * viewMatrix * vec4(w, 1.); }",
        fragmentShader: `varying vec3 w; varying vec4 m; uniform vec3 fogColour; uniform float glow, shine; uniform sampler2D mirror;
        void main() {
          float d = length(w.xz * vec2(.62, 1.)); vec3 v = normalize(cameraPosition - w); float f = pow(1. - max(v.y, 0.), 4.), pool = exp(-d * d * .11);
          vec3 c = fogColour + vec3(.030, .032, .036) * pool * glow * 2.;
          if (shine > 0.) { vec2 at = m.xy / m.w * .5 + .5; vec3 r = vec3(0.); float all = 0.; for (int y = -3; y <= 3; y++) for (int x = -1; x <= 1; x++) { float k = exp(-float(y * y) * .16 - float(x * x) * .5); r += k * min(texture2D(mirror, at + vec2(float(x) * .0016, float(y) * .0042)).rgb, 1.6); all += k; } c += r / all * shine * (.10 + .5 * f) * exp(-d * d * .012); }
          gl_FragColor = vec4(c, 1.); \n#include <colorspace_fragment>\n}`,
      }),
    );
    this.shade = new T.Mesh(
      new T.PlaneGeometry(60, 60).rotateX(-Math.PI / 2).translate(0, 0.001, 0),
      new T.ShadowMaterial({ opacity: 0.55 }),
    );
    this.shade.receiveShadow = true;
    this.target = new T.WebGLRenderTarget(8, 8, { type: T.HalfFloatType, samples: 2 });
    this.floor.material.uniforms.mirror.value = this.target.texture;
    this.under = new T.PerspectiveCamera();
    this.under.matrixAutoUpdate = true;
    this.reflect = true;
    this.floor.renderOrder = 1;
    this.shade.renderOrder = 2;
    this.scene.add(this.floor, this.shade);
    this.eye = new T.Vector3(5.4, 1.35, 5.2);
    this.look = new T.Vector3(0.1, 0.42, 0);
    new ResizeObserver(() => this.resize()).observe(canvas);
    this.resize();
  }
  resize() {
    const w = this.canvas.clientWidth || 1,
      h = this.canvas.clientHeight || 1;
    this.renderer.setPixelRatio(Math.min(devicePixelRatio, this.sharp ?? 2));
    this.renderer.setSize(w, h, false);
    this.target?.setSize(Math.round(w * 0.6), Math.round(h * 0.6));
    this.camera.aspect = w / h;
    this.camera.updateProjectionMatrix();
  }
  render() {
    this.camera.position.copy(this.eye);
    this.camera.lookAt(this.look);
    const r = this.renderer,
      on = this.reflect && this.floor.visible,
      u = this.floor.material.uniforms;
    u.shine.value = on ? 1 : 0;
    r.shadowMap.autoUpdate = true;
    // The same picture from below the floor, for the reflection.
    if (on) {
      const c = this.under,
        e = this.eye,
        l = this.look;
      c.position.set(e.x, -e.y, e.z);
      c.lookAt(l.x, -l.y, l.z);
      c.updateMatrixWorld();
      c.projectionMatrix.copy(this.camera.projectionMatrix);
      c.projectionMatrix.elements[9] *= -1;
      c.projectionMatrixInverse.copy(c.projectionMatrix).invert();
      c.matrixWorldInverse.copy(c.matrixWorld).invert();
      u.view.value.copy(c.projectionMatrix).multiply(c.matrixWorldInverse);
      const shade = this.shade.visible;
      this.floor.visible = this.shade.visible = false;
      r.setRenderTarget(this.target);
      r.render(this.scene, c);
      r.setRenderTarget(null);
      this.floor.visible = true;
      this.shade.visible = shade;
      r.shadowMap.autoUpdate = false;
    }
    r.render(this.scene, this.camera);
  }
}
