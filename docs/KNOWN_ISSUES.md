# Known issues (0.4.0)

Honest list of what is placeholder, approximate or untested.

## Not done yet
- **Online play has no client-side prediction.** Your own character responds after one round trip to the host plus the 0.1 s interpolation buffer (~120–250 ms on typical connections). Fine for this genre, noticeable on bad links.
- **Online needs the PeerJS cloud signalling server** (0.peerjs.com, free, no account) to find each other; if it is down nobody can join. Game traffic is peer-to-peer. Very strict NATs / corporate firewalls may fail to connect (PeerJS's default STUN/TURN are used; no own TURN server).
- **Online does not work inside the Claude artifact preview** (its sandbox blocks network connections). Use the GitHub Pages build.
- Online: no joining a game in progress and no rejoin after a drop. A player who drops leaves their character standing (still chained). If the host leaves, the game ends for everyone.
- Online: the host pausing does not stop the game (only their own input). Respawn (R) by anyone respawns the whole team.
- **Local co-op shares one camera** (no split-screen); with 3–4 players it pulls out to frame everyone. Players 3–4 need gamepads 3–4 (untested here: no gamepads in the test environment).
- The route bot (tests/levels.test.ts) beats every level **solo, single character** — it proves the geometry is passable, not that it is fun or fair chained to a partner. Two naive bots chained together collide on the small stepping stones; real co-op play of the new levels needs human playtesting.
- Footstep sounds treat every flat cuboid (marble, concrete, decks) as metal.
- `server/server.mjs` (the earlier WebSocket lobby/relay) is no longer used by the game; online play is peer-to-peer. It is kept with its tests for a future dedicated-server option.
- **Only one real character model** (Reyes, Meshy). Player 2 is the same model with a colour tint.
- **Animations:** 17 Mixamo clips supplied by the owner are retargeted onto Reyes. Bracing and stumbling are still procedural pose layers.
- During a climb the climber is kinematic, so they push a team-mate standing in the way rather than being blocked. Jumps fire on the button press for responsiveness, so the clips start at their take-off frame rather than playing the wind-up crouch.
- Falling uses the first frames of the roll clip held with a slight sway; a dedicated falling loop would look better.
- In tight spaces (the slide gate, the crawl tunnel) the camera pulls in close behind the player and can sit right under the ceiling.
- **No foot IK** on slopes/stairs yet; feet can float or clip by a few centimetres on the staircase (its collider is a ramp).
- **Sound is synthesised** placeholder audio; no music yet.
- Level geometry is procedural rock + steel. It reads as rock, but it is not scanned-asset quality.
- Game modes (Practice, Assisted, Normal, Inferno) are not implemented; levels have checkpoints and a finish.
- The new levels are short (about 90 m of route each) and use the same kit pieces as The Abyss; distant mountains and floating islands are simple procedural shapes.

## Physics
- Chain over a sharp 90° box edge can snag; chain–world friction is kept low (0.12) so a planted player can haul a hanging partner. Level edges should be bevelled/rounded where hauling happens.
- A resting chain sways slightly instead of settling completely still.
- Teleporting a player far beyond the chain length (debug only) makes the joints violently correct; normal respawns re-lay the chain and are fine.

## Performance
- Not yet measured on the target hardware (RTX 3050 laptop, A18 Pro Mac). The automated playtest runs on software WebGL (SwiftShader) at ~10 fps, which says nothing about real GPUs. Use F3 for real numbers.
- The Rapier WASM bundle is 4.3 MB (1.7 MB gzipped).

## Environment
- The reference gameplay video could not be watched from the build environment; research used the Steam page and articles.
