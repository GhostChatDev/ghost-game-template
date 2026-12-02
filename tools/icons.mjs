// Renders a game's icons/icon.svg to the PNG sizes phones and browsers install from (192 and 512 px).
//   node tools/icons.mjs <game folder>      (playwright is the only dependency, as for the checks)
// Keep the drawing inside the middle 80% of the square: Android crops the corners ("maskable").
import { chromium } from "playwright";
import { readFile } from "node:fs/promises";
import path from "node:path";

const dir = path.resolve(process.argv[2] || ".", "icons");
const svg = await readFile(path.join(dir, "icon.svg"), "utf8");
const browser = await chromium.launch();
for (const size of [192, 512]) {
  const page = await browser.newPage({ viewport: { width: size, height: size } });
  await page.setContent(`<style>html,body{margin:0}svg{display:block;width:${size}px;height:${size}px}</style>${svg}`);
  await page.screenshot({ path: path.join(dir, `icon-${size}.png`) });
  await page.close();
}
await browser.close();
console.log(`${dir}/icon-192.png and icon-512.png written`);
