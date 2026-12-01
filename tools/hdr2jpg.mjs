// Tone-map an equirectangular .hdr to an 8-bit JPEG (fallback environment map for hosts that can't serve .hdr).
// One-off tool (needs: npm i --no-save sharp). The resulting JPEG is committed.
import { readFileSync } from 'node:fs';
import sharp from 'sharp';
import * as THREE from 'three';
import { HDRLoader } from 'three/examples/jsm/loaders/HDRLoader.js';
const [inp, out] = process.argv.slice(2);
const buf = readFileSync(inp);
const loader = new HDRLoader();
loader.setDataType(THREE.FloatType);
const r = loader.parse(buf.buffer.slice(buf.byteOffset, buf.byteOffset + buf.byteLength));
const { width: w, height: h, data } = r;
const px = Buffer.alloc(w * h * 3);
for (let i = 0; i < w * h; i++) {
  for (let c = 0; c < 3; c++) {
    let v = data[i * 4 + c];
    v = v / (1 + v); // Reinhard
    px[i * 3 + c] = Math.round(Math.pow(Math.min(1, v), 1 / 2.2) * 255);
  }
}
await sharp(px, { raw: { width: w, height: h, channels: 3 } }).flip(false).jpeg({ quality: 90 }).toFile(out);
console.log('wrote', out, w, h);
