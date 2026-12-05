# Changelog

## 0.4.0 — online co-op, 2–4 player local co-op, three new levels (2026-12-05)

- **Online co-op for up to 4.** Main menu → Online co-op → Host a game (room code + invite link) or
  Join with a code. Lobby with names, ready state and level choice; the host starts. The host's
  browser runs the authoritative simulation; guests send inputs and draw 30 Hz host frames with
  0.1 s interpolation. Peer-to-peer over WebRTC (PeerJS) — works from GitHub Pages, nothing to host.
  Disconnects handled: a guest who drops leaves their character idle; if the host leaves, guests
  return to the online screen with a message.
- **Local co-op for 2–4** on one screen (players 3–4 on gamepads 3–4).
- **Three new levels**, same models, new CC0 textures and lighting: **The Foundry** (molten slag,
  grated crucible steps, twin beams, ferry, crouch/crawl ducts, drop-hammer slide, leap),
  **The Mountain Pass** (snow ledges over a sea of cloud, plank bridge, turning stone bridge, cable
  car, carved stairs, summit leap) and **The Sky Ruins** (floating temple islands at sunset, marble
  columns, crawl under a fallen colonnade, rising ferry, temple stairs). The Abyss now ends at a lift cage.
- Level select with best times, finish trigger and victory screen with next level / replay.
- Per-level environments: cave HDRI or physical sky, fog, sun, lava / molten / cloud-sea hazards,
  embers / sparks / snow / dust, lava or wind ambience. 10 new Poly Haven texture sets.
- Ledge climbing now works on natural rock faces (it looks a little further in for the flat top when
  the rock bulges out below the lip) — the Abyss summit climb did not trigger on its rock before.
- Tests: 40 unit tests (new: every level beaten start to finish by a route bot, every checkpoint
  spawn is solid ground, network frame capture/blend/counters); browser playtest of all four
  levels to the victory screen and a 4-player local game; two-browser online test.

## 0.3.0 — pulling, hanging and climbing animations (2026-12-01)

- **Pull a hanging team-mate up:** when your chain-mate is dangling, spam **T** (P2: `/`, pad: X).
  Each press tugs them up along the chain (gravity is reduced for a moment after each tug, so it
  has to be spammed); stop and they slide back. The puller plants their feet, faces the chain and
  plays **Pulling A Rope**. In solo, T always pulls with whichever character is standing.
- **Hanging** now plays **Floating** (dangling, kicking) instead of a code-made pose.
- **Climbing:** ledges 0.45–2.15 m high are climbed with the **Climbing** clip. The climb follows
  the clip's own hips path measured relative to the ledge, so the hands meet the edge at any
  height (kinematic for the climb). Triggered by jumping at a ledge, or automatically when a pulled
  team-mate reaches the lip.
- 17 animation clips; 28 tests (new: pull-up and over the lip, no pull = stays hanging, jump + climb a 1.6 m wall, climb path data).

## 0.2.2 — animation fixes from a frame-by-frame playtest (2026-12-01)

- **Bodies folding over / hunching:** the animation bake dropped two of the three spine bones
  (Meshy numbers its spine top-down and the bake looked bones up by name). Those bones were never
  reset by the mixer, so the bracing/hanging/stumble pose layers accumulated on them every frame.
  The bake now looks bones up by hierarchy; the animator also resets any un-animated bone each frame;
  a new test checks every clip animates every rig bone. The torso now also gets its real motion.
- **Sprinting jumps played a flip:** "Jumping" is a flip, not a long jump. Sprint jumps now use
  Running Jump (driven by the physics arc); "Jumping" moved to the emote wheel as "Flip jump".
- **Being dragged by the chain:** feet stay planted (a skid) instead of playing a walk cycle, and the
  player no longer spins round to face the way they're dragged.
- Bracing and stumbling are much subtler; stumbles need a harder yank and can't retrigger for 1.2 s.
- Hanging: arms straight up gripping the chain, hips slightly flexed.
- Animations reset on respawn (no leftover landing/falling pose).
- `debugApi().preview()` / `debugCam()` test hooks and `tools/burst.mjs` for frame-by-frame review.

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
