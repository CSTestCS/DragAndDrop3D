// Minecraft entity "box UV" layout, UV packing and texture memories.
//
// For a cube of size (w, h, d) with texture offset (u, v), Minecraft lays the six faces
// out as a net occupying 2(d + w) x (d + h) texels:
//
//          u    u+d    u+d+w   u+2d+w  u+2d+2w
//   v           [ up  ][ down ]
//   v+d    [east][north][west ][south ]
//   v+d+h
//
// Face rectangles are returned as [u1, v1, u2, v2] where (u1, v1) is the texel corner that
// lands on the face's top-left corner when the face is viewed from outside. Flipped
// rectangles (u1 > u2) are exactly how Minecraft/Blockbench map the up/down faces.

export const FACES = ['north', 'east', 'south', 'west', 'up', 'down'];

export function boxUVFaces(size, uv) {
  const [w, h, d] = size;
  const [u, v] = uv;
  return {
    east: [u, v + d, u + d, v + d + h],
    north: [u + d, v + d, u + d + w, v + d + h],
    west: [u + d + w, v + d, u + 2 * d + w, v + d + h],
    south: [u + 2 * d + w, v + d, u + 2 * d + 2 * w, v + d + h],
    up: [u + d + w, v + d, u + d, v],
    down: [u + d + 2 * w, v, u + d + w, v + d],
  };
}

/**
 * Face rectangles for a cube, honouring Minecraft's mirror flag (CubeListBuilder.mirror()):
 * the texture is mirrored across X, so east/west swap and every face is flipped horizontally.
 */
export function cubeUVRects(cube) {
  const r = boxUVFaces(cube.size, cube.uv);
  if (!cube.mirror) return r;
  const flip = ([u1, v1, u2, v2]) => [u2, v1, u1, v2];
  return { north: flip(r.north), south: flip(r.south), up: flip(r.up), down: flip(r.down), east: flip(r.west), west: flip(r.east) };
}

/** A cube whose UV is shared from another cube (mirrored copies) has a valid `uvSource`. */
export function isLinked(cube) {
  return !!cube.uvSource;
}

/** Copy shared UVs from their source cubes; drop links whose source is gone or differs in size. */
export function syncLinkedUVs(doc) {
  for (const c of doc.cubes()) {
    if (!c.uvSource) continue;
    const s = doc.get(c.uvSource);
    if (s && s.type === 'cube' && !s.uvSource && sizesEqual(s.size, c.size)) c.uv = [...s.uv];
    else delete c.uvSource;
  }
}

/** Integer footprint (in texels) a cube's net needs. */
export function footprint(size) {
  const [w, h, d] = size.map((x) => Math.abs(x));
  return [Math.max(1, Math.ceil(2 * (w + d) - 1e-6)), Math.max(1, Math.ceil(d + h - 1e-6))];
}

export function sizesEqual(a, b) {
  return a && b && Math.abs(a[0] - b[0]) < 1e-4 && Math.abs(a[1] - b[1]) < 1e-4 && Math.abs(a[2] - b[2]) < 1e-4;
}

/** Allowed canvas dimensions: 4, 8, 16, 32 ... 4096. */
export const CANVAS_SIZES = [4, 8, 16, 32, 64, 128, 256, 512, 1024, 2048, 4096];

// ---------------------------------------------------------------------------------------
// MaxRects bin packing
// ---------------------------------------------------------------------------------------

function packMaxRects(rects, W, H, heuristic) {
  let free = [{ x: 0, y: 0, w: W, h: H }];
  const placed = new Array(rects.length);
  for (const r of rects) {
    let best = null;
    for (const f of free) {
      if (r.w > f.w || r.h > f.h) continue;
      let s1, s2;
      if (heuristic === 'bssf') {
        const lw = f.w - r.w, lh = f.h - r.h;
        s1 = Math.min(lw, lh); s2 = Math.max(lw, lh);
      } else if (heuristic === 'baf') {
        s1 = f.w * f.h - r.w * r.h; s2 = Math.min(f.w - r.w, f.h - r.h);
      } else {
        // bottom-left (top-left in texture space): prefer low y, then low x
        s1 = f.y + r.h; s2 = f.x;
      }
      if (!best || s1 < best.s1 || (s1 === best.s1 && s2 < best.s2)) best = { x: f.x, y: f.y, s1, s2 };
    }
    if (!best) return null;
    const node = { x: best.x, y: best.y, w: r.w, h: r.h };
    placed[r.index] = node;
    // split free rects intersecting node
    const next = [];
    for (const f of free) {
      if (node.x >= f.x + f.w || node.x + node.w <= f.x || node.y >= f.y + f.h || node.y + node.h <= f.y) {
        next.push(f);
        continue;
      }
      if (node.x > f.x) next.push({ x: f.x, y: f.y, w: node.x - f.x, h: f.h });
      if (node.x + node.w < f.x + f.w) next.push({ x: node.x + node.w, y: f.y, w: f.x + f.w - node.x - node.w, h: f.h });
      if (node.y > f.y) next.push({ x: f.x, y: f.y, w: f.w, h: node.y - f.y });
      if (node.y + node.h < f.y + f.h) next.push({ x: f.x, y: node.y + node.h, w: f.w, h: f.y + f.h - node.y - node.h });
    }
    // prune contained rects
    free = next.filter((a, i) => !next.some((b, j) => j !== i && a.x >= b.x && a.y >= b.y && a.x + a.w <= b.x + b.w && a.y + a.h <= b.y + b.h && (j < i || a.x !== b.x || a.y !== b.y || a.w !== b.w || a.h !== b.h)));
  }
  return placed;
}

const SORTS = [
  (a, b) => b.h - a.h || b.w - a.w,
  (a, b) => b.w * b.h - a.w * a.h,
  (a, b) => Math.max(b.w, b.h) - Math.max(a.w, a.h) || b.w * b.h - a.w * a.h,
  (a, b) => b.w - a.w || b.h - a.h,
  (a, b) => b.w + b.h - (a.w + a.h),
];
const HEURISTICS = ['bssf', 'bl', 'baf'];

/**
 * Pack rectangles ({w, h}) into the smallest power-of-two canvas (>= 4) that fits.
 * Returns {width, height, positions: [{x, y}]}.
 */
export function packRects(sizes) {
  if (!sizes.length) return { width: 16, height: 16, positions: [] };
  const rects = sizes.map((s, index) => ({ w: s.w, h: s.h, index }));
  const area = rects.reduce((a, r) => a + r.w * r.h, 0);
  const maxW = Math.max(...rects.map((r) => r.w));
  const maxH = Math.max(...rects.map((r) => r.h));
  const candidates = [];
  for (const W of CANVAS_SIZES) for (const H of CANVAS_SIZES) {
    if (W < maxW || H < maxH || W * H < area) continue;
    candidates.push({ W, H });
  }
  // smallest area first; among equal areas prefer square-ish, then wider (Minecraft convention)
  candidates.sort((a, b) => a.W * a.H - b.W * b.H || Math.abs(Math.log2(a.W / a.H)) - Math.abs(Math.log2(b.W / b.H)) || b.W - a.W);
  for (const { W, H } of candidates) {
    let bestPlacement = null;
    let bestScore = Infinity;
    for (const sort of SORTS) {
      const ordered = [...rects].sort(sort);
      for (const h of HEURISTICS) {
        const p = packMaxRects(ordered, W, H, h);
        if (!p) continue;
        // prefer compact placements (smallest bounding extent)
        const score = Math.max(...p.map((n) => n.y + n.h)) * W + Math.max(...p.map((n) => n.x + n.w));
        if (score < bestScore) { bestScore = score; bestPlacement = p; }
      }
    }
    if (bestPlacement) return { width: W, height: H, positions: bestPlacement.map((n) => ({ x: n.x, y: n.y })) };
  }
  throw new Error('Model is too large to fit in a 4096x4096 texture.');
}

// ---------------------------------------------------------------------------------------
// Texture store
// ---------------------------------------------------------------------------------------

function makeCanvas(w, h) {
  const c = document.createElement('canvas');
  c.width = w;
  c.height = h;
  return c;
}

export class TextureStore {
  constructor() {
    this.canvas = makeCanvas(64, 64);
    this.ctx = this.canvas.getContext('2d', { willReadFrequently: true });
    // cubeId -> {uv, size, name}: which net layout the pixels in the canvas were painted for.
    this.layout = {};
    this.memories = [];
    this.listeners = new Set();
    this.hasImage = false;
    this.rev = 0;
  }

  get width() { return this.canvas.width; }
  get height() { return this.canvas.height; }

  onChange(fn) { this.listeners.add(fn); }
  changed() {
    this.rev++;
    for (const fn of this.listeners) fn();
  }

  /** Undo snapshot of pixels + layout (pixels are cached per revision). */
  snapshot() {
    if (this._snapRev !== this.rev) {
      this._snapRev = this.rev;
      this._snap = { w: this.width, h: this.height, data: this.hasImage ? this.toDataURL() : null };
    }
    return { ...this._snap, layout: this.layout };
  }

  async restore(s) {
    if (!s) return;
    const token = (this._restoreToken = (this._restoreToken || 0) + 1);
    const cur = this.snapshot();
    this.layout = JSON.parse(JSON.stringify(s.layout || {}));
    if (cur.data === s.data && cur.w === s.w && cur.h === s.h) return;
    if (s.data) {
      const img = await loadImage(s.data);
      if (token !== this._restoreToken) return;
      this.setImage(img);
    } else {
      this.resize(s.w, s.h, false);
      this.clear();
      this.changed();
    }
  }

  resize(w, h, keep = true) {
    const old = this.canvas;
    const c = makeCanvas(w, h);
    const ctx = c.getContext('2d', { willReadFrequently: true });
    if (keep) ctx.drawImage(old, 0, 0);
    this.canvas = c;
    this.ctx = ctx;
    this.changed();
  }

  clear() {
    this.ctx.clearRect(0, 0, this.width, this.height);
    this.hasImage = false;
  }

  setImage(img) {
    this.canvas = makeCanvas(img.width, img.height);
    this.ctx = this.canvas.getContext('2d', { willReadFrequently: true });
    this.ctx.drawImage(img, 0, 0);
    this.hasImage = true;
    this.changed();
  }

  toDataURL() { return this.canvas.toDataURL('image/png'); }

  recordLayout(cubes) {
    this.layout = {};
    for (const c of cubes) this.layout[c.id] = { uv: [...c.uv], size: [...c.size], name: c.name };
  }

  /** Paint each cube's net with its base colour. */
  fillColors(cubes, onlyIds = null) {
    const ctx = this.ctx;
    for (const c of cubes) {
      if (onlyIds && !onlyIds.has(c.id)) continue;
      if (c.uvSource) continue;
      ctx.fillStyle = c.color;
      for (const r of Object.values(boxUVFaces(c.size, c.uv))) {
        const x0 = Math.floor(Math.min(r[0], r[2]) + 1e-6), x1 = Math.ceil(Math.max(r[0], r[2]) - 1e-6);
        const y0 = Math.floor(Math.min(r[1], r[3]) + 1e-6), y1 = Math.ceil(Math.max(r[1], r[3]) - 1e-6);
        if (x1 > x0 && y1 > y0) ctx.fillRect(x0, y0, x1 - x0, y1 - y0);
      }
    }
    this.hasImage = true;
    this.changed();
  }

  snapshotMemory(name, cubes) {
    const entries = {};
    for (const c of cubes) {
      const rec = this.layout[c.id] || { uv: c.uv, size: c.size, name: c.name };
      entries[c.id] = { uv: [...rec.uv], size: [...rec.size], name: rec.name };
    }
    // only store what the current layout claims is painted for the current geometry
    for (const c of cubes) {
      const rec = this.layout[c.id];
      if (rec && !sizesEqual(rec.size, c.size)) delete entries[c.id];
    }
    const mem = {
      id: 'mem-' + Date.now().toString(36) + Math.random().toString(36).slice(2, 6),
      name,
      created: new Date().toISOString(),
      width: this.width,
      height: this.height,
      dataURL: this.toDataURL(),
      entries,
    };
    this.memories.unshift(mem);
    this.changed();
    return mem;
  }

  serialize() {
    return {
      width: this.width,
      height: this.height,
      dataURL: this.toDataURL(),
      hasImage: this.hasImage,
      layout: this.layout,
      memories: this.memories,
    };
  }

  async load(data) {
    this.memories = data?.memories || [];
    this.layout = data?.layout || {};
    if (data?.dataURL) {
      const img = await loadImage(data.dataURL);
      this.setImage(img);
      this.hasImage = !!data.hasImage;
    } else {
      this.resize(data?.width || 64, data?.height || 64, false);
      this.hasImage = false;
    }
    this.changed();
  }
}

export function loadImage(src) {
  return new Promise((resolve, reject) => {
    const img = new Image();
    img.onload = () => resolve(img);
    img.onerror = () => reject(new Error('Could not load image'));
    img.src = src;
  });
}

/** Find where a cube's pixels can be found among texture sources. */
function findSource(cube, sources) {
  for (const src of sources) {
    const e = src.entries[cube.id];
    if (e && sizesEqual(e.size, cube.size)) return { src, e };
  }
  // fallback: same name and same size (e.g. geometry that was deleted and re-created)
  for (const src of sources) {
    for (const e of Object.values(src.entries)) {
      if (e.name === cube.name && sizesEqual(e.size, cube.size)) return { src, e };
    }
  }
  return null;
}

/**
 * Auto-UV: pack all cubes, resize the canvas to fit and rebuild the texture,
 * transplanting pixels from the current texture and from memories for any cube
 * whose geometry still matches.
 */
export async function autoPack(cubes, store, { fillNew = true } = {}) {
  const sizes = cubes.map((c) => {
    const [w, h] = footprint(c.size);
    return { w, h };
  });
  const result = packRects(sizes);

  // Gather sources: the current texture first, then memories newest-first.
  const sources = [];
  if (store.hasImage) {
    const copy = makeCanvas(store.width, store.height);
    copy.getContext('2d').drawImage(store.canvas, 0, 0);
    sources.push({ canvas: copy, entries: store.layout });
  }
  for (const m of store.memories) {
    const img = await loadImage(m.dataURL);
    const c = makeCanvas(img.width, img.height);
    c.getContext('2d').drawImage(img, 0, 0);
    sources.push({ canvas: c, entries: m.entries, memory: m });
  }

  cubes.forEach((c, i) => { c.uv = [result.positions[i].x, result.positions[i].y]; });

  store.resize(result.width, result.height, false);
  const ctx = store.ctx;
  const restored = [];
  const fresh = new Set();
  for (const c of cubes) {
    const hit = findSource(c, sources);
    if (hit) {
      const [fw, fh] = footprint(c.size);
      ctx.drawImage(hit.src.canvas, hit.e.uv[0], hit.e.uv[1], fw, fh, c.uv[0], c.uv[1], fw, fh);
      restored.push(c.id);
    } else {
      fresh.add(c.id);
    }
  }
  if (fillNew && fresh.size) store.fillColors(cubes, fresh);
  store.hasImage = store.hasImage || restored.length > 0 || (fillNew && fresh.size > 0);
  store.recordLayout(cubes);
  store.changed();
  return { width: result.width, height: result.height, restored: restored.length, fresh: fresh.size };
}

/** Apply a memory: load its image and move matching cubes to the UVs it was painted for. */
export async function applyMemory(mem, cubes, store) {
  const img = await loadImage(mem.dataURL);
  store.setImage(img);
  let matched = 0;
  const layout = {};
  for (const c of cubes) {
    const hit = findSource(c, [{ entries: mem.entries }]);
    if (hit) {
      c.uv = [...hit.e.uv];
      matched++;
      layout[c.id] = { uv: [...c.uv], size: [...c.size], name: c.name };
    }
  }
  store.layout = layout;
  store.changed();
  return matched;
}
