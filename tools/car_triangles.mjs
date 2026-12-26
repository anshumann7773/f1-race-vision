// Writes the 3D car of web/car.js as plain triangles, for tools/air.py. Needs the page on a local server and Playwright:
//   python -m http.server 8123 --directory web &
//   node tools/car_triangles.mjs data/air
// Four numbers for each corner: x, y, z in metres, and 0 for the body, 1 for a front wheel, 2 for a rear wheel.
import { mkdirSync, writeFileSync } from "node:fs";
import { createRequire } from "node:module";
const { chromium } = createRequire(import.meta.url)("playwright");

const folder = process.argv[2] || "data/air",
  browser = await chromium.launch(),
  page = await browser.newPage();
mkdirSync(folder, { recursive: true });
await page.goto(`${process.env.SITE || "http://localhost:8123"}/credits.html`);
for (const mode of [0, 1]) {
  // wings for the corner, wings for the straight
  const text = await page.evaluate(async (mode) => {
    const { Car } = await import("/car.js"),
      { Vector3 } = await import("/lib/three.js"),
      car = new Car(),
      out = [],
      a = new Vector3();
    car.setMode(mode);
    car.root.updateMatrixWorld(true);
    car.root.traverse((m) => {
      if (!m.isMesh) return;
      const {
          index,
          attributes: { position },
        } = m.geometry,
        n = index ? index.count : position.count;
      let wheel = 0;
      m.traverseAncestors((g) => {
        if (g.name === "wheel front") wheel = 1;
        if (g.name === "wheel rear") wheel = 2;
      });
      for (let i = 0; i < n; i++) {
        a.fromBufferAttribute(position, index ? index.getX(i) : i).applyMatrix4(m.matrixWorld);
        out.push(a.x, a.y, a.z, wheel);
      }
    });
    const bytes = new Uint8Array(new Float32Array(out).buffer);
    let s = "";
    for (let i = 0; i < bytes.length; i += 32768) s += String.fromCharCode(...bytes.subarray(i, i + 32768));
    return btoa(s);
  }, mode);
  writeFileSync(`${folder}/car${mode}.f32`, Buffer.from(text, "base64"));
}
await browser.close();
