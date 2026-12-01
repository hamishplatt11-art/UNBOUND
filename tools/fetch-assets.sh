#!/usr/bin/env bash
# Downloads the CC0 textures / HDRI and the placeholder character used by UNBOUND.
# Every asset fetched here is recorded in docs/ASSETS.md with its source and licence.
# Usage: bash tools/fetch-assets.sh [res]   (res = 1k | 2k, default 1k)
set -euo pipefail
cd "$(dirname "$0")/.."
RES="${1:-1k}"
TEX=public/assets/textures
mkdir -p "$TEX" public/assets/hdri public/assets/characters

# Poly Haven texture sets (CC0): name -> folder
TEXTURES=(dark_rock rock_face rusty_metal_02 metal_plate chipped_concrete rock_boulder_cracked)

for t in "${TEXTURES[@]}"; do
  mkdir -p "$TEX/$t"
  base="https://dl.polyhaven.org/file/ph-assets/Textures/jpg/$RES/$t"
  for map in diff nor_gl arm; do
    out="$TEX/$t/${map}.jpg"
    [ -s "$out" ] && continue
    curl -fsSL "$base/${t}_${map}_${RES}.jpg" -o "$out" && echo "  $t/$map"
  done
done

# HDRI (CC0) used for image-based lighting / reflections
[ -s public/assets/hdri/burnt_warehouse_1k.hdr ] || \
  curl -fsSL "https://dl.polyhaven.org/file/ph-assets/HDRIs/hdr/1k/burnt_warehouse_1k.hdr" -o public/assets/hdri/burnt_warehouse_1k.hdr

# Placeholder rigged character (three.js example asset, Mixamo origin). See docs/ASSETS.md.
[ -s public/assets/characters/placeholder_soldier.glb ] || \
  curl -fsSL "https://raw.githubusercontent.com/mrdoob/three.js/r177/examples/models/gltf/Soldier.glb" -o public/assets/characters/placeholder_soldier.glb

echo "done"
