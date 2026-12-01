# CLAUDE.md — working on UNBOUND

- Read `docs/ARCHITECTURE.md` first. Gameplay tuning lives only in `src/core/config.ts`.
- `src/gameplay/Simulation.ts` is the authoritative sim: no rendering, DOM or input code in it. Tests and the future multiplayer host drive it directly.
- Physics runs at a fixed 60 Hz. Never step the world from render code or with a variable dt.
- Animation reads physics state; it must never move physics bodies.
- Before committing: `npm run typecheck && npm test && npm run build`, then `npm run e2e` and look at the screenshots in `tools/out/`.
- Never claim a feature works because it compiles. Record real test results in `docs/TESTING.md`; list limitations in `docs/KNOWN_ISSUES.md`.
- Every new asset gets a row in `docs/ASSETS.md` (source + licence) before it is committed. No stylised/cartoon packs.
- Paid generation (Meshy via Higgsfield) needs the owner's approval first; preflight cost with `get_cost`.
- Never commit API keys or `.env` files.
- Ask the owner before moving to the next roadmap phase.
