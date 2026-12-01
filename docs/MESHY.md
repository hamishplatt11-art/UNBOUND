# Meshy / 3D asset pipeline

## Access (checked 2026-12-01)

| Route | Status |
|---|---|
| Meshy MCP / Meshy CLI | Not available in this environment |
| Meshy REST API directly (`api.meshy.ai`) | Reachable, but needs a Meshy API key — not set up |
| **Meshy through Higgsfield** (connected) | ✅ Works. Text-to-3D, image-to-3D, auto-rigging, 678-clip animation library |
| Blender | Not installed |

Cost on Higgsfield: **25 credits** per textured PBR model (with or without rigging, preflighted).
Balance after the first character: **~120 credits** (owner approved 25 for the first test).

If you'd rather use Meshy directly: create an API key at meshy.ai, store it as a local `.env`
(`MESHY_API_KEY=…`, git-ignored) or a GitHub Actions secret. Never commit it.

## Generated so far

| Asset | Model | Settings | Result |
|---|---|---|---|
| Reyes (character 1) | Meshy 6 text-to-3D | full texture, PBR, A-pose, auto-rig 1.8 m, 30k polys, symmetry on | 24-bone humanoid rig, 37k verts, 2k PBR. Reviewed in-game under the lava lighting. Good proportions and clothing; face is acceptable at gameplay distance, not close-up quality. |

Prompt used:

> Photorealistic full-body adult male survival-adventure game character, realistic human anatomy and
> proportions, athletic average build, detailed natural face, short textured dark hair, weathered dark
> olive green military-style cotton shirt with rolled sleeves, distressed dark cargo trousers, worn brown
> leather work boots, subtle dirt and fabric imperfections, neutral A-pose, symmetrical rig-friendly
> geometry, arms clear of the body, no accessories fused into hands, realistic AAA video game aesthetic,
> no cartoon features, no exaggerated proportions, isolated model

## Processing steps

1. Generate (Higgsfield `meshy_v6_text_to_3d`, `enable_rigging`, `pose_mode: a-pose`).
2. Inspect with `gltf-transform inspect` (scale is centimetres under a 0.01 armature — handled at load).
3. Strip unused maps (emissive), single-sided, `prune` + `dedup`, `gltf-transform webp --quality 88`
   (11.7 MB → 4.0 MB).
4. Load in game; height normalised to 1.8 m; animation clips retargeted (`src/animation/Retarget.ts`).
5. Screenshot under gameplay lighting; record in `docs/ASSETS.md`.

## Plan for the remaining credits (needs approval)

| Priority | Asset | Credits |
|---|---|---|
| 1 | Characters 2–4 (grey T-shirt; industrial work jacket; brown outdoor shirt) | 75 |
| 2 | Animation clips from Meshy's library on our rig (jump, fall, hang, climb, land, stumble). Cost per clip not yet preflighted. | TBD |
| 3 | Props that procedural geometry can't do convincingly: rusted shipping container, industrial fan, furnace | 25 each |

With ~120 credits left this covers roughly the three remaining characters plus one prop. A top-up is
needed for the full prop list in the brief; CC0 scanned assets (Poly Haven models) cover rocks/props
where possible.
