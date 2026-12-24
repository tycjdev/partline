// Builds the demo machines (3D file + part list) the same way the browser does when the owner
// saves a model. Usage: npm run demo
import fs from 'node:fs';
import * as THREE from 'three';
import { flattenInto } from '../src/loaders.js';
import { groupParts } from '../src/parts.js';
import { buildListings, partThumbnail } from '../src/catalog.js';
import { exportModel } from '../src/model.js';
import { buildSampleGearbox, buildSamplePump } from '../src/sample.js';

// The exporter reads its result through FileReader, which Node doesn't have.
globalThis.FileReader ??= class {
  readAsArrayBuffer(blob) {
    blob.arrayBuffer().then((b) => { this.result = b; this.onloadend?.(); });
  }
};

const OUT = new URL('../../backend/partline_api/demo/', import.meta.url);
for (const [file, build] of [['gx40', buildSampleGearbox], ['cp25', buildSamplePump]]) {
  const source = build();
  const meshes = flattenInto(source, new THREE.Group());
  const groups = groupParts(meshes);
  const listings = buildListings(groups, 1000);
  const box = new THREE.Box3();
  for (const m of meshes) box.expandByObject(m);
  const s = box.getSize(new THREE.Vector3());
  const parts = groups.map((g, i) => {
    const l = listings[i];
    return {
      part_no: g.key, name: l.name, material: l.material, category: l.category, qty_per_unit: l.qtyPerUnit,
      mass_kg: l.massKg, mass_known: l.massKnown, dims_mm: l.dims, estimate_usd: l.estimate,
      thumb_svg: partThumbnail(g.members[0], g.members[0].matrixWorld, 420),
    };
  });
  const glb = Buffer.from(await exportModel(groups));
  fs.writeFileSync(new URL(`${file}.glb`, OUT), glb);
  fs.writeFileSync(new URL(`${file}.json`, OUT), JSON.stringify({ name: source.name, unit_mm: 1000, size_mm: [s.x, s.y, s.z].map((v) => v * 1000), parts }));
  console.log(source.name, `${parts.length} parts, ${(glb.length / 1024).toFixed(0)} KB`);
  for (const p of parts) console.log('  ', p.part_no, p.name, '|', p.material, 'x' + p.qty_per_unit, p.category, p.estimate_usd);
}
