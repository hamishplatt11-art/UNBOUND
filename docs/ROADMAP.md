# Roadmap

Approval from the project owner is required before moving past each completed phase.

## Phase 0 — Research and foundation ✅ (this milestone)

- [x] Research: Steam page, press coverage (1–4 players, chain wraps platforms, Beginner/Normal/Lava
      modes, checkpoints). The reference YouTube video could not be watched from the build environment;
      nothing here claims it was.
- [x] Tooling check: Node 22, GitHub (push to existing repos only), Meshy via Higgsfield, no Blender.
- [x] Vite + TypeScript + Three.js + Rapier project; `dev/build/preview/test/e2e/server` scripts.
- [x] Fixed-step physics with render interpolation.
- [x] Physical character controller (accel, decel, air control, coyote time, jump buffer, slopes,
      moving platforms, terminal velocity, ledge climb, stumble).
- [x] Segmented chain + rope joint + hard limit; slack, tension, hanging, hauling, wrapping.
- [x] Third-person camera with collision, zoom, sensitivity, invert-Y, FOV, controller support.
- [x] First physics test course in The Abyss with lava, sweeper, moving platform, beam, stairs, climb.
- [x] First Meshy character generated, rigged, optimised and in game with retargeted clips.
- [x] Menus, HUD, settings (saved), performance overlay, quality presets, spatial audio (synth placeholders).
- [x] Lobby server (rooms/codes/relay) with tests. CI workflow and Pages deployment workflow.

## Phase 1 — Realistic vertical slice of The Abyss (next)

- ~~Real animation clips for jumps, landings, falls~~ done in 0.2.0 (owner-supplied Mixamo set,
  plus crouch, crawl, slide and emotes). Still needed: hang, climb, stumble, brace clips.
- Foot IK on slopes and stairs.
- Characters 2–4 from Meshy (needs credits).
- Replace procedural platforms with scanned / generated rock and prison-industrial kit; volcanic
  prison set dressing (broken walls, cell doors, heavy hanging chains, glowing fissures).
- More obstacle types (pendulum, collapsing platform with warning, conveyor, timed door, fan,
  co-op pressure plate).
- Licensed recorded audio (footsteps by surface, chain, lava, machinery).
- Measure FPS on the RTX 3050 laptop and the A18 Pro Mac; tune Low/Medium presets.

## Phase 2 — Co-operative gameplay ✅ (0.4.0, approved by the owner 2026-12-05)

- [x] Online play for up to 4: the host's browser runs the authoritative `Simulation`; clients send
      inputs (30 Hz, press counters) and draw host frames (30 Hz) with 0.1 s interpolation.
- [x] Peer-to-peer over WebRTC (PeerJS). Signalling uses the free PeerJS cloud server, so it works
      from GitHub Pages with **no server to run or pay for**. Room codes, invite links, lobby with
      names and ready state, level choice, host start, disconnect handling.
- [x] Local co-op for 2–4 on one screen (P1 keyboard/pad 1, P2 arrows/pad 2, P3–P4 pads 3–4).
- [x] Two-browser automated test against a local PeerJS server.
- [ ] Client-side prediction for your own character (today: input lag = round trip + 0.1 s).
- [ ] Split-screen (today: one shared camera that frames the whole team).
- [ ] Joining a game already in progress; rejoining after a drop.
- [ ] Optional AI team-mate.

## Phase 3 — World: Abyss → Foundry → Forgotten City → Mountain Pass → Sky Ruins → Summit (started)

- [x] Level system: themes (textures, sky or cave, fog, light, hazard, particles), a shared
      geometry kit, level select, finish trigger, victory screen, best times.
- [x] Four levels — The Abyss, The Foundry, The Mountain Pass, The Sky Ruins — built from the same
      kit with new CC0 texture sets only (no new models, no credits). A route bot proves each is beatable.
- [ ] The Forgotten City and The Summit; longer levels; more obstacle types; real set dressing.
## Phase 4 — Full systems: modes (Practice, Assisted, Normal, Inferno), character select, statistics, victory flow
## Phase 5 — Polish, optimisation, release
