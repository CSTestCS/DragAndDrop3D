import * as THREE from 'three';
import { SceneDoc, History, makeCube, makeGroup, uid } from './model.js';
import { TextureStore, CANVAS_SIZES, autoPack, applyMemory, loadImage, syncLinkedUVs } from './uv.js';
import { Viewport, VIEWS, viewBasis } from './viewport.js';
import { UVEditor } from './uveditor.js';
import { exportJava, JAVA_VERSIONS } from './exporters/java.js';
import { exportBlockJson } from './exporters/blockjson.js';
import { exportBBModel } from './exporters/bbmodel.js';
import { exportFBX } from './exporters/fbx.js';
import * as io from './fileio.js';
import { el, toast, modal, promptText, confirmDialog } from './ui.js';

const PROJECT_FILTER = [{ name: 'DragAndDrop3D project', extensions: ['dd3d'] }];
const PNG_FILTER = [{ name: 'PNG image', extensions: ['png'] }];
const IMAGE_FILTER = [{ name: 'Images', extensions: ['png', 'jpg', 'jpeg', 'gif', 'webp', 'bmp'] }];

const $ = (id) => document.getElementById(id);

class App {
  constructor() {
    this.doc = new SceneDoc();
    this.tex = new TextureStore();
    this.selection = [];
    this.refs = [];
    this.mode = 'model';
    this.filePath = null;
    this.fileName = null;
    this.dirty = false;
    this.settings = {
      snap: true,
      rotSnap: 22.5,
      localSpace: false,
      opacity: 1,
      texturePreview: false,
      showNets: true,
      defaultDepth: 4,
      fillNew: true,
      refBlock: false,
      refBlockPos: 'centre',
    };
    this.history = new History(
      () => ({ doc: this.doc.serialize(), tex: this.tex.snapshot() }),
      (s) => {
        this.doc.load(s.doc);
        this.tex.restore(s.tex);
        this.selection = this.selection.filter((id) => this.doc.get(id));
        this.markDirty();
        this.refreshAll();
      }
    );

    this.viewport = new Viewport($('viewport'), this);
    this.uv = new UVEditor($('uvPane'), this);
    this.tex.onChange(() => {
      this.viewport.refreshTexture();
      this.uv.draw();
      this.renderTexturePanel();
    });

    this.bindToolbar();
    this.bindKeys();
    this.bindPanels();
    this.bindNative();
    this.bindDepthPanel();
    this.newProject(true);
    this.setTool('select');
    this.viewport.setView(null);
  }

  // ------------------------------------------------------------------ state

  markDirty() {
    if (!this.dirty) {
      this.dirty = true;
      this.updateTitle();
    }
  }

  commit() {
    syncLinkedUVs(this.doc);
    if (this.history.commit()) this.markDirty();
    this.refreshAll();
  }

  refreshAll() {
    this.viewport.sync();
    this.renderOutliner();
    this.renderInspector();
    this.updateDepthPanel();
    this.uv.draw();
  }

  updateTitle() {
    document.title = `${this.fileName || 'Untitled'}${this.dirty ? ' *' : ''} – DragAndDrop3D`;
  }

  setStatus(text) {
    $('status').textContent = text;
  }

  select(ids, additive = false) {
    if (additive) {
      const s = new Set(this.selection);
      for (const id of ids) {
        if (s.has(id)) s.delete(id);
        else s.add(id);
      }
      this.selection = [...s];
    } else {
      this.selection = [...ids];
    }
    this.refreshAll();
  }

  primary() {
    const id = this.selection[this.selection.length - 1];
    return id ? this.doc.get(id) : null;
  }

  onLiveEdit() {
    this.renderInspector();
    this.updateDepthPanel();
  }

  onUVLiveEdit() {
    syncLinkedUVs(this.doc);
    this.viewport.sync();
    this.renderInspector();
  }

  onPaintColorPicked(c) {
    $('paintColor').value = c;
    this.setUVTool('paint');
  }

  /** Commit whatever is being typed, then step back. Mid Point->Point, removes the last point. */
  prepareHistoryStep() {
    const a = document.activeElement;
    if (a && (a.tagName === 'INPUT' || a.tagName === 'SELECT') && a.type !== 'checkbox') a.blur();
  }

  undo() {
    if (this.viewport.undoPoint()) return;
    this.prepareHistoryStep();
    if (!this.history.undo()) toast('Nothing to undo');
  }

  redo() {
    this.prepareHistoryStep();
    if (!this.history.redo()) toast('Nothing to redo');
  }

  // ------------------------------------------------------------------ tools & views

  setTool(tool) {
    if ((tool === 'box' || tool === 'point') && !this.viewport.view) {
      const v = this.viewport.closestView();
      this.viewport.setView(v);
      toast(`Snapped camera to ${VIEWS[v].label} view`);
    }
    this.viewport.setTool(tool);
    this.updateDepthPanel();
    document.querySelectorAll('[data-tool]').forEach((b) => b.classList.toggle('active', b.dataset.tool === tool));
    const hints = {
      select: 'Click to select (Shift: add). Free view: left-drag orbit, right/middle-drag pan, wheel zoom.',
      move: 'Drag the gizmo arrows to move. Pixel snap moves in whole pixels.',
      rotate: 'Drag the gizmo rings to rotate around the pivot.',
      scale: 'Drag the gizmo handles to resize the cube (from its pivot).',
      box: 'Box: drag from one pixel corner to the opposite corner (depth centred on 0). Click a block to select it and change its depth.',
      point: 'Point→Point: click the 1st corner, the 2nd (sets the angle), then the height. Right-click removes a point; Ctrl+click selects a block.',
    };
    this.setStatus(hints[tool]);
  }

  onViewChanged(view) {
    document.querySelectorAll('[data-view]').forEach((b) => b.classList.toggle('active', (b.dataset.view === 'free' && !view) || b.dataset.view === view));
    $('viewLabel').textContent = view ? `${VIEWS[view].label} (locked, orthographic)` : 'Free (perspective)';
    if (!view && (this.viewport.tool === 'box' || this.viewport.tool === 'point')) this.setTool('select');
    if (this.refs) this.renderRefs();
  }

  setView(name) {
    this.viewport.setView(name === 'free' ? null : name);
  }

  setMode(mode) {
    this.mode = mode;
    document.body.classList.toggle('texture-mode', mode === 'texture');
    document.querySelectorAll('[data-mode]').forEach((b) => b.classList.toggle('active', b.dataset.mode === mode));
    if (mode === 'texture') {
      requestAnimationFrame(() => {
        this.uv.resize();
        this.uv.fit();
      });
    }
  }

  setUVTool(t) {
    this.uv.tool = t;
    document.querySelectorAll('[data-uvtool]').forEach((b) => b.classList.toggle('active', b.dataset.uvtool === t));
  }

  // ------------------------------------------------------------------ geometry ops

  /** Group new geometry should go into: selected group (or selected cube's group) if unrotated in world. */
  targetGroup() {
    const p = this.primary();
    let g = p ? (p.type === 'group' ? p : p.parent ? this.doc.get(p.parent) : null) : null;
    if (!g) return null;
    const q = new THREE.Quaternion();
    this.doc.worldMatrix(g.id).decompose(new THREE.Vector3(), q, new THREE.Vector3());
    return Math.abs(Math.abs(q.w) - 1) < 1e-6 ? g : null;
  }

  addCreatedCube(cube, axis) {
    const g = this.targetGroup();
    let groupPos = [0, 0, 0];
    if (g) {
      const t = new THREE.Vector3().setFromMatrixPosition(this.doc.worldMatrix(g.id));
      groupPos = t.toArray();
      cube.pivot = cube.pivot.map((v, i) => Math.round((v - groupPos[i]) * 10000) / 10000);
    }
    cube.depthAxis = axis;
    cube.depthView = this.viewport.view;
    this.doc.add(cube, g ? g.id : null);
    this.selection = [cube.id];
    this.commit();
    const input = $('dpDepth');
    input.focus();
    input.select();
  }

  // ---- depth panel (Box / Point->Point tools)
  //
  // While a creation tool is active and a block is selected, its depth can be changed at any
  // time. Depth is measured along the axis of the view the block was made in, so the user can
  // draw a shape in one view, switch to another and thicken it while watching. The block grows
  // equally in both directions, keeping its centre (odd depths give .5 coordinates).

  depthAxisOf(cube) {
    if (cube.depthAxis !== undefined) return cube.depthAxis;
    return this.viewport.view ? viewBasis(this.viewport.view).axis : null;
  }

  setDepth(cube, depth) {
    const a = this.depthAxisOf(cube);
    if (a === null || a === undefined) return;
    const d = Math.max(0, Math.round(depth * 10000) / 10000);
    const centre = cube.from[a] + cube.size[a] / 2;
    cube.size[a] = d;
    cube.from[a] = Math.round((centre - d / 2) * 10000) / 10000;
  }

  updateDepthPanel() {
    const pop = $('depthPopup');
    const n = this.primary();
    const tool = this.viewport.tool;
    const axis = n?.type === 'cube' ? this.depthAxisOf(n) : null;
    const show = (tool === 'box' || tool === 'point') && axis !== null && axis !== undefined;
    pop.classList.toggle('hidden', !show);
    if (!show) return;
    const input = $('dpDepth');
    if (document.activeElement !== input) input.value = n.size[axis];
    const made = n.depthView ? ` · made in ${VIEWS[n.depthView].label} view` : '';
    $('dpInfo').textContent = `${'XYZ'[axis]} axis${made} · ${n.name}`;
  }

  bindDepthPanel() {
    const input = $('dpDepth');
    const target = () => (this.primary()?.type === 'cube' ? this.primary() : null);
    input.oninput = () => {
      const n = target();
      const v = parseFloat(input.value);
      if (!n || Number.isNaN(v)) return;
      this.setDepth(n, v);
      this.viewport.sync();
      this.renderInspector();
      this.uv.draw();
    };
    input.onchange = () => this.commit();
    input.onkeydown = (e) => {
      e.stopPropagation();
      if (e.key === 'Enter' || e.key === 'Escape') {
        e.preventDefault();
        input.blur();
        this.viewport.canvas.focus();
      }
    };
    const step = (delta) => {
      const n = target();
      const a = n && this.depthAxisOf(n);
      if (!n || a === null || a === undefined) return;
      this.setDepth(n, n.size[a] + delta);
      this.commit();
    };
    $('dpMinus').onclick = () => step(-1);
    $('dpPlus').onclick = () => step(1);
  }

  addCube() {
    const g = this.primary()?.type === 'group' ? this.primary() : null;
    const cube = makeCube({ name: this.doc.uniqueName('cube'), from: [-4, 0, -4], size: [8, 8, 8] });
    this.doc.add(cube, g ? g.id : null);
    this.selection = [cube.id];
    this.commit();
  }

  addGroup() {
    const p = this.primary();
    const parent = p ? (p.type === 'group' ? p.id : p.parent) : null;
    const g = makeGroup({ name: this.doc.uniqueName('group') });
    this.doc.add(g, parent);
    this.selection = [g.id];
    this.commit();
  }

  /** Put the selected nodes into a new group (keeping their local transforms). */
  groupSelection() {
    const ids = this.topLevelSelection();
    if (!ids.length) return this.addGroup();
    const first = this.doc.get(ids[0]);
    const parent = first.parent;
    const list = this.doc.childList(parent);
    const g = makeGroup({ name: this.doc.uniqueName('group') });
    this.doc.add(g, parent, list.indexOf(ids[0]));
    for (const id of ids) this.doc.reparent(id, g.id);
    this.selection = [g.id];
    this.commit();
  }

  topLevelSelection() {
    const s = new Set(this.selection);
    return this.doc.ordered().map((n) => n.id).filter((id) => s.has(id) && ![...s].some((o) => o !== id && this.doc.isAncestor(o, id)));
  }

  deleteSelection() {
    for (const id of this.topLevelSelection()) this.doc.remove(id);
    this.selection = [];
    this.commit();
  }

  duplicateSelection() {
    const newIds = [];
    for (const id of this.topLevelSelection()) {
      const n = this.doc.get(id);
      const list = this.doc.childList(n.parent);
      newIds.push(this.cloneNode(id, n.parent, list.indexOf(id) + 1));
    }
    this.selection = newIds;
    this.commit();
  }

  /**
   * Mirror the selection across the workspace centre on an axis. With "keep original" a
   * mirrored copy is made; with "mirror UV" the copy shares the original's texture space
   * (Minecraft's mirror flag) instead of getting its own UV.
   */
  mirrorSelection(axis) {
    const ids = this.topLevelSelection();
    if (!ids.length) return toast('Select something to mirror');
    const copy = $('mirrorCopy').checked;
    const shareUV = $('mirrorUV').checked;
    const results = [];
    for (const id of ids) {
      if (copy) {
        const n = this.doc.get(id);
        const list = this.doc.childList(n.parent);
        const pairs = [];
        const newId = this.cloneNode(id, n.parent, list.indexOf(id) + 1, pairs, true);
        this.doc.mirror(newId, axis);
        for (const [orig, dup] of pairs) {
          if (orig.type !== 'cube') continue;
          if (shareUV) {
            dup.uvSource = orig.uvSource || orig.id;
            dup.mirror = axis === 0 ? !orig.mirror : !!orig.mirror;
          } else {
            delete dup.uvSource;
            dup.mirror = false;
          }
        }
        results.push(newId);
      } else {
        this.doc.mirror(id, axis);
        if (shareUV && axis === 0) {
          const flip = (n) => {
            if (n.type === 'cube') n.mirror = !n.mirror;
            else n.children.forEach((c) => flip(this.doc.get(c)));
          };
          flip(this.doc.get(id));
        }
        results.push(id);
      }
    }
    this.selection = results;
    this.commit();
    const ax = 'XYZ'[axis];
    if (shareUV && axis !== 0) toast(`Mirrored on ${ax}. Minecraft can only flip textures across X, so the texture is shared but not flipped.`, '', 5000);
    else toast(`Mirrored on ${ax}${copy ? ' (copy)' : ''}${shareUV ? ', UV shared' : ''}`);
  }

  /** Put the selection (and everything in selected groups) exactly on the pixel grid. */
  snapSelectionToPixels() {
    const ids = this.topLevelSelection();
    if (!ids.length) return toast('Select something to snap');
    const changed = ids.reduce((n, id) => n + this.doc.snapToPixels(id), 0);
    this.commit();
    toast(changed ? `Snapped ${changed} item(s) onto the pixel grid` : 'Already pixel perfect');
  }

  /** Deep-copy a node. `pairs` receives [original, copy] for every copied node. */
  cloneNode(id, parent, index, pairs = [], mirrorName = false) {
    const n = this.doc.get(id);
    const copy = JSON.parse(JSON.stringify(n));
    copy.id = uid();
    let base = n.name;
    if (mirrorName) {
      const swapped = base.replace(/left|right|Left|Right|LEFT|RIGHT/g, (m) => ({ left: 'right', right: 'left', Left: 'Right', Right: 'Left', LEFT: 'RIGHT', RIGHT: 'LEFT' })[m]);
      base = swapped !== base ? swapped : base + '_mirror';
    } else base = base.replace(/\d+$/, '') || base;
    copy.name = this.doc.uniqueName(base);
    if (copy.type === 'group') copy.children = [];
    this.doc.add(copy, parent, index);
    pairs.push([n, copy]);
    if (n.type === 'group') for (const c of n.children) this.cloneNode(c, copy.id, -1, pairs, mirrorName);
    return copy.id;
  }

  // ------------------------------------------------------------------ outliner

  renderOutliner() {
    const root = $('outliner');
    root.replaceChildren();
    const sel = new Set(this.selection);
    const walk = (ids, depth) => {
      for (const id of ids) {
        const n = this.doc.get(id);
        const row = el('div', {
          class: 'ol-row' + (sel.has(id) ? ' selected' : '') + (n.visible ? '' : ' hidden-node'),
          draggable: 'true',
          style: `padding-left:${4 + depth * 14}px`,
        });
        row.dataset.id = id;
        const caret = el('span', { class: 'ol-caret' }, n.type === 'group' ? (n.open ? '▾' : '▸') : '');
        caret.onclick = (e) => {
          e.stopPropagation();
          n.open = !n.open;
          this.renderOutliner();
        };
        const icon = el('span', { class: 'ol-icon' + (n.type === 'group' ? ' group' : ''), style: n.type === 'cube' ? `background:${n.color}` : '' });
        const name = el('span', { class: 'ol-name' }, n.name);
        name.ondblclick = (e) => {
          e.stopPropagation();
          const input = el('input', { type: 'text', value: n.name });
          name.replaceChildren(input);
          input.focus();
          input.select();
          const done = () => {
            const v = input.value.trim();
            if (v) n.name = v;
            this.commit();
          };
          input.onblur = done;
          input.onkeydown = (ev) => {
            ev.stopPropagation();
            if (ev.key === 'Enter') input.blur();
            if (ev.key === 'Escape') { input.value = n.name; input.blur(); }
          };
        };
        const eye = el('span', { class: 'ol-eye', title: 'Toggle visibility' }, n.visible ? '◉' : '○');
        eye.onclick = (e) => {
          e.stopPropagation();
          n.visible = !n.visible;
          this.commit();
        };
        row.append(caret, icon, name, eye);
        row.onclick = (e) => this.select([id], e.shiftKey || e.ctrlKey);
        row.ondragstart = (e) => {
          this.dragIds = sel.has(id) ? this.topLevelSelection() : [id];
          e.dataTransfer.setData('text/plain', id);
          e.dataTransfer.effectAllowed = 'move';
        };
        row.ondragover = (e) => {
          e.preventDefault();
          e.stopPropagation();
          const r = row.getBoundingClientRect();
          const into = n.type === 'group' && e.clientY > r.top + r.height * 0.3;
          row.classList.toggle('drop-into', into);
          row.classList.toggle('drop-before', !into);
        };
        row.ondragleave = () => row.classList.remove('drop-into', 'drop-before');
        row.ondrop = (e) => {
          e.preventDefault();
          e.stopPropagation();
          const into = row.classList.contains('drop-into');
          row.classList.remove('drop-into', 'drop-before');
          this.dropNodes(into ? id : n.parent, into ? -1 : id);
        };
        root.append(row);
        if (n.type === 'group' && n.open) walk(n.children, depth + 1);
      }
    };
    walk(this.doc.roots, 0);
    if (!this.doc.roots.length) root.append(el('p', { class: 'hint' }, 'Empty. Use the Box or Point→Point tool in a locked view, or + Cube.'));
  }

  /** Drop dragged nodes into parentId, before node `beforeId` (or at the end). */
  dropNodes(parentId, beforeId) {
    const ids = this.dragIds || [];
    this.dragIds = null;
    let moved = false;
    for (const id of ids) {
      if (id === beforeId) continue;
      if (parentId && (parentId === id || this.doc.isAncestor(id, parentId))) continue;
      const list = this.doc.childList(parentId);
      let idx = beforeId === -1 ? -1 : list.indexOf(beforeId);
      const cur = list.indexOf(id);
      if (cur >= 0 && idx > cur) idx--;
      moved = this.doc.reparent(id, parentId, idx) || moved;
    }
    if (moved) this.commit();
  }

  // ------------------------------------------------------------------ inspector

  renderInspector() {
    const root = $('inspector');
    if (root.contains(document.activeElement) && document.activeElement.tagName === 'INPUT' && this.inspectorFor === this.primary()?.id) {
      // update values in place without stealing focus
      root.querySelectorAll('[data-path]').forEach((inp) => {
        if (inp === document.activeElement) return;
        const v = this.readPath(this.primary(), inp.dataset.path);
        if (v !== undefined) inp.value = v;
      });
      return;
    }
    root.replaceChildren();
    const n = this.primary();
    this.inspectorFor = n?.id;
    if (!n) {
      root.append(el('p', { class: 'hint' }, 'Nothing selected.'));
      return;
    }
    if (this.selection.length > 1) {
      root.append(el('p', { class: 'hint' }, `${this.selection.length} selected – editing the last one. Colour applies to all selected cubes.`));
    }
    const nameInput = el('input', { type: 'text', value: n.name });
    nameInput.onchange = () => { n.name = nameInput.value.trim() || n.name; this.commit(); };
    root.append(el('div', { class: 'field' }, el('label', {}, n.type === 'group' ? 'Group' : 'Cube'), nameInput));

    const vec = (label, key, step, min) => {
      const f = el('div', { class: 'field vec' }, el('label', {}, label));
      ['x', 'y', 'z'].forEach((ax, i) => {
        const inp = el('input', { type: 'number', step, value: n[key][i], min });
        inp.dataset.path = `${key}.${i}`;
        inp.oninput = () => {
          const v = parseFloat(inp.value);
          if (Number.isNaN(v)) return;
          n[key][i] = min !== undefined ? Math.max(min, v) : v;
          this.viewport.sync();
          this.uv.draw();
        };
        inp.onchange = () => this.commit();
        f.append(el('label', { class: 'axis-' + ax }, ax.toUpperCase()), inp);
      });
      return f;
    };
    root.append(vec('Pivot', 'pivot', 1));
    root.append(vec('Rotation°', 'rotation', 22.5));
    if (n.type === 'cube') {
      root.append(vec('From', 'from', 1));
      root.append(vec('Size', 'size', 1, 0));
      const infl = el('input', { type: 'number', step: 0.05, value: n.inflate || 0 });
      infl.dataset.path = 'inflate';
      infl.oninput = () => {
        const v = parseFloat(infl.value);
        if (Number.isNaN(v)) return;
        n.inflate = v;
        this.viewport.sync();
      };
      infl.onchange = () => this.commit();
      root.append(el('div', { class: 'field', title: 'Grows the block on every side without changing its texture size, like armour or a skin\'s second layer (Minecraft CubeDeformation). Typical: 0.25 or 0.5' },
        el('label', {}, 'Inflate'), infl, el('span', { class: 'hint' }, 'px, keeps UV size')));
      const uvf = el('div', { class: 'field vec' }, el('label', {}, 'UV offset'));
      ['u', 'v'].forEach((ax, i) => {
        const inp = el('input', { type: 'number', step: 1, min: 0, value: n.uv[i] });
        inp.dataset.path = `uv.${i}`;
        inp.oninput = () => {
          const v = parseInt(inp.value, 10);
          if (Number.isNaN(v)) return;
          n.uv[i] = Math.max(0, v);
          this.viewport.sync();
          this.uv.draw();
        };
        inp.onchange = () => this.commit();
        uvf.append(el('label', {}, ax.toUpperCase()), inp);
      });
      root.append(uvf);
      const mir = el('input', { type: 'checkbox', checked: !!n.mirror });
      mir.onchange = () => { n.mirror = mir.checked; this.commit(); };
      root.append(el('div', { class: 'field' }, el('label', {}, 'Mirror UV'), mir, el('span', { class: 'hint' }, 'flip texture across X')));
      const src = n.uvSource && this.doc.get(n.uvSource);
      if (src) {
        uvf.querySelectorAll('input').forEach((i) => { i.disabled = true; });
        root.append(el('div', { class: 'field' }, el('label', {}, 'UV shared'),
          el('span', { class: 'grow' }, `with "${src.name}"`),
          el('button', { title: 'Give this cube its own UV space', onclick: () => { delete n.uvSource; n.mirror = false; this.commit(); toast('Unlinked; run Auto UV pack to give it its own space'); } }, 'Unlink')));
      }
      const color = el('input', { type: 'color', value: n.color });
      color.oninput = () => {
        for (const id of this.selection) {
          const c = this.doc.get(id);
          if (c?.type === 'cube') c.color = color.value;
        }
        this.viewport.sync();
        this.renderOutliner();
      };
      color.onchange = () => this.commit();
      root.append(el('div', { class: 'field' }, el('label', {}, 'Base colour'), color));
    }
    const center = el('button', {
      title: 'Move the pivot to the centre of the cube without moving the geometry',
      onclick: () => {
        if (n.type !== 'cube' || n.rotation.some((r) => r)) return toast('Only for unrotated cubes');
        const c = n.from.map((f, i) => Math.round(f + n.size[i] / 2));
        n.pivot = n.pivot.map((p, i) => p + c[i]);
        n.from = n.from.map((f, i) => f - c[i]);
        this.commit();
      },
    }, 'Pivot to centre');
    const frame = el('button', { onclick: () => this.viewport.frameSelection() }, 'Frame (F)');
    const snapBtn = el('button', { title: 'Put the selection (and everything in selected groups) exactly on the pixel grid: whole-pixel sizes, corners on pixel corners', onclick: () => this.snapSelectionToPixels() }, 'Snap to pixels');
    root.append(el('div', { class: 'row-buttons' }, n.type === 'cube' ? center : null, snapBtn, frame));
  }

  readPath(n, path) {
    const [k, i] = path.split('.');
    return i === undefined ? n?.[k] ?? 0 : n?.[k]?.[+i];
  }

  // ------------------------------------------------------------------ reference images
  //
  // An imported image can be placed on any number of views. Each placement has its own
  // crop region, size, offset, opacity and flip, so one reference sheet containing the
  // front, side and top drawings can feed every locked view.

  async addReference() {
    const f = await io.openFile(IMAGE_FILTER, 'base64');
    if (!f) return;
    const ext = f.name.split('.').pop().toLowerCase();
    const mime = ext === 'jpg' ? 'image/jpeg' : `image/${ext}`;
    const dataURL = `data:${mime};base64,${f.data}`;
    const img = await loadImage(dataURL);
    const ref = { id: uid(), name: f.name, dataURL, imgW: img.width, imgH: img.height, placements: [] };
    this.refs.push(ref);
    this.addPlacement(ref);
  }

  newPlacement(ref, view, crop = null) {
    const [, , cw, ch] = crop || [0, 0, ref.imgW, ref.imgH];
    const width = cw <= 128 ? cw : 48;
    return {
      id: uid(), view, crop,
      width, offsetX: 0, offsetY: (width * ch) / cw / 2,
      opacity: 0.6, visible: true, flip: false, show3D: false, depth: 0,
    };
  }

  /** Add a placement of `ref` on the current locked view (or the first view it isn't on yet). */
  addPlacement(ref, from = null) {
    const used = new Set(ref.placements.map((p) => p.view));
    let view = this.viewport.view;
    if (!view || used.has(view)) view = Object.keys(VIEWS).find((v) => !used.has(v)) || 'front';
    const pl = from ? { ...JSON.parse(JSON.stringify(from)), id: uid(), view } : this.newPlacement(ref, view);
    ref.placements.push(pl);
    this.markDirty();
    this.viewport.syncRefs();
    this.renderRefs();
    if (this.viewport.view !== view) this.setView(view);
    return pl;
  }

  migrateRefs(refs) {
    return (refs || []).map((r) => {
      if (r.placements) return r;
      const { view, width, offsetX, offsetY, opacity, visible, show3D, depth, ...rest } = r;
      return { ...rest, placements: [{ id: uid(), view, crop: null, width, offsetX, offsetY, opacity, visible, flip: false, show3D, depth }] };
    });
  }

  /** Visual crop picker: drag a rectangle on the image. Resolves [x, y, w, h] in image pixels, null for full image, undefined if cancelled. */
  async pickCrop(ref, current) {
    const img = await loadImage(ref.dataURL);
    const scale = Math.min(620 / img.width, 420 / img.height, 8);
    const cv = el('canvas', { class: 'crop-canvas', width: Math.round(img.width * scale), height: Math.round(img.height * scale) });
    const ctx = cv.getContext('2d');
    let rect = current ? [...current] : null;
    const info = el('div', { class: 'hint' });
    const draw = () => {
      ctx.imageSmoothingEnabled = scale < 1;
      ctx.clearRect(0, 0, cv.width, cv.height);
      ctx.drawImage(img, 0, 0, cv.width, cv.height);
      if (rect) {
        const [x, y, w, h] = rect.map((v) => v * scale);
        ctx.fillStyle = 'rgba(0,0,0,0.55)';
        ctx.fillRect(0, 0, cv.width, y);
        ctx.fillRect(0, y + h, cv.width, cv.height - y - h);
        ctx.fillRect(0, y, x, h);
        ctx.fillRect(x + w, y, cv.width - x - w, h);
        ctx.strokeStyle = '#ffa53d';
        ctx.lineWidth = 2;
        ctx.strokeRect(x, y, w, h);
        info.textContent = `Region: x ${rect[0]}, y ${rect[1]}, ${rect[2]} x ${rect[3]} px`;
      } else info.textContent = 'Whole image. Drag to select the part of the sheet for this view.';
    };
    const toImg = (e) => {
      const r = cv.getBoundingClientRect();
      return [
        Math.max(0, Math.min(img.width, Math.round(((e.clientX - r.left) / r.width) * img.width))),
        Math.max(0, Math.min(img.height, Math.round(((e.clientY - r.top) / r.height) * img.height))),
      ];
    };
    let start = null;
    cv.onpointerdown = (e) => { cv.setPointerCapture(e.pointerId); start = toImg(e); };
    cv.onpointermove = (e) => {
      if (!start) return;
      const p = toImg(e);
      const x = Math.min(start[0], p[0]), y = Math.min(start[1], p[1]);
      const w = Math.abs(p[0] - start[0]), h = Math.abs(p[1] - start[1]);
      if (w >= 1 && h >= 1) rect = [x, y, w, h];
      draw();
    };
    cv.onpointerup = () => { start = null; };
    draw();
    const full = el('button', { onclick: () => { rect = null; draw(); } }, 'Whole image');
    const r = await modal('Choose the region for this view', el('div', {}, cv, info, el('div', { class: 'row-buttons' }, full)), [
      { label: 'Cancel', value: 'cancel' },
      { label: 'Use region', value: 'ok', primary: true },
    ]);
    if (r !== 'ok') return undefined;
    return rect;
  }

  renderRefs() {
    const root = $('refs');
    root.replaceChildren();
    const upd = () => { this.viewport.syncRefs(); this.markDirty(); };
    for (const ref of this.refs) {
      const delImg = el('button', {
        title: 'Remove this image and all its views',
        onclick: () => { this.refs = this.refs.filter((r) => r !== ref); upd(); this.renderRefs(); },
      }, '✕');
      const card = el('div', { class: 'card' },
        el('div', { class: 'card-head' }, el('img', { class: 'thumb', src: ref.dataURL }),
          el('div', { class: 'grow' }, el('div', { title: ref.name }, ref.name), el('div', { class: 'memory-meta' }, `${ref.imgW || '?'}x${ref.imgH || '?'} · ${ref.placements.length} view(s)`)),
          delImg),
        el('div', { class: 'row-buttons' }, el('button', { title: 'Use this image on another view (with its own crop and placement)', onclick: () => this.addPlacement(ref) }, '+ Use on another view')));
      for (const pl of ref.placements) {
        const num = (label, key, step) => {
          const i = el('input', { type: 'number', step, value: pl[key] });
          i.oninput = () => { const v = parseFloat(i.value); if (!Number.isNaN(v)) { pl[key] = v; upd(); } };
          return el('div', { class: 'field' }, el('label', {}, label), i);
        };
        const viewSel = el('select', {}, Object.entries(VIEWS).map(([k, v]) => el('option', { value: k }, v.label)));
        viewSel.value = pl.view;
        viewSel.onchange = () => { pl.view = viewSel.value; upd(); this.renderRefs(); };
        const go = el('button', { title: 'Switch to this view', onclick: () => this.setView(pl.view) }, 'Go');
        const op = el('input', { type: 'range', min: 0, max: 1, step: 0.05, value: pl.opacity });
        op.oninput = () => { pl.opacity = parseFloat(op.value); upd(); };
        const chk = (key, label, rerender) => {
          const c = el('input', { type: 'checkbox', checked: pl[key] });
          c.onchange = () => { pl[key] = c.checked; upd(); if (rerender) this.renderRefs(); };
          return el('label', { class: 'muted' }, c, ' ' + label + ' ');
        };
        const crop = pl.crop ? `${pl.crop[2]}x${pl.crop[3]} @ ${pl.crop[0]},${pl.crop[1]}` : 'whole image';
        const cropBtn = el('button', {
          onclick: async () => {
            const r = await this.pickCrop(ref, pl.crop);
            if (r === undefined) return;
            const oldW = pl.crop ? pl.crop[2] : ref.imgW;
            const oneToOne = Math.abs(pl.width - oldW) < 1e-6;
            pl.crop = r;
            const [, , cw, ch] = r || [0, 0, ref.imgW, ref.imgH];
            if (oneToOne || cw <= 128) pl.width = cw;
            pl.offsetY = (pl.width * ch) / cw / 2;
            upd();
            this.renderRefs();
          },
        }, 'Crop…');
        const oneToOne = el('button', {
          title: 'One image pixel = one model pixel',
          onclick: () => { pl.width = pl.crop ? pl.crop[2] : ref.imgW; upd(); this.renderRefs(); },
        }, '1:1');
        const dup = el('button', { title: 'Duplicate onto another view', onclick: () => this.addPlacement(ref, pl) }, '⧉');
        const del = el('button', {
          title: 'Remove this view',
          onclick: () => {
            ref.placements = ref.placements.filter((p) => p !== pl);
            if (!ref.placements.length) this.refs = this.refs.filter((r) => r !== ref);
            upd();
            this.renderRefs();
          },
        }, '✕');
        card.append(el('div', { class: 'ref-pl' + (this.viewport.view === pl.view ? ' current' : '') },
          el('div', { class: 'card-head' }, viewSel, go, el('span', { class: 'grow' }), dup, del),
          el('div', { class: 'field' }, el('label', {}, 'Region'), el('span', { class: 'grow muted' }, crop), cropBtn),
          el('div', { class: 'field' }, el('label', {}, 'Width (px)'), num('', 'width', 1).lastChild, oneToOne),
          num('Offset X', 'offsetX', 0.5),
          num('Offset Y', 'offsetY', 0.5),
          el('div', { class: 'field' }, el('label', {}, 'Opacity'), op),
          el('div', { class: 'row-buttons' }, chk('visible', 'Visible'), chk('flip', 'Flip'), chk('show3D', 'In 3D', true)),
          pl.show3D ? num('3D depth', 'depth', 1) : null));
      }
      root.append(card);
    }
  }

  // ------------------------------------------------------------------ texture panel

  renderTexturePanel() {
    $('texW').value = String(this.tex.width);
    $('texH').value = String(this.tex.height);
    const root = $('memories');
    root.replaceChildren();
    if (!this.tex.memories.length) root.append(el('p', { class: 'hint' }, 'No memories saved yet.'));
    for (const mem of this.tex.memories) {
      const apply = el('button', {
        title: 'Load this texture and move matching cubes back to the UVs it was painted for',
        onclick: async () => {
          const n = await applyMemory(mem, this.doc.cubes(), this.tex);
          this.commit();
          this.uv.fit();
          toast(`Applied "${mem.name}" – ${n} cube(s) matched`);
        },
      }, 'Apply');
      const rename = el('button', {
        onclick: async () => {
          const name = await promptText('Rename memory', 'Name', mem.name);
          if (name) { mem.name = name; this.markDirty(); this.renderTexturePanel(); }
        },
      }, 'Rename');
      const del = el('button', {
        onclick: async () => {
          if (await confirmDialog('Delete memory', `Delete "${mem.name}"?`, 'Delete')) {
            this.tex.memories = this.tex.memories.filter((m) => m !== mem);
            this.markDirty();
            this.renderTexturePanel();
          }
        },
      }, 'Delete');
      const count = Object.keys(mem.entries).length;
      root.append(el('div', { class: 'card' },
        el('div', { class: 'card-head' }, el('img', { class: 'thumb', src: mem.dataURL }),
          el('div', { class: 'grow' }, el('div', {}, mem.name), el('div', { class: 'memory-meta' }, `${mem.width}x${mem.height} · ${count} UV(s) · ${new Date(mem.created).toLocaleString()}`))),
        el('div', { class: 'row-buttons' }, apply, rename, del)));
    }
  }

  async runAutoUV() {
    const cubes = this.doc.cubes();
    if (!cubes.length) return toast('Nothing to pack');
    try {
      syncLinkedUVs(this.doc);
      const r = await autoPack(cubes.filter((c) => !c.uvSource), this.tex, { fillNew: this.settings.fillNew });
      this.commit();
      this.uv.fit();
      toast(`Packed ${cubes.length} cube(s) into ${r.width}x${r.height}` + (r.restored ? ` – kept texture for ${r.restored}` : '') + (r.fresh ? `, ${r.fresh} new` : ''));
    } catch (e) {
      toast(e.message, 'error');
    }
  }

  async saveMemory() {
    const name = await promptText('Save texture to memory', 'Name', `Texture ${this.tex.memories.length + 1}`);
    if (!name) return;
    if (!Object.keys(this.tex.layout).length) this.tex.recordLayout(this.doc.cubes());
    this.tex.snapshotMemory(name, this.doc.cubes());
    this.markDirty();
    toast(`Saved "${name}"`);
  }

  async importPng() {
    const f = await io.openFile(PNG_FILTER, 'base64');
    if (!f) return;
    const img = await loadImage('data:image/png;base64,' + f.data);
    this.tex.setImage(img);
    // assume the imported texture was painted for the current UV layout
    this.tex.recordLayout(this.doc.cubes());
    this.settings.texturePreview = true;
    $('texturePreview').checked = true;
    this.commit();
    this.viewport.sync();
    this.uv.fit();
    toast(`Imported ${f.name} (${img.width}x${img.height})`);
  }

  async exportPng(defaultName) {
    return io.saveFile(defaultName || `${this.baseName()}.png`, PNG_FILTER, io.dataURLToBase64(this.tex.toDataURL()), 'base64');
  }

  // ------------------------------------------------------------------ project files

  baseName() {
    return (this.fileName || 'model').replace(/\.[^.]+$/, '');
  }

  serializeProject() {
    return JSON.stringify({
      format: 'dragdrop3d',
      version: 1,
      doc: this.doc.serialize(),
      texture: this.tex.serialize(),
      refs: this.refs,
      settings: { defaultDepth: this.settings.defaultDepth, opacity: this.settings.opacity, texturePreview: this.settings.texturePreview, refBlock: this.settings.refBlock, refBlockPos: this.settings.refBlockPos },
    });
  }

  async loadProject(text, name, path) {
    let data;
    try {
      data = JSON.parse(text);
      if (data.format !== 'dragdrop3d') throw new Error('Not a DragAndDrop3D project');
    } catch (e) {
      toast('Could not open file: ' + e.message, 'error');
      return;
    }
    this.doc.load(data.doc);
    await this.tex.load(data.texture);
    this.refs = this.migrateRefs(data.refs);
    Object.assign(this.settings, data.settings || {});
    this.syncSettingInputs();
    this.selection = [];
    this.filePath = path;
    this.fileName = name;
    this.dirty = false;
    this.history.reset();
    this.viewport.syncRefs();
    this.renderRefs();
    this.refreshAll();
    this.renderTexturePanel();
    this.updateTitle();
    this.viewport.frameSelection();
    toast(`Opened ${name}`);
  }

  async confirmDiscard() {
    if (!this.dirty) return true;
    return confirmDialog('Unsaved changes', 'Discard unsaved changes to the current project?', 'Discard');
  }

  async newProject(force = false) {
    if (!force && !(await this.confirmDiscard())) return;
    this.doc.clear();
    this.tex.memories = [];
    this.tex.layout = {};
    this.tex.resize(64, 64, false);
    this.tex.clear();
    this.refs = [];
    this.selection = [];
    this.filePath = null;
    this.fileName = null;
    this.dirty = false;
    this.history.reset();
    this.viewport.syncRefs();
    this.renderRefs();
    this.refreshAll();
    this.renderTexturePanel();
    this.updateTitle();
  }

  async openProject() {
    if (!(await this.confirmDiscard())) return;
    const f = await io.openFile(PROJECT_FILTER, 'utf8');
    if (f) await this.loadProject(f.data, f.name, f.path);
  }

  async saveProject(saveAs = false) {
    const data = this.serializeProject();
    let r;
    if (!saveAs && this.filePath && io.isDesktop) r = await io.writePath(this.filePath, data);
    else r = await io.saveFile(this.fileName || 'model.dd3d', PROJECT_FILTER, data);
    if (!r) return false;
    this.filePath = r.path;
    this.fileName = r.name;
    this.dirty = false;
    this.updateTitle();
    toast(`Saved ${r.name}`);
    return true;
  }

  // ------------------------------------------------------------------ export

  async exportAs(kind) {
    $('exportMenu').classList.remove('open');
    if (!this.doc.cubes().length) return toast('Nothing to export', 'error');
    const base = this.baseName();
    try {
      if (kind === 'png') return void (await this.exportPng());
      if (kind === 'java') return void (await this.exportJavaDialog(base));
      if (kind === 'json') return void (await this.exportJsonDialog(base));
      if (kind === 'bbmodel') {
        const text = exportBBModel(this.doc, this.tex, { name: base, textureName: base });
        const r = await io.saveFile(`${base}.bbmodel`, [{ name: 'Blockbench model', extensions: ['bbmodel'] }], text);
        if (r) toast(`Exported ${r.name}`);
        return;
      }
      if (kind === 'fbx') {
        const texName = `${base}.png`;
        const text = exportFBX(this.doc, this.tex, { textureFile: this.tex.hasImage ? texName : null });
        const r = await io.saveFile(`${base}.fbx`, [{ name: 'FBX', extensions: ['fbx'] }], text);
        if (!r) return;
        if (this.tex.hasImage) await io.saveSibling(r.path, texName, io.dataURLToBase64(this.tex.toDataURL()), 'base64');
        toast(`Exported ${r.name}` + (this.tex.hasImage ? ` and ${texName}` : ''));
      }
    } catch (e) {
      console.error(e);
      toast('Export failed: ' + e.message, 'error');
    }
  }

  async exportJavaDialog(base) {
    const className = el('input', { type: 'text', value: toClassName(base) });
    const modid = el('input', { type: 'text', value: this.exportPrefs?.modid || 'modid' });
    const ver = el('select', {}, Object.entries(JAVA_VERSIONS).map(([k, v]) => el('option', { value: k }, v)));
    ver.value = this.exportPrefs?.javaVersion || '1.17';
    const png = el('input', { type: 'checkbox', checked: this.tex.hasImage });
    const body = el('div', {},
      el('div', { class: 'field' }, el('label', {}, 'Class name'), className),
      el('div', { class: 'field' }, el('label', {}, 'Mod id'), modid),
      el('div', { class: 'field' }, el('label', {}, 'Minecraft'), ver),
      el('label', { class: 'check' }, png, ' Also save the texture PNG next to it'),
      el('p', { class: 'hint' }, 'Exports a LayerDefinition-based EntityModel (Mojang mappings). Texture size and UV offsets come from the Texture / UV workspace.'));
    if (!(await modal('Export Java entity model', body, [{ label: 'Cancel', value: false }, { label: 'Export', value: true, primary: true }]))) return;
    this.exportPrefs = { ...this.exportPrefs, modid: modid.value, javaVersion: ver.value };
    const text = exportJava(this.doc, this.tex, { className: className.value, modid: modid.value, version: ver.value, layer: base.toLowerCase() });
    const r = await io.saveFile(`${className.value || 'CustomModel'}.java`, [{ name: 'Java source', extensions: ['java'] }], text);
    if (!r) return;
    if (png.checked) await io.saveSibling(r.path, `${base.toLowerCase()}.png`, io.dataURLToBase64(this.tex.toDataURL()), 'base64');
    toast(`Exported ${r.name}`);
  }

  async exportJsonDialog(base) {
    const texPath = el('input', { type: 'text', value: this.exportPrefs?.jsonTexture || `modid:block/${base.toLowerCase()}` });
    const png = el('input', { type: 'checkbox', checked: this.tex.hasImage });
    const body = el('div', {},
      el('div', { class: 'field' }, el('label', {}, 'Texture'), texPath),
      el('label', { class: 'check' }, png, ' Also save the texture PNG next to it'),
      el('p', { class: 'hint' }, 'The workspace centre maps to the block centre (8, 0, 8). Each element keeps the entity box-UV mapping.'));
    if (!(await modal('Export block / item model', body, [{ label: 'Cancel', value: false }, { label: 'Export', value: true, primary: true }]))) return;
    this.exportPrefs = { ...this.exportPrefs, jsonTexture: texPath.value };
    const { text, warnings } = exportBlockJson(this.doc, this.tex, { texture: texPath.value });
    const r = await io.saveFile(`${base.toLowerCase()}.json`, [{ name: 'JSON model', extensions: ['json'] }], text);
    if (!r) return;
    const texFile = texPath.value.split('/').pop() + '.png';
    if (png.checked) await io.saveSibling(r.path, texFile, io.dataURLToBase64(this.tex.toDataURL()), 'base64');
    if (warnings.length) {
      await modal('Exported with warnings', el('div', {}, el('p', {}, `${r.name} was saved, but:`), el('ul', {}, warnings.map((w) => el('li', {}, w)))));
    } else toast(`Exported ${r.name}`);
  }

  // ------------------------------------------------------------------ bindings

  syncSettingInputs() {
    $('snap').checked = this.settings.snap;
    $('rotSnap').value = String(this.settings.rotSnap);
    $('localSpace').checked = this.settings.localSpace;
    $('opacity').value = this.settings.opacity;
    $('texturePreview').checked = this.settings.texturePreview;
    $('defaultDepth').value = this.settings.defaultDepth;
    $('showNets').checked = this.settings.showNets;
    $('fillNew').checked = this.settings.fillNew;
    $('refBlock').checked = this.settings.refBlock;
    $('refBlockPos').value = this.settings.refBlockPos;
    this.viewport.updateRefBlock();
  }

  bindToolbar() {
    const actions = {
      new: () => this.newProject(),
      open: () => this.openProject(),
      save: () => this.saveProject(false),
      saveAs: () => this.saveProject(true),
      undo: () => this.undo(),
      redo: () => this.redo(),
      addCube: () => this.addCube(),
      addGroup: () => this.addGroup(),
      groupSel: () => this.groupSelection(),
      duplicate: () => this.duplicateSelection(),
      delete: () => this.deleteSelection(),
      addRef: () => this.addReference(),
      autoUV: () => this.runAutoUV(),
      fillColors: () => {
        this.tex.recordLayout(this.doc.cubes().filter((c) => !c.uvSource));
        this.tex.fillColors(this.doc.cubes());
        this.commit();
      },
      clearTex: () => {
        this.tex.clear();
        this.tex.layout = {};
        this.tex.changed();
        this.commit();
      },
      mirrorX: () => this.mirrorSelection(0),
      mirrorY: () => this.mirrorSelection(1),
      mirrorZ: () => this.mirrorSelection(2),
      importPng: () => this.importPng(),
      exportPng: () => this.exportPng(),
      saveMemory: () => this.saveMemory(),
      fitUV: () => this.uv.fit(),
    };
    document.querySelectorAll('[data-action]').forEach((b) => b.addEventListener('click', () => actions[b.dataset.action]()));
    document.querySelectorAll('[data-tool]').forEach((b) => b.addEventListener('click', () => this.setTool(b.dataset.tool)));
    document.querySelectorAll('[data-view]').forEach((b) => b.addEventListener('click', () => this.setView(b.dataset.view)));
    document.querySelectorAll('[data-mode]').forEach((b) => b.addEventListener('click', () => this.setMode(b.dataset.mode)));
    document.querySelectorAll('[data-uvtool]').forEach((b) => b.addEventListener('click', () => this.setUVTool(b.dataset.uvtool)));
    document.querySelectorAll('[data-export]').forEach((b) => b.addEventListener('click', () => this.exportAs(b.dataset.export)));
    $('exportBtn').addEventListener('click', (e) => {
      e.stopPropagation();
      $('exportMenu').classList.toggle('open');
    });
    document.addEventListener('click', () => $('exportMenu').classList.remove('open'));

    const s = this.settings;
    $('snap').onchange = (e) => { s.snap = e.target.checked; this.viewport.syncSelection(); };
    $('rotSnap').onchange = (e) => { s.rotSnap = parseFloat(e.target.value); this.viewport.syncSelection(); };
    $('localSpace').onchange = (e) => { s.localSpace = e.target.checked; this.viewport.syncSelection(); };
    $('opacity').oninput = (e) => { s.opacity = parseFloat(e.target.value); this.viewport.sync(); };
    $('texturePreview').onchange = (e) => { s.texturePreview = e.target.checked; this.viewport.sync(); this.uv.draw(); };
    $('defaultDepth').onchange = (e) => { s.defaultDepth = Math.max(0, parseFloat(e.target.value) || 0); };
    $('showNets').onchange = (e) => { s.showNets = e.target.checked; this.uv.draw(); };
    $('fillNew').onchange = (e) => { s.fillNew = e.target.checked; };
    $('refBlock').onchange = (e) => { s.refBlock = e.target.checked; this.viewport.updateRefBlock(); };
    $('refBlockPos').onchange = (e) => { s.refBlockPos = e.target.value; s.refBlock = true; $('refBlock').checked = true; this.viewport.updateRefBlock(); };
    $('carry').onchange = (e) => { this.uv.carry = e.target.checked; };
    $('paintColor').oninput = (e) => { this.uv.paintColor = e.target.value; };

    for (const id of ['texW', 'texH']) {
      const sel = $(id);
      for (const n of CANVAS_SIZES) sel.append(el('option', { value: n }, n));
      sel.onchange = () => {
        this.tex.resize(parseInt($('texW').value, 10), parseInt($('texH').value, 10), true);
        this.commit();
        this.viewport.sync();
        this.uv.fit();
      };
    }
  }

  bindPanels() {
    const ol = $('outliner');
    ol.addEventListener('dragover', (e) => { e.preventDefault(); ol.classList.add('drop-root'); });
    ol.addEventListener('dragleave', () => ol.classList.remove('drop-root'));
    ol.addEventListener('drop', (e) => {
      e.preventDefault();
      ol.classList.remove('drop-root');
      this.dropNodes(null, -1);
    });
  }

  bindKeys() {
    // Ctrl+Z = undo and Ctrl+R (also Ctrl+Y / Ctrl+Shift+Z) = redo work everywhere,
    // including while a text field has focus.
    document.addEventListener('keydown', (e) => {
      if (!(e.ctrlKey || e.metaKey) || e.altKey) return;
      const k = e.key.toLowerCase();
      const isUndo = k === 'z' && !e.shiftKey;
      const isRedo = k === 'r' || k === 'y' || (k === 'z' && e.shiftKey);
      if (!isUndo && !isRedo) return;
      e.preventDefault();
      e.stopImmediatePropagation();
      if (document.querySelector('.modal-backdrop') || this.viewport.tc.dragging || this.uv.drag) return;
      if (isUndo) this.undo();
      else this.redo();
    }, true);
    document.addEventListener('keydown', (e) => {
      const t = e.target;
      if (t.tagName === 'INPUT' || t.tagName === 'SELECT' || t.tagName === 'TEXTAREA') return;
      if (document.querySelector('.modal-backdrop')) return;
      const ctrl = e.ctrlKey || e.metaKey;
      const k = e.key.toLowerCase();
      const code = e.code;
      const digit = code.startsWith('Numpad') ? code.slice(6) : code.startsWith('Digit') ? code.slice(5) : null;
      let handled = true;
      if (ctrl && k === 's') this.saveProject(e.shiftKey);
      else if (ctrl && k === 'o') this.openProject();
      else if (ctrl && k === 'n') this.newProject();
      else if (ctrl && k === 'd') this.duplicateSelection();
      else if (ctrl && k === 'g') this.groupSelection();
      else if (ctrl && k === 'a') this.select(this.doc.ordered().map((n) => n.id));
      else if (digit === '1') this.setView(ctrl ? 'back' : 'front');
      else if (digit === '3') this.setView(ctrl ? 'left' : 'right');
      else if (digit === '7') this.setView(ctrl ? 'bottom' : 'top');
      else if (digit === '5' || digit === '0') this.setView('free');
      else if (ctrl) handled = false;
      else if (k === 'v' || k === 'q') this.setTool('select');
      else if (k === 'w' || k === 'g') this.setTool('move');
      else if (k === 'e') this.setTool('rotate');
      else if (k === 'r' || k === 's') this.setTool('scale');
      else if (k === 'b') this.setTool('box');
      else if (k === 'p') this.setTool('point');
      else if (k === 'f') this.viewport.frameSelection();
      else if (k === 't') { this.settings.texturePreview = !this.settings.texturePreview; $('texturePreview').checked = this.settings.texturePreview; this.viewport.sync(); }
      else if (k === 'delete' || k === 'backspace') this.deleteSelection();
      else if (k === 'escape') {
        if (this.viewport.toolState) this.viewport.cancelTool();
        else this.select([]);
      } else handled = false;
      if (handled) e.preventDefault();
    });
  }

  bindNative() {
    const api = globalThis.nativeApi;
    if (!api) {
      window.addEventListener('beforeunload', (e) => {
        if (this.dirty) e.preventDefault();
      });
      return;
    }
    api.onRequestClose(async () => {
      if (!this.dirty) return api.confirmClose();
      const r = await modal('Unsaved changes', el('p', {}, 'Save changes before closing?'), [
        { label: 'Cancel', value: 'cancel' },
        { label: "Don't save", value: 'discard' },
        { label: 'Save', value: 'save', primary: true },
      ]);
      if (r === 'discard') api.confirmClose();
      else if (r === 'save' && (await this.saveProject(false))) api.confirmClose();
    });
    const openPath = async (p) => {
      if (!(await this.confirmDiscard())) return;
      const f = await io.readPath(p, 'utf8');
      await this.loadProject(f.data, f.name, f.path);
    };
    api.onOpenPath(openPath);
    api.initialPath().then((p) => p && openPath(p));
  }
}

function toClassName(base) {
  const s = base.replace(/[^A-Za-z0-9]+(.)?/g, (_m, c) => (c ? c.toUpperCase() : '')).replace(/^[^A-Za-z]+/, '');
  return (s.charAt(0).toUpperCase() + s.slice(1) || 'Custom') + 'Model';
}

window.app = new App();
