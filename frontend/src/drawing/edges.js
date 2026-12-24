// Edge extraction and hidden-line removal for orthographic views.
//
// For each view we collect the model's sharp edges (crease angle) plus the
// silhouette edges for that direction, project them, and decide which stretches
// are visible by sampling a depth image rendered from the same view on the GPU.
import * as THREE from 'three';
import { mergeVertices } from 'three/addons/utils/BufferGeometryUtils.js';

const CREASE_DEG = 24;

/**
 * Software depth buffer: for every pixel, the normalised depth of the nearest
 * surface (2 = empty). Runs anywhere, no GPU read-back needed.
 */
export function rasterDepth(geoms, inv, L, B, px, W, H, near, range) {
  const depth = new Float32Array(W * H).fill(2);
  const e = inv.elements;
  for (const g of geoms) {
    const p = g.attributes.position.array;
    const n = p.length / 3;
    const X = new Float32Array(n), Y = new Float32Array(n), D = new Float32Array(n);
    for (let i = 0; i < n; i++) {
      const x = p[i * 3], y = p[i * 3 + 1], z = p[i * 3 + 2];
      const vx = e[0] * x + e[4] * y + e[8] * z + e[12];
      const vy = e[1] * x + e[5] * y + e[9] * z + e[13];
      const vz = e[2] * x + e[6] * y + e[10] * z + e[14];
      X[i] = (vx - L) / px;
      Y[i] = (vy - B) / px;
      D[i] = (-vz - near) / range;
    }
    const idx = g.index ? g.index.array : null;
    const tc = idx ? idx.length / 3 : n / 3;
    for (let t = 0; t < tc; t++) {
      const a = idx ? idx[t * 3] : t * 3, b = idx ? idx[t * 3 + 1] : t * 3 + 1, c = idx ? idx[t * 3 + 2] : t * 3 + 2;
      const ax = X[a], ay = Y[a], bx = X[b], by = Y[b], cx = X[c], cy = Y[c];
      const area = (bx - ax) * (cy - ay) - (by - ay) * (cx - ax);
      if (Math.abs(area) < 1e-12) continue;
      const x0 = Math.max(0, Math.floor(Math.min(ax, bx, cx))), x1 = Math.min(W - 1, Math.ceil(Math.max(ax, bx, cx)));
      const y0 = Math.max(0, Math.floor(Math.min(ay, by, cy))), y1 = Math.min(H - 1, Math.ceil(Math.max(ay, by, cy)));
      const da = D[a], db = D[b], dc = D[c];
      const inv2 = 1 / area;
      for (let yy = y0; yy <= y1; yy++) {
        const sy = yy + 0.5;
        for (let xx = x0; xx <= x1; xx++) {
          const sx = xx + 0.5;
          const w0 = ((bx - sx) * (cy - sy) - (by - sy) * (cx - sx)) * inv2;
          const w1 = ((cx - sx) * (ay - sy) - (cy - sy) * (ax - sx)) * inv2;
          const w2 = 1 - w0 - w1;
          if (w0 < -1e-7 || w1 < -1e-7 || w2 < -1e-7) continue;
          const d = w0 * da + w1 * db + w2 * dc;
          const k = yy * W + xx;
          if (d < depth[k]) depth[k] = d;
        }
      }
    }
  }
  return depth;
}

/** Combine meshes (at their assembled positions) into one world-space edge model. */
export function buildEdgeModel(meshes, baseMatrices) {
  const positions = [];
  const geoms = [];
  for (let k = 0; k < meshes.length; k++) {
    const mesh = meshes[k];
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', mesh.geometry.attributes.position.clone());
    if (mesh.geometry.index) g.setIndex(mesh.geometry.index.clone());
    g.applyMatrix4(baseMatrices[k]);
    geoms.push(g);
  }

  const box = new THREE.Box3();
  for (const g of geoms) { g.computeBoundingBox(); box.union(g.boundingBox); }
  const size = box.getSize(new THREE.Vector3()).length() || 1;

  // Per mesh: weld vertices, build edge → faces adjacency.
  const edges = []; // {a: Vector3, b: Vector3, n1: Vector3, n2: Vector3|null, crease: bool}
  for (const g0 of geoms) {
    const g = mergeVertices(g0, size * 1e-6);
    const pos = g.attributes.position;
    const idx = g.index.array;
    const triCount = idx.length / 3;
    const normals = new Float32Array(triCount * 3);
    const va = new THREE.Vector3(), vb = new THREE.Vector3(), vc = new THREE.Vector3();
    const map = new Map();
    const nv = pos.count;
    for (let t = 0; t < triCount; t++) {
      const i0 = idx[t * 3], i1 = idx[t * 3 + 1], i2 = idx[t * 3 + 2];
      va.fromBufferAttribute(pos, i0);
      vb.fromBufferAttribute(pos, i1);
      vc.fromBufferAttribute(pos, i2);
      const n = vc.sub(vb).cross(va.sub(vb));
      const len = n.length();
      if (len < 1e-20) { normals[t * 3] = NaN; continue; }
      n.divideScalar(len);
      normals[t * 3] = n.x; normals[t * 3 + 1] = n.y; normals[t * 3 + 2] = n.z;
      for (const [p, q] of [[i0, i1], [i1, i2], [i2, i0]]) {
        const lo = Math.min(p, q), hi = Math.max(p, q);
        const key = lo * nv + hi;
        const e = map.get(key);
        if (e) e.push(t);
        else map.set(key, [lo, hi, t]);
      }
    }
    const cosCrease = Math.cos(THREE.MathUtils.degToRad(CREASE_DEG));
    for (const e of map.values()) {
      const [lo, hi, t1, t2] = e;
      const a = new THREE.Vector3().fromBufferAttribute(pos, lo);
      const b = new THREE.Vector3().fromBufferAttribute(pos, hi);
      const n1 = new THREE.Vector3(normals[t1 * 3], normals[t1 * 3 + 1], normals[t1 * 3 + 2]);
      const n2 = t2 !== undefined && !isNaN(normals[t2 * 3]) ? new THREE.Vector3(normals[t2 * 3], normals[t2 * 3 + 1], normals[t2 * 3 + 2]) : null;
      const boundary = !n2 || e.length > 4;
      const crease = boundary || n1.dot(n2) < cosCrease;
      // Keep smooth edges only as silhouette candidates.
      edges.push({ a, b, n1, n2: boundary ? null : n2, crease });
    }
  }
  return { geoms, edges, box };
}

/** View definitions: direction toward the viewer, and the up vector on paper. */
export const VIEWS = {
  front: { toViewer: [0, 0, 1], up: [0, 1, 0], label: 'FRONT' },
  top: { toViewer: [0, 1, 0], up: [0, 0, -1], label: 'TOP' },
  bottom: { toViewer: [0, -1, 0], up: [0, 0, 1], label: 'BOTTOM' },
  right: { toViewer: [1, 0, 0], up: [0, 1, 0], label: 'RIGHT' },
  left: { toViewer: [-1, 0, 0], up: [0, 1, 0], label: 'LEFT' },
  iso: { toViewer: [1, 1, 1], up: [0, 1, 0], label: 'ISOMETRIC' },
};

/**
 * Project the edge model for one view.
 * Returns { visible: [[x1,y1,x2,y2]...], hidden: [...], bounds: {minX,maxX,minY,maxY} }
 * in model units, paper y up.
 */
export function projectView(model, viewName, { res = 2048 } = {}) {
  const view = VIEWS[viewName];
  const t = new THREE.Vector3(...view.toViewer).normalize();
  const center = model.box.getCenter(new THREE.Vector3());
  const radius = model.box.getSize(new THREE.Vector3()).length() / 2 || 1;

  const cam = new THREE.OrthographicCamera(-1, 1, 1, -1, 0.01, 10);
  cam.position.copy(center).addScaledVector(t, radius * 2);
  cam.up.set(...view.up);
  cam.lookAt(center);
  cam.updateMatrixWorld(true);
  const inv = cam.matrixWorldInverse;

  // Bounds in view space from all vertices
  let minX = Infinity, maxX = -Infinity, minY = Infinity, maxY = -Infinity, minZ = Infinity, maxZ = -Infinity;
  const v = new THREE.Vector3();
  for (const g of model.geoms) {
    const p = g.attributes.position;
    for (let i = 0; i < p.count; i++) {
      v.fromBufferAttribute(p, i).applyMatrix4(inv);
      if (v.x < minX) minX = v.x; if (v.x > maxX) maxX = v.x;
      if (v.y < minY) minY = v.y; if (v.y > maxY) maxY = v.y;
      if (v.z < minZ) minZ = v.z; if (v.z > maxZ) maxZ = v.z;
    }
  }
  const pad = radius * 0.01;
  const L = minX - pad, R = maxX + pad, B = minY - pad, T = maxY + pad;
  const near = -maxZ - pad, far = -minZ + pad;
  cam.left = L; cam.right = R; cam.top = T; cam.bottom = B; cam.near = near; cam.far = far;
  cam.updateProjectionMatrix();

  const spanX = R - L, spanY = T - B;
  const scale = res / Math.max(spanX, spanY);
  const W = Math.max(8, Math.ceil(spanX * scale)), H = Math.max(8, Math.ceil(spanY * scale));
  const px = spanX / W; // world units per pixel

  const depthRange = far - near;
  const depth = rasterDepth(model.geoms, inv, L, B, px, W, H, near, depthRange);
  // max depth in a 3x3 neighbourhood (more forgiving at edges)
  const depthMax = new Float32Array(W * H);
  for (let y = 0; y < H; y++) {
    for (let x = 0; x < W; x++) {
      let m = 0;
      for (let dy = -1; dy <= 1; dy++) {
        const yy = Math.min(H - 1, Math.max(0, y + dy));
        for (let dx = -1; dx <= 1; dx++) {
          const xx = Math.min(W - 1, Math.max(0, x + dx));
          const d = depth[yy * W + xx];
          if (d > m) m = d;
        }
      }
      depthMax[y * W + x] = m;
    }
  }

  const eps = (px * 2.5 + radius * 2e-4) / depthRange;
  const isVisible = (x, y, zView) => {
    const ix = Math.floor((x - L) / px);
    const iy = Math.floor((y - B) / px);
    if (ix < 0 || iy < 0 || ix >= W || iy >= H) return true;
    const d = (-zView - near) / depthRange;
    return d <= depthMax[iy * W + ix] + eps;
  };

  const visible = [], hidden = [];
  const a = new THREE.Vector3(), b = new THREE.Vector3();
  for (const e of model.edges) {
    let keep = e.crease;
    if (!keep && e.n2) {
      const s1 = e.n1.dot(t), s2 = e.n2.dot(t);
      keep = (s1 > 0) !== (s2 > 0);
    }
    if (!keep) continue;
    // A crease between two faces that are both edge-on to the view adds nothing.
    a.copy(e.a).applyMatrix4(inv);
    b.copy(e.b).applyMatrix4(inv);
    const lenPx = Math.hypot(b.x - a.x, b.y - a.y) / px;
    if (lenPx < 0.25) continue;
    const n = Math.max(1, Math.ceil(lenPx / 0.8));
    let runStart = 0;
    let runVis = null;
    for (let i = 0; i < n; i++) {
      const f = (i + 0.5) / n;
      const vis = isVisible(a.x + (b.x - a.x) * f, a.y + (b.y - a.y) * f, a.z + (b.z - a.z) * f);
      if (runVis === null) runVis = vis;
      else if (vis !== runVis) {
        pushRun(runVis ? visible : hidden, a, b, runStart / n, i / n);
        runStart = i;
        runVis = vis;
      }
    }
    pushRun(runVis ? visible : hidden, a, b, runStart / n, 1);
  }

  // Drop hidden stretches that sit under a visible line on paper.
  const cover = new Uint8Array(W * H);
  const mark = (x, y) => {
    const ix = Math.floor((x - L) / px), iy = Math.floor((y - B) / px);
    for (let dy = -1; dy <= 1; dy++) for (let dx = -1; dx <= 1; dx++) {
      const xx = ix + dx, yy = iy + dy;
      if (xx >= 0 && yy >= 0 && xx < W && yy < H) cover[yy * W + xx] = 1;
    }
  };
  for (const s of visible) {
    const n = Math.max(1, Math.ceil(Math.hypot(s[2] - s[0], s[3] - s[1]) / px / 0.7));
    for (let i = 0; i <= n; i++) mark(s[0] + ((s[2] - s[0]) * i) / n, s[1] + ((s[3] - s[1]) * i) / n);
  }
  const hiddenClean = [];
  for (const s of hidden) {
    const lenPx = Math.hypot(s[2] - s[0], s[3] - s[1]) / px;
    const n = Math.max(1, Math.ceil(lenPx / 0.8));
    let start = null;
    for (let i = 0; i < n; i++) {
      const f = (i + 0.5) / n;
      const x = s[0] + (s[2] - s[0]) * f, y = s[1] + (s[3] - s[1]) * f;
      const ix = Math.floor((x - L) / px), iy = Math.floor((y - B) / px);
      const covered = ix >= 0 && iy >= 0 && ix < W && iy < H && cover[iy * W + ix];
      if (!covered && start === null) start = i;
      if (covered && start !== null) { seg(hiddenClean, s, start / n, i / n); start = null; }
    }
    if (start !== null) seg(hiddenClean, s, start / n, 1);
  }

  return {
    visible: mergeCollinear(visible, px),
    hidden: mergeCollinear(hiddenClean.filter((s) => Math.hypot(s[2] - s[0], s[3] - s[1]) > px * 2), px),
    bounds: { minX, maxX, minY, maxY },
    label: view.label,
  };
}

function pushRun(list, a, b, f0, f1) {
  if (f1 - f0 <= 0) return;
  list.push([a.x + (b.x - a.x) * f0, a.y + (b.y - a.y) * f0, a.x + (b.x - a.x) * f1, a.y + (b.y - a.y) * f1]);
}
function seg(list, s, f0, f1) {
  list.push([s[0] + (s[2] - s[0]) * f0, s[1] + (s[3] - s[1]) * f0, s[0] + (s[2] - s[0]) * f1, s[1] + (s[3] - s[1]) * f1]);
}

/**
 * Join segments that lie on the same straight line and touch or overlap.
 * Removes duplicates and makes dashed lines run on evenly.
 */
function mergeCollinear(segs, px) {
  const tol = px * 0.6;
  const lines = new Map();
  for (const sg of segs) {
    let dx = sg[2] - sg[0], dy = sg[3] - sg[1];
    const len = Math.hypot(dx, dy);
    if (len < 1e-12) continue;
    dx /= len; dy /= len;
    if (dx < -1e-9 || (Math.abs(dx) <= 1e-9 && dy < 0)) { dx = -dx; dy = -dy; }
    const ang = Math.round(Math.atan2(dy, dx) * 2000); // ~0.03 degree buckets
    const c = -dy * sg[0] + dx * sg[1];
    const key = ang + ':' + Math.round(c / tol);
    let L = lines.get(key);
    if (!L) lines.set(key, (L = { dx, dy, c, iv: [] }));
    const t0 = dx * sg[0] + dy * sg[1], t1 = dx * sg[2] + dy * sg[3];
    L.iv.push(t0 < t1 ? [t0, t1] : [t1, t0]);
  }
  const out = [];
  for (const L of lines.values()) {
    L.iv.sort((a, b) => a[0] - b[0]);
    let cur = null;
    const emit = (iv) => {
      const nx = -L.dy * L.c, ny = L.dx * L.c;
      out.push([nx + L.dx * iv[0], ny + L.dy * iv[0], nx + L.dx * iv[1], ny + L.dy * iv[1]]);
    };
    for (const iv of L.iv) {
      if (cur && iv[0] <= cur[1] + tol) cur[1] = Math.max(cur[1], iv[1]);
      else { if (cur) emit(cur); cur = [...iv]; }
    }
    if (cur) emit(cur);
  }
  return out;
}
