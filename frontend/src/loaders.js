// Loading 3D files from the user's disk.
import * as THREE from 'three';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import { OBJLoader } from 'three/addons/loaders/OBJLoader.js';
import { STLLoader } from 'three/addons/loaders/STLLoader.js';
import { FBXLoader } from 'three/addons/loaders/FBXLoader.js';
import { ThreeMFLoader } from 'three/addons/loaders/3MFLoader.js';
import { MeshoptDecoder } from 'three/addons/libs/meshopt_decoder.module.js';

export const FORMATS = ['glb', 'gltf', 'obj', 'stl', 'fbx', '3mf'];

const ext = (name) => name.split('.').pop().toLowerCase();

/** Default unit guess per format: millimetres per model unit. */
export function defaultUnit(format, size) {
  if (format === 'glb' || format === 'gltf' || format === 'sample') {
    // glTF is metres by spec, but CAD exports sometimes write millimetres.
    return size > 50 ? 1 : 1000;
  }
  if (format === 'fbx') return 10; // FBX is usually centimetres
  if (format !== '3mf' && size < 5) return 1000; // a whole machine under 5 mm is really in metres
  return 1; // STL, OBJ, 3MF: usually millimetres
}

async function sniff(file) {
  const head = new Uint8Array(await file.slice(0, 84).arrayBuffer());
  const text = new TextDecoder().decode(head);
  if (text.startsWith('glTF')) return 'glb';
  if (/^\s*\{/.test(text) && /"asset"|"scenes"|"nodes"|"meshes"/.test(text)) return 'gltf';
  if (/^\s*solid\b/.test(text)) return 'stl';
  if (head.length >= 84) {
    const tris = new DataView(head.buffer).getUint32(80, true);
    if (84 + tris * 50 === file.size) return 'stl';
  }
  if (/^(#|v |o |g |mtllib)/m.test(text)) return 'obj';
  if (text.includes('Kaydara FBX')) return 'fbx';
  if (text.startsWith('PK')) return '3mf';
  return null;
}

/**
 * Load from a FileList (one model file plus any .bin/texture side files).
 * Resolves to { object, name, format }.
 */
/** Loader errors are written for programmers: keep our own sentences, replace the rest. */
class Readable extends Error {}
function unreadable(e) {
  if (e instanceof Readable) return e;
  console.warn('Could not read the model file:', e);
  return new Readable('This file could not be read. It may be damaged, or not really the kind of file its name says. Try exporting it again as GLB.');
}

export async function loadFiles(fileList) {
  const files = [...fileList];
  let main = files.find((f) => FORMATS.includes(ext(f.name)));
  let format = main ? ext(main.name) : null;
  if (!main) {
    // Downloads sometimes lose their extension (for example "model.bin").
    // Look at the first bytes to tell what the file is.
    for (const f of files) {
      const sniffed = await sniff(f);
      if (sniffed) { main = f; format = sniffed; break; }
    }
  }
  if (!main) throw new Readable('No supported model file. Use GLB, glTF, OBJ, STL, FBX or 3MF.');

  // Side files (glTF .bin and textures) resolved by file name.
  const urls = new Map();
  for (const f of files) urls.set(f.name, URL.createObjectURL(f));
  const manager = new THREE.LoadingManager();
  manager.setURLModifier((url) => {
    const name = decodeURIComponent(url.split(/[\\/]/).pop().split('?')[0]);
    return urls.get(name) || url;
  });
  const mainUrl = urls.get(main.name);

  try {
    let object;
    if (format === 'glb' || format === 'gltf') {
      const loader = new GLTFLoader(manager);
      loader.setMeshoptDecoder(MeshoptDecoder);
      try {
        const gltf = await loader.loadAsync(mainUrl);
        object = gltf.scene;
      } catch (e) {
        if (/draco/i.test(String(e?.message))) throw new Readable('This file uses Draco compression, which this version does not read yet. Export it again without Draco.');
        if (format === 'gltf') throw new Readable('Could not read the glTF. If it uses a separate .bin file or textures, select them together with the .gltf.');
        throw unreadable(e);
      }
    } else if (format === 'obj') {
      object = await new OBJLoader(manager).loadAsync(mainUrl);
    } else if (format === 'stl') {
      const geom = await new STLLoader(manager).loadAsync(mainUrl);
      const mesh = new THREE.Mesh(geom, new THREE.MeshStandardMaterial({ color: 0xa7b0bc, metalness: 0.4, roughness: 0.45 }));
      mesh.name = main.name.replace(/\.[^.]+$/, '');
      object = new THREE.Group();
      object.add(mesh);
    } else if (format === 'fbx') {
      object = await new FBXLoader(manager).loadAsync(mainUrl);
    } else if (format === '3mf') {
      object = await new ThreeMFLoader(manager).loadAsync(mainUrl);
    }
    let shapes = 0;
    object.traverse((o) => { if (o.isMesh) shapes += 1; });
    if (!shapes) throw new Readable('There is no 3D shape in that file.');
    return { object, name: main.name, format };
  } catch (e) {
    throw unreadable(e);
  } finally {
    setTimeout(() => urls.forEach((u) => URL.revokeObjectURL(u)), 5000);
  }
}

/**
 * Move every mesh of `object` under `root`, keeping world transforms,
 * so each mesh can be moved on its own in the exploded view.
 */
export function flattenInto(object, root) {
  root.clear();
  object.updateMatrixWorld(true);
  const meshes = [];
  object.traverse((o) => {
    if (o.isMesh && o.geometry?.attributes?.position) meshes.push(o);
  });
  // One mesh drawn many times (instances) becomes that many separate pieces.
  for (const m of meshes.filter((x) => x.isInstancedMesh)) {
    meshes.splice(meshes.indexOf(m), 1);
    const at = new THREE.Matrix4();
    for (let i = 0; i < m.count; i++) {
      m.getMatrixAt(i, at);
      const one = new THREE.Mesh(m.geometry, m.material);
      one.name = m.name || m.parent?.name || '';
      one.matrix.multiplyMatrices(m.matrix, at);
      one.matrix.decompose(one.position, one.quaternion, one.scale);
      m.parent.add(one);
      one.updateMatrixWorld(true);
      meshes.push(one);
    }
  }
  for (const m of meshes) {
    if (!m.name && m.parent && m.parent.name) m.name = m.parent.name;
    if (m.isSkinnedMesh) m.bind?.(m.skeleton, m.bindMatrix);
    root.attach(m);
    // Remove nested children (they are attached separately)
    for (const c of [...m.children]) if (!c.isMesh) m.remove(c);
  }
  root.updateMatrixWorld(true);
  return meshes;
}
