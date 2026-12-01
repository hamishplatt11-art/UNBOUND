# Asset register

Every third-party or generated asset in the repository, where it came from and its licence.
Add a row before committing any new asset.

| File(s) | What | Source | Licence / terms | Status |
|---|---|---|---|---|
| `public/assets/characters/reyes.glb` | Player character "Reyes": rigged adult male, olive military shirt, cargo trousers, boots. 37k verts, 2048² PBR (base colour, normal, metal/rough), WebP | Generated 2026-12-01 with **Meshy 6 text-to-3D + auto-rig**, via Higgsfield on the project owner's account (job `f1c1837b-3ebf-4e4d-9d5a-365764aef030`, 25 credits). Emissive map removed, textures converted to WebP with glTF-Transform. | Generated for the owner; use governed by Higgsfield/Meshy terms for the owner's plan | **In game** |
| `public/assets/characters/placeholder_soldier.glb` | Idle / Walk / Run clips (retargeted onto Reyes at load). Its mesh is not shown. | three.js repository `examples/models/gltf/Soldier.glb` (r177) | Distributed with three.js examples; character and animations originate from Adobe Mixamo. Mixamo content may be used in projects but not redistributed as standalone assets. | **Placeholder — replace** with Meshy animation-library clips (needs credits) |
| `public/assets/textures/dark_rock/*` | Rock platforms | Poly Haven `dark_rock` | CC0 | In game |
| `public/assets/textures/rock_face/*` | Cave walls | Poly Haven `rock_face` | CC0 | In game |
| `public/assets/textures/rock_boulder_cracked/*` | Stone pillar | Poly Haven `rock_boulder_cracked` | CC0 | In game |
| `public/assets/textures/rusty_metal_02/*` | Beams, sweeper, chain links, restraints | Poly Haven `rusty_metal_02` | CC0 | In game |
| `public/assets/textures/metal_plate/*` | Moving platform deck | Poly Haven `metal_plate` | CC0 | In game |
| `public/assets/textures/chipped_concrete/*` | Staircase | Poly Haven `chipped_concrete` | CC0 | In game |
| `public/assets/hdri/burnt_warehouse_1k.hdr` | Image-based lighting / reflections | Poly Haven `burnt_warehouse` | CC0 | In game |
| Sounds | All sound effects | Synthesised at runtime (`src/audio/AudioSystem.ts`) | Original code | **Placeholder — replace** with licensed recordings |
| Fonts | Barlow, Barlow Condensed | Google Fonts | SIL Open Font License | In game |

Texture sets are 1k JPEG (`diff` sRGB colour, `nor_gl` OpenGL normal, `arm` = AO/roughness/metalness).
`npm run fetch-assets` re-downloads them (`bash tools/fetch-assets.sh 2k` for 2k).

Procedural (code-generated, no external asset): rock platform and pillar meshes, cave wall, steel
I-beams, grate platform, sweeper, waist restraint, chain link mesh, lava shader, embers.
