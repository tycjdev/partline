// Turning a loaded scene into a list of parts, grouping identical parts,
// and computing simple geometric facts about each part.
import * as THREE from 'three';
import { mergeVertices } from 'three/addons/utils/BufferGeometryUtils.js';

const _v = new THREE.Vector3();

/** Strip instance suffixes ("Bolt 3", "Bolt.002", "Bolt_1", "Bolt (2)") for display. */
export function baseName(name) {
  return (name || '')
    .replace(/\s*\(\d+\)$/, '')
    .replace(/[._\-\s#]\d+$/, '')
    .replace(/\s+(Front|Rear|Left|Right|Top|Bottom|Upper|Lower)$/i, '')
    .trim();
}

/** World-space scale of an object (lengths). */
function worldScale(obj) {
  const s = new THREE.Vector3();
  obj.matrixWorld.decompose(new THREE.Vector3(), new THREE.Quaternion(), s);
  return s;
}

/**
 * Size of a mesh in its own axes (orientation independent), in model units.
 */
export function localSize(mesh) {
  const g = mesh.geometry;
  if (!g.boundingBox) g.computeBoundingBox();
  const size = g.boundingBox.getSize(new THREE.Vector3());
  const s = worldScale(mesh);
  return new THREE.Vector3(Math.abs(size.x * s.x), Math.abs(size.y * s.y), Math.abs(size.z * s.z));
}

function signature(mesh) {
  const size = localSize(mesh);
  const max = Math.max(size.x, size.y, size.z) || 1;
  const q = (v) => Math.round((v / max) * 2000);
  const count = mesh.geometry.attributes.position.count;
  const matName = (Array.isArray(mesh.material) ? mesh.material[0] : mesh.material)?.name || '';
  return [count, q(size.x), q(size.y), q(size.z), max.toPrecision(4), matName].join('|');
}

/** Volume and surface area of a mesh (world units), via signed tetrahedra. */
export function measure(mesh) {
  const g = mesh.geometry;
  const pos = g.attributes.position;
  const idx = g.index;
  const m = mesh.matrixWorld;
  const a = new THREE.Vector3(), b = new THREE.Vector3(), c = new THREE.Vector3();
  const ab = new THREE.Vector3(), ac = new THREE.Vector3();
  let vol = 0, area = 0;
  const tri = idx ? idx.count / 3 : pos.count / 3;
  for (let i = 0; i < tri; i++) {
    const i0 = idx ? idx.getX(i * 3) : i * 3;
    const i1 = idx ? idx.getX(i * 3 + 1) : i * 3 + 1;
    const i2 = idx ? idx.getX(i * 3 + 2) : i * 3 + 2;
    a.fromBufferAttribute(pos, i0).applyMatrix4(m);
    b.fromBufferAttribute(pos, i1).applyMatrix4(m);
    c.fromBufferAttribute(pos, i2).applyMatrix4(m);
    vol += a.dot(_v.crossVectors(b, c)) / 6;
    ab.subVectors(b, a);
    ac.subVectors(c, a);
    area += _v.crossVectors(ab, ac).length() / 2;
  }
  return { volume: Math.abs(vol), area, triangles: tri };
}

function materialColor(mesh) {
  const m = Array.isArray(mesh.material) ? mesh.material[0] : mesh.material;
  return m && m.color ? '#' + m.color.getHexString() : '#a0a8b4';
}

function materialName(mesh) {
  const m = Array.isArray(mesh.material) ? mesh.material[0] : mesh.material;
  const n = m?.name || '';
  if (!n || /^material(\.\d+)?$/i.test(n) || /^mat_?\d+$/i.test(n)) return '';
  return n;
}

/**
 * Group meshes into part groups. A model from the store says itself which part each mesh is.
 * In a new model, identical geometry (same shape, size and material) counts as one part with a quantity.
 */
export function groupParts(meshes) {
  const groups = new Map();
  const tagged = meshes.length > 0 && meshes.every((m) => m.userData.part);
  for (const mesh of meshes) {
    const key = tagged ? mesh.userData.part : signature(mesh);
    if (!groups.has(key)) groups.set(key, []);
    groups.get(key).push(mesh);
  }
  const list = [];
  let i = 0;
  for (const members of groups.values()) {
    const names = members.map((m) => (m.name || '').replace(/_/g, ' ').trim());
    let name = members.length > 1 ? baseName(names[0]) : names[0];
    // Copies made in Blender are "Bolt.001", "Bolt.002"; the file reader drops the dot. A number that is
    // the same on every copy ("Bolt DIN933") belongs to the name and stays.
    if (new Set(names).size > 1) name = name.replace(/([a-z)])\d{3}$/i, '$1');
    if (!name) name = `Part ${i + 1}`;
    const rep = members[0];
    list.push({
      id: `g${i}`,
      key: tagged ? rep.userData.part : null,
      name,
      members,
      qty: members.length,
      color: materialColor(rep),
      material: materialName(rep),
      size: localSize(rep),
      stats: null, // computed on demand
    });
    i++;
  }
  // Largest parts first, fasteners and small items last.
  list.sort((a, b) => sizeKey(b) - sizeKey(a));
  list.forEach((g, k) => {
    g.partNo = g.key || `PL-${String(1001 + k)}`;
    g.key = g.partNo;
    for (const m of g.members) m.userData.groupId = g.id;
  });
  return list;
}

const sizeKey = (g) => g.size.x * g.size.y * g.size.z;

/**
 * Count separate solids (connected pieces) in a mesh.
 * Returns an array of triangle-index lists, one per piece.
 */
export function connectedPieces(mesh, limit = 400) {
  const src = mesh.geometry;
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', src.attributes.position);
  if (src.index) g.setIndex(src.index);
  const box = src.boundingBox || (src.computeBoundingBox(), src.boundingBox);
  const tol = box.getSize(new THREE.Vector3()).length() * 1e-6 || 1e-6;
  const merged = mergeVertices(g, tol);
  const idx = merged.index.array;
  const triCount = idx.length / 3;
  const parent = new Int32Array(merged.attributes.position.count);
  for (let i = 0; i < parent.length; i++) parent[i] = i;
  const find = (x) => {
    while (parent[x] !== x) { parent[x] = parent[parent[x]]; x = parent[x]; }
    return x;
  };
  const union = (a, b) => { a = find(a); b = find(b); if (a !== b) parent[a] = b; };
  for (let t = 0; t < triCount; t++) {
    union(idx[t * 3], idx[t * 3 + 1]);
    union(idx[t * 3], idx[t * 3 + 2]);
  }
  const pieces = new Map();
  for (let t = 0; t < triCount; t++) {
    const r = find(idx[t * 3]);
    if (!pieces.has(r)) {
      if (pieces.size >= limit) return null;
      pieces.set(r, []);
    }
    pieces.get(r).push(t);
  }
  // Map triangles back to the source triangle order (mergeVertices keeps triangle order).
  return [...pieces.values()];
}

/** Split a mesh into one mesh per connected piece. */
export function splitMesh(mesh) {
  const pieces = connectedPieces(mesh);
  if (!pieces || pieces.length < 2) return null;
  const src = mesh.geometry.index ? mesh.geometry.toNonIndexed() : mesh.geometry;
  const pos = src.attributes.position.array;
  const out = [];
  [...pieces]
    .sort((a, b) => b.length - a.length)
    .forEach((tris, k) => {
      const arr = new Float32Array(tris.length * 9);
      tris.forEach((t, j) => arr.set(pos.subarray(t * 9, t * 9 + 9), j * 9));
      const g = new THREE.BufferGeometry();
      g.setAttribute('position', new THREE.BufferAttribute(arr, 3));
      g.computeVertexNormals();
      const m = new THREE.Mesh(g, mesh.material);
      m.name = `${mesh.name || 'Solid'} ${k + 1}`;
      m.matrix.copy(mesh.matrix);
      m.matrix.decompose(m.position, m.quaternion, m.scale);
      out.push(m);
    });
  return out;
}
