import * as THREE from 'three';
import { OrbitControls } from 'three/examples/jsm/controls/OrbitControls.js';
import { TransformControls } from 'three/examples/jsm/controls/TransformControls.js';
import { cubeFaces, quadOrder, cubeBounds } from './geometry.js';
import { makeCube, isAxisAligned } from './model.js';

const DEG = Math.PI / 180;

// dir: direction from the look target to the camera; up: screen up.
export const VIEWS = {
  front: { label: 'Front', dir: [0, 0, -1], up: [0, 1, 0] },
  back: { label: 'Back', dir: [0, 0, 1], up: [0, 1, 0] },
  right: { label: 'Right', dir: [1, 0, 0], up: [0, 1, 0] },
  left: { label: 'Left', dir: [-1, 0, 0], up: [0, 1, 0] },
  top: { label: 'Top', dir: [0, 1, 0], up: [0, 0, -1] },
  bottom: { label: 'Bottom', dir: [0, -1, 0], up: [0, 0, 1] },
};

export function viewBasis(name) {
  const v = VIEWS[name];
  const D = new THREE.Vector3(...v.dir);
  const U = new THREE.Vector3(...v.up);
  const R = new THREE.Vector3().crossVectors(D.clone().negate(), U).normalize();
  const axis = v.dir.findIndex((x) => x !== 0);
  return { R, U, D, axis };
}

function makeGridLines(n, step, color, opacity) {
  const pos = [];
  for (let i = -n; i <= n; i += step) {
    pos.push(i, -n, 0, i, n, 0, -n, i, 0, n, i, 0);
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  return new THREE.LineSegments(g, new THREE.LineBasicMaterial({ color, transparent: true, opacity, depthWrite: false }));
}

function makeGrid(n = 64) {
  const grp = new THREE.Group();
  grp.add(makeGridLines(n, 1, 0x50545f, 0.35));
  grp.add(makeGridLines(n, 16, 0x8a90a0, 0.7));
  return grp;
}

function setGridDepthTest(grid, on, order) {
  grid.traverse((o) => {
    if (o.material) {
      o.material.depthTest = on;
      o.renderOrder = order;
    }
  });
}

function basisQuaternion(R, U, D) {
  const m = new THREE.Matrix4().makeBasis(R, U, D);
  return new THREE.Quaternion().setFromRotationMatrix(m);
}

export class Viewport {
  constructor(container, app) {
    this.app = app;
    this.container = container;
    this.renderer = new THREE.WebGLRenderer({ antialias: true, preserveDrawingBuffer: true });
    this.renderer.setPixelRatio(window.devicePixelRatio || 1);
    this.renderer.setClearColor(0x26282e);
    container.appendChild(this.renderer.domElement);
    this.canvas = this.renderer.domElement;
    this.canvas.tabIndex = 0;

    this.scene = new THREE.Scene();
    this.scene.add(new THREE.HemisphereLight(0xffffff, 0x8890a0, 1.6));
    const sun = new THREE.DirectionalLight(0xffffff, 1.4);
    sun.position.set(-30, 60, -45);
    this.scene.add(sun);
    const fill = new THREE.DirectionalLight(0xffffff, 0.5);
    fill.position.set(40, -10, 50);
    this.scene.add(fill);

    this.modelRoot = new THREE.Group();
    this.scene.add(this.modelRoot);
    this.refRoot = new THREE.Group();
    this.scene.add(this.refRoot);
    this.helperRoot = new THREE.Group();
    this.scene.add(this.helperRoot);

    this.persp = new THREE.PerspectiveCamera(45, 1, 0.5, 10000);
    this.persp.position.set(-38, 34, -52);
    this.ortho = new THREE.OrthographicCamera(-1, 1, 1, -1, 0.1, 20000);
    this.orthoHeight = 64;
    this.camera = this.persp;
    this.target = new THREE.Vector3(0, 8, 0);

    this.orbit = new OrbitControls(this.persp, this.canvas);
    this.orbit.target.copy(this.target);
    this.orbit.enableDamping = false;
    this.orbit.mouseButtons = { LEFT: THREE.MOUSE.ROTATE, MIDDLE: THREE.MOUSE.PAN, RIGHT: THREE.MOUSE.PAN };
    this.orbit.update();

    this.tc = new TransformControls(this.persp, this.canvas);
    this.tc.setSize(0.9);
    this.scene.add(this.tc.getHelper());
    this.tc.addEventListener('dragging-changed', (e) => {
      this.orbit.enabled = !e.value && !this.view;
      if (e.value) this.onTransformStart();
      else this.onTransformEnd();
    });
    this.tc.addEventListener('objectChange', () => this.onTransformChange());

    // grids
    this.floorGrid = makeGrid(64);
    this.floorGrid.quaternion.copy(basisQuaternion(new THREE.Vector3(1, 0, 0), new THREE.Vector3(0, 0, 1), new THREE.Vector3(0, -1, 0)));
    this.scene.add(this.floorGrid);
    this.viewGrid = makeGrid(64);
    setGridDepthTest(this.viewGrid, false, -5);
    this.viewGrid.visible = false;
    this.scene.add(this.viewGrid);
    this.scene.add(this.makeAxes());
    this.refBlock = this.makeRefBlock();
    this.scene.add(this.refBlock);

    // tool helpers
    const lineMat = new THREE.LineBasicMaterial({ color: 0xffd24a, depthTest: false, transparent: true });
    this.preview = new THREE.Line(new THREE.BufferGeometry(), lineMat);
    this.preview.renderOrder = 999;
    this.preview.frustumCulled = false;
    this.helperRoot.add(this.preview);
    this.marker = new THREE.Points(
      new THREE.BufferGeometry().setAttribute('position', new THREE.Float32BufferAttribute([0, 0, 0], 3)),
      new THREE.PointsMaterial({ color: 0xffd24a, size: 9, sizeAttenuation: false, depthTest: false, transparent: true })
    );
    this.marker.renderOrder = 1000;
    this.marker.visible = false;
    this.helperRoot.add(this.marker);
    this.pointMarkers = new THREE.Points(
      new THREE.BufferGeometry(),
      new THREE.PointsMaterial({ color: 0xff6a3d, size: 11, sizeAttenuation: false, depthTest: false, transparent: true })
    );
    this.pointMarkers.renderOrder = 1000;
    this.pointMarkers.frustumCulled = false;
    this.helperRoot.add(this.pointMarkers);
    this.pivotHelper = new THREE.AxesHelper(4);
    this.pivotHelper.material.depthTest = false;
    this.pivotHelper.renderOrder = 998;
    this.pivotHelper.visible = false;
    this.scene.add(this.pivotHelper);

    this.objs = new Map();
    this.refMeshes = new Map();
    this.refTextures = new Map();
    this.view = null;
    this.tool = 'select';
    this.toolState = null;
    this.raycaster = new THREE.Raycaster();

    this.texture = new THREE.CanvasTexture(app.tex.canvas);
    this.configureTexture();

    this.bindEvents();
    new ResizeObserver(() => this.resize()).observe(container);
    this.resize();
    const loop = () => {
      this.renderer.render(this.scene, this.camera);
      requestAnimationFrame(loop);
    };
    loop();
  }

  /** A 16x16x16 Minecraft block with a pixel grid, purely for size reference. Never picked or exported. */
  makeRefBlock() {
    const c = document.createElement('canvas');
    c.width = c.height = 128;
    const ctx = c.getContext('2d');
    ctx.fillStyle = '#7fa35a';
    ctx.fillRect(0, 0, 128, 128);
    ctx.fillStyle = 'rgba(0,0,0,0.28)';
    for (let i = 0; i <= 16; i++) {
      ctx.fillRect(i * 8 - (i === 16 ? 1 : 0), 0, 1, 128);
      ctx.fillRect(0, i * 8 - (i === 16 ? 1 : 0), 128, 1);
    }
    const tex = new THREE.CanvasTexture(c);
    tex.colorSpace = THREE.SRGBColorSpace;
    tex.anisotropy = 4;
    const mat = new THREE.MeshLambertMaterial({ map: tex, transparent: true, opacity: 0.45, depthWrite: false, side: THREE.DoubleSide });
    const g = new THREE.Group();
    const box = new THREE.Mesh(new THREE.BoxGeometry(16, 16, 16), mat);
    box.renderOrder = 5;
    const edges = new THREE.LineSegments(new THREE.EdgesGeometry(box.geometry), new THREE.LineBasicMaterial({ color: 0x2c3a1e, transparent: true, opacity: 0.9 }));
    g.add(box, edges);
    g.position.set(0, -8, 0);
    g.visible = false;
    return g;
  }

  updateRefBlock() {
    const s = this.app.settings;
    this.refBlock.visible = !!s.refBlock;
    // 'under' (default): the ground block the model stands on, y -16..0
    const pos = { under: [0, -8, 0], centre: [0, 8, 0], beside: [24, 8, 0] }[s.refBlockPos] || [0, -8, 0];
    this.refBlock.position.set(...pos);
  }

  makeAxes() {
    const g = new THREE.Group();
    const L = 64;
    const mk = (a, b, color) => {
      const geo = new THREE.BufferGeometry().setFromPoints([new THREE.Vector3(...a), new THREE.Vector3(...b)]);
      const line = new THREE.Line(geo, new THREE.LineBasicMaterial({ color, transparent: true, opacity: 0.8 }));
      g.add(line);
    };
    mk([-L, 0, 0], [L, 0, 0], 0xd9534f);
    mk([0, 0, 0], [0, L, 0], 0x5cb85c);
    mk([0, 0, -L], [0, 0, L], 0x4a90d9);
    return g;
  }

  configureTexture() {
    const t = this.texture;
    t.magFilter = THREE.NearestFilter;
    t.minFilter = THREE.NearestFilter;
    t.generateMipmaps = false;
    t.flipY = false;
    t.colorSpace = THREE.SRGBColorSpace;
  }

  refreshTexture() {
    if (this.texture.image !== this.app.tex.canvas) {
      this.texture.dispose();
      this.texture = new THREE.CanvasTexture(this.app.tex.canvas);
      this.configureTexture();
      this.sync();
    } else {
      this.texture.needsUpdate = true;
    }
  }

  // ------------------------------------------------------------------ sizing / camera

  resize() {
    const w = Math.max(1, this.container.clientWidth);
    const h = Math.max(1, this.container.clientHeight);
    this.renderer.setSize(w, h);
    this.persp.aspect = w / h;
    this.persp.updateProjectionMatrix();
    this.updateOrtho();
  }

  updateOrtho() {
    const w = Math.max(1, this.container.clientWidth);
    const h = Math.max(1, this.container.clientHeight);
    const hh = this.orthoHeight / 2;
    const hw = hh * (w / h);
    Object.assign(this.ortho, { left: -hw, right: hw, top: hh, bottom: -hh });
    this.ortho.updateProjectionMatrix();
  }

  closestView() {
    const d = new THREE.Vector3().subVectors(this.persp.position, this.orbit.target).normalize();
    let best = 'front';
    let bestDot = -Infinity;
    for (const [name, v] of Object.entries(VIEWS)) {
      const dot = d.dot(new THREE.Vector3(...v.dir));
      if (dot > bestDot) { bestDot = dot; best = name; }
    }
    return best;
  }

  setView(name) {
    this.cancelTool();
    if (!name) {
      if (this.view) {
        const { D } = viewBasis(this.view);
        const dist = this.orthoHeight / 2 / Math.tan((this.persp.fov * DEG) / 2);
        const dir = D.clone().add(new THREE.Vector3(0.001, 0.001, 0.001)).normalize();
        this.orbit.target.copy(this.target);
        this.persp.position.copy(this.target).addScaledVector(dir, dist);
        this.persp.up.set(0, 1, 0);
      }
      this.view = null;
      this.camera = this.persp;
      this.orbit.enabled = true;
      this.orbit.update();
    } else {
      if (!this.view) {
        this.target.copy(this.orbit.target);
        const dist = this.persp.position.distanceTo(this.orbit.target);
        this.orthoHeight = Math.max(4, 2 * dist * Math.tan((this.persp.fov * DEG) / 2));
      }
      this.view = name;
      const { D, U } = viewBasis(name);
      this.camera = this.ortho;
      this.ortho.up.copy(U);
      this.ortho.position.copy(this.target).addScaledVector(D, 5000);
      this.ortho.lookAt(this.target);
      this.updateOrtho();
      this.orbit.enabled = false;
    }
    this.tc.camera = this.camera;
    this.updateGrid();
    this.syncRefs();
    this.app.onViewChanged(this.view);
  }

  updateGrid() {
    if (this.view) {
      const { R, U, D } = viewBasis(this.view);
      this.viewGrid.quaternion.copy(basisQuaternion(R, U, D));
      this.viewGrid.visible = true;
      this.floorGrid.visible = false;
    } else {
      this.viewGrid.visible = false;
      this.floorGrid.visible = true;
    }
  }

  frameSelection() {
    const box = new THREE.Box3();
    const ids = this.app.selection.length ? this.app.selection : [...this.objs.keys()];
    for (const id of ids) {
      const e = this.objs.get(id);
      if (e) box.expandByObject(e.obj);
    }
    if (box.isEmpty()) box.set(new THREE.Vector3(-8, 0, -8), new THREE.Vector3(8, 16, 8));
    const c = box.getCenter(new THREE.Vector3());
    const r = Math.max(4, box.getSize(new THREE.Vector3()).length() / 2);
    if (this.view) {
      const { D } = viewBasis(this.view);
      this.target.copy(c);
      this.ortho.position.copy(c).addScaledVector(D, 5000);
      this.orthoHeight = r * 2.6;
      this.updateOrtho();
    } else {
      const dir = new THREE.Vector3().subVectors(this.persp.position, this.orbit.target).normalize();
      this.orbit.target.copy(c);
      this.persp.position.copy(c).addScaledVector(dir, r / Math.tan((this.persp.fov * DEG) / 2) * 1.2);
      this.orbit.update();
    }
  }

  // ------------------------------------------------------------------ scene sync

  sync() {
    const { doc } = this.app;
    const seen = new Set();
    const settings = this.app.settings;
    for (const node of doc.ordered()) {
      seen.add(node.id);
      let e = this.objs.get(node.id);
      if (!e) {
        const obj = new THREE.Object3D();
        obj.rotation.order = 'ZYX';
        obj.userData.id = node.id;
        e = { obj };
        if (node.type === 'cube') {
          const mat = new THREE.MeshLambertMaterial({ color: node.color, side: THREE.DoubleSide });
          e.mesh = new THREE.Mesh(new THREE.BufferGeometry(), mat);
          e.mesh.userData.id = node.id;
          e.edges = new THREE.LineSegments(new THREE.BufferGeometry(), new THREE.LineBasicMaterial({ color: 0x15161a, transparent: true }));
          obj.add(e.mesh, e.edges);
        }
        this.objs.set(node.id, e);
      }
      const parentObj = node.parent ? this.objs.get(node.parent).obj : this.modelRoot;
      if (e.obj.parent !== parentObj) parentObj.add(e.obj);
      const dragging = this.tc.dragging && this.tc.object === e.obj;
      if (!dragging) {
        e.obj.position.set(...node.pivot);
        e.obj.rotation.set(node.rotation[0] * DEG, node.rotation[1] * DEG, node.rotation[2] * DEG, 'ZYX');
        e.obj.scale.set(1, 1, 1);
      }
      e.obj.visible = node.visible;
      if (node.type === 'cube') {
        const key = JSON.stringify([node.from, node.size, node.uv, !!node.mirror, node.inflate || 0, this.app.tex.width, this.app.tex.height]);
        if (e.key !== key) {
          e.key = key;
          this.buildCubeGeometry(e, node);
        }
        const m = e.mesh.material;
        const textured = settings.texturePreview;
        m.map = textured ? this.texture : null;
        m.color.set(textured ? '#ffffff' : node.color);
        m.opacity = settings.opacity;
        m.transparent = settings.opacity < 1;
        m.depthWrite = settings.opacity >= 1;
        m.needsUpdate = m.userData.lastMap !== m.map || m.userData.lastT !== m.transparent;
        m.userData.lastMap = m.map;
        m.userData.lastT = m.transparent;
        const sel = this.app.selection.includes(node.id);
        e.edges.material.color.set(sel ? 0xffa53d : 0x15161a);
        e.edges.material.opacity = sel ? 1 : Math.max(0.25, settings.opacity);
        e.edges.renderOrder = sel ? 10 : 0;
        e.edges.material.depthTest = !sel;
      }
    }
    for (const [id, e] of this.objs) {
      if (!seen.has(id)) {
        e.obj.removeFromParent();
        if (e.mesh) { e.mesh.geometry.dispose(); e.mesh.material.dispose(); e.edges.geometry.dispose(); }
        this.objs.delete(id);
      }
    }
    this.syncSelection();
  }

  buildCubeGeometry(e, cube) {
    const W = this.app.tex.width;
    const H = this.app.tex.height;
    const pos = [], nor = [], uv = [], idx = [];
    for (const f of cubeFaces(cube)) {
      const base = pos.length / 3;
      for (let i = 0; i < 4; i++) {
        pos.push(...f.corners[i]);
        nor.push(...f.normal);
        uv.push(f.uv[i][0] / W, f.uv[i][1] / H);
      }
      const [a, b, c, d] = quadOrder(f);
      idx.push(base + a, base + b, base + c, base + a, base + c, base + d);
    }
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
    g.setAttribute('normal', new THREE.Float32BufferAttribute(nor, 3));
    g.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2));
    g.setIndex(idx);
    e.mesh.geometry.dispose();
    e.mesh.geometry = g;
    const [[lx, ly, lz], [hx, hy, hz]] = cubeBounds(cube);
    const c = [[lx, ly, lz], [hx, ly, lz], [hx, hy, lz], [lx, hy, lz], [lx, ly, hz], [hx, ly, hz], [hx, hy, hz], [lx, hy, hz]];
    const edges = [0, 1, 1, 2, 2, 3, 3, 0, 4, 5, 5, 6, 6, 7, 7, 4, 0, 4, 1, 5, 2, 6, 3, 7];
    const ep = [];
    for (const i of edges) ep.push(...c[i]);
    e.edges.geometry.dispose();
    e.edges.geometry = new THREE.BufferGeometry().setAttribute('position', new THREE.Float32BufferAttribute(ep, 3));
  }

  syncSelection() {
    const id = this.app.selection[this.app.selection.length - 1];
    const e = id && this.objs.get(id);
    const node = id && this.app.doc.get(id);
    const mode = { move: 'translate', rotate: 'rotate', scale: 'scale' }[this.tool];
    const s = this.app.settings;
    this.tc.setTranslationSnap(null); // snapping is done in onTransformChange (geometry-aware)
    this.tc.setRotationSnap(s.snap && s.rotSnap > 0 ? s.rotSnap * DEG : null);
    this.tc.setSpace(mode === 'scale' ? 'local' : s.localSpace ? 'local' : 'world');
    if (e && mode && !(mode === 'scale' && node.type !== 'cube')) {
      if (this.tc.object !== e.obj) this.tc.attach(e.obj);
      this.tc.setMode(mode);
    } else if (this.tc.object) {
      this.tc.detach();
    }
    if (e) {
      e.obj.updateWorldMatrix(true, false);
      e.obj.matrixWorld.decompose(this.pivotHelper.position, this.pivotHelper.quaternion, new THREE.Vector3());
      this.pivotHelper.visible = true;
    } else {
      this.pivotHelper.visible = false;
    }
  }

  // ------------------------------------------------------------------ transform gizmo

  onTransformStart() {
    const obj = this.tc.object;
    if (!obj) return;
    const node = this.app.doc.get(obj.userData.id);
    obj.updateWorldMatrix(true, false);
    const pivotW = new THREE.Vector3().setFromMatrixPosition(obj.matrixWorld);
    const q = obj.getWorldQuaternion(new THREE.Quaternion());
    // Anchor: the point that must land on pixel corners. For a cube that is axis-aligned in
    // the world this is its box corner; otherwise (rotated blocks, groups) it is the pivot.
    let anchorW = pivotW.clone();
    if (node?.type === 'cube' && isAxisAligned(obj.matrixWorld.elements)) {
      anchorW = new THREE.Vector3(...node.from).applyMatrix4(obj.matrixWorld);
    }
    this.dragStart = {
      id: obj.userData.id,
      pivotW,
      anchorOffset: anchorW.clone().sub(pivotW),
      anchorW,
      q,
      qInv: q.clone().invert(),
      parentInv: obj.parent.matrixWorld.clone().invert(),
      size: node ? [...(node.size || [])] : [],
      from: node ? [...(node.from || [])] : [],
    };
  }

  readObjIntoNode(obj, node) {
    const r = (x) => Math.round(x * 10000) / 10000;
    node.pivot = obj.position.toArray().map(r);
    node.rotation = [obj.rotation.x, obj.rotation.y, obj.rotation.z].map((a) => r(a / DEG));
  }

  /** Pixel snapping for the move gizmo: whole-pixel steps, with the geometry landing on the grid. */
  snapTranslate(obj) {
    const st = this.dragStart;
    const axis = this.tc.axis || '';
    obj.updateWorldMatrix(true, false);
    const d = new THREE.Vector3().setFromMatrixPosition(obj.matrixWorld).sub(st.pivotW);
    let pivotW;
    if (this.tc.space === 'local') {
      // whole-pixel steps along the object's own axes
      const dl = d.applyQuaternion(st.qInv);
      ['x', 'y', 'z'].forEach((c, i) => { if (axis.includes('XYZ'[i])) dl[c] = Math.round(dl[c]); });
      pivotW = st.pivotW.clone().add(dl.applyQuaternion(st.q));
    } else {
      // world grid: the anchor lands exactly on pixel corners on the dragged axes
      // (all three axes: geometry that started off the grid is pulled onto it as soon as it moves)
      // A corner that sits exactly on a half pixel (centred odd depth) keeps that alignment.
      const target = st.anchorW.clone().add(d);
      if (axis) ['x', 'y', 'z'].forEach((c) => {
        const a0 = st.anchorW[c];
        const half = Math.abs(a0 - Math.floor(a0) - 0.5) < 1e-6;
        target[c] = half ? Math.round(target[c] - 0.5) + 0.5 : Math.round(target[c]);
      });
      pivotW = target.sub(st.anchorOffset);
    }
    obj.position.copy(pivotW.applyMatrix4(st.parentInv));
    obj.updateMatrixWorld();
  }

  /** Scale gizmo: resize the cube live, always in whole pixels, instead of stretching it. */
  applyScale(obj, node) {
    const st = this.dragStart;
    const s = obj.scale.toArray().map(Math.abs);
    // always whole pixels, regardless of the Pixel snap toggle
    node.size = st.size.map((v, i) => Math.max(0, Math.round(v * s[i])));
    node.from = st.from.map((v, i) => {
      if (!st.size[i]) return v;
      const f = v * (node.size[i] / st.size[i]); // keep the box's position relative to the pivot
      const frac = v - Math.floor(v); // keep whole- or half-pixel alignment (centred odd depths)
      return Math.round(f - frac) + frac;
    });
    obj.scale.set(1, 1, 1);
    this.sync();
  }

  onTransformChange() {
    const obj = this.tc.object;
    if (!obj || !this.dragStart) return;
    const node = this.app.doc.get(obj.userData.id);
    if (!node) return;
    if (this.tc.mode === 'scale') {
      if (node.type === 'cube') this.applyScale(obj, node);
    } else {
      if (this.tc.mode === 'translate' && this.app.settings.snap) this.snapTranslate(obj);
      this.readObjIntoNode(obj, node);
    }
    this.pivotHelper.position.setFromMatrixPosition(obj.matrixWorld);
    this.app.onLiveEdit();
  }

  onTransformEnd() {
    const obj = this.tc.object;
    if (!obj) return;
    const node = this.app.doc.get(obj.userData.id);
    if (node && this.tc.mode === 'scale') obj.scale.set(1, 1, 1);
    else if (node) this.readObjIntoNode(obj, node);
    this.dragStart = null;
    this.app.commit();
  }

  // ------------------------------------------------------------------ references

  syncRefs() {
    const seen = new Set();
    const seenTex = new Set();
    for (const ref of this.app.refs) {
      seenTex.add(ref.id);
      let tex = this.refTextures.get(ref.id);
      if (!tex) {
        tex = new THREE.TextureLoader().load(ref.dataURL, () => this.syncRefs());
        tex.colorSpace = THREE.SRGBColorSpace;
        tex.magFilter = THREE.NearestFilter;
        this.refTextures.set(ref.id, tex);
      }
      const img = tex.image;
      const iw = img?.width || ref.imgW || 1, ih = img?.height || ref.imgH || 1;
      for (const pl of ref.placements) {
        seen.add(pl.id);
        let m = this.refMeshes.get(pl.id);
        if (!m) {
          const mat = new THREE.MeshBasicMaterial({ map: tex, transparent: true, side: THREE.DoubleSide, depthWrite: false });
          m = new THREE.Mesh(new THREE.PlaneGeometry(1, 1), mat);
          this.refMeshes.set(pl.id, m);
          this.refRoot.add(m);
        }
        const [cx, cy, cw, ch] = pl.crop || [0, 0, iw, ih];
        // crop via the plane's UVs (texture is shared between placements)
        let u0 = cx / iw, u1 = (cx + cw) / iw;
        if (pl.flip) [u0, u1] = [u1, u0];
        const vt = 1 - cy / ih, vb = 1 - (cy + ch) / ih;
        const uv = m.geometry.attributes.uv;
        uv.setXY(0, u0, vt); uv.setXY(1, u1, vt); uv.setXY(2, u0, vb); uv.setXY(3, u1, vb);
        uv.needsUpdate = true;
        const aspect = cw > 0 ? ch / cw : 1;
        const { R, U, D } = viewBasis(pl.view);
        m.quaternion.copy(basisQuaternion(R, U, D));
        m.scale.set(pl.width, pl.width * aspect, 1);
        m.position.set(0, 0, 0).addScaledVector(R, pl.offsetX).addScaledVector(U, pl.offsetY);
        m.material.opacity = pl.opacity;
        const locked = this.view === pl.view;
        m.visible = pl.visible && (locked || (!this.view && pl.show3D));
        m.material.depthTest = !locked;
        m.renderOrder = locked ? -10 : 0;
        if (!locked) m.position.addScaledVector(D, pl.depth || 0);
      }
    }
    for (const [id, m] of this.refMeshes) {
      if (!seen.has(id)) {
        m.removeFromParent();
        m.geometry.dispose();
        m.material.dispose();
        this.refMeshes.delete(id);
      }
    }
    for (const [id, t] of this.refTextures) {
      if (!seenTex.has(id)) {
        t.dispose();
        this.refTextures.delete(id);
      }
    }
  }

  // ------------------------------------------------------------------ input

  ndc(e) {
    const r = this.canvas.getBoundingClientRect();
    return new THREE.Vector2(((e.clientX - r.left) / r.width) * 2 - 1, -((e.clientY - r.top) / r.height) * 2 + 1);
  }

  /** Point on the locked view's depth-0 plane under the cursor (unsnapped). */
  planePoint(e) {
    const { D, axis } = viewBasis(this.view);
    this.raycaster.setFromCamera(this.ndc(e), this.camera);
    const p = new THREE.Vector3();
    if (!this.raycaster.ray.intersectPlane(new THREE.Plane(D, 0), p)) return null;
    p.setComponent(axis, 0);
    return p;
  }

  snapPoint(p) {
    return new THREE.Vector3(Math.round(p.x), Math.round(p.y), Math.round(p.z));
  }

  pick(e) {
    this.raycaster.setFromCamera(this.ndc(e), this.camera);
    const meshes = [];
    for (const [id, ent] of this.objs) if (ent.mesh && this.app.doc.isVisible(id)) meshes.push(ent.mesh);
    const hit = this.raycaster.intersectObjects(meshes, false)[0];
    return hit ? hit.object.userData.id : null;
  }

  bindEvents() {
    const c = this.canvas;
    c.addEventListener('contextmenu', (e) => e.preventDefault());
    c.addEventListener('pointerdown', (e) => this.onDown(e));
    c.addEventListener('pointermove', (e) => this.onMove(e));
    c.addEventListener('pointerup', (e) => this.onUp(e));
    c.addEventListener('pointerleave', () => { this.marker.visible = false; });
    c.addEventListener('wheel', (e) => this.onWheel(e), { passive: false });
  }

  onWheel(e) {
    if (!this.view) return; // OrbitControls handles perspective zoom
    e.preventDefault();
    const before = this.planePointAny(e);
    this.orthoHeight = Math.min(4000, Math.max(2, this.orthoHeight * Math.pow(1.0015, e.deltaY)));
    this.updateOrtho();
    this.ortho.updateMatrixWorld();
    const after = this.planePointAny(e);
    if (before && after) {
      const d = before.sub(after);
      this.target.add(d);
      this.ortho.position.add(d);
    }
  }

  planePointAny(e) {
    const { D } = viewBasis(this.view);
    this.raycaster.setFromCamera(this.ndc(e), this.camera);
    const p = new THREE.Vector3();
    return this.raycaster.ray.intersectPlane(new THREE.Plane(D, 0), p) ? p : null;
  }

  onDown(e) {
    this.canvas.focus();
    const gizmo = this.tc.dragging || (this.tc.object && this.tc.axis);
    this.down = { x: e.clientX, y: e.clientY, button: e.button, gizmo, moved: false };
    if (!this.view) return; // free view: OrbitControls + click selection
    const creating = this.tool === 'box' || this.tool === 'point';
    if (e.button === 1 || e.button === 2 || (e.button === 0 && !creating && !gizmo)) {
      this.pan = { x: e.clientX, y: e.clientY };
      this.canvas.setPointerCapture(e.pointerId);
      return;
    }
    if (e.button === 0 && creating && (e.ctrlKey || e.metaKey)) {
      const id = this.pick(e);
      this.app.select(id ? [id] : [], e.shiftKey);
      this.down = null;
      return;
    }
    if (e.button === 0 && creating) {
      const p = this.planePoint(e);
      if (!p) return;
      const s = this.snapPoint(p);
      if (this.tool === 'box') {
        this.toolState = { kind: 'box', start: s, end: s.clone() };
        this.canvas.setPointerCapture(e.pointerId);
        this.updateBoxPreview();
      } else {
        this.pointClick(p);
      }
    }
  }

  onMove(e) {
    if (this.down && Math.hypot(e.clientX - this.down.x, e.clientY - this.down.y) > 4) this.down.moved = true;
    if (this.pan) {
      const dx = e.clientX - this.pan.x;
      const dy = e.clientY - this.pan.y;
      this.pan = { x: e.clientX, y: e.clientY };
      const unitsPerPx = this.orthoHeight / Math.max(1, this.container.clientHeight);
      const { R, U } = viewBasis(this.view);
      const d = new THREE.Vector3().addScaledVector(R, -dx * unitsPerPx).addScaledVector(U, dy * unitsPerPx);
      this.target.add(d);
      this.ortho.position.add(d);
      return;
    }
    if (!this.view) return;
    const p = this.planePoint(e);
    if (!p) return;
    let s = this.snapPoint(p);
    if (this.tool === 'point' && this.toolState?.points.length === 2) s = this.constrainThird(p);
    else if (this.tool === 'point' && this.toolState?.points.length === 1) s = this.snapSecond(p) || s;
    if (this.tool === 'box' || this.tool === 'point') {
      this.marker.visible = true;
      this.marker.position.copy(s);
      this.app.setStatus(`x ${fmt(s.x)}  y ${fmt(s.y)}  z ${fmt(s.z)}`);
    }
    if (this.toolState?.kind === 'box') {
      this.toolState.end = s;
      this.updateBoxPreview();
    } else if (this.toolState?.kind === 'point') {
      this.toolState.hover = s;
      this.updatePointPreview();
    }
  }

  onUp(e) {
    if (this.pan) {
      this.pan = null;
      try { this.canvas.releasePointerCapture(e.pointerId); } catch { /* ignore */ }
    }
    const d = this.down;
    this.down = null;
    if (this.toolState?.kind === 'box' && e.button === 0) {
      const { start, end } = this.toolState;
      this.toolState = null;
      this.clearPreview();
      if (d && !d.moved) {
        // a plain click with the Box tool selects the block under the cursor
        const id = this.pick(e);
        this.app.select(id ? [id] : [], e.shiftKey);
        return;
      }
      this.createBox(start, end);
      return;
    }
    if (d && !d.moved && d.button === 2 && this.tool === 'point' && this.toolState?.kind === 'point') {
      this.undoPoint();
      return;
    }
    if (d && !d.moved && !d.gizmo && d.button === 0 && !(this.view && (this.tool === 'box' || this.tool === 'point'))) {
      const id = this.pick(e);
      this.app.select(id ? [id] : [], e.shiftKey || e.ctrlKey);
    }
  }

  /** Remove the most recently placed Point->Point point. Returns false if there was none. */
  undoPoint() {
    const st = this.toolState;
    if (st?.kind !== 'point' || !st.points.length) return false;
    st.points.pop();
    if (!st.points.length) {
      this.toolState = null;
      this.clearPreview();
      this.app.setStatus('Point removed. Click to place the first corner.');
    } else {
      this.updatePointPreview();
      this.app.setStatus(`Point removed (${st.points.length} placed).`);
    }
    return true;
  }

  cancelTool() {
    this.toolState = null;
    this.clearPreview();
    this.marker.visible = false;
  }

  clearPreview() {
    this.preview.geometry.dispose();
    this.preview.geometry = new THREE.BufferGeometry();
    this.pointMarkers.geometry.dispose();
    this.pointMarkers.geometry = new THREE.BufferGeometry();
  }

  setPreview(points, closed) {
    const pts = closed ? [...points, points[0]] : points;
    this.preview.geometry.dispose();
    this.preview.geometry = new THREE.BufferGeometry().setFromPoints(pts);
  }

  updateBoxPreview() {
    const { start, end } = this.toolState;
    const { R, U } = viewBasis(this.view);
    const a = start, b = end;
    const delta = b.clone().sub(a);
    const dr = R.clone().multiplyScalar(delta.dot(R));
    const du = U.clone().multiplyScalar(delta.dot(U));
    this.setPreview([a.clone(), a.clone().add(dr), a.clone().add(dr).add(du), a.clone().add(du)], true);
    const w = Math.abs(delta.dot(R)), h = Math.abs(delta.dot(U));
    this.app.setStatus(`Box ${fmt(w)} x ${fmt(h)} px`);
  }

  // ---- box tool

  createBox(a, b) {
    const { axis } = viewBasis(this.view);
    const min = [Math.min(a.x, b.x), Math.min(a.y, b.y), Math.min(a.z, b.z)];
    const max = [Math.max(a.x, b.x), Math.max(a.y, b.y), Math.max(a.z, b.z)];
    for (let i = 0; i < 3; i++) if (i !== axis && max[i] - min[i] < 1e-6) return; // zero area
    const depth = this.app.settings.defaultDepth;
    const pivot = [0, 0, 0];
    const from = [0, 0, 0];
    const size = [0, 0, 0];
    for (let i = 0; i < 3; i++) {
      if (i === axis) {
        pivot[i] = 0;
        from[i] = -depth / 2; // centred on depth 0 (odd depths give .5)
        size[i] = depth;
      } else {
        pivot[i] = Math.floor((min[i] + max[i]) / 2);
        from[i] = min[i] - pivot[i];
        size[i] = max[i] - min[i];
      }
    }
    const cube = makeCube({ name: this.app.doc.uniqueName('box'), pivot, from, size });
    this.app.addCreatedCube(cube, axis);
  }

  // ---- point-to-point tool

  pointClick(raw) {
    if (!this.toolState) this.toolState = { kind: 'point', points: [] };
    const pts = this.toolState.points;
    let s = this.snapPoint(raw);
    if (pts.length === 1) s = this.snapSecond(raw);
    if (pts.length === 1 && (!s || s.distanceTo(pts[0]) < 1e-6)) return;
    if (pts.length === 2) {
      s = this.constrainThird(raw);
      if (s.distanceTo(pts[1]) < 1e-6) return;
      pts.push(s);
      const [p1, p2, p3] = pts;
      this.toolState = null;
      this.clearPreview();
      this.createPointBlock(p1, p2, p3);
      return;
    }
    pts.push(s);
    this.toolState.hover = s;
    this.updatePointPreview();
  }

  /**
   * Second point: the direction comes from the nearest pixel corner, and with pixel snap on
   * the edge length is rounded to whole pixels so the block's size stays pixel perfect.
   */
  snapSecond(raw) {
    const p1 = this.toolState.points[0];
    const corner = this.snapPoint(raw);
    const v = corner.clone().sub(p1);
    const len = v.length();
    if (len < 1e-6) return null;
    if (!this.app.settings.snap) return corner;
    const L = Math.round(len);
    if (L < 1) return null;
    const p = p1.clone().addScaledVector(v.normalize(), L);
    // keep exact grid values where the edge is axis-aligned
    return new THREE.Vector3(...p.toArray().map((x) => (Math.abs(x - Math.round(x)) < 1e-9 ? Math.round(x) : x)));
  }

  /** Third point: perpendicular to p1->p2 through p2, snapped to whole-pixel lengths. */
  constrainThird(raw) {
    const [p1, p2] = this.toolState.points;
    const { D } = viewBasis(this.view);
    const e1 = p2.clone().sub(p1).normalize();
    const n = new THREE.Vector3().crossVectors(D, e1).normalize();
    const t = Math.round(raw.clone().sub(p2).dot(n));
    return p2.clone().addScaledVector(n, t);
  }

  updatePointPreview() {
    const st = this.toolState;
    const pts = [...st.points];
    const hover = st.hover;
    let line;
    if (pts.length === 1) line = [pts[0], hover];
    else if (pts.length === 2) {
      const p4 = pts[0].clone().add(hover.clone().sub(pts[1]));
      line = [pts[0], pts[1], hover, p4, pts[0]];
      const len = pts[1].distanceTo(pts[0]);
      this.app.setStatus(`Block ${fmt(len)} x ${fmt(hover.distanceTo(pts[1]))} px, angle ${fmt(this.angleOf(pts[0], pts[1]))}°`);
    } else line = [pts[0]];
    this.setPreview(line, false);
    this.pointMarkers.geometry.dispose();
    this.pointMarkers.geometry = new THREE.BufferGeometry().setFromPoints(pts);
  }

  angleOf(p1, p2) {
    const { axis } = viewBasis(this.view);
    const a1 = (axis + 1) % 3, a2 = (axis + 2) % 3;
    const e1 = p2.clone().sub(p1);
    return Math.atan2(e1.getComponent(a2), e1.getComponent(a1)) / DEG;
  }

  createPointBlock(p1, p2, p3) {
    const { axis } = viewBasis(this.view);
    const a1 = (axis + 1) % 3, a2 = (axis + 2) % 3;
    const e1 = p2.clone().sub(p1);
    const phi = Math.atan2(e1.getComponent(a2), e1.getComponent(a1));
    const k = new THREE.Vector3().setComponent(axis, 1);
    const local = p3.clone().sub(p1).applyAxisAngle(k, -phi);
    const r4 = (x) => Math.round(x * 10000) / 10000;
    const depth = this.app.settings.defaultDepth;
    const from = [0, 0, 0], size = [0, 0, 0];
    const l1 = local.getComponent(a1), l2 = local.getComponent(a2);
    from[a1] = r4(Math.min(0, l1)); size[a1] = r4(Math.abs(l1));
    from[a2] = r4(Math.min(0, l2)); size[a2] = r4(Math.abs(l2));
    from[axis] = -depth / 2; size[axis] = depth;
    const rotation = [0, 0, 0];
    rotation[axis] = r4(phi / DEG);
    const cube = makeCube({ name: this.app.doc.uniqueName('block'), pivot: p1.toArray(), rotation, from, size });
    this.app.addCreatedCube(cube, axis);
  }

  setTool(tool) {
    this.cancelTool();
    this.tool = tool;
    this.syncSelection();
  }

  screenshot() {
    this.renderer.render(this.scene, this.camera);
    return this.canvas.toDataURL('image/png');
  }
}

export function fmt(x) {
  return (Math.round(x * 100) / 100).toString();
}
