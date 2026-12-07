import { test } from 'node:test';
import assert from 'node:assert/strict';
import { SceneDoc, makeCube, makeGroup, History } from '../src/model.js';
import { packRects, footprint, boxUVFaces } from '../src/uv.js';
import { exportJava } from '../src/exporters/java.js';
import { exportBlockJson } from '../src/exporters/blockjson.js';
import { exportBBModel } from '../src/exporters/bbmodel.js';
import { exportFBX } from '../src/exporters/fbx.js';
import { cubeFaces, quadOrder } from '../src/geometry.js';

const tex = { width: 64, height: 32, hasImage: false, toDataURL: () => 'data:image/png;base64,' };

function sampleDoc() {
  const doc = new SceneDoc();
  const body = doc.add(makeGroup({ name: 'body', pivot: [0, 12, 0] }));
  doc.add(makeCube({ name: 'torso', pivot: [0, 0, 0], from: [-4, 0, -2], size: [8, 12, 4], uv: [16, 16] }), body.id);
  const head = doc.add(makeGroup({ name: 'head', pivot: [0, 12, 0], rotation: [10, 0, 0] }), body.id);
  doc.add(makeCube({ name: 'skull', from: [-4, 0, -4], size: [8, 8, 8], uv: [0, 0] }), head.id);
  doc.add(makeCube({ name: 'horn', pivot: [2, 2, 0], rotation: [0, 0, 22.5], from: [0, 0, -1], size: [1, 4, 2], uv: [40, 0] }));
  return doc;
}

test('box UV footprint and faces', () => {
  assert.deepEqual(footprint([8, 8, 8]), [32, 16]);
  assert.deepEqual(footprint([8, 12, 4]), [24, 16]);
  const f = boxUVFaces([8, 8, 8], [0, 0]);
  assert.deepEqual(f.north, [8, 8, 16, 16]);
  assert.deepEqual(f.up, [16, 8, 8, 0]);
  assert.deepEqual(f.down, [24, 0, 16, 8]);
  assert.deepEqual(f.south, [24, 8, 32, 16]);
});

test('cube faces wind outward', () => {
  const c = makeCube({ from: [0, 0, 0], size: [2, 3, 4] });
  for (const f of cubeFaces(c)) {
    const o = quadOrder(f);
    const p = o.map((i) => f.corners[i]);
    const a = p[1].map((v, i) => v - p[0][i]), b = p[2].map((v, i) => v - p[0][i]);
    const n = [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
    assert.ok(n[0] * f.normal[0] + n[1] * f.normal[1] + n[2] * f.normal[2] > 0, f.name);
  }
});

test('packer: no overlaps, in bounds, power-of-two canvas', () => {
  const sizes = [];
  for (let i = 0; i < 40; i++) sizes.push({ w: 2 + ((i * 7) % 19), h: 2 + ((i * 5) % 11) });
  const r = packRects(sizes);
  assert.ok([4, 8, 16, 32, 64, 128, 256].includes(r.width) && [4, 8, 16, 32, 64, 128, 256].includes(r.height));
  const rects = r.positions.map((p, i) => ({ ...p, ...sizes[i] }));
  for (const a of rects) {
    assert.ok(a.x >= 0 && a.y >= 0 && a.x + a.w <= r.width && a.y + a.h <= r.height);
    for (const b of rects) {
      if (a === b) continue;
      assert.ok(a.x >= b.x + b.w || b.x >= a.x + a.w || a.y >= b.y + b.h || b.y >= a.y + a.h, 'overlap');
    }
  }
  // head (32x16) + body (24x16) stack into 32x32
  const s = packRects([{ w: 32, h: 16 }, { w: 24, h: 16 }]);
  assert.equal(s.width * s.height, 32 * 32);
});

test('java export', () => {
  const java = exportJava(sampleDoc(), tex, { className: 'TestModel', modid: 'demo' });
  assert.match(java, /public class TestModel<T extends Entity> extends EntityModel<T>/);
  assert.match(java, /PartDefinition body = partdefinition\.addOrReplaceChild\("body", CubeListBuilder\.create\(\)\.texOffs\(16, 16\)\.addBox\(-4\.0F, -12\.0F, -2\.0F, 8\.0F, 12\.0F, 4\.0F, new CubeDeformation\(0\.0F\)\), PartPose\.offset\(0\.0F, 12\.0F, 0\.0F\)\);/);
  assert.match(java, /PartDefinition head = body\.addOrReplaceChild\("head", .*PartPose\.offsetAndRotation\(0\.0F, -12\.0F, 0\.0F, -0\.1745F, 0\.0F, 0\.0F\)\);/s);
  assert.match(java, /horn_r = bb_main\.addOrReplaceChild\("horn_r"/);
  assert.match(java, /LayerDefinition\.create\(meshdefinition, 64, 32\)/);
  assert.match(exportJava(sampleDoc(), tex, { version: '1.21' }), /int color\)/);
  assert.match(exportJava(sampleDoc(), tex, { version: '1.21.2' }), /super\(root\)/);
});

test('block json export', () => {
  const doc = new SceneDoc();
  doc.add(makeCube({ name: 'full', from: [-8, 0, -8], size: [16, 16, 16] }));
  doc.add(makeCube({ name: 'rot', pivot: [0, 8, 0], rotation: [0, 45, 0], from: [-1, -1, -1], size: [2, 2, 2] }));
  doc.add(makeCube({ name: 'odd', rotation: [0, 0, 30], size: [1, 1, 1] }));
  const { text, warnings } = exportBlockJson(doc, { width: 64, height: 64 }, { texture: 'demo:block/x' });
  const m = JSON.parse(text);
  assert.deepEqual(m.elements[0].from, [0, 0, 0]);
  assert.deepEqual(m.elements[0].to, [16, 16, 16]);
  assert.deepEqual(m.elements[1].rotation, { angle: 45, axis: 'y', origin: [8, 8, 8] });
  assert.equal(m.textures['0'], 'demo:block/x');
  assert.equal(warnings.length, 1);
});

test('bbmodel export', () => {
  const p = JSON.parse(exportBBModel(sampleDoc(), tex, { name: 'x' }));
  assert.equal(p.elements.length, 3);
  const skull = p.elements.find((e) => e.name === 'skull');
  assert.deepEqual(skull.from, [-4, 24, -4]);
  assert.deepEqual(skull.to, [4, 32, 4]);
  assert.deepEqual(p.outliner[0].children[1].origin, [0, 24, 0]);
  assert.deepEqual(p.outliner[0].children[1].rotation, [10, 0, 0]);
});

test('fbx export', () => {
  const fbx = exportFBX(sampleDoc(), tex, {});
  assert.match(fbx, /^; FBX 7\.4\.0 project file/);
  assert.equal((fbx.match(/"Mesh" \{/g) || []).length, 3 + 3); // 3 geometries + 3 mesh models
  assert.equal((fbx.match(/"Null" \{/g) || []).length, 2);
  assert.match(fbx, /PolygonVertexIndex: \*24/);
});

test('history undo/redo and reparent keeps local transform', () => {
  const doc = sampleDoc();
  const h = new History(() => doc.serialize(), (s) => doc.load(s));
  const horn = doc.cubes().find((c) => c.name === 'horn');
  const body = doc.ordered().find((n) => n.name === 'body');
  doc.reparent(horn.id, body.id);
  h.commit();
  assert.equal(doc.get(horn.id).parent, body.id);
  assert.deepEqual(doc.get(horn.id).pivot, [2, 2, 0]);
  h.undo();
  assert.equal(doc.get(horn.id).parent, null);
  h.redo();
  assert.equal(doc.get(horn.id).parent, body.id);
  assert.equal(doc.reparent(body.id, body.id), false);
});
