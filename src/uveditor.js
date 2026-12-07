// 2D UV editor: shows the texture canvas with every cube's box-UV net on top.
// Nets can be dragged (snapped to whole texels) and the texture can be painted.
import { boxUVFaces, footprint } from './uv.js';

const FACE_TINT = {
  north: 'rgba(80,160,255,0.28)',
  south: 'rgba(80,160,255,0.16)',
  east: 'rgba(255,120,90,0.24)',
  west: 'rgba(255,120,90,0.14)',
  up: 'rgba(120,230,120,0.26)',
  down: 'rgba(120,230,120,0.14)',
};

export class UVEditor {
  constructor(container, app) {
    this.app = app;
    this.container = container;
    this.canvas = document.createElement('canvas');
    this.canvas.className = 'uv-canvas';
    container.appendChild(this.canvas);
    this.ctx = this.canvas.getContext('2d');
    this.zoom = 8;
    this.offset = { x: 20, y: 20 };
    this.tool = 'arrange';
    this.paintColor = '#ffffff';
    this.carry = true;
    this.drag = null;
    this.hover = null;
    this.bind();
    new ResizeObserver(() => this.resize()).observe(container);
  }

  resize() {
    const dpr = window.devicePixelRatio || 1;
    const w = this.container.clientWidth, h = this.container.clientHeight;
    this.canvas.width = Math.max(1, w * dpr);
    this.canvas.height = Math.max(1, h * dpr);
    this.canvas.style.width = w + 'px';
    this.canvas.style.height = h + 'px';
    this.draw();
  }

  fit() {
    const tex = this.app.tex;
    const w = this.container.clientWidth, h = this.container.clientHeight;
    const z = Math.min((w - 40) / tex.width, (h - 40) / tex.height);
    this.zoom = z >= 1 ? Math.floor(z) : Math.max(0.05, z);
    this.offset = { x: Math.round((w - tex.width * this.zoom) / 2), y: Math.round((h - tex.height * this.zoom) / 2) };
    this.draw();
  }

  toTex(e) {
    const r = this.canvas.getBoundingClientRect();
    return { x: (e.clientX - r.left - this.offset.x) / this.zoom, y: (e.clientY - r.top - this.offset.y) / this.zoom };
  }

  cubeAt(p) {
    const cubes = this.app.doc.cubes();
    // prefer selection, then topmost
    const sel = new Set(this.app.selection);
    const order = [...cubes.filter((c) => sel.has(c.id)), ...cubes.filter((c) => !sel.has(c.id)).reverse()];
    for (const c of order) {
      if (c.uvSource) continue;
      for (const r of Object.values(boxUVFaces(c.size, c.uv))) {
        const x0 = Math.min(r[0], r[2]), x1 = Math.max(r[0], r[2]), y0 = Math.min(r[1], r[3]), y1 = Math.max(r[1], r[3]);
        if (p.x >= x0 && p.x < x1 && p.y >= y0 && p.y < y1) return c;
      }
    }
    return null;
  }

  bind() {
    const c = this.canvas;
    c.addEventListener('contextmenu', (e) => e.preventDefault());
    c.addEventListener('wheel', (e) => {
      e.preventDefault();
      const r = c.getBoundingClientRect();
      const mx = e.clientX - r.left, my = e.clientY - r.top;
      const old = this.zoom;
      const next = Math.min(64, Math.max(0.05, e.deltaY < 0 ? old * 1.25 : old / 1.25));
      this.zoom = next;
      this.offset.x = mx - ((mx - this.offset.x) * next) / old;
      this.offset.y = my - ((my - this.offset.y) * next) / old;
      this.draw();
    }, { passive: false });
    c.addEventListener('pointerdown', (e) => {
      c.setPointerCapture(e.pointerId);
      const p = this.toTex(e);
      if (e.button === 1 || e.button === 2) {
        this.drag = { kind: 'pan', x: e.clientX, y: e.clientY };
        return;
      }
      if (this.tool === 'arrange') {
        const cube = this.cubeAt(p);
        if (!cube) {
          this.app.select([]);
          this.drag = { kind: 'pan', x: e.clientX, y: e.clientY };
          return;
        }
        if (!this.app.selection.includes(cube.id)) this.app.select([cube.id], e.shiftKey);
        const ids = this.app.selection.filter((id) => this.app.doc.get(id)?.type === 'cube');
        this.drag = {
          kind: 'move',
          start: p,
          items: ids.map((id) => {
            const n = this.app.doc.get(id);
            return { node: n, uv0: [...n.uv] };
          }),
        };
      } else {
        this.drag = { kind: 'paint' };
        this.paintAt(p, e);
      }
    });
    c.addEventListener('pointermove', (e) => {
      const p = this.toTex(e);
      this.hover = p;
      const d = this.drag;
      if (d?.kind === 'pan') {
        this.offset.x += e.clientX - d.x;
        this.offset.y += e.clientY - d.y;
        d.x = e.clientX;
        d.y = e.clientY;
      } else if (d?.kind === 'move') {
        const dx = Math.round(p.x - d.start.x), dy = Math.round(p.y - d.start.y);
        for (const it of d.items) it.node.uv = [Math.max(0, it.uv0[0] + dx), Math.max(0, it.uv0[1] + dy)];
        d.moved = dx !== 0 || dy !== 0;
        this.app.onUVLiveEdit();
      } else if (d?.kind === 'paint') {
        this.paintAt(p, e);
      }
      const tx = Math.floor(p.x), ty = Math.floor(p.y);
      this.app.setStatus(`texel ${tx}, ${ty}`);
      this.draw();
    });
    const end = () => {
      const d = this.drag;
      this.drag = null;
      if (d?.kind === 'move' && d.moved) {
        if (this.carry) this.carryPixels(d.items);
        this.app.tex.changed();
        this.app.commit();
      } else if (d?.kind === 'paint' && this.tool !== 'pick') {
        this.app.tex.hasImage = true;
        this.app.tex.changed();
        this.app.commit();
      }
      this.draw();
    };
    c.addEventListener('pointerup', end);
    c.addEventListener('pointercancel', end);
  }

  /** Move texture pixels along with nets that were dragged. */
  carryPixels(items) {
    const tex = this.app.tex;
    const grabbed = items.map((it) => {
      const [w, h] = footprint(it.node.size);
      return { it, w, h, data: tex.ctx.getImageData(it.uv0[0], it.uv0[1], w, h) };
    });
    for (const g of grabbed) tex.ctx.clearRect(g.it.uv0[0], g.it.uv0[1], g.w, g.h);
    for (const g of grabbed) {
      tex.ctx.putImageData(g.data, g.it.node.uv[0], g.it.node.uv[1]);
      const rec = tex.layout[g.it.node.id];
      if (rec) rec.uv = [...g.it.node.uv];
    }
  }

  paintAt(p, e) {
    const tex = this.app.tex;
    const x = Math.floor(p.x), y = Math.floor(p.y);
    if (x < 0 || y < 0 || x >= tex.width || y >= tex.height) return;
    if (this.tool === 'pick') {
      const d = tex.ctx.getImageData(x, y, 1, 1).data;
      this.paintColor = '#' + [d[0], d[1], d[2]].map((v) => v.toString(16).padStart(2, '0')).join('');
      this.app.onPaintColorPicked(this.paintColor);
      return;
    }
    if (this.tool === 'erase' || e.button === 2) tex.ctx.clearRect(x, y, 1, 1);
    else {
      tex.ctx.fillStyle = this.paintColor;
      tex.ctx.fillRect(x, y, 1, 1);
    }
    this.app.viewport.refreshTexture();
  }

  draw() {
    const ctx = this.ctx;
    const dpr = window.devicePixelRatio || 1;
    const tex = this.app.tex;
    const z = this.zoom;
    ctx.setTransform(1, 0, 0, 1, 0, 0);
    ctx.fillStyle = '#1b1c20';
    ctx.fillRect(0, 0, this.canvas.width, this.canvas.height);
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    const ox = this.offset.x, oy = this.offset.y;
    const W = tex.width * z, H = tex.height * z;
    // checkerboard
    const cs = Math.max(z, 8);
    ctx.save();
    ctx.beginPath();
    ctx.rect(ox, oy, W, H);
    ctx.clip();
    for (let y = 0; y < H; y += cs) for (let x = 0; x < W; x += cs) {
      ctx.fillStyle = ((x / cs + y / cs) & 1) ? '#3a3c44' : '#2e3036';
      ctx.fillRect(ox + x, oy + y, cs, cs);
    }
    ctx.imageSmoothingEnabled = false;
    ctx.drawImage(tex.canvas, ox, oy, W, H);
    if (z >= 6) {
      ctx.strokeStyle = 'rgba(255,255,255,0.06)';
      ctx.lineWidth = 1;
      ctx.beginPath();
      for (let x = 0; x <= tex.width; x++) { ctx.moveTo(ox + x * z + 0.5, oy); ctx.lineTo(ox + x * z + 0.5, oy + H); }
      for (let y = 0; y <= tex.height; y++) { ctx.moveTo(ox, oy + y * z + 0.5); ctx.lineTo(ox + W, oy + y * z + 0.5); }
      ctx.stroke();
    }
    ctx.restore();
    ctx.strokeStyle = '#6b7080';
    ctx.strokeRect(ox - 0.5, oy - 0.5, W + 1, H + 1);

    if (this.app.settings.showNets) {
      const sel = new Set(this.app.selection);
      const cubes = this.app.doc.cubes();
      const order = [...cubes.filter((c) => !sel.has(c.id)), ...cubes.filter((c) => sel.has(c.id))];
      for (const c of order) {
        if (c.uvSource) continue;
        const s = sel.has(c.id) || cubes.some((o) => o.uvSource === c.id && sel.has(o.id));
        const overflow = footprint(c.size)[0] + c.uv[0] > tex.width || footprint(c.size)[1] + c.uv[1] > tex.height;
        for (const [face, r] of Object.entries(boxUVFaces(c.size, c.uv))) {
          const x0 = Math.min(r[0], r[2]), x1 = Math.max(r[0], r[2]), y0 = Math.min(r[1], r[3]), y1 = Math.max(r[1], r[3]);
          if (x1 - x0 <= 0 || y1 - y0 <= 0) continue;
          if (!this.app.settings.texturePreview || !tex.hasImage || s) {
            ctx.fillStyle = FACE_TINT[face];
            ctx.fillRect(ox + x0 * z, oy + y0 * z, (x1 - x0) * z, (y1 - y0) * z);
          }
          ctx.strokeStyle = overflow ? '#ff4d4d' : s ? '#ffa53d' : 'rgba(230,230,240,0.55)';
          ctx.lineWidth = s ? 2 : 1;
          ctx.strokeRect(ox + x0 * z + 0.5, oy + y0 * z + 0.5, (x1 - x0) * z - 1, (y1 - y0) * z - 1);
        }
        if (z >= 4) {
          const [fw] = footprint(c.size);
          ctx.fillStyle = s ? '#ffcf8a' : 'rgba(230,230,240,0.8)';
          ctx.font = '11px sans-serif';
          const label = c.name.length > 14 ? c.name.slice(0, 13) + '…' : c.name;
          if (fw * z > 40) ctx.fillText(label, ox + c.uv[0] * z + 3, oy + c.uv[1] * z + 12);
        }
      }
    }
    ctx.fillStyle = '#9aa0ad';
    ctx.font = '12px sans-serif';
    ctx.fillText(`${tex.width} x ${tex.height}`, ox, oy - 6);
  }
}
