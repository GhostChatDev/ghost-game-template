// The base scene's 11 checks. Every check reads window.__game (set by src/main.js) instead of guessing from pixels,
// except the frame check, which must look at pixels to catch a black rectangle.
// Run: npm install --no-save playwright@1.58.2 && npx playwright install chromium && node tests/base.check.mjs
// No CDN access (a sandbox)? Also run: npm install --no-save --no-package-lock three@<the version in index.html>
import { chromium } from "playwright";
import http from "node:http";
import { mkdir, readFile, writeFile } from "node:fs/promises";
import path from "node:path";

const ROOT = path.resolve(".");
const OUT = "test-results";
const TYPES = { ".html": "text/html", ".js": "text/javascript", ".css": "text/css" };
const server = http.createServer(async (req, res) => {
  try {
    let p = decodeURIComponent(new URL(req.url, "http://x").pathname);
    if (p.endsWith("/")) p += "index.html";
    const file = path.join(ROOT, p);
    if (file !== ROOT && !file.startsWith(ROOT + path.sep)) throw new Error("outside"); // not a sibling folder with the same prefix
    const data = await readFile(file);
    res.writeHead(200, { "content-type": TYPES[path.extname(file)] || "application/octet-stream" });
    res.end(data);
  } catch { res.writeHead(404); res.end("not found"); }
});
await new Promise((r) => server.listen(0, "127.0.0.1", r));

// Offline or sandboxed machines often cannot reach the CDN. When node_modules/three holds the exact version pinned in
// index.html's import map (npm install --no-save three@<that version>), the CDN request is answered from it instead.
// Any other version is ignored, so a pin mismatch still fails. CI installs no three, so CI still loads the real CDN.
const PINNED = ((await readFile(path.join(ROOT, "index.html"), "utf8")).match(/three@([0-9][0-9.]*)\//) || [])[1];
let LOCAL_THREE = null;
try {
  const pkg = JSON.parse(await readFile(path.join(ROOT, "node_modules/three/package.json"), "utf8"));
  if (pkg.version === PINNED) LOCAL_THREE = path.join(ROOT, "node_modules/three");
} catch { /* no local copy: use the CDN */ }
if (LOCAL_THREE) console.log(`(three@${PINNED} served from node_modules instead of the CDN)`);
const URL_ = `http://127.0.0.1:${server.address().port}/index.html`;
await mkdir(OUT, { recursive: true });

const results = [];
const record = (n, name, ok, detail) => {
  results.push({ n, ok });
  console.log(`${ok ? "PASS" : "FAIL"}: ${n}. ${name}: ${detail}`);
  if (!ok) console.log(`::error::check ${n} (${name}): ${detail}`);
};

const browser = await chromium.launch({ args: ["--use-angle=swiftshader", "--enable-unsafe-swiftshader"] });

// Ray from a camera looking at the origin through NDC (nx, ny), intersected with the ground plane y = 0.
function groundPoint(cam, nx, ny, aspect, fovDeg) {
  const len = Math.hypot(cam.x, cam.y, cam.z);
  const f = { x: -cam.x / len, y: -cam.y / len, z: -cam.z / len };
  let r = { x: -f.z, y: 0, z: f.x }; // right = forward x world-up (0,1,0)
  const rl = Math.hypot(r.x, r.z);
  r = { x: r.x / rl, y: 0, z: r.z / rl };
  const u = { x: r.y * f.z - r.z * f.y, y: r.z * f.x - r.x * f.z, z: r.x * f.y - r.y * f.x };
  const h = Math.tan((fovDeg * Math.PI) / 360);
  const d = {
    x: f.x + r.x * nx * h * aspect + u.x * ny * h,
    y: f.y + r.y * nx * h * aspect + u.y * ny * h,
    z: f.z + r.z * nx * h * aspect + u.z * ny * h,
  };
  const s = -cam.y / d.y;
  return { x: cam.x + d.x * s, z: cam.z + d.z * s };
}

// The inverse: the pixel where a ground point (x, 0, z) is drawn, from the same camera model. Used to tap the coin.
function screenPoint(cam, p, width, height, fovDeg) {
  const len = Math.hypot(cam.x, cam.y, cam.z);
  const f = { x: -cam.x / len, y: -cam.y / len, z: -cam.z / len };
  let r = { x: -f.z, y: 0, z: f.x };
  const rl = Math.hypot(r.x, r.z);
  r = { x: r.x / rl, y: 0, z: r.z / rl };
  const u = { x: r.y * f.z - r.z * f.y, y: r.z * f.x - r.x * f.z, z: r.x * f.y - r.y * f.x };
  const v = { x: p.x - cam.x, y: -cam.y, z: p.z - cam.z };
  const dot = (a, b) => a.x * b.x + a.y * b.y + a.z * b.z;
  const h = Math.tan((fovDeg * Math.PI) / 360);
  const nx = dot(v, r) / (dot(v, f) * h * (width / height));
  const ny = dot(v, u) / (dot(v, f) * h);
  return { x: ((nx + 1) / 2) * width, y: ((1 - ny) / 2) * height };
}

async function open(viewport, errors, query = "") {
  const context = await browser.newContext({ viewport, hasTouch: true });
  if (LOCAL_THREE) {
    await context.route(/^https:\/\/cdn\.jsdelivr\.net\/npm\/three@[^/]+\//, (route) => {
      const rel = new URL(route.request().url()).pathname.replace(/^\/npm\/three@[^/]+\//, "");
      return route.fulfill({ path: path.join(LOCAL_THREE, rel), contentType: "text/javascript" });
    });
  }
  const page = await context.newPage();
  page.on("pageerror", (e) => errors.push(`uncaught: ${e.message}`));
  page.on("console", (m) => { if (m.type() === "error") errors.push(`console: ${m.text()}`); });
  page.on("requestfailed", (r) => errors.push(`request failed: ${r.url()}`));
  await page.goto(URL_ + query, { waitUntil: "load", timeout: 30000 });
  return { context, page };
}
// Press a screen's button the way a player does (a tap: the template must answer touch, not only a mouse).
async function press(page, name) {
  await page.getByRole("button", { name, exact: true }).filter({ visible: true }).first().tap({ timeout: 5000 });
}
const waitScreen = (page, name, ms = 5000) =>
  page.waitForFunction((n) => window.__game.screen === n, name, { timeout: ms }).then(() => true, () => false);
// Start a run. Returns false (never throws) when Play does not start the game, so the checks after it still run and fail.
async function play(page) {
  await press(page, "Play").catch(() => {});
  return waitScreen(page, "playing");
}
const waitReady = (page, ms) => page.waitForFunction(() => window.__game && window.__game.ready === true, null, { timeout: ms });
const waitFrames = (page, n) => page.waitForFunction((k) => window.__game.frames >= k, n, { timeout: 20000 });

// Distinct colours in a PNG (decoded in the page), so a flat canvas is caught.
async function colours(page, png) {
  return page.evaluate(async (b64) => {
    const img = new Image();
    img.src = "data:image/png;base64," + b64;
    await img.decode();
    const c = document.createElement("canvas");
    c.width = 160; c.height = 160;
    const g = c.getContext("2d");
    g.drawImage(img, 0, 0, 160, 160);
    const d = g.getImageData(0, 0, 160, 160).data;
    const seen = new Set();
    for (let i = 0; i < d.length; i += 4) seen.add((d[i] >> 3) << 10 | (d[i + 1] >> 3) << 5 | (d[i + 2] >> 3));
    return seen.size;
  }, png.toString("base64"));
}

// ---- 1. loads clean, ready within 5 s ----
{
  const errors = [];
  const { context, page } = await open({ width: 844, height: 390 }, errors);
  let ready = true;
  try { await waitReady(page, 5000); } catch { ready = false; }
  await page.waitForTimeout(500);
  record(1, "loads", ready && errors.length === 0,
    ready ? (errors.length ? errors.slice(0, 3).join(" | ") : "window.__game.ready true, no console error") : "window.__game.ready not true within 5 s");
  await context.close();
}

// ---- 2. canvas fills the viewport at 360x640 and 844x390; aspect follows resize ----
{
  const errors = [];
  const { context, page } = await open({ width: 360, height: 640 }, errors);
  await waitReady(page, 15000);
  const measure = () => page.evaluate(() => {
    const r = document.querySelector("canvas").getBoundingClientRect();
    return { w: r.width, h: r.height, vw: innerWidth, vh: innerHeight, aspect: window.__game.camera.aspect };
  });
  const a = await measure();
  await page.setViewportSize({ width: 844, height: 390 });
  await page.waitForTimeout(400);
  const b = await measure();
  const fills = (m) => Math.abs(m.w - m.vw) <= 1 && Math.abs(m.h - m.vh) <= 1;
  const aspectOk = (m) => Math.abs(m.aspect - m.vw / m.vh) < 0.01;
  const ok = fills(a) && fills(b) && aspectOk(a) && aspectOk(b);
  record(2, "viewport", ok, `360x640 canvas ${a.w}x${a.h} aspect ${a.aspect.toFixed(3)}; 844x390 canvas ${b.w}x${b.h} aspect ${b.aspect.toFixed(3)}`);
  await context.close();
}

// ---- 3. frame check: two screenshots 2 s apart differ, and the canvas is not one flat colour ----
{
  const errors = [];
  const { context, page } = await open({ width: 844, height: 390 }, errors);
  await waitReady(page, 15000);
  // The canvas's own pixels, read from its drawing buffer right after a frame (no page overlay can get in).
  const grab = async (file) => {
    const url = await page.evaluate(() => new Promise((resolve) => {
      // rAF callbacks run in order, so this one runs after the game drew this frame, before the buffer clears.
      requestAnimationFrame(() => resolve(document.querySelector("canvas").toDataURL("image/png")));
    }));
    const png = Buffer.from(url.split(",")[1], "base64");
    await writeFile(file, png);
    return png;
  };
  const first = await grab(`${OUT}/frame-1-load.png`);
  await page.waitForTimeout(2000);
  const second = await grab(`${OUT}/frame-2-after-2s.png`);
  const same = Buffer.compare(first, second) === 0;
  const c1 = await colours(page, first);
  const c2 = await colours(page, second);
  record(3, "frames", !same && c1 > 2 && c2 > 2, `screenshots ${same ? "IDENTICAL" : "differ"}; colours ${c1} and ${c2}`);
  await context.close();
}

// ---- 4 + 6. tap the ground: player reaches it in 3 s, frames grow, y stays on the ground ----
{
  const errors = [];
  const { context, page } = await open({ width: 844, height: 390 }, errors);
  await waitReady(page, 15000);
  await play(page);
  const f0 = await page.evaluate(() => window.__game.frames);
  // Sample player y every frame from now on.
  await page.evaluate(() => {
    window.__ys = [];
    const tick = () => { window.__ys.push(window.__game.player.y); requestAnimationFrame(tick); };
    requestAnimationFrame(tick);
  });
  const TAP = { x: 844 * 0.7, y: 390 * 0.65 };
  await page.mouse.click(TAP.x, TAP.y);
  // The expected ground point comes from the tap coordinate sent, never from the app: a ray from the fixed camera
  // (position from __game, looking at the origin, 40 degree vertical fov) through the tapped pixel, hit on y = 0.
  const cam = await page.evaluate(() => window.__game.camera);
  const tgt = groundPoint(cam, TAP.x / 844 * 2 - 1, -(TAP.y / 390) * 2 + 1, 844 / 390, 40);
  await page.waitForTimeout(3000);
  const end = await page.evaluate(() => ({ p: window.__game.player, f: window.__game.frames, ys: window.__ys }));
  {
    const d = Math.hypot(end.p.x - tgt.x, end.p.z - tgt.z);
    const moved = Math.hypot(tgt.x, tgt.z) > 1; // the tap point is away from the start (0,0)
    record(4, "tap to move", d <= 0.5 && moved && end.f > f0,
      `tap pixel (${TAP.x}, ${TAP.y}) = ground (${tgt.x.toFixed(2)}, ${tgt.z.toFixed(2)}), player at (${end.p.x.toFixed(2)}, ${end.p.z.toFixed(2)}), off by ${d.toFixed(3)}; frames ${f0} -> ${end.f}`);
  }
  const worst = end.ys.reduce((m, y) => Math.max(m, Math.abs(y)), 0);
  record(6, "on the ground", end.ys.length > 10 && worst <= 0.05, `${end.ys.length} frames sampled, largest |y| ${worst.toFixed(4)}`);
  await context.close();
}

// ---- 5. camera at frame 10 equals camera at frame 200 ----
{
  const errors = [];
  const { context, page } = await open({ width: 844, height: 390 }, errors);
  await waitFrames(page, 10);
  const c10 = await page.evaluate(() => ({ ...window.__game.camera, f: window.__game.frames }));
  await play(page);
  await page.mouse.click(844 * 0.3, 390 * 0.4); // moving the player must not move the camera
  await waitFrames(page, 200);
  const c200 = await page.evaluate(() => ({ ...window.__game.camera, f: window.__game.frames }));
  const same = c10.x === c200.x && c10.y === c200.y && c10.z === c200.z;
  record(5, "fixed camera", same, `frame ${c10.f}: (${c10.x}, ${c10.y}, ${c10.z}); frame ${c200.f}: (${c200.x}, ${c200.y}, ${c200.z})`);
  await context.close();
}

// ---- 7. save, reload, state comes back identical ----
{
  const errors = [];
  const { context, page } = await open({ width: 844, height: 390 }, errors);
  await waitReady(page, 15000);
  // Load: a probe written to storage must come back as the state after a reload.
  const probe = JSON.stringify({ probe: 7 });
  await page.evaluate((p) => localStorage.setItem(window.__game.saveKey, p), probe);
  await page.reload({ waitUntil: "load" });
  await waitReady(page, 15000);
  const loaded = await page.evaluate(() => JSON.stringify(window.__game.state));
  // Save: storage cleared, save() must write the state back out, and a reload must return it identical.
  const before = await page.evaluate(() => {
    localStorage.removeItem(window.__game.saveKey);
    const ok = typeof window.__game.save === "function" && window.__game.save();
    return { ok, state: JSON.stringify(window.__game.state), stored: localStorage.getItem(window.__game.saveKey) };
  });
  await page.reload({ waitUntil: "load" });
  await waitReady(page, 15000);
  const after = await page.evaluate(() => JSON.stringify(window.__game.state));
  const ok = loaded === probe && before.ok === true && before.stored === before.state && after === before.state;
  record(7, "save and reload", ok, `probe ${probe} loaded as ${loaded}; saved ${before.stored}, state after reload ${after}`);
  await context.close();
}

// ---- 8. the run: title -> Play -> walk to the coin (score 1) -> time runs out -> over, best saved -> Play again ----
{
  const errors = [];
  const ROUND = 4;
  const { context, page } = await open({ width: 844, height: 390 }, errors, `?round=${ROUND}`);
  await waitReady(page, 15000);
  const notes = [];
  const contract = await page.evaluate(() => window.game === window.__game && typeof window.game.screen === "string");
  if (!contract) notes.push("window.game is not window.__game with a screen");
  const title = await page.evaluate(() => window.__game.screen);
  if (title !== "title") notes.push(`opened on "${title}", not "title"`);
  await press(page, "Play").catch(() => {});
  if (!(await waitScreen(page, "playing"))) {
    record(8, "the run", false, "a tap on the Play button did not start the game (screen is not \"playing\")");
    await context.close();
  } else {
  const cam = await page.evaluate(() => window.__game.camera);
  const c = await page.evaluate(() => window.__game.coin);
  const px = screenPoint(cam, c, 844, 390, 40);
  await page.mouse.click(px.x, px.y);
  const scored = await page.waitForFunction(() => window.__game.score >= 1, null, { timeout: (ROUND - 0.5) * 1000 }).then(() => true, () => false);
  if (!scored) notes.push(`tapping the coin at pixel (${px.x.toFixed(0)}, ${px.y.toFixed(0)}) scored nothing`);
  const over = await waitScreen(page, "over", (ROUND + 4) * 1000);
  if (!over) notes.push(`not "over" ${ROUND + 4} s after a ${ROUND} s round`);
  const end = await page.evaluate(() => ({ score: window.__game.score, best: window.__game.best, saved: localStorage.getItem(window.__game.saveKey) }));
  if (over && !(end.best >= end.score && end.score >= 1 && JSON.parse(end.saved || "{}").best === end.best)) notes.push(`best ${end.best} not saved (storage ${end.saved})`);
  await press(page, "Play again").catch(() => notes.push("no visible Play again button on the over screen"));
  const again = await waitScreen(page, "playing");
  const fresh = await page.evaluate(() => ({ score: window.__game.score, t: window.__game.timeLeft }));
  if (!again || fresh.score !== 0 || fresh.t < ROUND - 0.5) notes.push(`Play again gave screen playing=${again}, score ${fresh.score}, time ${fresh.t.toFixed(2)}`);
  if (errors.length) notes.push(errors.slice(0, 3).join(" | "));
  record(8, "the run", notes.length === 0,
    notes.length ? notes.join("; ") : `title -> playing, coin scored, over after ${ROUND} s with best ${end.best} saved, Play again reset score and time`);
  await context.close();
  }
}

// ---- 9. pause: the Pause button and a hidden tab both freeze the rules while frames keep drawing; Resume continues ----
{
  const errors = [];
  const { context, page } = await open({ width: 844, height: 390 }, errors);
  await waitReady(page, 15000);
  await play(page);
  await page.mouse.click(844 * 0.3, 390 * 0.4);
  await page.waitForTimeout(300);
  const notes = [];
  const snap = () => page.evaluate(() => ({ p: window.__game.player, t: window.__game.timeLeft, f: window.__game.frames, s: window.__game.screen }));
  await press(page, "Pause");
  const a = await snap();
  await page.waitForTimeout(800);
  const b = await snap();
  if (a.s !== "paused") notes.push(`Pause gave screen "${a.s}"`);
  if (a.t !== b.t || a.p.x !== b.p.x || a.p.z !== b.p.z) notes.push(`paused, but time ${a.t.toFixed(2)} -> ${b.t.toFixed(2)} and player x ${a.p.x.toFixed(2)} -> ${b.p.x.toFixed(2)}`);
  if (b.f <= a.f) notes.push("paused, and frames stopped drawing too");
  await press(page, "Resume");
  await page.waitForTimeout(500);
  const c = await snap();
  if (c.s !== "playing" || !(c.t < b.t)) notes.push(`Resume gave screen "${c.s}", time ${b.t.toFixed(2)} -> ${c.t.toFixed(2)}`);
  await page.evaluate(() => {
    Object.defineProperty(document, "hidden", { configurable: true, get: () => true });
    document.dispatchEvent(new Event("visibilitychange"));
  });
  const hid = await snap();
  if (hid.s !== "paused") notes.push(`a hidden tab left the game "${hid.s}"`);
  if (errors.length) notes.push(errors.slice(0, 3).join(" | "));
  record(9, "pause", notes.length === 0,
    notes.length ? notes.join("; ") : `paused for 0.8 s: time and player still, frames ${a.f} -> ${b.f}; Resume continued; hidden tab paused`);
  await context.close();
}

// ---- 10. keyboard: Enter starts, a held arrow key walks the player to screen-right (x up, z down) ----
{
  const errors = [];
  const { context, page } = await open({ width: 844, height: 390 }, errors);
  await waitReady(page, 15000);
  await page.keyboard.press("Enter");
  const started = await waitScreen(page, "playing");
  const p0 = await page.evaluate(() => window.__game.player);
  await page.keyboard.down("ArrowRight");
  await page.waitForTimeout(600);
  await page.keyboard.up("ArrowRight");
  const p1 = await page.evaluate(() => window.__game.player);
  const ok = started && p1.x - p0.x > 0.5 && p0.z - p1.z > 0.5 && errors.length === 0;
  record(10, "keyboard", ok, `Enter ${started ? "started" : "did NOT start"} the game; ArrowRight moved (${p0.x.toFixed(2)}, ${p0.z.toFixed(2)}) -> (${p1.x.toFixed(2)}, ${p1.z.toFixed(2)})${errors.length ? "; " + errors[0] : ""}`);
  await context.close();
}

// ---- 11. sound: effects play in a run (start, end), each is audible but far from clipping, M mutes so nothing plays,
// the choice survives a reload, and the Sound button on the title screen turns it back on ----
{
  const errors = [];
  const notes = [];
  const { context, page } = await open({ width: 844, height: 390 }, errors, "?round=2");
  await waitReady(page, 15000).catch(() => notes.push("never ready"));
  const levels = await page.evaluate(() => window.__game.soundLevels || {});
  const names = Object.keys(levels);
  const loud = names.filter((n) => !(levels[n].peak >= 0.05 && levels[n].peak <= 0.5 && levels[n].seconds > 0 && levels[n].seconds <= 1.5));
  if (names.length < 2) notes.push(`only ${names.length} effect(s)`);
  if (loud.length) notes.push(`out of range (peak 0.05..0.5, at most 1.5 s): ${loud.map((n) => `${n} ${JSON.stringify(levels[n])}`).join(", ")}`);
  if (!(await play(page))) notes.push("Play did not start");
  await waitScreen(page, "over", 8000);
  const run = await page.evaluate(() => window.__game.sounds);
  if (run < 2) notes.push(`${run} effect(s) played in a run (want start and end)`);
  await page.keyboard.press("KeyM");
  const mutedNow = await page.evaluate(() => window.__game.muted);
  await page.keyboard.press("Enter");
  await waitScreen(page, "over", 8000);
  const mutedRun = (await page.evaluate(() => window.__game.sounds)) - run;
  if (!mutedNow || mutedRun) notes.push(`M: muted ${mutedNow}, ${mutedRun} effect(s) played while muted`);
  await page.reload({ waitUntil: "load" });
  await waitReady(page, 15000).catch(() => {});
  const kept = await page.evaluate(() => window.__game.muted);
  await press(page, "Sound: off").catch(() => notes.push('no "Sound: off" button on the title screen after a reload'));
  const back = await page.evaluate(() => window.__game.muted);
  if (!kept || back) notes.push(`muted after reload: ${kept}; after the Sound button: ${back}`);
  // Music: M turned it off with the effects; the Music button turns it back on. It must be a seamless loop under the
  // effects, really come out of the speakers while playing (read 10 times over 0.5 s), and dip when paused.
  await press(page, "Music: off").catch(() => notes.push('no "Music: off" button on the title screen'));
  const mi = await page.evaluate(() => window.__game.music);
  const fxPeak = Math.max(...names.map((n) => levels[n].peak));
  if (!mi || Math.abs(mi.seconds - mi.wantSeconds) > 0.001 || mi.seam > 0.05 || mi.rms < 0.01 || mi.peak > fxPeak) notes.push(`music loop: ${JSON.stringify(mi)}`);
  const listen = () => page.evaluate(async () => { let m = 0; for (let i = 0; i < 10; i++) { m = Math.max(m, window.__game.output); await new Promise((r) => setTimeout(r, 50)); } return m; });
  await page.goto(page.url().replace("round=2", "round=20"), { waitUntil: "load" });
  await waitReady(page, 15000).catch(() => {});
  await play(page);
  await page.waitForTimeout(800);
  const live = { level: (await page.evaluate(() => window.__game.music)).level, out: await listen() };
  await press(page, "Pause").catch(() => {});
  await page.waitForTimeout(800);
  const paused = (await page.evaluate(() => window.__game.music)).level;
  if (!(live.level > 0.15 && live.out > 0.003 && paused < live.level / 2)) notes.push(`music: playing level ${live.level}, output ${live.out}; paused level ${paused}`);
  if (errors.length) notes.push(errors[0]);
  record(11, "sound", notes.length === 0, notes.length ? notes.join("; ") :
    `${names.map((n) => `${n} peak ${levels[n].peak}`).join(", ")}; ${run} effects in a run; M muted it, kept after a reload, the Sound button unmuted; music ${mi?.seconds} s loop, seam ${mi?.seam}, peak ${mi?.peak}, out rms ${live.out} playing, level ${paused} paused`);
  await context.close();
}

await browser.close();
server.close();
await writeFile(`${OUT}/results.json`, JSON.stringify(results, null, 2));
const failed = results.filter((r) => !r.ok).length;
console.log(failed ? `\n${failed} of ${results.length} checks FAILED` : `\nAll ${results.length} checks passed`);
process.exit(failed ? 1 : 0);
