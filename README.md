# UNBOUND

A realistic third-person **co-operative chained climbing game** for the browser: up to four
people shackled together at the waist by a physically simulated steel chain, climbing out of
a volcanic prison. Original game, inspired by the chained-co-op genre (benchmark: *Chained Together*).

> **Status: 0.4.0 — four levels (The Abyss, The Foundry, The Mountain Pass, The Sky Ruins), local
> co-op for 2–4 and online co-op for up to 4 (host or join with a room code).** See
> [docs/ROADMAP.md](docs/ROADMAP.md) for what is done and what comes next, and
> [docs/KNOWN_ISSUES.md](docs/KNOWN_ISSUES.md) for honest limitations.

## Run it

```bash
npm install
npm run fetch-assets   # downloads the CC0 textures/HDRI (already committed; re-run if missing)
npm run dev            # http://localhost:5173
```

| Command | What it does |
|---|---|
| `npm run dev` | Vite dev server with hot reload |
| `npm run build` | Typecheck + production build into `dist/` |
| `npm run preview` | Serve the production build |
| `npm test` | Unit, physics-stability and server tests (Vitest, headless Rapier) |
| `npm run e2e` | Headless-Chrome playtest of `dist/` with screenshots in `tools/out/` |
| `npm run e2e:online` | Two headless browsers play online through a local PeerJS server |
| `node --experimental-strip-types tools/retarget-anims.mjs` | Re-bake `assets-src/animations/*.fbx` onto the character rig |
| `npm run server` | Old WebSocket lobby/relay prototype (not used by the game — online is peer-to-peer) |

## Playing online

Main menu → **Online co-op**. One person presses **Host a game** and shares the 5-letter room code
(or **Copy invite link**). Friends enter the code and press **Join**, then **Ready**; the host picks
a level and presses **Start**. Up to 4 players. The host's browser runs the game; game traffic is
peer-to-peer (WebRTC), and the free PeerJS server is only used to find each other — there is no
server to run. Add `?peer=host:port` to the URL to use your own PeerJS server.

## Controls

| | Player 1 / online | Player 2 (local co-op) | Controller (local P3/P4: pads 3–4) |
|---|---|---|---|
| Move | W A S D | Arrow keys | Left stick |
| Camera | Mouse (click to capture) | shared | Right stick |
| Jump / climb a ledge | Space | Enter | A / ✕ |
| Sprint | Left Shift | Right Shift | RB / R2 |
| Walk | Left Alt | | light stick |
| Crouch / stand (slide when sprinting) | C | Right Ctrl | B / ○ |
| Crawl / stand | Z | . | R3 |
| Pull a hanging team-mate up (spam) | T | / | X / □ |
| Emote wheel | Hold G, aim with mouse, release · or 1–4 | Numpad 1–4 | Hold LB + right stick |
| Switch character (solo) | Tab | | |
| Respawn at checkpoint | R | | |
| Pause | Esc | | |
| Perf overlay / chain debug | F3 / F4 | | |

## Tech

Three.js (WebGL2, PBR, AgX tone mapping, bloom, GTAO on Ultra) · TypeScript · Vite · Rapier 3D
physics (fixed 60 Hz step, render interpolation) · Web Audio (HRTF spatial) · Vitest · Playwright ·
GitHub Actions + Pages.

Docs: [architecture](docs/ARCHITECTURE.md) · [roadmap](docs/ROADMAP.md) · [asset register](docs/ASSETS.md) ·
[Meshy pipeline](docs/MESHY.md) · [testing](docs/TESTING.md) · [known issues](docs/KNOWN_ISSUES.md) · [changelog](CHANGELOG.md)
