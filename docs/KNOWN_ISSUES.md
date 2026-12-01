# Known issues (Phase 0)

Honest list of what is placeholder, approximate or untested.

## Not done yet
- **Online multiplayer is not playable.** The lobby server works and is tested; the game does not use it yet (Phase 2). Host/Join are greyed out in the menu.
- **Only one real character model** (Reyes, Meshy). Player 2 is the same model with a colour tint.
- **Animations:** 17 Mixamo clips supplied by the owner are retargeted onto Reyes. Bracing and stumbling are still procedural pose layers.
- During a climb the climber is kinematic, so they push a team-mate standing in the way rather than being blocked. Jumps fire on the button press for responsiveness, so the clips start at their take-off frame rather than playing the wind-up crouch.
- Falling uses the first frames of the roll clip held with a slight sway; a dedicated falling loop would look better.
- In tight spaces (the slide gate, the crawl tunnel) the camera pulls in close behind the player and can sit right under the ceiling.
- **No foot IK** on slopes/stairs yet; feet can float or clip by a few centimetres on the staircase (its collider is a ramp).
- **Sound is synthesised** placeholder audio; no music yet.
- Level geometry is procedural rock + steel. It reads as rock, but it is not scanned-asset quality.
- Game modes (Practice, Assisted, Normal, Inferno) are not implemented; the test course has checkpoints.

## Physics
- Chain over a sharp 90° box edge can snag; chain–world friction is kept low (0.12) so a planted player can haul a hanging partner. Level edges should be bevelled/rounded where hauling happens.
- A resting chain sways slightly instead of settling completely still.
- Teleporting a player far beyond the chain length (debug only) makes the joints violently correct; normal respawns re-lay the chain and are fine.

## Performance
- Not yet measured on the target hardware (RTX 3050 laptop, A18 Pro Mac). The automated playtest runs on software WebGL (SwiftShader) at ~10 fps, which says nothing about real GPUs. Use F3 for real numbers.
- The Rapier WASM bundle is 4.3 MB (1.7 MB gzipped).

## Environment
- The reference gameplay video could not be watched from the build environment; research used the Steam page and articles.
