// Sound for the game loop contract: effects and music made in code with ZzFX (src/zzfx.js, MIT), no audio files.
// - Effects: each one's samples are built once from a ZzFX parameter list; they play through one gain (MASTER).
// - Music: a short original loop written as notes (see `music` below), rendered once into one buffer that loops
//   with no seam (notes that ring past the end wrap round to the start). It plays while a run is playing, dips
//   under effects, drops to a murmur when paused and fades out on the title and over screens.
// - Sound starts after the first tap or key (browsers refuse earlier). The Sound button mutes effects, the Music
//   button mutes music, M mutes or unmutes both; the choices are saved. A hidden tab silences everything.
// Make effects and instruments at https://killedbyapixel.github.io/ZzFX/ and paste the parameter lists in.
import { ZZFX } from "./zzfx.js";

export const MASTER = 0.3;          // effects: every effect's loudest sample times MASTER must be 0.05..0.5 (checked)
export const MUSIC = 0.22;          // music: its loudest sample times MUSIC must stay below the effects (checked)
const RATE = ZZFX.sampleRate;

// Note names to Hz: "C4", "F#3", "Bb2"; A4 = 440.
const NOTE = { C: 0, D: 2, E: 4, F: 5, G: 7, A: 9, B: 11 };
export function hz(name) {
  const m = /^([A-G])([#b]?)(-?\d)$/.exec(name);
  if (!m) throw new Error(`not a note: ${name}`);
  const midi = 12 * (Number(m[3]) + 1) + NOTE[m[1]] + (m[2] === "#" ? 1 : m[2] === "b" ? -1 : 0);
  return 440 * 2 ** ((midi - 69) / 12);
}

// music = { bpm, steps: steps per beat (4: sixteenths), tracks: [{ instrument: [ZzFX list], notes: "C3 . . . E3 ..." }] }
// Every track has the same number of steps (one token each: a note, or "." for a rest). Returns one loop of samples.
export function renderMusic({ bpm, steps = 4, tracks }) {
  const counts = tracks.map((t) => t.notes.trim().split(/\s+/).length);
  if (new Set(counts).size !== 1) throw new Error(`every track needs the same number of steps (got ${counts.join(", ")})`);
  const stepLen = 60 / bpm / steps, length = Math.round(counts[0] * stepLen * RATE);
  const out = new Float32Array(length);
  for (const t of tracks) {
    t.notes.trim().split(/\s+/).forEach((tok, i) => {
      if (tok === ".") return;
      const p = [...t.instrument];
      p[1] = 0; p[2] = hz(tok);
      const s = ZZFX.buildSamples(...p), at = Math.round(i * stepLen * RATE);
      for (let k = 0; k < s.length; k++) out[(at + k) % length] += s[k];   // the tail wraps: a seamless loop
    });
  }
  let peak = 0;
  for (const v of out) peak = Math.max(peak, Math.abs(v));
  if (peak > 0.95) for (let k = 0; k < length; k++) out[k] *= 0.95 / peak;  // never clips, however many notes stack
  return out;
}

export function createSound({ saveKey, effects, music = null }) {
  let muted = false, musicOff = false, played = 0, ctx = null, fx = null, bus = null, duck = null, analyser = null, loopNode = null;
  let scene = "title";
  try { muted = localStorage.getItem(saveKey) === "muted"; musicOff = localStorage.getItem(`${saveKey}-music`) === "off"; } catch { /* private mode */ }
  const samples = {};
  for (const [name, params] of Object.entries(effects)) {
    const p = [...params];
    p[1] = 0;                        // no random pitch inside the samples: they are built once
    samples[name] = ZZFX.buildSamples(...p);
  }
  const song = music ? renderMusic(music) : null;
  const buttons = (a) => [...document.querySelectorAll(`button[data-action="${a}"]`)];
  const show = () => {
    for (const b of buttons("sound")) { b.textContent = muted ? "Sound: off" : "Sound: on"; b.setAttribute("aria-pressed", String(!muted)); }
    for (const b of buttons("music")) { b.textContent = musicOff ? "Music: off" : "Music: on"; b.setAttribute("aria-pressed", String(!musicOff)); }
  };
  const store = () => { try { localStorage.setItem(saveKey, muted ? "muted" : "on"); localStorage.setItem(`${saveKey}-music`, musicOff ? "off" : "on"); } catch { /* private mode */ } };
  // How loud the music should be now: full while playing, a murmur when paused, silent otherwise.
  const musicLevel = () => (musicOff || !song ? 0 : scene === "playing" ? MUSIC : scene === "paused" ? MUSIC * 0.25 : 0);
  const setMusic = () => { if (bus) bus.gain.setTargetAtTime(musicLevel(), ctx.currentTime, 0.12); };
  const unlock = () => {
    if (!ctx) {
      try {
        ctx = new AudioContext({ sampleRate: RATE });
        analyser = ctx.createAnalyser();             // the checks listen to what really comes out
        analyser.fftSize = 2048;
        analyser.connect(ctx.destination);
        fx = ctx.createGain(); fx.gain.value = MASTER; fx.connect(analyser);
        duck = ctx.createGain(); duck.connect(analyser);
        bus = ctx.createGain(); bus.gain.value = 0; bus.connect(duck);
        if (song) {
          const buffer = ctx.createBuffer(1, song.length, RATE);
          buffer.getChannelData(0).set(song);
          loopNode = ctx.createBufferSource();
          loopNode.buffer = buffer; loopNode.loop = true;
          loopNode.connect(bus); loopNode.start();
        }
        setMusic();
      } catch { ctx = null; return; } // no audio device: the game still runs
    }
    if (ctx.state === "suspended" && !document.hidden) ctx.resume().catch(() => {});
  };
  addEventListener("pointerdown", unlock, true);
  addEventListener("keydown", unlock, true);
  document.addEventListener("visibilitychange", () => {
    if (!ctx) return;
    if (document.hidden) ctx.suspend().catch(() => {}); else ctx.resume().catch(() => {});
  });
  const sound = {
    get muted() { return muted; },
    get musicOff() { return musicOff; },
    get played() { return played; },
    toggle() { muted = !muted; store(); show(); },
    toggleMusic() { musicOff = !musicOff; store(); show(); setMusic(); },
    toggleAll() { const on = muted || musicOff; muted = musicOff = !on; store(); show(); setMusic(); },
    // Tell the sound which screen is up (src/loop.js calls this through onScreen).
    scene(next) { scene = next; setMusic(); },
    play(name) {
      const s = samples[name];
      if (!s) { console.error(`no sound effect named ${name}`); return false; } // the checks fail on console errors; the game runs on
      if (muted || !ctx || ctx.state !== "running") return false;
      const buffer = ctx.createBuffer(1, s.length, RATE);
      buffer.getChannelData(0).set(s);
      const source = ctx.createBufferSource();
      source.buffer = buffer;
      source.playbackRate.value = 1 + (Math.random() * 2 - 1) * 0.05; // a little variety, outside the game's rng
      source.connect(fx);
      source.start();
      // The music dips for a moment so the effect reads.
      duck.gain.cancelScheduledValues(ctx.currentTime);
      duck.gain.setTargetAtTime(0.55, ctx.currentTime, 0.01);
      duck.gain.setTargetAtTime(1, ctx.currentTime + Math.min(0.3, s.length / RATE), 0.08);
      played++;
      return true;
    },
    // For the checks: each effect's loudest sample after its gain and its length; the music loop's figures.
    levels() {
      const peakOf = (s) => { let p = 0; for (const v of s) p = Math.max(p, Math.abs(v)); return p; };
      const out = Object.fromEntries(Object.entries(samples).map(([n, s]) => [n, { peak: +(peakOf(s) * MASTER).toFixed(3), seconds: +(s.length / RATE).toFixed(3) }]));
      return out;
    },
    musicInfo() {
      if (!song) return null;
      let sq = 0, peak = 0;
      for (const v of song) { sq += v * v; peak = Math.max(peak, Math.abs(v)); }
      const want = music.tracks[0].notes.trim().split(/\s+/).length * 60 / music.bpm / (music.steps ?? 4);
      return { seconds: +(song.length / RATE).toFixed(4), wantSeconds: +want.toFixed(4), peak: +(peak * MUSIC).toFixed(3),
        rms: +(Math.sqrt(sq / song.length) * MUSIC).toFixed(4), seam: +Math.abs(song[0] - song[song.length - 1]).toFixed(4),
        level: bus ? +bus.gain.value.toFixed(3) : 0 };
    },
    // RMS of what is coming out of the speakers right now (0 before the first tap).
    output() {
      if (!analyser || ctx.state !== "running") return 0;
      const buf = new Float32Array(analyser.fftSize);
      analyser.getFloatTimeDomainData(buf);
      let sq = 0; for (const v of buf) sq += v * v;
      return +Math.sqrt(sq / buf.length).toFixed(4);
    },
  };
  for (const b of buttons("sound")) b.addEventListener("click", () => sound.toggle());
  for (const b of buttons("music")) b.addEventListener("click", () => sound.toggleMusic());
  addEventListener("keydown", (e) => { if (e.code === "KeyM" && !e.repeat) sound.toggleAll(); });
  show();
  return sound;
}
