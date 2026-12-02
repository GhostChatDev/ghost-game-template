Ghost Game Template: a three.js (WebGL2) starter for browser 3D games, no build step. It needs a web server, so opening index.html from disk will not work: use GitHub Pages or a local server.
Live: https://ghostchatdev.github.io/ghost-game-template/ (after GitHub Pages is switched on for this repository)
Copy this repo to start your own game.

## What you get

A complete, tiny game loop that every game needs, already wired and tested:

- **Screens:** Title (Play) → Playing (Pause) → Paused (Resume) → Time's up (Play again). Every screen has a button out of it, so a player is never stuck.
- **Input:** tap or click the ground, arrow keys / WASD, Enter to start, P or Esc to pause, M to mute. A hidden tab pauses by itself.
- **A placeholder goal:** walk to the gold coin before the 30 s round ends. Swap it for your own goal; keep the run / score / over wiring.
- **Sound and music:** effects and an original music loop made in code with [ZzFX](https://github.com/KilledByAPixel/ZzFX) (MIT, vendored), no audio files. The music plays while you play, dips under effects and when paused. Sound and Music buttons mute each; M mutes both; the choices are saved.
- **Save:** the best score is kept in `localStorage` and survives a reload.
- **A debug contract:** `window.game` (same object as `window.__game`) shows `screen`, `score`, `player`, `timeLeft` and more, so checks read the game's real state instead of guessing from pixels.

## Make it your game

After "Use this template" (or any copy): `node tools/rename.mjs "Cave Run"` sets the title, the app name and the
game's own save slots, and creates PRODUCT.md and DESIGN.md to fill in first.

## Publish it

- **On the web:** every merge to `main` is published to the `ghost-pages` branch (`.github/workflows/publish-site.yml`,
  game files only) and the workflow says whether the live site serves it. In Settings, Pages: Deploy from a branch,
  `ghost-pages`, root. No build. Work on other branches never goes live.
- **On a phone:** open it once, then "Install app" (Android, Chrome) or Share, "Add to Home Screen" (iPhone). It opens
  full screen and, after that first visit, plays with no network.
- **On itch.io or a USB stick:** `node tools/package.mjs .` writes `dist/<name>.zip` with the engine inside, so it
  runs with no internet. Upload it to itch.io as an HTML game. CI builds the same zip on every push (artifact
  `game-zip`).
- Your own icon: edit `icons/icon.svg`, then `node tools/icons.mjs .`; and the name and colours in `manifest.webmanifest`.

## Run the checks

```sh
npm install --no-save --no-package-lock playwright@1.58.2 axe-core@4.14.1 && npx playwright install chromium
node tests/base.check.mjs    # the 11 checks
node tests/break.check.mjs   # proves checks 2, 7, 8, 9, 10 and 11 go red when the thing they cover is removed (10 cases)
node tests/publish.check.mjs .   # installs, plays offline, the zip runs with no internet
node tests/quality.check.mjs .   # accessibility, keyboard only, reduced motion, size, freezes, memory
```

No CDN access (a sandbox, a plane)? Also run `npm install --no-save --no-package-lock three@0.187.0`; the checks then serve three from `node_modules`. CI runs both scripts on every push (`.github/workflows/base-checks.yml`).

`?round=5` in the URL shortens the round to 5 seconds for quick playtests.

---
<img src="https://ghostchat.tech/icons/ghost-code-dev.png" width="20" height="20" alt="" align="top"> Built by [Ghost Code Dev](https://ghostchat.tech)
