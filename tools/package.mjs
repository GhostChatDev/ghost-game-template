// Packs one game into a zip that runs with no internet (itch.io, a USB stick, any static host): the game's files,
// plus the engine from its import map downloaded into vendor/ (and every file the engine imports), with the import
// map pointed there. The pinned engine comes from node_modules when that exact version is installed, else the CDN.
//   node tools/package.mjs <game folder> [--out dist]      -> dist/<name>.zip
import { readFile, writeFile, mkdir, rm, readdir, stat, cp } from "node:fs/promises";
import { execFileSync } from "node:child_process";
import path from "node:path";

const ROOT = path.resolve(".");
const GAME = path.resolve(process.argv[2] || ".");
const outIdx = process.argv.indexOf("--out");
const OUT = path.resolve(outIdx > 0 ? process.argv[outIdx + 1] : "dist");
const NAME = GAME === ROOT ? path.basename(ROOT) : path.basename(GAME);
const SKIP = new Set(["node_modules", "tests", "tools", "test-results", "dist", ".git", ".github"]);
const KEEP = /\.(html|js|css|json|webmanifest|png|svg|jpg|webp|glb|gltf|bin|wav|mp3|ogg|txt)$|^LICENSE/;

const stage = path.join(OUT, `${NAME}-package`);
await rm(stage, { recursive: true, force: true });
await mkdir(stage, { recursive: true });
async function copyGame(from, to) {
  for (const e of await readdir(from, { withFileTypes: true })) {
    if (SKIP.has(e.name) || e.name.startsWith(".") || /\.template\.md$/.test(e.name)) continue;
    if (e.isDirectory()) { await mkdir(path.join(to, e.name), { recursive: true }); await copyGame(path.join(from, e.name), path.join(to, e.name)); }
    else if (KEEP.test(e.name)) await cp(path.join(from, e.name), path.join(to, e.name));
  }
}
await copyGame(GAME, stage);

// The engine: every CDN URL in the import map, plus the relative files those modules import.
const html = await readFile(path.join(stage, "index.html"), "utf8");
const map = JSON.parse(html.match(/<script type="importmap">([\s\S]*?)<\/script>/)[1]);
const got = new Map();
async function fetchFile(url) {
  const m = url.match(/^https:\/\/cdn\.jsdelivr\.net\/npm\/(@?[^@/]+(?:\/[^@/]+)?)@([^/]+)\/(.+)$/);
  if (!m) throw new Error(`not a pinned jsDelivr URL: ${url}`);
  const [, pkg, version, file] = m;
  try {
    const local = JSON.parse(await readFile(path.join(ROOT, "node_modules", pkg, "package.json"), "utf8"));
    if (local.version === version) return { pkg, version, file, bytes: await readFile(path.join(ROOT, "node_modules", pkg, file)) };
  } catch { /* not installed here: download */ }
  const r = await fetch(url);
  if (!r.ok) throw new Error(`${url}: HTTP ${r.status}`);
  return { pkg, version, file, bytes: Buffer.from(await r.arrayBuffer()) };
}
async function vendor(url) {
  if (got.has(url)) return got.get(url);
  const f = await fetchFile(url);
  const local = `vendor/${f.pkg}@${f.version}/${f.file}`;
  got.set(url, local);
  await mkdir(path.dirname(path.join(stage, local)), { recursive: true });
  await writeFile(path.join(stage, local), f.bytes);
  if (/\.m?js$/.test(f.file)) {
    const code = f.bytes.toString("utf8");
    for (const [, rel] of code.matchAll(/(?:\bfrom\s*|\bimport\s*\(?\s*)["'](\.{1,2}\/[^"']+)["']/g)) await vendor(new URL(rel, url).href);
  }
  return local;
}
for (const [name, url] of Object.entries(map.imports)) {
  if (!/^https:/.test(url)) continue;
  if (url.endsWith("/")) throw new Error(`${name}: a folder import (${url}) cannot be packed; import files by name`);
  map.imports[name] = "./" + (await vendor(url));
}
await writeFile(path.join(stage, "index.html"), html.replace(/(<script type="importmap">)[\s\S]*?(<\/script>)/, `$1\n    ${JSON.stringify(map)}\n  $2`));

const zip = path.join(OUT, `${NAME}.zip`);
await rm(zip, { force: true });
execFileSync("zip", ["-q", "-r", "-9", "-X", zip, "."], { cwd: stage });
console.log(`${path.relative(ROOT, zip)}: ${((await stat(zip)).size / 1024).toFixed(0)} KB, engine files: ${[...got.values()].join(", ")}`);
