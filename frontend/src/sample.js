// Two sample machines: the GX-40 gear reducer and the CP-25 pump.
// Built from primitives in millimetres, then scaled to metres (glTF convention).
import * as THREE from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';

const MM = 0.001;

function mat(name, color, metalness, roughness, extra = {}) {
  const m = new THREE.MeshStandardMaterial({ color, metalness, roughness, ...extra });
  m.name = name;
  return m;
}

const box = (w, h, d, x = 0, y = 0, z = 0) => new THREE.BoxGeometry(w, h, d).translate(x, y, z);

// Cylinder along an axis ('x' | 'y' | 'z'), positioned by its centre.
function cyl(r, h, axis, x, y, z, seg = 48, r2 = r) {
  const g = new THREE.CylinderGeometry(r2, r, h, seg);
  if (axis === 'z') g.rotateX(Math.PI / 2);
  if (axis === 'x') g.rotateZ(-Math.PI / 2);
  return g.translate(x, y, z);
}

function merge(list) {
  const clean = list.map((g) => {
    const n = g.index ? g.toNonIndexed() : g;
    for (const k of Object.keys(n.attributes)) if (k !== 'position' && k !== 'normal') n.deleteAttribute(k);
    return n;
  });
  return mergeGeometries(clean);
}

export function buildSampleGearbox() {
  const root = new THREE.Group();
  root.name = 'GX-40 Gear Reducer';

  const M = {
    housing: mat('Cast iron EN-GJL-250, painted RAL 5014', 0x4b6a88, 0.25, 0.55),
    cap: mat('Cast iron EN-GJL-250', 0x34404c, 0.5, 0.5),
    shaft: mat('Steel C45, ground', 0xc3c9d0, 0.95, 0.28),
    cover: mat('Aluminium 6061-T6', 0xcfd4da, 0.7, 0.42),
    bolt: mat('Steel 8.8, zinc plated', 0x9aa3ac, 0.85, 0.35),
    coupling: mat('Polyurethane 92A', 0xe08a2e, 0.0, 0.6),
    brass: mat('Brass CuZn39Pb3', 0xc9a85c, 0.9, 0.35),
    glass: mat('Acrylic (PMMA)', 0x8fd0ee, 0.1, 0.1, { transparent: true, opacity: 0.85 }),
  };

  const add = (name, geom, material) => {
    geom.scale(MM, MM, MM);
    geom.computeVertexNormals();
    const mesh = new THREE.Mesh(geom, material);
    mesh.name = name;
    root.add(mesh);
    return mesh;
  };

  // Shaft centres
  const IN = { x: -45, y: 60, r: 9, cap: 24 };
  const OUT = { x: 45, y: 60, r: 14, cap: 30 };

  // Housing: body + base flange + bearing bosses front & back
  add(
    'Housing',
    merge([
      box(160, 100, 90, 0, 60, 0),
      box(200, 10, 130, 0, 5, 0),
      cyl(IN.cap + 2, 8, 'z', IN.x, IN.y, 49),
      cyl(IN.cap + 2, 8, 'z', IN.x, IN.y, -49),
      cyl(OUT.cap + 2, 8, 'z', OUT.x, OUT.y, 49),
      cyl(OUT.cap + 2, 8, 'z', OUT.x, OUT.y, -49),
      box(150, 4, 4, 0, 108, 43), // stiffening rib front top
      box(150, 4, 4, 0, 108, -43),
    ]),
    M.housing,
  );

  add('Cover Plate', box(150, 6, 80, 0, 113, 0), M.cover);

  add('Input Shaft', merge([cyl(IN.r, 150, 'z', IN.x, IN.y, 25), cyl(IN.r + 3, 12, 'z', IN.x, IN.y, 66)]), M.shaft);
  add('Output Shaft', merge([cyl(OUT.r, 150, 'z', OUT.x, OUT.y, -35), cyl(OUT.r + 4, 10, 'z', OUT.x, OUT.y, -64)]), M.shaft);

  // Bearing caps (front and back on each shaft)
  for (const [z, side] of [[56, 'Front'], [-56, 'Rear']]) {
    add(`Input Bearing Cap ${side}`, merge([cyl(IN.cap, 6, 'z', IN.x, IN.y, z), cyl(IN.r + 5, 4, 'z', IN.x, IN.y, z + Math.sign(z) * 5)]), M.cap);
    add(`Output Bearing Cap ${side}`, merge([cyl(OUT.cap, 6, 'z', OUT.x, OUT.y, z), cyl(OUT.r + 6, 4, 'z', OUT.x, OUT.y, z + Math.sign(z) * 5)]), M.cap);
  }

  // Socket head cap screws on the caps (3 per cap)
  let n = 1;
  for (const s of [IN, OUT]) {
    for (const z of [59 + 3, -59 - 3]) {
      for (let i = 0; i < 3; i++) {
        const a = Math.PI / 2 + (i * 2 * Math.PI) / 3;
        const rr = s.cap - 6;
        add(`M6x20 Socket Head Cap Screw ${n++}`, cyl(5, 6, 'z', s.x + Math.cos(a) * rr, s.y + Math.sin(a) * rr, z, 24), M.bolt);
      }
    }
  }

  // Hex bolts with washers on the cover
  n = 1;
  for (const x of [-60, 0, 60]) {
    for (const z of [-30, 30]) {
      add(`M8x25 Hex Bolt ${n++}`, merge([cyl(8.5, 1.6, 'y', x, 116.8, z, 32), cyl(7.5, 5.5, 'y', x, 120.35, z, 6)]), M.bolt);
    }
  }

  // Base mounting bolts
  n = 1;
  for (const x of [-90, 90]) {
    for (const z of [-52, 52]) {
      add(`M10x40 Hex Bolt ${n++}`, merge([cyl(10.5, 2, 'y', x, 11, z, 32), cyl(9, 7, 'y', x, 15.5, z, 6)]), M.bolt);
    }
  }

  add('Breather Plug', merge([cyl(6, 12, 'y', -30, 122, 0, 32), cyl(9, 5, 'y', -30, 130.5, 0, 6)]), M.brass);
  add('Flexible Coupling', merge([cyl(20, 30, 'z', IN.x, IN.y, 96), cyl(16, 4, 'z', IN.x, IN.y, 113)]), M.coupling);
  add('Name Plate', box(1, 26, 56, 80.5, 82, 0), M.brass);
  add('Oil Sight Glass', merge([cyl(11, 3, 'x', 81.5, 36, 0, 40), cyl(8, 2, 'x', 84, 36, 0, 40)]), M.glass);
  add('Drain Plug', merge([cyl(7, 4, 'x', -82, 22, 0, 32), cyl(6, 5, 'x', -86.5, 22, 0, 6)]), M.brass);

  return root;
}

/** A second machine, so a store can show what searching across machines is like. */
export function buildSamplePump() {
  const root = new THREE.Group();
  root.name = 'CP-25 Centrifugal Pump';
  const M = {
    casing: mat('Cast iron EN-GJL-250, painted RAL 6026', 0x2f6f62, 0.25, 0.55),
    frame: mat('Cast iron EN-GJL-250', 0x3b4650, 0.45, 0.5),
    steel: mat('Stainless steel 1.4301', 0xc8ced4, 0.95, 0.28),
    bronze: mat('Bronze CuSn10', 0xb8803c, 0.9, 0.35),
    rubber: mat('NBR rubber', 0x22262b, 0.0, 0.85),
    bolt: mat('Steel 8.8, zinc plated', 0x9aa3ac, 0.85, 0.35),
  };
  const add = (name, geom, material) => {
    geom.scale(MM, MM, MM);
    geom.computeVertexNormals();
    const mesh = new THREE.Mesh(geom, material);
    mesh.name = name;
    root.add(mesh);
  };
  const Y = 80;
  const ring = (r, t, x, y, z, seg = 64) => new THREE.TorusGeometry(r, t, 16, seg).rotateY(Math.PI / 2).translate(x, y, z);

  add('Pump Casing', merge([
    cyl(70, 44, 'x', 0, Y, 0, 64), ring(62, 17, 0, Y, 0),
    cyl(24, 70, 'y', 0, Y + 88, 40), cyl(40, 10, 'y', 0, Y + 126, 40),
    cyl(30, 36, 'x', 38, Y, 0), cyl(46, 10, 'x', 58, Y, 0),
  ]), M.casing);
  add('Back Plate', cyl(74, 8, 'x', -27, Y, 0, 64), M.frame);
  const blades = [cyl(48, 4, 'x', -9, Y, 0, 64), cyl(14, 22, 'x', 0, Y, 0)];
  for (let i = 0; i < 6; i++) blades.push(new THREE.BoxGeometry(14, 32, 4).translate(0, 30, 0).rotateX((i * Math.PI) / 3).translate(0, Y, 0));
  add('Impeller', merge(blades), M.bronze);
  add('Mechanical Seal', merge([cyl(17, 10, 'x', -37, Y, 0), cyl(13, 8, 'x', -46, Y, 0)]), M.steel);
  add('Casing Gasket', cyl(71, 1.5, 'x', -22.3, Y, 0, 64), M.rubber);
  add('Bearing Bracket', merge([cyl(30, 90, 'x', -95, Y, 0), cyl(40, 12, 'x', -54, Y, 0), box(60, 50, 24, -95, 32, 0), box(80, 10, 100, -95, 5, 0)]), M.frame);
  add('Pump Shaft', merge([cyl(9, 190, 'x', -85, Y, 0), cyl(12, 60, 'x', -95, Y, 0)]), M.steel);
  add('Ball Bearing Front', merge([ring(15, 5, -62, Y, 0, 40)]), M.steel);
  add('Ball Bearing Rear', merge([ring(15, 5, -128, Y, 0, 40)]), M.steel);
  add('Bearing Cover', merge([cyl(32, 6, 'x', -143, Y, 0), cyl(18, 6, 'x', -148, Y, 0)]), M.frame);
  add('Drain Plug', merge([cyl(6, 6, 'y', 0, -2, 0), cyl(8, 4, 'y', 0, -6, 0, 6)]), M.bronze);
  let n = 1;
  for (let i = 0; i < 8; i++) {
    const a = (i * Math.PI) / 4 + Math.PI / 8;
    add(`M8x30 Hex Bolt ${n++}`, merge([cyl(8, 1.6, 'x', -32, Y + Math.cos(a) * 66, Math.sin(a) * 66, 32), cyl(7, 5.5, 'x', -35.5, Y + Math.cos(a) * 66, Math.sin(a) * 66, 6)]), M.bolt);
  }
  n = 1;
  for (const z of [-38, 38]) for (const x of [-122, -68]) add(`M10x40 Hex Bolt ${n++}`, merge([cyl(10.5, 2, 'y', x, 11, z, 32), cyl(9, 7, 'y', x, 15.5, z, 6)]), M.bolt);
  return root;
}
