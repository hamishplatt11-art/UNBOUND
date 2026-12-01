# Changelog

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
