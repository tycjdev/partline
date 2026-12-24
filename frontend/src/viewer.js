// 3D viewer: scene, camera, part meshes, selection, exploded view.
import * as THREE from 'three';
import { OrbitControls } from 'three/addons/controls/OrbitControls.js';
import { RoomEnvironment } from 'three/addons/environments/RoomEnvironment.js';

const SELECT = new THREE.Color(0x2563eb);
const HOVER = new THREE.Color(0x60a5fa);
const GHOST = new THREE.Color(0xdfe5ec);

export class Viewer {
  constructor(container) {
    this.container = container;
    this.renderer = new THREE.WebGLRenderer({ antialias: true, alpha: true, preserveDrawingBuffer: true });
    this.renderer.setPixelRatio(Math.min(window.devicePixelRatio, 2));
    this.renderer.toneMapping = THREE.ACESFilmicToneMapping;
    this.renderer.toneMappingExposure = 1.0;
    container.appendChild(this.renderer.domElement);

    this.scene = new THREE.Scene();
    const pmrem = new THREE.PMREMGenerator(this.renderer);
    this.scene.environment = pmrem.fromScene(new RoomEnvironment(), 0.04).texture;

    this.camera = new THREE.PerspectiveCamera(35, 1, 0.001, 1000);
    this.controls = new OrbitControls(this.camera, this.renderer.domElement);
    this.controls.enableDamping = true;
    this.controls.dampingFactor = 0.12;

    const key = new THREE.DirectionalLight(0xffffff, 1.4);
    key.position.set(2, 4, 3);
    this.scene.add(key);
    this.scene.add(new THREE.HemisphereLight(0xffffff, 0xb9c3cf, 0.5));

    this.root = new THREE.Group();
    this.scene.add(this.root);
    this.grid = null;
    this.meshes = [];
    this.groups = [];
    this.selectedId = null;
    this.hoverId = null;
    this.explode = 0;
    this.showEdges = true;
    this.isolate = false;
    this.onSelect = () => {};
    this.onHover = () => {};

    this.raycaster = new THREE.Raycaster();
    this.pointer = new THREE.Vector2();
    this._down = null;
    const el = this.renderer.domElement;
    el.addEventListener('pointerdown', (e) => { this._down = { x: e.clientX, y: e.clientY }; this.anim = null; });
    el.addEventListener('wheel', () => (this.anim = null), { passive: true });
    el.addEventListener('pointerleave', () => { if (this.hoverId) { this.hoverId = null; this.refreshMaterials(); this.onHover(null); } });
    el.addEventListener('pointerup', (e) => {
      if (!this._down) return;
      const moved = Math.hypot(e.clientX - this._down.x, e.clientY - this._down.y);
      this._down = null;
      if (moved < 5) {
        const hit = this.pick(e);
        this.onSelect(hit ? hit.userData.groupId : null);
      }
    });
    el.addEventListener('pointermove', (e) => {
      if (e.buttons) return;
      const hit = this.pick(e);
      const id = hit ? hit.userData.groupId : null;
      if (id !== this.hoverId) {
        this.hoverId = id;
        el.style.cursor = id ? 'pointer' : 'default';
        this.refreshMaterials();
        this.onHover(id);
      }
    });

    this._ro = new ResizeObserver(() => this.resize());
    this._ro.observe(container);
    this.resize();
    this.anim = null;
    this.ghost = false;
    this.hiddenIds = new Set();
    this.concealed = new Set();
    this.showGrid = false;
    const loop = () => {
      requestAnimationFrame(loop);
      if (!this.renderer.domElement.offsetParent) return; // not on screen: save the battery
      if (this.anim) {
        const a = this.anim;
        const t = Math.min(1, (performance.now() - a.start) / a.ms);
        const e = t < 0.5 ? 4 * t * t * t : 1 - Math.pow(-2 * t + 2, 3) / 2;
        this.camera.position.lerpVectors(a.fromPos, a.toPos, e);
        this.controls.target.lerpVectors(a.fromTarget, a.toTarget, e);
        if (t >= 1) this.anim = null;
      }
      this.controls.update();
      this.renderer.render(this.scene, this.camera);
    };
    loop();
  }

  /** Move the 3D view into another element (each app mode has its own stage). */
  mount(container) {
    if (this.container === container) return;
    this.container = container;
    container.appendChild(this.renderer.domElement);
    this._ro.disconnect();
    this._ro.observe(container);
    this.resize();
  }

  /** The store's colour marks the chosen part. */
  setAccent(hex) {
    SELECT.set(hex);
    HOVER.set(hex).lerp(new THREE.Color(0xffffff), 0.35);
    this.refreshMaterials();
  }

  /** Smoothly move the camera to frame a box. */
  flyTo(box, { dir = null, ms = 650, margin = 1.25 } = {}) {
    if (!box || box.isEmpty()) return;
    const center = box.getCenter(new THREE.Vector3());
    const r = Math.max(box.getSize(new THREE.Vector3()).length() / 2, this.radius * 0.12);
    const d = (dir ? dir.clone() : this.camera.position.clone().sub(this.controls.target)).normalize();
    const fov = THREE.MathUtils.degToRad(this.camera.fov / 2);
    const fit = Math.min(fov, Math.atan(Math.tan(fov) * this.camera.aspect));
    const dist = (r / Math.sin(fit)) * margin;
    this.anim = {
      start: performance.now(), ms,
      fromPos: this.camera.position.clone(), toPos: center.clone().addScaledVector(d, dist),
      fromTarget: this.controls.target.clone(), toTarget: center,
    };
  }

  groupBox(id) {
    const box = new THREE.Box3();
    for (const m of this.meshes) if (m.userData.groupId === id) box.expandByObject(m);
    return box;
  }

  /** Parts hidden from view, by group id. */
  setHidden(ids) {
    this.hiddenIds = new Set(ids);
    for (const m of this.meshes) m.visible = !this.hiddenIds.has(m.userData.groupId) && !this.concealed.has(m.userData.groupId);
  }

  /** Parts the owner keeps from buyers: never drawn in the store, when presenting or in a brochure. */
  setConcealed(ids) {
    this.concealed = new Set(ids);
    this.setHidden([...this.hiddenIds]);
  }

  visibleBox() {
    const box = new THREE.Box3();
    for (const m of this.meshes) if (m.visible) box.expandByObject(m);
    return box;
  }

  setHover(id) {
    if (id === this.hoverId) return;
    this.hoverId = id;
    this.refreshMaterials();
  }

  resize() {
    const w = this.container.clientWidth || 1, h = this.container.clientHeight || 1;
    this.renderer.setSize(w, h, false);
    this.renderer.domElement.style.width = w + 'px';
    this.renderer.domElement.style.height = h + 'px';
    this.camera.aspect = w / h;
    this.camera.updateProjectionMatrix();
  }

  pick(e) {
    const r = this.renderer.domElement.getBoundingClientRect();
    this.pointer.set(((e.clientX - r.left) / r.width) * 2 - 1, -((e.clientY - r.top) / r.height) * 2 + 1);
    this.raycaster.setFromCamera(this.pointer, this.camera);
    let targets = this.meshes.filter((m) => m.visible);
    if (this.isolate && this.selectedId) targets = targets.filter((m) => m.userData.groupId === this.selectedId);
    const hits = this.raycaster.intersectObjects(targets, false);
    return hits.length ? hits[0].object : null;
  }

  /** Replace the model. `meshes` are already flattened under `this.root`. */
  setModel(meshes, groups) {
    this.meshes = meshes;
    this.groups = groups;
    this.selectedId = null;
    this.hoverId = null;
    this.hiddenIds = new Set();
    this.concealed = new Set();
    this.root.updateMatrixWorld(true);

    const box = new THREE.Box3();
    for (const m of meshes) box.expandByObject(m);
    this.box = box;
    const center = box.getCenter(new THREE.Vector3());
    const size = box.getSize(new THREE.Vector3());
    this.radius = size.length() / 2 || 1;

    for (const m of meshes) {
      // Own material per mesh so we can tint parts individually.
      const src = Array.isArray(m.material) ? m.material[0] : m.material;
      const base = src && src.isMaterial ? src.clone() : new THREE.MeshStandardMaterial({ color: 0xa0a8b4 });
      if (!base.isMeshStandardMaterial && !base.isMeshPhysicalMaterial) {
        const std = new THREE.MeshStandardMaterial({ color: base.color || 0xa0a8b4, metalness: 0.3, roughness: 0.5, map: base.map || null });
        std.name = base.name;
        m.material = std;
      } else m.material = base;
      m.material.side = THREE.DoubleSide;
      m.material.polygonOffset = true;
      m.material.polygonOffsetFactor = 1;
      m.material.polygonOffsetUnits = 1;
      m.userData.baseColor = m.material.color.clone();
      m.userData.baseOpacity = m.material.opacity;
      m.userData.baseTransparent = m.material.transparent;
      m.userData.basePos = m.position.clone();

      // Edge overlay for a clean CAD look
      const edges = new THREE.LineSegments(
        new THREE.EdgesGeometry(m.geometry, 28),
        new THREE.LineBasicMaterial({ color: 0x1e293b, transparent: true, opacity: 0.35 }),
      );
      edges.raycast = () => {};
      edges.name = '__edges';
      edges.visible = this.showEdges;
      m.add(edges);
      m.userData.edges = edges;

      // Explode direction: from the assembly centre to the part centre, in parent space.
      const pc = new THREE.Box3().setFromObject(m).getCenter(new THREE.Vector3());
      let dir = pc.clone().sub(center);
      if (dir.length() < this.radius * 0.02) dir.set(0, 0, 0);
      const worldTarget = m.getWorldPosition(new THREE.Vector3()).add(dir.multiplyScalar(1.1));
      const local = m.parent.worldToLocal(worldTarget.clone());
      m.userData.explodeOffset = local.sub(m.position);
    }

    if (this.grid) this.scene.remove(this.grid);
    const gsize = Math.max(size.x, size.z) * 3;
    this.grid = new THREE.GridHelper(gsize, 30, 0xb8c2ce, 0xd5dce4);
    this.grid.position.set(center.x, box.min.y - size.y * 0.002, center.z);
    this.grid.material.transparent = true;
    this.grid.material.opacity = 0.7;
    this.grid.visible = this.showGrid;
    this.scene.add(this.grid);

    this.camera.near = this.radius / 200;
    this.camera.far = this.radius * 200;
    this.camera.updateProjectionMatrix();
    this.setExplode(this.explode);
    this.setView('iso');
    this.refreshMaterials();
  }

  clear() {
    for (const m of this.meshes) {
      m.geometry.dispose();
      m.userData.edges?.geometry.dispose();
    }
    this.root.clear();
    this.meshes = [];
    this.groups = [];
  }

  setExplode(f) {
    this.explode = f;
    for (const m of this.meshes) {
      m.position.copy(m.userData.basePos).addScaledVector(m.userData.explodeOffset, f);
    }
  }

  setView(name, target) {
    this.anim = null;
    const box = target || this.currentBox();
    const center = box.getCenter(new THREE.Vector3());
    const r = box.getSize(new THREE.Vector3()).length() / 2 || this.radius;
    const dirs = {
      iso: new THREE.Vector3(1, 0.8, 1.25),
      front: new THREE.Vector3(0, 0, 1),
      top: new THREE.Vector3(0, 1, 0.0001),
      right: new THREE.Vector3(1, 0, 0),
    };
    const d = (dirs[name] || dirs.iso).clone().normalize();
    const fov = THREE.MathUtils.degToRad(this.camera.fov / 2);
    const fit = Math.min(fov, Math.atan(Math.tan(fov) * this.camera.aspect)); // narrow screens need more room
    const dist = (r / Math.sin(fit)) * 1.02;
    this.camera.position.copy(center).addScaledVector(d, dist);
    this.camera.up.set(0, 1, 0);
    this.controls.target.copy(center);
    this.camera.lookAt(center);
    this.controls.update();
  }

  currentBox() {
    const box = new THREE.Box3();
    for (const m of this.meshes) if (!this.concealed.has(m.userData.groupId)) box.expandByObject(m);
    return box;
  }

  focusGroup(id) {
    this.flyTo(this.groupBox(id), { margin: 1.6 });
  }

  setGrid(on) {
    this.showGrid = on;
    if (this.grid) this.grid.visible = on;
  }

  setEdges(on) {
    this.showEdges = on;
    for (const m of this.meshes) if (m.userData.edges) m.userData.edges.visible = on;
  }

  select(id) {
    this.selectedId = id;
    this.refreshMaterials();
  }

  refreshMaterials() {
    for (const m of this.meshes) {
      const id = m.userData.groupId;
      const mat = m.material;
      const selected = id && id === this.selectedId;
      const hover = id && id === this.hoverId && !selected;
      mat.color.copy(m.userData.baseColor);
      if (selected) mat.color.lerp(SELECT, 0.7);
      else if (hover) mat.color.lerp(HOVER, 0.45);
      if (selected || hover) mat.emissive?.copy(SELECT); else mat.emissive?.set(0);
      if (mat.emissive) mat.emissiveIntensity = selected ? 0.4 : hover ? 0.12 : 1;
      const faded = (this.isolate || this.ghost) && this.selectedId && !selected;
      if (faded && this.ghost && !this.isolate) mat.color.lerp(GHOST, 0.6);
      const transparent = faded || m.userData.baseTransparent;
      if (mat.transparent !== transparent) mat.needsUpdate = true;
      mat.transparent = transparent;
      mat.opacity = faded ? (this.isolate ? 0.08 : 0.22) : m.userData.baseOpacity;
      mat.depthWrite = !faded;
      const e = m.userData.edges;
      if (e) {
        e.material.color.set(0x1b2430);
        e.material.opacity = faded ? 0.06 : selected ? 0.9 : hover ? 0.7 : 0.35;
      }
    }
  }

  /**
   * Render the model to an image (for brochures) without disturbing the live view.
   * Returns { url, labels } where labels are part centres in 0..1 image coordinates.
   */
  renderImage({ width = 1600, height = 1100, explode = null, dir = new THREE.Vector3(1, 0.8, 1.25), margin = 1.06 } = {}) {
    const r = this.renderer;
    const prev = {
      size: r.getSize(new THREE.Vector2()), pr: r.getPixelRatio(), aspect: this.camera.aspect,
      pos: this.camera.position.clone(), target: this.controls.target.clone(), explode: this.explode,
      sel: this.selectedId, hover: this.hoverId, hidden: [...this.hiddenIds], grid: this.grid ? this.grid.visible : false,
      clear: r.getClearColor(new THREE.Color()), alpha: r.getClearAlpha(),
    };
    this.anim = null;
    try {
      if (explode != null) this.setExplode(explode);
      this.selectedId = null;
      this.hoverId = null;
      this.setHidden([]);
      this.refreshMaterials();
      if (this.grid) this.grid.visible = false;
      r.setPixelRatio(1);
      r.setSize(width, height, false);
      this.camera.aspect = width / height;
      this.camera.updateProjectionMatrix();
      const box = this.visibleBox();
      const center = box.getCenter(new THREE.Vector3());
      const rad = box.getSize(new THREE.Vector3()).length() / 2 || 1;
      const fov = THREE.MathUtils.degToRad(this.camera.fov / 2);
      const fit = Math.min(fov, Math.atan(Math.tan(fov) * this.camera.aspect));
      this.camera.position.copy(center).addScaledVector(dir.clone().normalize(), (rad / Math.sin(fit)) * margin);
      this.camera.lookAt(center);
      this.camera.updateMatrixWorld(true);
      r.setClearColor(0xffffff, 1);
      r.render(this.scene, this.camera);
      const url = r.domElement.toDataURL('image/jpeg', 0.92);
      const labels = new Map();
      for (const m of this.meshes) {
        const id = m.userData.groupId;
        if (labels.has(id)) continue;
        const c = new THREE.Box3().setFromObject(m).getCenter(new THREE.Vector3()).project(this.camera);
        labels.set(id, { x: (c.x + 1) / 2, y: (1 - c.y) / 2 });
      }
      return { url, labels };
    } finally {
      r.setClearColor(prev.clear, prev.alpha);
      r.setPixelRatio(prev.pr);
      r.setSize(prev.size.x, prev.size.y, false);
      this.camera.aspect = prev.aspect;
      this.camera.updateProjectionMatrix();
      this.camera.position.copy(prev.pos);
      this.controls.target.copy(prev.target);
      this.camera.lookAt(prev.target);
      this.setExplode(prev.explode);
      this.selectedId = prev.sel;
      this.hoverId = prev.hover;
      this.setHidden(prev.hidden);
      if (this.grid) this.grid.visible = prev.grid;
      this.refreshMaterials();
    }
  }

  snapshot() {
    return this.renderer.domElement.toDataURL('image/png');
  }
}
