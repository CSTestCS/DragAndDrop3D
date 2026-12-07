// Blockbench project export (.bbmodel, "Modded Entity" format with box UV).
// Blockbench stores absolute coordinates as if every parent rotation were zero, so
// positions are accumulated pivots.
import { cubeUVRects } from '../uv.js';
import { uid } from '../model.js';

const r4 = (x) => {
  const v = Math.round(x * 10000) / 10000;
  return Object.is(v, -0) ? 0 : v;
};
const add = (a, b) => [a[0] + b[0], a[1] + b[1], a[2] + b[2]];

export function exportBBModel(doc, tex, opts = {}) {
  const name = opts.name || 'model';
  const elements = [];
  const W = tex.width, H = tex.height;

  const cubeEl = (cube, base) => {
    const origin = add(base, cube.pivot);
    const from = add(origin, cube.from);
    const to = add(from, cube.size);
    const faces = {};
    const rects = cubeUVRects(cube);
    for (const f of ['north', 'east', 'south', 'west', 'up', 'down']) faces[f] = { uv: rects[f].map(r4), texture: tex.hasImage ? 0 : null };
    const el = {
      name: cube.name,
      box_uv: true,
      rescale: false,
      locked: false,
      light_emission: 0,
      render_order: 'default',
      allow_mirror_modeling: true,
      from: from.map(r4),
      to: to.map(r4),
      autouv: 0,
      color: 0,
      origin: origin.map(r4),
      uv_offset: cube.uv.map(Math.round),
      mirror_uv: !!cube.mirror,
      inflate: cube.inflate || 0,
      faces,
      type: 'cube',
      uuid: cube.id,
    };
    if (cube.rotation.some((r) => r !== 0)) el.rotation = cube.rotation.map(r4);
    if (!cube.visible) el.visibility = false;
    elements.push(el);
    return cube.id;
  };

  const groupEl = (group, base) => {
    const origin = add(base, group.pivot);
    return {
      name: group.name,
      origin: origin.map(r4),
      rotation: group.rotation.map(r4),
      color: 0,
      uuid: group.id,
      export: true,
      mirror_uv: false,
      isOpen: true,
      locked: false,
      visibility: group.visible,
      autouv: 0,
      children: group.children.map((id) => outline(doc.get(id), origin)),
    };
  };

  const outline = (node, base) => (node.type === 'group' ? groupEl(node, base) : cubeEl(node, base));
  const outliner = doc.roots.map((id) => outline(doc.get(id), [0, 0, 0]));

  const textures = [];
  if (tex.hasImage) {
    textures.push({
      path: '',
      name: (opts.textureName || name) + '.png',
      folder: '',
      namespace: '',
      id: '0',
      width: W,
      height: H,
      uv_width: W,
      uv_height: H,
      particle: false,
      use_as_default: false,
      layers_enabled: false,
      render_mode: 'default',
      render_sides: 'auto',
      frame_time: 1,
      frame_order_type: 'loop',
      frame_order: '',
      frame_interpolate: false,
      visible: true,
      internal: true,
      saved: false,
      uuid: uid(),
      source: tex.toDataURL(),
    });
  }

  const project = {
    meta: { format_version: '4.10', model_format: 'modded_entity', box_uv: true },
    name,
    model_identifier: '',
    modded_entity_entity_class: '',
    modded_entity_version: 'Fabric 1.17+',
    modded_entity_flip_y: true,
    visible_box: [1, 1, 0],
    variable_placeholders: '',
    variable_placeholder_buttons: [],
    timeline_setups: [],
    unhandled_root_fields: {},
    resolution: { width: W, height: H },
    elements,
    outliner,
    textures,
  };
  return JSON.stringify(project, null, '\t');
}
