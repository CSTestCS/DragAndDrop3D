// Scene document: groups and cubes, all measured in Minecraft pixels (1 block = 16 px).
//
// Every node has a pivot (position in its parent's frame) and a rotation in degrees,
// applied in Minecraft/Blockbench order (Euler 'ZYX': X first, then Y, then Z).
// Cubes additionally have `from` (box minimum corner relative to their pivot) and `size`.
// A node inside a group keeps its own transform, interpreted relative to the group.
import * as THREE from 'three';

export function uid() {
  if (globalThis.crypto && crypto.randomUUID) return crypto.randomUUID();
  return 'id-' + Math.random().toString(36).slice(2) + Date.now().toString(36);
}

const PALETTE = ['#e07a5f', '#81b29a', '#f2cc8f', '#3d85c6', '#c27ba0', '#76a5af', '#e69138', '#93c47d', '#8e7cc3', '#d5a6bd'];
let paletteIndex = 0;
export function nextColor() {
  return PALETTE[paletteIndex++ % PALETTE.length];
}

export function makeCube(opts = {}) {
  return {
    id: uid(),
    type: 'cube',
    name: 'cube',
    parent: null,
    pivot: [0, 0, 0],
    rotation: [0, 0, 0],
    from: [0, 0, 0],
    size: [4, 4, 4],
    color: nextColor(),
    uv: [0, 0],
    inflate: 0,
    visible: true,
    ...opts,
  };
}

export function makeGroup(opts = {}) {
  return {
    id: uid(),
    type: 'group',
    name: 'group',
    parent: null,
    pivot: [0, 0, 0],
    rotation: [0, 0, 0],
    children: [],
    visible: true,
    open: true,
    ...opts,
  };
}

const DEG = Math.PI / 180;

export function localMatrix(node, target = new THREE.Matrix4()) {
  const e = new THREE.Euler(node.rotation[0] * DEG, node.rotation[1] * DEG, node.rotation[2] * DEG, 'ZYX');
  const q = new THREE.Quaternion().setFromEuler(e);
  return target.compose(new THREE.Vector3(...node.pivot), q, new THREE.Vector3(1, 1, 1));
}

const r4 = (x) => {
  const v = Math.round(x * 10000) / 10000;
  return Object.is(v, -0) ? 0 : v;
};

/** Set a node's pivot/rotation from a (rotation + translation) matrix. */
export function setLocalFromMatrix(node, m) {
  const t = new THREE.Vector3(), q = new THREE.Quaternion(), s = new THREE.Vector3();
  m.decompose(t, q, s);
  const e = new THREE.Euler().setFromQuaternion(q, 'ZYX');
  node.pivot = t.toArray().map(r4);
  node.rotation = [e.x, e.y, e.z].map((a) => r4(a / DEG));
}

/** True when a matrix (elements array) only rotates by multiples of 90° (boxes stay grid-aligned). */
export function isAxisAligned(e) {
  for (const i of [0, 1, 2, 4, 5, 6, 8, 9, 10]) {
    const v = Math.abs(e[i]);
    if (v > 1e-6 && Math.abs(v - 1) > 1e-6) return false;
  }
  return true;
}

function reflection(axis) {
  const s = [1, 1, 1];
  s[axis] = -1;
  return new THREE.Matrix4().makeScale(...s);
}

/** Mirror a node's *contents* in its own frame: M * L * M for children, box flip for cubes. */
function mirrorContents(doc, node, axis) {
  if (node.type === 'cube') {
    node.from[axis] = r4(-(node.from[axis] + node.size[axis]));
    return;
  }
  for (const id of node.children) {
    const c = doc.get(id);
    c.pivot[axis] = r4(-c.pivot[axis]);
    for (let j = 0; j < 3; j++) if (j !== axis) c.rotation[j] = r4(-c.rotation[j]);
    mirrorContents(doc, c, axis);
  }
}

export class SceneDoc {
  constructor() {
    this.nodes = new Map();
    this.roots = [];
    this.listeners = new Set();
  }

  onChange(fn) {
    this.listeners.add(fn);
  }

  emit(reason) {
    for (const fn of this.listeners) fn(reason);
  }

  get(id) {
    return this.nodes.get(id);
  }

  childList(parentId) {
    return parentId ? this.nodes.get(parentId).children : this.roots;
  }

  uniqueName(base) {
    const names = new Set([...this.nodes.values()].map((n) => n.name));
    if (!names.has(base)) return base;
    let i = 2;
    while (names.has(base + i)) i++;
    return base + i;
  }

  add(node, parentId = null, index = -1) {
    node.parent = parentId;
    this.nodes.set(node.id, node);
    const list = this.childList(parentId);
    if (index < 0 || index > list.length) list.push(node.id);
    else list.splice(index, 0, node.id);
    return node;
  }

  remove(id) {
    const node = this.nodes.get(id);
    if (!node) return;
    if (node.type === 'group') for (const c of [...node.children]) this.remove(c);
    const list = this.childList(node.parent);
    const i = list.indexOf(id);
    if (i >= 0) list.splice(i, 1);
    this.nodes.delete(id);
  }

  isAncestor(ancestorId, id) {
    let n = this.nodes.get(id);
    while (n && n.parent) {
      if (n.parent === ancestorId) return true;
      n = this.nodes.get(n.parent);
    }
    return false;
  }

  /**
   * Move a node into another group (or root). By default its transform is recalculated so
   * it stays exactly where it is in the workspace.
   */
  reparent(id, parentId, index = -1, keepWorld = true) {
    if (id === parentId) return false;
    if (parentId && this.isAncestor(id, parentId)) return false;
    const node = this.nodes.get(id);
    const world = keepWorld ? this.worldMatrix(id) : null;
    const oldList = this.childList(node.parent);
    const oi = oldList.indexOf(id);
    if (oi >= 0) oldList.splice(oi, 1);
    node.parent = parentId;
    const list = this.childList(parentId);
    if (index < 0 || index > list.length) list.push(id);
    else list.splice(index, 0, id);
    if (world) setLocalFromMatrix(node, this.parentWorldMatrix(id).invert().multiply(world));
    return true;
  }

  /**
   * Make a node pixel perfect in the workspace: whole-pixel sizes and box offsets, and its
   * geometry moved (by less than a pixel) so it sits on the world pixel grid. Grid-aligned
   * cubes get their box corner on the grid; rotated cubes and groups get their pivot on it.
   * Recurses into groups. Returns the number of nodes that moved or changed.
   */
  snapToPixels(id) {
    const n = this.nodes.get(id);
    let changed = 0;
    const round = (a) => a.map((v) => Math.round(v));
    if (n.type === 'cube') {
      const f = round(n.from), s = round(n.size).map((v) => Math.max(0, v));
      if (f.some((v, i) => v !== n.from[i]) || s.some((v, i) => v !== n.size[i])) changed++;
      n.from = f;
      n.size = s;
    }
    const world = this.worldMatrix(id);
    const anchor = n.type === 'cube' && isAxisAligned(world.elements)
      ? new THREE.Vector3(...n.from).applyMatrix4(world)
      : new THREE.Vector3().setFromMatrixPosition(world);
    const delta = new THREE.Vector3(Math.round(anchor.x), Math.round(anchor.y), Math.round(anchor.z)).sub(anchor);
    if (delta.lengthSq() > 1e-12) {
      const pivotW = new THREE.Vector3().setFromMatrixPosition(world).add(delta);
      const local = pivotW.applyMatrix4(this.parentWorldMatrix(id).invert());
      n.pivot = local.toArray().map(r4);
      changed++;
    }
    if (n.type === 'group') for (const c of n.children) changed += this.snapToPixels(c);
    return changed;
  }

  /** Mirror a node (and everything in it) across the workspace plane through 0 on `axis`. */
  mirror(id, axis) {
    const node = this.nodes.get(id);
    const M = reflection(axis);
    const world = M.clone().multiply(this.worldMatrix(id)).multiply(M);
    setLocalFromMatrix(node, this.parentWorldMatrix(id).invert().multiply(world));
    mirrorContents(this, node, axis);
  }

  /** Depth-first list of all nodes in outliner order. */
  ordered() {
    const out = [];
    const walk = (ids) => {
      for (const id of ids) {
        const n = this.nodes.get(id);
        out.push(n);
        if (n.type === 'group') walk(n.children);
      }
    };
    walk(this.roots);
    return out;
  }

  cubes() {
    return this.ordered().filter((n) => n.type === 'cube');
  }

  worldMatrix(id) {
    const chain = [];
    let n = this.nodes.get(id);
    while (n) {
      chain.unshift(n);
      n = n.parent ? this.nodes.get(n.parent) : null;
    }
    const m = new THREE.Matrix4();
    const tmp = new THREE.Matrix4();
    for (const c of chain) m.multiply(localMatrix(c, tmp));
    return m;
  }

  /** World matrix of the frame a node's children live in (identity for root). */
  parentWorldMatrix(id) {
    const n = this.nodes.get(id);
    return n && n.parent ? this.worldMatrix(n.parent) : new THREE.Matrix4();
  }

  /** Is a node effectively visible (itself and all ancestors)? */
  isVisible(id) {
    let n = this.nodes.get(id);
    while (n) {
      if (!n.visible) return false;
      n = n.parent ? this.nodes.get(n.parent) : null;
    }
    return true;
  }

  serialize() {
    return {
      roots: [...this.roots],
      nodes: [...this.nodes.values()].map((n) => JSON.parse(JSON.stringify(n))),
    };
  }

  load(data) {
    this.nodes.clear();
    this.roots = [...(data.roots || [])];
    for (const n of data.nodes || []) this.nodes.set(n.id, JSON.parse(JSON.stringify(n)));
  }

  clear() {
    this.nodes.clear();
    this.roots = [];
  }
}

/** Snapshot-based undo history. */
export class History {
  constructor(getState, setState, limit = 200) {
    this.getState = getState;
    this.setState = setState;
    this.limit = limit;
    this.reset();
  }

  reset() {
    this.stack = [JSON.stringify(this.getState())];
    this.index = 0;
  }

  commit() {
    const s = JSON.stringify(this.getState());
    if (s === this.stack[this.index]) return false;
    this.stack.length = this.index + 1;
    this.stack.push(s);
    if (this.stack.length > this.limit) this.stack.shift();
    this.index = this.stack.length - 1;
    return true;
  }

  undo() {
    if (this.index <= 0) return false;
    this.index--;
    this.setState(JSON.parse(this.stack[this.index]));
    return true;
  }

  redo() {
    if (this.index >= this.stack.length - 1) return false;
    this.index++;
    this.setState(JSON.parse(this.stack[this.index]));
    return true;
  }
}
