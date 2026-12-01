// Re-encode a .glb as glTF JSON (.json) with the geometry buffer embedded and textures as separate .webp
// files, for static hosts that refuse .glb/.bin.
import { NodeIO } from '@gltf-transform/core';
import { ALL_EXTENSIONS } from '@gltf-transform/extensions';
import { writeFileSync } from 'node:fs';
import { basename, dirname, join } from 'node:path';
const [inp, outJson] = process.argv.slice(2);
const io = new NodeIO().registerExtensions(ALL_EXTENSIONS);
const doc = await io.read(inp);
const base = basename(outJson, '.json');
doc.getRoot().listTextures().forEach((t, i) => {
  const ext = t.getMimeType() === 'image/webp' ? 'webp' : t.getMimeType() === 'image/png' ? 'png' : 'jpg';
  t.setURI(`${base}_tex${i}.${ext}`);
});
const { json, resources } = await io.writeJSON(doc, { format: 'gltf', basename: base });
for (const [uri, data] of Object.entries(resources)) {
  if (uri.endsWith('.bin')) {
    for (const b of json.buffers) if (b.uri === uri) b.uri = `data:application/octet-stream;base64,${Buffer.from(data).toString('base64')}`;
  } else writeFileSync(join(dirname(outJson), uri), data);
}
writeFileSync(outJson, JSON.stringify(json));
console.log('wrote', outJson);
