# AGENTS.md

## Rules
- No OrbitControls, no post-processing, no WebGPU, no physics library, no external art.
- WebGL2 only: it has to run on an iPad and an Android phone.
- three.js comes from the import map in index.html at one pinned version. No bundler, no build step, no package.json
  (a package.json makes the Ghost Screenshots check treat the repo as an app and try to build it).
- The camera is fixed: its position and lookAt are constants set once. No zoom, no follow.
- src/daylight.js holds only setTimeOfDay(t).
- window.__game is read-only debug output, and window.game is the same object. Every check reads it, and the Ghost
  Screenshots play test reads window.game.screen and window.game.score. Add fields; never rename or remove one.
- Modules need http: test with a local server or GitHub Pages, never file://.
- First run on a copy: `node tools/rename.mjs "Game Title"` (title, heading, app name and the game's own save
  slots; it also creates PRODUCT.md and DESIGN.md from the templates), fill those in, then stop before building.
- Publishing: the game installs to a phone's home screen and plays offline after one visit (manifest.webmanifest,
  icons/, sw.js, src/offline.js). On a copy, change the manifest's name, short_name and colours and draw
  icons/icon.svg (then `node tools/icons.mjs .`). Keep sw.js next to index.html. `node tools/package.mjs .` makes
  `dist/<repo>.zip` with the engine inside, for itch.io or any static host. Merges to main are published to the
  `ghost-pages` branch for GitHub Pages (.github/workflows/publish-site.yml); other branches never go live.

## The game loop contract (keep it when you change the game)
- `screen` is one of "title", "playing", "paused", "over", and only setScreen() changes it.
- Every screen has a visible button out of it: Play (title), Pause (playing), Resume (paused), Play again (over).
  Keep these button words: the Ghost Screenshots play test looks for Start/Play and Restart/Play again by name.
- Every button works with a tap, a click and the keyboard. Buttons are at least 44 px.
- Game rules run only inside stepGame(dt), at the fixed step, only while screen is "playing". Paused means the rules
  stop and frames keep drawing.
- A hidden tab pauses the game. Nothing ever un-pauses without the player.
- startRun() resets everything a run changes (score, time, player, goal, random seed). Play again must give a clean run.
- Saved data lives in `state` and goes through save()/load(). Read missing fields with `??`; do not write defaults
  into `state` on load. Bump SAVE_KEY's version when the shape changes.
- Tuning numbers live in the constants at the top of src/main.js.
- Sound: effects are ZzFX parameter lists in `createSound({ effects })` in src/main.js, played with
  `sound.play("name")` from the rules (no audio files). Music is `SONG`: an original loop written as notes, one token
  per sixteenth, rendered once into a seamless loop; it plays only while playing (setScreen calls `sound.scene`),
  dips under effects and when paused. Keep src/sound.js and src/zzfx.js (vendored, MIT) unchanged, the Sound and
  Music buttons on the title and pause screens and the M key (mutes both). Each effect peaks at 0.05..0.5 and lasts
  at most 1.5 s; the music stays below the loudest effect (check 11). Write new music; never copy a known tune.

## Adding to the game
1. Replace the coin (the placeholder goal) with the game's real goal, inside stepGame().
2. Add a field to window.__game for anything a check needs to see (enemy count, level, lives).
3. Add a numbered check to tests/base.check.mjs for each new rule, and a break case to tests/break.check.mjs that
   removes the rule and proves the check goes red.
4. Run the checks (base, break, publish, quality). Report which ran and what they printed. Install once, in one
   command (a second `npm install --no-save` removes the first one's packages):
   `npm install --no-save --no-package-lock playwright@1.58.2 axe-core@4.14.1`.

## Models made in Blender (only when PRODUCT.md asks for them)
- The "no external art" rule above stands unless PRODUCT.md selects Blender-made models. Then build them in
  `GhostChatDev/ghost-blender-lab` (each `.glb` is checked and loaded there first) and follow its `play.html`:
  `GLTFLoader` from `three/addons/` at the same pinned three version, the level's `MK_spawn` / `MK_goal` markers and
  `PROP_*` slots, walls found by raycasting the level, and `tools/check_play.mjs` to prove the level can be won.
- 2D instead? `GhostChatDev/ghost-game-template-2d` (Phaser or LittleJS) follows the same game loop contract.

## File map
- index.html: import map (three pinned), HUD (score, time, best), Pause button, help line, the three screen overlays
  (title, paused, over), no-WebGL message, loads src/main.js
- style.css: full-viewport canvas, HUD, 44 px buttons with a focus ring, screen overlays
- src/main.js: tuning constants, save/load, HUD, setScreen(), renderer, fixed camera, lights, ground and grid, player
  box, coin goal with a seeded random, tap and keyboard input, pause on hidden tab, startRun/endRun, stepGame (fixed
  step), sound effects, window.__game / window.game
- src/sound.js: effects and the music loop built once from ZzFX lists, ducking, Sound / Music buttons and M (saved),
  the output level for the checks; src/zzfx.js: ZzFX 1.4.0 (MIT), vendored
- src/daylight.js: setTimeOfDay(t) sets the one sun (setTimeOfDay.sun) colour/intensity/position, morning white to hard orange
- tests/base.check.mjs: the 11 browser checks (Playwright), screenshots in test-results/ (not committed)
- tests/break.check.mjs: removes one piece at a time and requires the matching check to fail
- .github/workflows/base-checks.yml: runs the checks and the break tests on every push
- manifest.webmanifest, icons/ (icon.svg and its 192 / 512 px PNGs), sw.js, src/offline.js: install and offline play
- tools/icons.mjs: icon.svg to PNGs; tools/package.mjs: the self-contained zip
- tests/quality.check.mjs: axe-core on title / paused / over, keyboard only with a visible focus, reduced motion,
  download size (1.5 MB gzip), no freeze of 250 ms or more, a steady JS heap over a minute of play and restarts
- tools/rename.mjs: make a copy its own game (title, app name, save slots)
- tests/publish.check.mjs: installs, plays offline after one visit, the zip runs with every outside request blocked
- PRODUCT.template.md, DESIGN.template.md: stubs a new game fills in first
