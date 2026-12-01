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

## Phase 2 — Co-operative gameplay

- Online play: host-authoritative simulation, inputs up / snapshots down, interpolation + prediction.
- Hosting: GitHub Pages serves the client only. The lobby server needs an always-on host
  (Fly.io, Render, Railway or a small VPS; approval needed before creating any paid service).
- Local split-screen, up to four controllers.
- Optional AI team-mate after real multiplayer works.

## Phase 3 — World: Abyss → Foundry → Forgotten City → Mountain Pass → Sky Ruins → Summit
## Phase 4 — Full systems: modes (Practice, Assisted, Normal, Inferno), character select, statistics, victory flow
## Phase 5 — Polish, optimisation, release
