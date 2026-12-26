// Pictures of the 3D car from the side, for the slow-motion undercut (web/trick.js). Needs the page on a local server and Playwright:
//   python -m http.server 8123 --directory web &
//   node tools/side_view.mjs
import { writeFileSync } from "node:fs";
import { createRequire } from "node:module";
const { chromium } = createRequire(import.meta.url)("playwright");

const browser = await chromium.launch(),
  page = await browser.newPage({ viewport: { width: 1320, height: 330 } });
await page.goto(`${process.env.SITE || "http://localhost:8123"}/credits.html`);
const pictures = await page.evaluate(async () => {
  await document.fonts.load("800 40px Mona");
  const T = await import("/lib/three.js"),
    { Car } = await import("/car.js"),
    { lights } = await import("/studio.js"),
    out = {};
  const canvas = Object.assign(document.createElement("canvas"), { width: 1320, height: 330 }),
    r = new T.WebGLRenderer({ canvas, alpha: true, antialias: true, preserveDrawingBuffer: true });
  r.setSize(1320, 330, false);
  r.toneMapping = T.ACESFilmicToneMapping;
  r.toneMappingExposure = 1.25;
  const scene = new T.Scene(),
    camera = new T.PerspectiveCamera(3.5, 4, 1, 100);
  scene.environment = lights(r);
  camera.position.set(0.25, 2.2, 22.2);
  camera.lookAt(0.25, 0.56, 0);
  const key = new T.SpotLight("#ffffff", 60, 24, 0.5, 0.9, 2);
  key.position.set(2, 7, 5);
  scene.add(key);
  for (const [name, paint, number] of [
    ["you", "#aab2bd", "73"],
    ["them", "#c4121f", "8"],
  ])
    for (const tyre of ["medium", "hard"]) {
      const car = new Car({ paint, tyre, number });
      scene.add(car.root);
      r.render(scene, camera);
      scene.remove(car.root);
      out[`${name}_${tyre}`] = canvas.toDataURL("image/webp", 0.86).split(",")[1];
    }
  return out;
});
for (const [name, text] of Object.entries(pictures))
  writeFileSync(new URL(`../web/img/car_${name}.webp`, import.meta.url), Buffer.from(text, "base64"));
await browser.close();
