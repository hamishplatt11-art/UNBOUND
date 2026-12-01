#!/usr/bin/env bash
# Builds a variant of the game for static hosts that refuse .glb/.hdr files (e.g. the Claude artifact host):
# models become glTF JSON + WebP/JPEG textures, and the environment map is a tone-mapped JPEG.
set -euo pipefail
cd "$(dirname "$0")/.."
VITE_PACKED=1 npx vite build --outDir dist-artifact
for m in reyes placeholder_soldier; do
  node tools/glb2json.mjs "dist-artifact/assets/characters/$m.glb" "dist-artifact/assets/characters/$m.json"
  rm "dist-artifact/assets/characters/$m.glb"
done
rm -f dist-artifact/assets/hdri/*.hdr
echo "artifact build in dist-artifact/"
