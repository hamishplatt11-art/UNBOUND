# Architecture

```
src/
  core/        Game (frame loop, wiring), FixedStep (60 Hz accumulator), Interpolator, config (all tuning)
  physics/     PhysicsWorld (Rapier world, collision layers/groups)
  gameplay/    Simulation — the authoritative sim: players, chains, moving obstacles. No rendering.
  characters/  CharacterBody (physics + controller), CharacterVisual (skinned model + waist restraint)
  animation/   CharacterAnimator (state machine + blend), Retarget (humanoid clip retargeting)
  chain/       ChainPhysics (segments + joints + rope), ChainVisual (instanced 3D links)
  camera/      ThirdPersonCamera (orbit, sphere-cast collision, shared framing)
  environment/ Lava (shader), Embers, RockGeometry (procedural rock), noise
  levels/      AbyssTest (Phase 0 course)
  obstacles/   MovingPlatform, Sweeper
  audio/       AudioSystem (Web Audio, HRTF panners, volume busses)
  input/       Input (keyboard, mouse, gamepads)
  rendering/   Renderer (WebGL2 + post chain, presets), Materials (PBR texture sets, box UVs)
  settings/    Settings + presets (localStorage)
  ui/          UI (menus, HUD, settings, perf overlay), styles.css
server/        WebSocket lobby/relay server
tests/         Vitest: physics + server
tools/         fetch-assets.sh, playtest.mjs (headless Chrome), closeup.mjs (screenshots)
```

## Frame loop

```
read input → camera look → FixedStep.advance(frameDt):
      for each 1/60 s step: Simulation.step(intents) → events (sounds, checkpoints, death)
                            → Interpolator.capture() → capture chain points
→ interpolate bodies & chain with alpha → animation (driven by physics state) → camera → render
```

Physics never reads rendering state and rendering never writes physics state. The simulation gives
identical results at 30, 60, 144 or 240 Hz displays (tested in `tests/physics.test.ts`).

## Characters

A rotation-locked **dynamic** capsule (1.8 m, 72 kg) driven by velocity control, not a kinematic
controller. That is deliberate: the chain joints must be able to push and pull the body.

- A *commanded* velocity ramps at `groundAccel` (what walking feels like).
- The body tracks the command with a stronger `gripAccel` budget. That budget is the player's grip:
  enough to hold or haul up a hanging team-mate's weight, not enough to stop a team-mate falling fast.
  Bracing, being dragged and hauling all come out of this, with no scripted animation tricks.
- Ground detection: a sphere cast down from the capsule centre; slope limit 50°.
- Jump buffering (0.15 s), coyote time (0.12 s), air control, terminal velocity, moving-platform
  velocity inheritance, ledge climbing (press jump against a ledge 0.45–1.7 m above the feet).
- Unrequested velocity changes over 3.2 m/s (chain yanks) trigger a stumble with reduced control.

## Chain

Two layers (`src/chain/ChainPhysics.ts`):

1. **14 capsule rigid bodies** (r = 4 cm, 1.3 kg each) joined by ball joints, attached to the two
   bodies at the waist. They collide with level geometry only, so the chain drapes over edges,
   lies on the floor, swings and wraps around pillars.
2. **A rope joint** directly between the two players at the full chain length. A 72 kg body hanging
   off a series of 1.3 kg links is the classic cause of stretchy, exploding chains; the rope joint
   carries the straight-line load between the equal-mass bodies. When the chain is wrapped around
   something the path through the segments is longer than the straight line, so the segments go
   taut first and carry the pull around the obstacle.
3. **Guards:** a post-step hard length limit (inelastic projection, a planted player counts as
   heavier), segment velocity clamps, NaN reset, 8 solver iterations, fixed timestep.

Up to four players are chained in a line (A–B–C–D). The visual chain is ~64 interlocking 3D oval
links per 4.2 m (instanced, one draw call), laid along a centripetal Catmull-Rom curve through the
physics joint points with a parallel-transported frame, ends pinned to forged D-rings on the
riveted waist restraints.

## Animation

Base layer: idle / walk / run, cross-faded by ground speed; playback speed is set from each clip's
measured stride (foot travel relative to the hips) so feet don't slide. Overlay layer (smoothed
weights): airborne ascent, falling, landing compression (approximate two-bone leg IK), bracing
against chain tension (lean away from the pull), hanging, stumbling, ledge climb, leaning into turns.
Overlays rotate bones about model-space axes so they work on any humanoid rig.

`Retarget.ts` bakes clips from one humanoid skeleton onto another (different names, proportions,
T-pose vs A-pose, facing). That is how the Meshy character currently plays the placeholder clips.

## Multiplayer plan (Phase 2)

Authoritative host: the host browser runs `Simulation`; clients send inputs (MoveIntent per tick)
and receive snapshots (bodies + chain segment states) at 20–30 Hz with interpolation, plus local
prediction for the controlled character. The chain is only simulated on the host, so every client
sees the same chain. `server/server.mjs` already provides rooms, codes, ready state, host hand-over
and relay; GitHub Pages cannot host it, so it needs a small always-on host (options in ROADMAP).
