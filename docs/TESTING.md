# Testing

## 0.4.0 — run on 2026-12-05, all passing

`npm test` — **40 tests** (the 28 below plus):

| Test | What it proves |
|---|---|
| levels ×4: every checkpoint is solid ground | Each of the 4 spawn points of every checkpoint in every level holds a standing player (grounded, within 0.3 m) |
| levels ×4: a bot runs the whole route | `RouteBot` plays each level start to finish in the headless sim with real MoveIntents — jumps, the climbs, slides, crouch/crawl tunnels, riding the ferries/cable car, timing the turning bridge, the long leaps — without dying, and ends inside the finish. Bot finish times (sim seconds, solo, including waits for platforms): Abyss 31.7, Foundry 34.2, Mountain Pass 51.2, Sky Ruins 33.7 |
| network frames ×4 | Frame captures every player and chain and survives JSON (< 4 KB for the test team); jump/landing/emote counters advance; blending interpolates and snaps across a respawn; room codes are 5 unambiguous characters |

`npm run e2e` (headless Chrome, software WebGL, production build) — additionally:
- Play opens the level select with the four levels; Start climb starts the game;
- a **4-player local co-op** game spawns four grounded players and three chains;
- **every level** loads, is screenshotted at the start and two checkpoints, and putting the team on the
  exit shows the **victory screen** with a time.

`npm run e2e:online` — two headless Chrome pages and a local PeerJS server, through the real menus:
- host opens a room (5-letter code); the guest opens the **invite link** (code pre-filled), joins,
  appears in the host's lobby; Start is disabled until the guest is Ready; the host picks The Foundry;
- both load The Foundry; the guest controls player 2 and receives frames;
- the guest holds W for 3 s → **player 2 moves ~2.2 m on the host** (player 1 does not) and the
  guest sees the same position (0.00 m disagreement after settling);
- the guest's emote (2) plays on host and guest; the host's jump is seen by the guest;
- the guest's R respawns the team on the host;
- the host quits → the guest is returned to the online screen with "The host left the game.";
- a second room: the guest quits mid-game → the host keeps running with player 2 marked as gone.

Screenshots of all of this: `tools/out/` (CI uploads them as an artifact).

**Not tested:** real internet play between two different networks (NAT traversal), players 3–4 on real
gamepads, frame rate on real GPUs, and humans playing the new levels chained together.

## 0.3.0 and earlier (run on 2026-12-01, all passing)

`npm test` — 28 tests (Vitest, headless Rapier, no browser):

| Test | What it proves |
|---|---|
| stands on the floor | No sinking or drifting over 4 s; grounded |
| reaches run and sprint speed and stops | 4.5 m/s run, 6 m/s sprint, stops within 0.6 s |
| jumps about 1.1 m and lands | Peak 0.98–1.22 m, lands grounded on the floor |
| buffered jump | Jump pressed 0.15–0.3 m before landing still fires |
| rides a moving platform | Stays within 0.35 m of a platform moving ±3 m |
| chain hangs with slack | Close players → slack on the floor, joint error < 3 cm, settles |
| never stretches past its length (30/60/144/240 fps) | Max span < 1.02 × length while both sprint apart |
| deterministic across frame rates | Same tick count and positions at 30/75/144 fps |
| planted player holds a hanging team-mate | Holder stays on the ledge, partner hangs below the lip, state = hanging |
| planted player hauls a team-mate back up | Walking away + ledge climb brings the partner over the lip |
| hard fall | Partner dropped from 3.5 m: no NaN, span < 1.03 × length, speeds bounded |
| wraps around a pillar | Segment path > straight span + 0.4 m; no segment inside the pillar |
| crouch + ceiling | Capsule drops to 1.2 m, passes a 1.35 m slab, refuses to stand under it, stands up after |
| standing can't pass | A 1.8 m player is stopped by a 1.35 m gap |
| slide | Sprint + C slides under a 0.95 m gap crouching can't pass, then stands |
| crawl | Z goes prone and passes a 0.85 m tunnel |
| big landings | Running drop → roll; straight drop → hard landing with stun |
| jump styles | Standing / running / sprinting jumps report stand / run / leap |
| animation data ×3 | All 14 clips present; every clip animates every rig bone; timing metadata sane |
| pull-up | Spamming pull hauls a hanging team-mate over the lip (they climb onto it); without pulling they stay hanging |
| climb | Jump + jump at a 1.6 m wall climbs onto it and ends standing |
| fixed step loop | Whole steps, alpha in [0,1), catch-up capped |
| lobby server ×2 | Create/join by code, roster, relay, host hand-over, bad code rejected |

`npm run e2e` — headless Chrome (software WebGL) on the production build:
- loads without console errors, menu renders over the live scene;
- solo run: spawn on the shelf, walking, jumping, Tab switch, perf overlay;
- local co-op: player 2 moves on the arrow keys while player 1 stays put;
- team dropped into lava → respawned at the checkpoint on the next step;
- key 2 starts the Macarena emote, C crouches, Z goes prone, the Gallery shows its slide prompt.
Also checked by hand with screenshots in the browser: slide under the Gallery girder (ends in a crouch
under the slab), landing roll after the 3.8 m drop, falling pose, dances, crouch and crawl poses.
Screenshots: `tools/out/`.

## Needs a human with a real GPU

- Frame rate on the RTX 3050 laptop (target 60 fps on High) and the A18 Pro Mac (Medium/Low). Use F3.
- Feel: acceleration, jump arc, air control, camera sensitivity.
- Whether hauling a partner up feels fair, and whether falls drag the team as often as they should.
- Gamepad mapping on real controllers.
- Audio balance on speakers/headphones.

## Manual checklist

1. Play → walk to the stepping stones, jump each gap (sprint helps).
2. Cross the I-beam, jump the sweeper arm, ride the grate, climb the stairs.
3. At the last shelf: jump, then press jump again at the lip to climb.
4. Tab to the other character, walk them off an edge, Tab back and walk away to haul them up.
5. Walk around the stone pillar so the chain wraps it (F4 shows the physics chain).
6. Esc → Settings: change preset, FOV, sensitivity; reload — settings persist.
