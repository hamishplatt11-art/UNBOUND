# Changelog

## 0.2.1 — menu fix (2026-12-01)

- **Menu buttons didn't respond to clicks.** The faded-out loading screen stayed on top of the page
  (a CSS specificity bug kept it clickable) and swallowed every click. It is now removed after
  fading. The playtest now clicks the real menu buttons and hit-tests every button, instead of
  starting the game through the debug hook.

## 0.2.0 — animation set, stances, slides, emotes, The Gallery (2026-12-01)

- **All 14 supplied Mixamo animations in game**, retargeted offline onto the Meshy rig
  (`tools/retarget-anims.mjs`), with take-off, landing, impact and slide frames measured from the motion.
  - Idle / Walking / Running: standing locomotion, speed-matched.
  - Crouched Walking: new **crouch** stance (C). Low Crawl: new **crawl** stance (Z).
  - Jump / Running Jump / Jumping: standing, running and **sprinting long-leap** jumps, picked by ground
    speed and driven by the physics arc.
  - Sprint To Backslide: new **slide** (sprint + C) under low obstacles.
  - Falling To Roll: falling pose, and a **landing roll** after big drops while moving.
  - Hard Landing: **hard landing** after big drops when not moving (stuns for 0.9 s); also an emote.
  - Belly Dance, Macarena Dance, Front Flip (+ Hard Landing): **emote wheel** (hold G / LB, or 1–4).
- Capsule really changes height per stance (1.8 / 1.2 / 0.7 m); you can't stand up under a ceiling.
- Air control keeps momentum when you let go of the stick (light drag instead of braking).
- **The Gallery**: new section after the summit shelf — slide gate (0.95 m), crouch slab (1.35 m),
  crawl tunnel (0.85 m), a 4.2 m sprint leap, and a 3.8 m drop for rolls/hard landings; 3 new
  checkpoints; work lamps; context prompts that teach each move.
- Removed the three.js "Soldier" placeholder (its clips are replaced).
- Tests: 22 physics/server tests (new: crouch, ceiling block, slide, crawl, roll vs hard landing, jump styles); playtest checks emote, crouch, crawl and the Gallery prompt.

## 0.1.1 — fixes (2026-12-01)

- Retargeting: spine bones are matched by hierarchy, not name. Meshy numbers its spine top-down
  (Spine02 → Spine01 → Spine), Mixamo bottom-up; the mismatch had folded the torso so characters
  stood hunched (head top at 1.41 m instead of 1.68 m).
- Name tags sit just above the head.
- GitHub Pages deployment enabled and verified (live build loads with no errors).

## 0.1.0 — Phase 0: foundation and physics test (2026-12-01)

- Project: Vite 8, TypeScript, Three.js r187, Rapier 0.21 (compat), Vitest, Playwright, GitHub Actions.
- Simulation: fixed 60 Hz step with render interpolation; deterministic across frame rates.
- Characters: physical capsule controller with grip-limited bracing/hauling, coyote time, jump
  buffer, air control, slopes, moving platforms, ledge climbing, stumbles.
- Chain: 14-segment rigid-body chain + rope joint + hard length limit; wraps, drapes, hangs; instanced
  interlocking link mesh; riveted steel waist restraints with D-rings.
- Character: Meshy 6 generated + rigged "Reyes", optimised to 4 MB, idle/walk/run retargeted at load;
  procedural overlay poses for air, fall, land, brace, hang, stumble, climb, turn lean.
- The Abyss test course: lava lake shader, embers, cave walls, light shaft, stepping stones, I-beam
  bridge, sweeper, moving grate, broken stairs, climb ledge, chain-wrap pillar, four checkpoints.
- Rendering: PBR (Poly Haven CC0 sets), HDR IBL, AgX tone mapping, soft shadows, fog, bloom, GTAO (Ultra), 4 presets.
- UI: main menu over a live scene, pause, settings (saved), controls, credits, minimal HUD, name tags, F3 perf overlay, F4 chain debug.
- Audio: spatial Web Audio with master/music/effects/ambience busses (synth placeholders).
- Server: WebSocket lobby/relay (rooms, codes, ready, host hand-over) + tests.
