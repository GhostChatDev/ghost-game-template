// Publish checks for one game folder ("." for a game at the repository root): it installs (manifest and icons),
// a second visit plays with no network (service worker), and tools/package.mjs makes a zip that runs with no
// internet at all (for itch.io or any static host).
//   node tests/publish.check.mjs <game folder>
import { chromium } from "playwright";
import http from "node:http";
import { readFile, mkdtemp, rm, stat } from "node:fs/promises";
import { execFileSync } from "node:child_process";
import os from "node:os";
import path from "node:path";

const ROOT = path.resolve(".");
const GAME = process.argv[2] || ".";
const checks = [];
const record = (check, ok, detail) => { checks.push({ check, ok }); console.log(`${ok ? "PASS" : "FAIL"}: ${check}: ${detail}`); };
const TYPES = { ".html": "text/html", ".js": "text/javascript", ".css": "text/css", ".json": "application/json", ".webmanifest": "application/manifest+json", ".png": "image/png", ".svg": "image/svg+xml", ".glb": "model/gltf-binary" };
function serve(dir) {
  const server = http.createServer(async (req, res) => {
    try {
      let p = decodeURIComponent(new URL(req.url, "http://x").pathname);
      if (p.endsWith("/")) p += "index.html";
      const file = path.join(dir, p);
      if (file !== dir && !file.startsWith(dir + path.sep)) throw new Error("outside");
      const data = await readFile(file);            // read first: a missing file is a 404, not a crash
      res.writeHead(200, { "content-type": TYPES[path.extname(file)] || "application/octet-stream" });
      res.end(data);
    } catch { res.writeHead(404); res.end(); }
  });
  return new Promise((r) => server.listen(0, "127.0.0.1", () => r({ server, base: `http://127.0.0.1:${server.address().port}` })));
}
// The pinned engine from node_modules when that exact version is installed (machines with no CDN access).
const html = await readFile(path.join(ROOT, GAME, "index.html"), "utf8");
const pin = html.match(/cdn\.jsdelivr\.net\/npm\/(@?[\w.-]+)@([\d.]+)\//);
let local = null;
try { if (pin && JSON.parse(await readFile(path.join(ROOT, "node_modules", pin[1], "package.json"), "utf8")).version === pin[2]) local = path.join(ROOT, "node_modules", pin[1]); } catch { /* CDN */ }
const browser = await chromium.launch({ args: ["--use-angle=swiftshader", "--enable-unsafe-swiftshader"] });
async function context({ offlineOnly = false } = {}) {
  const c = await browser.newContext({ viewport: { width: 1280, height: 800 } });
  if (offlineOnly) await c.route((u) => !u.href.startsWith("http://127.0.0.1"), (r) => r.abort());
  else if (local) await c.route(new RegExp(`^https://cdn\\.jsdelivr\\.net/npm/${pin[1]}@[^/]+/`), (r) => r.fulfill({
    path: path.join(local, new URL(r.request().url()).pathname.replace(/^\/npm\/[^/]+@[^/]+\//, "")), contentType: "text/javascript" }));
  return c;
}
async function playable(page, errors) {
  const ready = await page.waitForFunction(() => window.game?.ready === true, null, { timeout: 20000 }).then(() => true, () => false);
  if (!ready) return `not ready${errors.length ? `: ${errors[0]}` : ""}`;
  await page.getByRole("button", { name: "Play", exact: true }).filter({ visible: true }).first().click({ timeout: 5000 }).catch(() => {});
  const playing = await page.waitForFunction(() => window.game.screen === "playing", null, { timeout: 5000 }).then(() => true, () => false);
  return playing ? (errors.length ? `error: ${errors[0]}` : null) : "Play did not start the game";
}
const watch = (page) => { const errors = []; page.on("pageerror", (e) => errors.push(e.message)); page.on("console", (m) => { if (m.type() === "error") errors.push(m.text()); }); return errors; };
const pngSize = async (file) => { const b = await readFile(file); return b.toString("ascii", 1, 4) === "PNG" ? [b.readUInt32BE(16), b.readUInt32BE(20)] : null; };

// 1. Install: a manifest with a name, standalone display, a start URL and 192 / 512 px PNG icons that exist.
{
  const href = html.match(/<link rel="manifest" href="([^"]+)"/)?.[1];
  let detail = "no <link rel=\"manifest\"> in index.html", ok = false;
  if (href) {
    const m = JSON.parse(await readFile(path.join(ROOT, GAME, href), "utf8"));
    const sizes = {};
    for (const i of m.icons || []) sizes[i.sizes] = await pngSize(path.join(ROOT, GAME, i.src)).catch(() => null);
    const iconsOk = ["192x192", "512x512"].every((s) => sizes[s] && `${sizes[s][0]}x${sizes[s][1]}` === s);
    const theme = /<meta name="theme-color"/.test(html), apple = /<link rel="apple-touch-icon"/.test(html);
    ok = !!(m.name && m.short_name && m.start_url && m.display === "standalone" && m.background_color && iconsOk && theme && apple);
    detail = `"${m.name}" (${m.short_name}), display ${m.display}, start ${m.start_url}, icons ${JSON.stringify(sizes)}, theme-color ${theme}, apple-touch-icon ${apple}`;
  }
  record("install: manifest and icons", ok, detail);
}

// 2. Offline: visit once, then reload with the network off; the game loads and plays.
{
  const { server, base } = await serve(ROOT);
  const c = await context();
  const page = await c.newPage();
  const errors = watch(page);
  const url = `${base}/${GAME === "." ? "" : GAME + "/"}index.html`;
  await page.goto(url, { waitUntil: "load" });
  const cached = await page.waitForFunction(() => window.offline?.ready || window.offline?.error, null, { timeout: 20000 }).then(() => page.evaluate(() => window.offline.ready), () => false);
  await page.reload({ waitUntil: "load" });                                   // now the worker controls the page
  const controlled = await page.evaluate(() => !!navigator.serviceWorker.controller);
  await c.setOffline(true);
  errors.length = 0;
  await page.reload({ waitUntil: "load" }).catch(() => {});
  const why = await playable(page, errors);
  record("offline: a second visit plays with no network", cached && controlled && !why,
    `cached after the first visit: ${cached}; worker in control: ${controlled}; offline reload: ${why ?? "loads and Play starts the game"}`);
  await c.close(); server.close();
}

// 3. The zip: unpacked anywhere, it runs with every request outside it blocked (the engine is inside).
{
  const tmp = await mkdtemp(path.join(os.tmpdir(), "pack-"));
  let why, size = 0;
  try {
    const out = execFileSync(process.execPath, [path.join(ROOT, "tools", "package.mjs"), GAME, "--out", tmp], { cwd: ROOT, encoding: "utf8" });
    const zip = out.match(/(\S+\.zip):/)?.[1];
    const zipPath = path.isAbsolute(zip) ? zip : path.join(ROOT, zip);
    size = (await stat(zipPath)).size;
    const dir = path.join(tmp, "unzipped");
    execFileSync("unzip", ["-q", zipPath, "-d", dir]);
    const { server, base } = await serve(dir);
    const c = await context({ offlineOnly: true });
    const page = await c.newPage();
    const errors = watch(page);
    const failed = [];
    page.on("requestfailed", (r) => { if (!r.url().startsWith(base)) failed.push(r.url()); });
    await page.goto(`${base}/index.html`, { waitUntil: "load" });
    why = (await playable(page, errors)) ?? (failed.length ? `asked the internet for ${failed[0]}` : null);
    await c.close(); server.close();
  } catch (e) { why = String(e.message || e).split("\n")[0]; }
  record("zip: runs with no internet", !why && size > 0 && size < 3 * 1024 * 1024, `${(size / 1024).toFixed(0)} KB (under 3 MB); ${why ?? "loads and Play starts the game with every outside request blocked"}`);
  await rm(tmp, { recursive: true, force: true });
}

await browser.close();
const failed = checks.filter((c) => !c.ok).length;
console.log(failed ? `\n${failed} of ${checks.length} publish checks FAILED (${GAME})` : `\nAll ${checks.length} publish checks passed (${GAME})`);
process.exit(failed ? 1 : 0);
