// Minecraft block / item JSON model export.
// Block model space is 0..16 with the block centred on x/z = 8; the workspace centre maps there.
import * as THREE from 'three';
import { cubeUVRects } from '../uv.js';

const DEG = Math.PI / 180;
const ALLOWED = [-45, -22.5, 0, 22.5, 45];
const r4 = (x) => {
  const v = Math.round(x * 10000) / 10000;
  return Object.is(v, -0) ? 0 : v;
};

export function exportBlockJson(doc, tex, opts = {}) {
  const texturePath = opts.texture || 'modid:block/texture';
  const W = tex.width, H = tex.height;
  const warnings = [];
  const elements = [];
  for (const cube of doc.cubes()) {
    const m = doc.worldMatrix(cube.id);
    const t = new THREE.Vector3(), q = new THREE.Quaternion(), s = new THREE.Vector3();
    m.decompose(t, q, s);
    const e = new THREE.Euler().setFromQuaternion(q, 'ZYX');
    const angles = [e.x / DEG, e.y / DEG, e.z / DEG].map((a) => (Math.abs(a) < 1e-3 ? 0 : a));
    const nonzero = angles.map((a, i) => [a, i]).filter(([a]) => a !== 0);
    let rotation;
    if (nonzero.length) {
      if (nonzero.length > 1) warnings.push(`"${cube.name}" is rotated on more than one axis; only the largest rotation was kept (JSON models allow a single axis).`);
      const [a, i] = nonzero.sort((x, y) => Math.abs(y[0]) - Math.abs(x[0]))[0];
      if (!ALLOWED.some((v) => Math.abs(v - a) < 1e-3)) warnings.push(`"${cube.name}" uses a ${r4(a)}° rotation; vanilla block models traditionally only accept -45, -22.5, 0, 22.5 or 45.`);
      rotation = { angle: r4(a), axis: 'xyz'[i], origin: [r4(t.x + 8), r4(t.y), r4(t.z + 8)] };
    }
    // JSON models have no inflate, so it is baked into the element bounds
    const g = cube.inflate || 0;
    const from = [t.x + cube.from[0] + 8 - g, t.y + cube.from[1] - g, t.z + cube.from[2] + 8 - g].map(r4);
    const to = [from[0] + cube.size[0] + 2 * g, from[1] + cube.size[1] + 2 * g, from[2] + cube.size[2] + 2 * g].map(r4);
    if ([...from, ...to].some((v) => v < -16 || v > 32)) warnings.push(`"${cube.name}" extends outside the -16..32 range allowed for block models.`);
    const faces = {};
    const rects = cubeUVRects(cube);
    for (const name of ['north', 'east', 'south', 'west', 'up', 'down']) {
      const [u1, v1, u2, v2] = rects[name];
      faces[name] = { uv: [r4((u1 * 16) / W), r4((v1 * 16) / H), r4((u2 * 16) / W), r4((v2 * 16) / H)], texture: '#0' };
    }
    const el = { name: cube.name, from, to };
    if (rotation) el.rotation = rotation;
    el.faces = faces;
    elements.push(el);
  }
  const model = {
    credit: 'Made with DragAndDrop3D',
    texture_size: [W, H],
    textures: { 0: texturePath, particle: texturePath },
    elements,
  };
  return { text: stringifyModel(model), warnings };
}

// Compact JSON: arrays of numbers on one line, like Blockbench output.
function stringifyModel(obj) {
  const s = JSON.stringify(obj, null, '\t');
  return s.replace(/\[\s+([-0-9.,\s]+?)\s+\]/g, (_m, inner) => '[' + inner.split(',').map((x) => x.trim()).join(', ') + ']');
}
