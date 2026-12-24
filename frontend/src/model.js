// Writing the 3D file that goes to the store. Every part in it carries its key, so the server
// and every browser agree on which piece of the model is which part, whatever else changes.
import * as THREE from 'three';
import { GLTFExporter } from 'three/addons/exporters/GLTFExporter.js';

/** The assembled model as GLB bytes: clean copies of the parts and nothing else. */
export async function exportModel(groups, matrixOf = (m) => m.matrixWorld) {
  const root = new THREE.Group();
  const materials = new Map();
  for (const g of groups) {
    for (const m of g.members) {
      const src = Array.isArray(m.material) ? m.material[0] : m.material;
      const color = m.userData.baseColor || src?.color || new THREE.Color(0xa0a8b4);
      const id = [src?.name, color.getHex(), src?.metalness, src?.roughness, m.userData.baseOpacity ?? src?.opacity, src?.map?.uuid].join('|');
      if (!materials.has(id)) {
        const c = src?.isMeshStandardMaterial ? src.clone() : new THREE.MeshStandardMaterial({ metalness: 0.3, roughness: 0.5, map: src?.map || null });
        c.name = src?.name || '';
        c.color.copy(color);
        c.emissive.set(0);
        c.opacity = m.userData.baseOpacity ?? src?.opacity ?? 1;
        c.transparent = m.userData.baseTransparent ?? src?.transparent ?? false;
        c.userData = {};
        materials.set(id, c);
      }
      const copy = new THREE.Mesh(m.geometry, materials.get(id));
      copy.name = m.name;
      copy.userData = { part: g.partNo };
      matrixOf(m).decompose(copy.position, copy.quaternion, copy.scale);
      root.add(copy);
    }
  }
  root.updateMatrixWorld(true);
  const saved = new Map();
  for (const m of root.children) if (!saved.has(m.geometry)) { saved.set(m.geometry, m.geometry.userData); m.geometry.userData = {}; }
  try {
    return await new GLTFExporter().parseAsync(root, { binary: true });
  } finally {
    for (const [g, u] of saved) g.userData = u;
  }
}
