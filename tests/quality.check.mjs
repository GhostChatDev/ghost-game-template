// Quality checks for one game folder ("." for a game at the repository root): accessibility (axe-core on every
// screen, keyboard-only play with a visible focus, reduced motion) and performance (download size, no long freezes
// while playing, memory that does not keep growing over a minute of play and restarts).
//   npm install --no-save --no-package-lock playwright@1.58.2 axe-core@4.14.1   (with the engine, in one command)
//   node tests/quality.check.mjs <game folder>
import { chromium } from "playwright";
import http from "node:http";
import { readFile } from "node:fs/promises";
import path from "node:path";
import { gzipSync } from "node:zlib";

const ROOT = path.resolve(".");
const GAME = process.argv[2] || ".";
const BUDGET_MB = 1.5;        // first visit, engine included, compressed as a web server sends it
const checks = [];
const record = (check, ok, detail) => { checks.push({ check, ok }); console.log(`${ok ? "PASS" : "FAIL"}: ${check}: ${detail}`); };
const TYPES = { ".html": "text/html", ".js": "text/javascript", ".css": "text/css", ".json": "application/json", ".webmanifest": "application/manifest+json", ".png": "image/png", ".svg": "image/svg+xml", ".glb": "model/gltf-binary" };
const server = http.createServer(async (req, res) => {
  try {
    let p = decodeURIComponent(new URL(req.url, "http://x").pathname);
    if (p.endsWith("/")) p += "index.html";
    const file = path.join(ROOT, p);
    if (file !== ROOT && !file.startsWith(ROOT + path.sep)) throw new Error("outside");
    const data = await readFile(file);            // read first: a missing file is a 404, not a crash
    res.writeHead(200, { "content-type": TYPES[path.extname(file)] || "application/octet-stream" });
    res.end(data);
  } catch { res.writeHead(404); res.end(); }
});
await new Promise((r) => server.listen(0, "127.0.0.1", r));
const URL_ = `http://127.0.0.1:${server.address().port}/${GAME === "." ? "" : GAME + "/"}index.html`;
const html = await readFile(path.join(ROOT, GAME, "index.html"), "utf8");
const pin = html.match(/cdn\.jsdelivr\.net\/npm\/(@?[\w.-]+)@([\d.]+)\//);
let local = null;
try { if (pin && JSON.parse(await readFile(path.join(ROOT, "node_modules", pin[1], "package.json"), "utf8")).version === pin[2]) local = path.join(ROOT, "node_modules", pin[1]); } catch { /* CDN */ }
const AXE = path.join(ROOT, "node_modules", "axe-core", "axe.min.js");

const browser = await chromium.launch({ args: ["--use-angle=swiftshader", "--enable-unsafe-swiftshader"] });
async function open(query = "", options = {}) {
  const context = await browser.newContext({ viewport: { width: 1280, height: 800 }, ...options });
  if (local) await context.route(new RegExp(`^https://cdn\\.jsdelivr\\.net/npm/${pin[1]}@[^/]+/`), (r) => r.fulfill({
    path: path.join(local, new URL(r.request().url()).pathname.replace(/^\/npm\/[^/]+@[^/]+\//, "")), contentType: "text/javascript" }));
  const page = await context.newPage();
  const errors = [];
  page.on("pageerror", (e) => errors.push(e.message));
  page.on("console", (m) => { if (m.type() === "error") errors.push(m.text()); });
  const bytes = { total: 0, raw: 0 };
  page.on("response", async (r) => {
    try { const b = await r.body(); bytes.raw += b.length; bytes.total += /image\/|model\//.test(r.headers()["content-type"] || "") ? b.length : gzipSync(b).length; } catch { /* redirects, aborted */ }
  });
  await page.goto(URL_ + query, { waitUntil: "load" });
  await page.waitForFunction(() => window.game?.ready === true, null, { timeout: 20000 });
  return { context, page, errors, bytes };
}
const screenIs = (page, s, ms = 5000) => page.waitForFunction((x) => window.game.screen === x, s, { timeout: ms }).then(() => true, () => false);
const button = (page, name) => page.getByRole("button", { name, exact: true }).filter({ visible: true }).first();
async function axe(page) {
  if (!(await page.evaluate(() => !!window.axe))) await page.addScriptTag({ path: AXE });
  return page.evaluate(async () => {
    const r = await window.axe.run(document, { resultTypes: ["violations"] });
    return r.violations.filter((v) => v.impact === "serious" || v.impact === "critical")
      .map((v) => `${v.id} (${v.impact}): ${v.nodes.slice(0, 2).map((n) => n.target.join(" ")).join(", ")}`);
  });
}

// 1. Accessibility on every screen: no serious or critical axe-core violation (names, contrast, labels, language).
{
  const { context, page } = await open("?round=3");
  const found = {};
  found.title = await axe(page);
  await button(page, "Play").click();
  await screenIs(page, "playing");
  await button(page, "Pause").click();
  await screenIs(page, "paused");
  found.paused = await axe(page);
  await button(page, "Resume").click();
  await screenIs(page, "over", 10000);
  found.over = await axe(page);
  const bad = Object.entries(found).filter(([, v]) => v.length);
  record("accessibility (axe-core, every screen)", !bad.length,
    bad.length ? bad.map(([s, v]) => `${s}: ${v.slice(0, 3).join("; ")}`).join(" | ") : "no serious or critical violation on the title, paused and over screens");
  await context.close();
}

// 2. Keyboard only: every screen puts the focus on its button, the focus can be seen, and Enter / P / Enter play,
//    pause and resume with no mouse.
{
  const { context, page, errors } = await open("?round=20");
  const focus = () => page.evaluate(() => {
    const a = document.activeElement;
    if (!(a instanceof HTMLButtonElement)) return { name: null };
    const s = getComputedStyle(a);
    return { name: a.textContent.trim(), ring: s.outlineStyle !== "none" && parseFloat(s.outlineWidth) >= 2 };
  });
  await page.keyboard.press("Tab"); await page.keyboard.press("Shift+Tab");   // keyboard mode: :focus-visible applies
  const onTitle = await focus();
  await page.keyboard.press("Enter");
  const started = await screenIs(page, "playing");
  await page.keyboard.press("KeyP");
  const paused = await screenIs(page, "paused");
  const onPause = await focus();
  await page.keyboard.press("Enter");
  const resumed = await screenIs(page, "playing");
  const ok = onTitle.name === "Play" && onTitle.ring && started && paused && onPause.name === "Resume" && onPause.ring && resumed && !errors.length;
  record("keyboard only", ok, `title focus: ${onTitle.name} (ring ${onTitle.ring}); Enter started: ${started}; P paused: ${paused}; pause focus: ${onPause.name} (ring ${onPause.ring}); Enter resumed: ${resumed}${errors.length ? `; ${errors[0]}` : ""}`);
  await context.close();
}

// 3. Reduced motion: with the system setting on, the page runs no CSS animation and the game still plays.
{
  const { context, page, errors } = await open("", { reducedMotion: "reduce" });
  const media = await page.evaluate(() => matchMedia("(prefers-reduced-motion: reduce)").matches);
  await button(page, "Play").click();
  const playing = await screenIs(page, "playing");
  const anims = await page.evaluate(() => document.getAnimations().filter((a) => a.playState === "running").length);
  record("reduced motion", media && playing && anims === 0 && !errors.length, `setting seen: ${media}; plays: ${playing}; running CSS animations: ${anims}`);
  await context.close();
}

// 4-6. Performance: the first visit's download, long freezes during play, memory over a minute of play and restarts.
{
  const { context, page, errors, bytes } = await open("?round=8");
  await page.waitForTimeout(500);
  const mb = bytes.total / 1024 / 1024;
  record("download size", mb <= BUDGET_MB, `${mb.toFixed(2)} MB on the first visit as a server sends it (gzip; ${(bytes.raw / 1024 / 1024).toFixed(2)} MB unpacked), engine included (budget ${BUDGET_MB} MB)`);
  await page.evaluate(() => {
    window.__long = [];
    new PerformanceObserver((l) => { for (const e of l.getEntries()) window.__long.push(Math.round(e.duration)); }).observe({ type: "longtask" });
  });
  const cdp = await context.newCDPSession(page);
  const heap = async () => { await cdp.send("HeapProfiler.collectGarbage"); return (await cdp.send("Runtime.getHeapUsage")).usedSize / 1024 / 1024; };
  // Play like a restless player: arrows and Space, Play again whenever a run ends (restarts must not leak).
  const keys = ["ArrowLeft", "ArrowRight", "ArrowUp", "ArrowDown", "Space"];
  let n = 0, runs = 0, h0 = null;
  const until = Date.now() + 60000;
  while (Date.now() < until) {
    const s = await page.evaluate(() => window.game.screen);
    if (s === "title" || s === "over") { await page.keyboard.press("Enter"); runs++; }
    else if (s === "playing") { const k = keys[n++ % keys.length]; await page.keyboard.down(k); await page.waitForTimeout(150); await page.keyboard.up(k); }
    if (h0 === null && Date.now() > until - 50000) h0 = await heap();     // after 10 s: warmed up
    await page.waitForTimeout(100);
  }
  const h1 = await heap();
  const long = await page.evaluate(() => window.__long);
  const freezes = long.filter((d) => d >= 250);
  record("no long freezes while playing", !freezes.length, `${long.length} task(s) over 50 ms in a minute of play${long.length ? ` (longest ${Math.max(...long)} ms)` : ""}; none may reach 250 ms${freezes.length ? `: ${freezes.slice(0, 5).join(", ")} ms` : ""}`);
  record("memory steady", h1 - h0 < 4 && !errors.length, `JS heap ${h0.toFixed(1)} MB after 10 s, ${h1.toFixed(1)} MB after 60 s and ${runs} run(s) (may grow by under 4 MB)${errors.length ? `; ${errors[0]}` : ""}`);
  await context.close();
}

await browser.close();
server.close();
const failed = checks.filter((c) => !c.ok).length;
console.log(failed ? `\n${failed} of ${checks.length} quality checks FAILED (${GAME})` : `\nAll ${checks.length} quality checks passed (${GAME})`);
process.exit(failed ? 1 : 0);
