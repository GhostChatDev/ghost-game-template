import * as THREE from "three";
import { createSound } from "./sound.js";
import { setTimeOfDay } from "./daylight.js";

// ---- tuning: every number a game designer might change lives here ----
// Fixed camera: set once here, never changed after.
const CAMERA_POSITION = Object.freeze({ x: 12, y: 12, z: 12 });
const CAMERA_LOOK_AT = Object.freeze({ x: 0, y: 0, z: 0 });
const STEP = 1 / 60;          // fixed timestep (s)
const MAX_FRAME = 0.25;       // a slow frame never runs more than this much simulation
const SPEED = 4;              // player speed (units/s)
const DEADZONE = 0.05;        // stop this close to the target
const PLAYER_SIZE = 1;
const ARENA_HALF = 8;         // the player stays inside |x| <= 8 and |z| <= 8
const COIN_RADIUS = 0.8;      // pick-up distance
const DAY_LENGTH = 40;        // seconds for morning -> evening -> morning
const SAVE_KEY = "ghost-game-save-v1";
// Round length. ?round=N (1..600 s) shortens it for checks and playtests; the game itself never reads the URL otherwise.
const ROUND_SECONDS = Math.min(600, Math.max(1, Number(new URLSearchParams(location.search).get("round")) || 30));
const REDUCED_MOTION = window.matchMedia("(prefers-reduced-motion: reduce)").matches;

// ---- save / load: `state` is the only thing written to storage ----
// Do not fill defaults into `state` on load (check 7 needs it to come back exactly as stored): read with ?? instead.
let state = {};
function save() {
  try { localStorage.setItem(SAVE_KEY, JSON.stringify(state)); return true; } catch { return false; }
}
function load() {
  try {
    const raw = localStorage.getItem(SAVE_KEY);
    const parsed = raw ? JSON.parse(raw) : null;
    state = parsed && typeof parsed === "object" ? parsed : {};
  } catch { state = {}; }
  return state;
}
load();
const bestScore = () => (Number.isFinite(state.best) ? state.best : 0);

// ---- HUD ----
const hudScore = document.getElementById("score");
const hudTime = document.getElementById("time");
const hudBest = document.getElementById("best");
let score = 0;
let timeLeft = ROUND_SECONDS;
function setScore(value) { score = value; hudScore.textContent = `Score: ${score}`; }
function drawHud() {
  const t = `Time: ${Math.ceil(timeLeft)}`;
  const b = `Best: ${bestScore()}`;
  if (hudTime.textContent !== t) hudTime.textContent = t; // only touch the page when the text changes
  if (hudBest.textContent !== b) hudBest.textContent = b;
}
setScore(0);
drawHud();

// ---- screens: title -> playing <-> paused -> over -> playing ----
// One variable decides what the player sees and whether the simulation runs. Every screen has a button out of it.
const SCREENS = ["title", "playing", "paused", "over"];
let screen = "title";
const pauseBtn = document.getElementById("pause-btn");
function setScreen(next) {
  if (!SCREENS.includes(next)) throw new Error(`unknown screen ${next}`);
  screen = next;
  for (const s of ["title", "paused", "over"]) document.getElementById(`screen-${s}`).hidden = s !== next;
  pauseBtn.hidden = next !== "playing";
  const visible = document.querySelector(`#screen-${next} button`);
  if (visible) visible.focus({ preventScroll: true }); // keyboard players land on the screen's button
  sound.scene(next);                                    // the music plays only while playing (dips when paused)
}

// ---- renderer (WebGL2 only) ----
const canvas = document.createElement("canvas");
canvas.setAttribute("role", "img");
canvas.setAttribute("aria-label", "A grassy field seen from above, with a blue box (you) and a gold coin.");
const gl = canvas.getContext("webgl2", { antialias: true });
if (!gl) {
  document.getElementById("nogl").hidden = false;
  throw new Error("WebGL2 is not available");
}
const renderer = new THREE.WebGLRenderer({ canvas, context: gl, antialias: true });
renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));
renderer.outputColorSpace = THREE.SRGBColorSpace;
document.body.prepend(canvas);

const scene = new THREE.Scene();
scene.background = new THREE.Color(0xcfd8dc);

const camera = new THREE.PerspectiveCamera(40, 1, 0.1, 200);
camera.position.set(CAMERA_POSITION.x, CAMERA_POSITION.y, CAMERA_POSITION.z);
camera.lookAt(CAMERA_LOOK_AT.x, CAMERA_LOOK_AT.y, CAMERA_LOOK_AT.z);

// ---- lights ----
const hemi = new THREE.HemisphereLight(0xeef4ff, 0x6b7a5a, 0.9);
scene.add(hemi);
const sun = setTimeOfDay.sun;
scene.add(sun);
setTimeOfDay(0);

// ---- ground + grid ----
const ground = new THREE.Mesh(
  new THREE.PlaneGeometry(200, 200),
  new THREE.MeshLambertMaterial({ color: 0x8fa876 }),
);
ground.rotation.x = -Math.PI / 2;
scene.add(ground);
const grid = new THREE.GridHelper(200, 200, 0x5f7350, 0x5f7350);
grid.material.transparent = true;
grid.material.opacity = 0.25;
grid.position.y = 0.002;
scene.add(grid);

// ---- player ----
const player = new THREE.Mesh(
  new THREE.BoxGeometry(PLAYER_SIZE, PLAYER_SIZE, PLAYER_SIZE),
  new THREE.MeshLambertMaterial({ color: 0x2f6fde }),
);
player.position.set(0, PLAYER_SIZE / 2, 0); // bottom of the box sits on the ground
scene.add(player);
let target = null;

// ---- coin: the placeholder goal. Replace it with your game's goal, keep the run/score/over wiring. ----
const coin = new THREE.Mesh(
  new THREE.CylinderGeometry(0.4, 0.4, 0.12, 20),
  new THREE.MeshLambertMaterial({ color: 0xf2b705 }),
);
coin.rotation.x = Math.PI / 2;
coin.position.y = 0.5;
scene.add(coin);
// Seeded random numbers: every run places the coins in the same order, so a run can be replayed and checked.
function mulberry32(seed) {
  return () => {
    seed = (seed + 0x6d2b79f5) | 0;
    let t = Math.imul(seed ^ (seed >>> 15), 1 | seed);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}
let rng = mulberry32(1);
// Screen-aligned ground axes for this fixed camera: right and "away from the camera".
const RIGHT = new THREE.Vector2(1, -1).normalize();
const AWAY = new THREE.Vector2(-1, -1).normalize();
function placeCoin() {
  // Near the middle of the view, so it is on screen in portrait too, and never on top of the player.
  for (let i = 0; i < 20; i++) {
    const a = (rng() * 2 - 1) * 3;
    const b = (rng() * 2 - 1) * 4;
    const x = RIGHT.x * a + AWAY.x * b;
    const z = RIGHT.y * a + AWAY.y * b;
    if (Math.hypot(x - player.position.x, z - player.position.z) > 2) { coin.position.x = x; coin.position.z = z; return; }
  }
}

// ---- input: tap / click the ground, or keys ----
const clampArena = (v) => Math.min(ARENA_HALF, Math.max(-ARENA_HALF, v));
const raycaster = new THREE.Raycaster();
const ndc = new THREE.Vector2();
canvas.addEventListener("pointerdown", (event) => {
  if (screen !== "playing") return;
  const rect = canvas.getBoundingClientRect();
  ndc.set(((event.clientX - rect.left) / rect.width) * 2 - 1, -((event.clientY - rect.top) / rect.height) * 2 + 1);
  raycaster.setFromCamera(ndc, camera);
  const hit = raycaster.intersectObject(ground, false)[0];
  if (hit) target = new THREE.Vector2(clampArena(hit.point.x), clampArena(hit.point.z));
});

const held = new Set();
const KEY_DIRS = {
  ArrowUp: [0, 1], KeyW: [0, 1], ArrowDown: [0, -1], KeyS: [0, -1],
  ArrowLeft: [-1, 0], KeyA: [-1, 0], ArrowRight: [1, 0], KeyD: [1, 0],
};
window.addEventListener("keydown", (event) => {
  const onButton = event.target instanceof HTMLButtonElement;
  if (KEY_DIRS[event.code]) {
    held.add(event.code);
    if (screen === "playing") event.preventDefault(); // arrows must not scroll the page
    return;
  }
  if ((event.code === "Escape" || event.code === "KeyP") && (screen === "playing" || screen === "paused")) {
    togglePause();
    return;
  }
  // Enter / Space press the focused button already; only handle them when no button has focus.
  if (!onButton && (event.code === "Enter" || event.code === "Space")) {
    if (screen === "title" || screen === "over") startRun();
    else if (screen === "paused") setScreen("playing");
  }
});
window.addEventListener("keyup", (event) => held.delete(event.code));
window.addEventListener("blur", () => held.clear());

// Buttons: one listener, the data-action says what each one does.
document.addEventListener("click", (event) => {
  const button = event.target.closest("button[data-action]");
  if (!button) return;
  const action = button.dataset.action;
  if (action === "play" || action === "again") startRun();
  else if (action === "pause" || action === "resume") togglePause();
});

// A hidden tab or a phone call must never kill the player: pause, and wait for the player to resume.
document.addEventListener("visibilitychange", () => {
  if (document.hidden && screen === "playing") setScreen("paused");
});

// ---- sound: ZzFX parameter lists (make them at https://killedbyapixel.github.io/ZzFX/); src/sound.js plays them,
// mutes on M or the Sound button and saves the choice. Call sound.play("name") from the rules. ----
// Music: an original 4-bar loop (Am F C G), one token per sixteenth note ("." rests). Change the notes, the
// instruments (ZzFX lists; the pitch is set per note) or the tempo; src/sound.js renders it once as a seamless loop.
const SONG = { bpm: 108, tracks: [
  { instrument: [.55, 0, 0, .01, .14, .08, 1, 1], notes: "A2 . . . . . A3 . A2 . . . . . E3 . F2 . . . . . F3 . F2 . . . . . C3 . C2 . . . . . C3 . C2 . . . . . G2 . G2 . . . . . G3 . G2 . . . . . D3 ." },
  { instrument: [.2, 0, 0, .005, .02, .18, 2, .8], notes: "A4 . E5 . C5 . A5 . A4 . E5 . C5 . E5 . F4 . C5 . A4 . F5 . F4 . C5 . A4 . C5 . C4 . G4 . E4 . C5 . C4 . G4 . E4 . G4 . G4 . D5 . B4 . G5 . G4 . D5 . B4 . D5 ." },
  { instrument: [.06, 0, 0, 0, .005, .03, 4, 1], notes: ". . A7 . . . A7 . . . A7 . . . A7 . . . A7 . . . A7 . . . A7 . . . A7 . . . A7 . . . A7 . . . A7 . . . A7 . . . A7 . . . A7 . . . A7 . . . A7 ." },
] };
const sound = createSound({ saveKey: "ghost-game-template-sound-v1", music: SONG, effects: {
  start: [, , 537, .02, .02, .22, 1, 1.59, -6.98, 4.97],
  coin: [, , 1675, , .06, .24, 1, 1.82, , , 837, .06],
  over: [, , 400, .04, .3, .5, 1, .5, -3, , , , , , , , .1],
} });

// ---- the run ----
function startRun() {
  rng = mulberry32(1);
  setScore(0);
  timeLeft = ROUND_SECONDS;
  player.position.set(0, PLAYER_SIZE / 2, 0);
  target = null;
  placeCoin();
  drawHud();
  setScreen("playing");
  sound.play("start");
}
function togglePause() {
  if (screen === "playing") setScreen("paused");
  else if (screen === "paused") setScreen("playing");
}
function endRun() {
  if (score > bestScore()) { state.best = score; save(); }
  document.getElementById("over-text").textContent = `Score ${score}. Best ${bestScore()}.`;
  drawHud();
  setScreen("over");
  sound.play("over");
}

function stepPlayer(dt) {
  let kx = 0;
  let ky = 0;
  for (const code of held) { kx += KEY_DIRS[code][0]; ky += KEY_DIRS[code][1]; }
  if (kx || ky) {
    target = null; // keys override a tap target
    const len = Math.hypot(kx, ky);
    const dx = (RIGHT.x * kx + AWAY.x * ky) / len;
    const dz = (RIGHT.y * kx + AWAY.y * ky) / len;
    player.position.x = clampArena(player.position.x + dx * SPEED * dt);
    player.position.z = clampArena(player.position.z + dz * SPEED * dt);
    return;
  }
  if (!target) return;
  const dx = target.x - player.position.x;
  const dz = target.y - player.position.z;
  const dist = Math.hypot(dx, dz);
  if (dist <= DEADZONE) return;
  const move = Math.min(SPEED * dt, dist);
  player.position.x += (dx / dist) * move;
  player.position.z += (dz / dist) * move;
}

// One fixed step of game rules. Add new systems here, in order, and only here.
function stepGame(dt) {
  stepPlayer(dt);
  if (Math.hypot(coin.position.x - player.position.x, coin.position.z - player.position.z) <= COIN_RADIUS) {
    setScore(score + 1);
    sound.play("coin");
    placeCoin();
  }
  timeLeft = Math.max(0, timeLeft - dt);
  if (timeLeft === 0) endRun();
}

// ---- resize ----
function resize() {
  const w = window.innerWidth;
  const h = window.innerHeight;
  renderer.setSize(w, h, false);
  camera.aspect = w / h;
  camera.updateProjectionMatrix();
}
window.addEventListener("resize", resize);
resize();

// ---- read-only debug object for the checks ----
// window.__game is what tests/base.check.mjs reads; window.game is the same object, because the Ghost Screenshots
// play test reads window.game.screen and window.game.score. Add fields, never rename or remove one.
let frames = 0;
let ready = false;
const xyz = (v) => Object.freeze({ x: v.x, y: v.y, z: v.z });
const debug = Object.freeze({
  get player() { return Object.freeze({ ...xyz(player.position), y: player.position.y - PLAYER_SIZE / 2 }); },
  get camera() { return Object.freeze({ ...xyz(camera.position), aspect: camera.aspect }); },
  get target() { return target ? Object.freeze({ x: target.x, z: target.y }) : null; },
  get coin() { return Object.freeze({ x: coin.position.x, z: coin.position.z }); },
  get frames() { return frames; },
  get ready() { return ready; },
  get screen() { return screen; },
  get score() { return score; },
  get best() { return bestScore(); },
  get timeLeft() { return timeLeft; },
  get roundSeconds() { return ROUND_SECONDS; },
  get state() { return JSON.parse(JSON.stringify(state)); },
  get saveKey() { return SAVE_KEY; },             // the checks read the key here: renaming the game never breaks them
  get muted() { return sound.muted; },
  get musicOff() { return sound.musicOff; },
  get music() { return sound.musicInfo(); },
  get output() { return sound.output(); },
  get sounds() { return sound.played; },
  get soundLevels() { return sound.levels(); },
  save,
});
for (const name of ["__game", "game"]) {
  Object.defineProperty(window, name, { configurable: false, enumerable: true, value: debug });
}

// ---- loop: fixed timestep simulation, render every frame ----
// The rules only run while playing. The daylight keeps turning on the title and game-over screens so the world is alive,
// and stops when paused, so a paused game is visibly still.
const clock = new THREE.Clock();
let acc = 0;
let elapsed = 0;
let spin = 0;
renderer.setAnimationLoop(() => {
  const delta = Math.min(clock.getDelta(), MAX_FRAME);
  if (screen !== "paused") {
    acc += delta;
    while (acc >= STEP) {
      if (screen === "playing") stepGame(STEP);
      elapsed += STEP;
      if (!REDUCED_MOTION) spin += STEP * 2;
      acc -= STEP;
    }
  }
  const phase = (elapsed % DAY_LENGTH) / DAY_LENGTH;
  setTimeOfDay(phase < 0.5 ? phase * 2 : 2 - phase * 2);
  coin.rotation.z = spin;
  drawHud();
  renderer.render(scene, camera);
  frames++;
  ready = true;
});
setScreen("title");
