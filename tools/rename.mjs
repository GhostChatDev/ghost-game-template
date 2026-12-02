// Make a copy of this template its own game (after "Use this template" on GitHub, or a plain copy):
//   node tools/rename.mjs "Cave Run"
// Sets the page title, the title screen heading, the installed app's name, and its own save slots (games on one
// site must not share a best score or a mute setting). Run it once, first; then fill in PRODUCT.md and DESIGN.md.
import { readFile, writeFile, access, cp } from "node:fs/promises";

const TITLE = process.argv[2];
if (!TITLE?.trim()) { console.error('rename: needs a title, e.g. node tools/rename.mjs "Cave Run"'); process.exit(2); }
const slug = TITLE.toLowerCase().normalize("NFKD").replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "") || "game";
const esc = (s) => s.replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" })[c]);
const edit = async (file, f) => { const s = await readFile(file, "utf8"); const t = f(s); if (t === s) throw new Error(`${file}: nothing to change (already renamed?)`); await writeFile(file, t); };

try {
await edit("index.html", (s) => s.replace(/<title>[^<]*<\/title>/, `<title>${esc(TITLE)}</title>`).replace(/(<h1 id="title-h">)[^<]*(<\/h1>)/, `$1${esc(TITLE)}$2`));
await edit("src/main.js", (s) => s.replace(/const SAVE_KEY = "[^"]*";/, `const SAVE_KEY = "${slug}-save-v1";`).replace(/(createSound\(\{ saveKey: ")[^"]*(")/, `$1${slug}-sound-v1$2`));
await edit("manifest.webmanifest", (s) => JSON.stringify({ ...JSON.parse(s), name: TITLE, short_name: TITLE.slice(0, 12) }, null, 2) + "\n");
for (const doc of ["PRODUCT", "DESIGN"]) {
  const made = await access(`${doc}.md`).then(() => true, () => false);
  if (!made) await cp(`${doc}.template.md`, `${doc}.md`);
}
} catch (e) { console.error(`rename: ${e.message}`); process.exit(1); }
console.log(`"${TITLE}": title, heading and app name set; save slots ${slug}-save-v1 / ${slug}-sound-v1. Next: PRODUCT.md and DESIGN.md, then icons/icon.svg (node tools/icons.mjs .).`);
