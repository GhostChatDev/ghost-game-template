// Sound effects for the game loop contract: ZzFX (src/zzfx.js, MIT) builds each effect's samples once; they play
// through one master gain. Sound starts after the first tap or key (browsers refuse earlier), M or the Sound button
// mutes and the choice is saved, nothing plays while the game is paused or the tab is hidden.
// Make effects at https://killedbyapixel.github.io/ZzFX/ and paste the parameter list into EFFECTS.
import { ZZFX } from "./zzfx.js";

export const MASTER = 0.3;          // every effect's loudest sample times MASTER must stay in 0.05..0.5 (checked)

export function createSound({ saveKey, effects }) {
  let muted = false, played = 0, ctx = null, master = null;
  try { muted = localStorage.getItem(saveKey) === "muted"; } catch { /* private mode */ }
  const samples = {};
  for (const [name, params] of Object.entries(effects)) {
    const p = [...params];
    p[1] = 0;                        // no random pitch inside the samples: they are built once
    samples[name] = ZZFX.buildSamples(...p);
  }
  // Every button with data-action="sound" (on the title and pause screens) shows and flips the setting.
  const buttons = [...document.querySelectorAll('button[data-action="sound"]')];
  const show = () => {
    for (const b of buttons) { b.textContent = muted ? "Sound: off" : "Sound: on"; b.setAttribute("aria-pressed", String(!muted)); }
  };
  const unlock = () => {
    if (!ctx) {
      try {
        ctx = new AudioContext({ sampleRate: ZZFX.sampleRate });
        master = ctx.createGain();
        master.gain.value = MASTER;
        master.connect(ctx.destination);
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
    get played() { return played; },
    toggle() {
      muted = !muted;
      try { localStorage.setItem(saveKey, muted ? "muted" : "on"); } catch { /* private mode */ }
      show();
    },
    play(name) {
      const s = samples[name];
      if (!s) { console.error(`no sound effect named ${name}`); return false; } // the checks fail on console errors; the game runs on
      if (muted || !ctx || ctx.state !== "running") return false;
      const buffer = ctx.createBuffer(1, s.length, ZZFX.sampleRate);
      buffer.getChannelData(0).set(s);
      const source = ctx.createBufferSource();
      source.buffer = buffer;
      source.playbackRate.value = 1 + (Math.random() * 2 - 1) * 0.05; // a little variety, outside the game's rng
      source.connect(master);
      source.start();
      played++;
      return true;
    },
    // For the checks: each effect's loudest sample after the master gain, and its length in seconds.
    levels() {
      return Object.fromEntries(Object.entries(samples).map(([n, s]) => {
        let peak = 0;
        for (const v of s) peak = Math.max(peak, Math.abs(v));
        return [n, { peak: +(peak * MASTER).toFixed(3), seconds: +(s.length / ZZFX.sampleRate).toFixed(3) }];
      }));
    },
  };
  for (const b of buttons) b.addEventListener("click", () => sound.toggle());
  addEventListener("keydown", (e) => { if (e.code === "KeyM" && !e.repeat) sound.toggle(); });
  show();
  return sound;
}
