// Minecraft Java entity model export (Mojang mappings, LayerDefinition API, 1.17+).
//
// Workspace space is Y-up with the ground at y = 0. Minecraft model space has X and Y
// flipped and its origin 24 px above the ground, so:
//   offset  = (-x, -y, z)  (+24 on y for root parts)
//   rotation = (-rx, -ry, rz)

const DEG = Math.PI / 180;

function f(n) {
  const r = Math.round(n * 10000) / 10000;
  const s = Object.is(r, -0) ? '0' : String(r);
  return (s.includes('.') ? s : s + '.0') + 'F';
}

function isZero(r) {
  return Math.abs(r[0]) < 1e-6 && Math.abs(r[1]) < 1e-6 && Math.abs(r[2]) < 1e-6;
}

export function javaIdent(name, used) {
  let s = String(name || 'part').toLowerCase().replace(/[^a-z0-9_]/g, '_').replace(/_+/g, '_');
  if (!s || /^[0-9]/.test(s)) s = 'p_' + s;
  const reserved = new Set(['root', 'class', 'new', 'int', 'float', 'public', 'private', 'static', 'final', 'return', 'this', 'default', 'case', 'package', 'import', 'meshdefinition', 'partdefinition']);
  if (reserved.has(s)) s += '_part';
  let out = s;
  let i = 2;
  while (used.has(out)) out = `${s}${i++}`;
  used.add(out);
  return out;
}

export const JAVA_VERSIONS = {
  '1.17': 'Minecraft 1.17 – 1.20.6',
  '1.21': 'Minecraft 1.21 – 1.21.1',
  '1.21.2': 'Minecraft 1.21.2+',
};

export function exportJava(doc, tex, opts = {}) {
  const className = (opts.className || 'CustomModel').replace(/[^A-Za-z0-9_]/g, '') || 'CustomModel';
  const modid = (opts.modid || 'modid').toLowerCase().replace(/[^a-z0-9_.-]/g, '_');
  const layer = (opts.layer || className.toLowerCase()).toLowerCase().replace(/[^a-z0-9_/.-]/g, '_');
  const version = opts.version || '1.17';
  const used = new Set();
  const lines = [];
  const rootFields = [];

  const box = (cube, offset = [0, 0, 0]) => {
    const min = [offset[0] + cube.from[0], offset[1] + cube.from[1], offset[2] + cube.from[2]];
    const s = cube.size;
    const m = cube.mirror;
    return `.texOffs(${Math.round(cube.uv[0])}, ${Math.round(cube.uv[1])})${m ? '.mirror()' : ''}.addBox(${f(-(min[0] + s[0]))}, ${f(-(min[1] + s[1]))}, ${f(min[2])}, ${f(s[0])}, ${f(s[1])}, ${f(s[2])}, new CubeDeformation(${f(cube.inflate || 0)}))${m ? '.mirror(false)' : ''}`;
  };
  const pose = (pivot, rot, isRoot) => {
    const o = [-pivot[0], isRoot ? 24 - pivot[1] : -pivot[1], pivot[2]];
    if (isZero(rot)) return `PartPose.offset(${f(o[0])}, ${f(o[1])}, ${f(o[2])})`;
    return `PartPose.offsetAndRotation(${f(o[0])}, ${f(o[1])}, ${f(o[2])}, ${f(-rot[0] * DEG)}, ${f(-rot[1] * DEG)}, ${f(rot[2] * DEG)})`;
  };
  const builder = (boxes) => (boxes.length ? `CubeListBuilder.create()${boxes.join('\n\t\t')}` : 'CubeListBuilder.create()');

  // children: cubes without rotation become boxes of this part; rotated cubes become child parts
  const emitPart = (name, pivot, rotation, childIds, parentVar, isRoot) => {
    const v = javaIdent(name, used);
    const nodes = childIds.map((id) => doc.get(id));
    const boxes = nodes.filter((n) => n.type === 'cube' && isZero(n.rotation)).map((n) => box(n, n.pivot));
    lines.push(`\t\tPartDefinition ${v} = ${parentVar}.addOrReplaceChild("${v}", ${builder(boxes)}, ${pose(pivot, rotation, isRoot)});`);
    lines.push('');
    for (const n of nodes) {
      if (n.type === 'cube' && !isZero(n.rotation)) {
        const cv = javaIdent(n.name + '_r', used);
        lines.push(`\t\tPartDefinition ${cv} = ${v}.addOrReplaceChild("${cv}", ${builder([box(n)])}, ${pose(n.pivot, n.rotation, false)});`);
        lines.push('');
      } else if (n.type === 'group') {
        emitPart(n.name, n.pivot, n.rotation, n.children, v, false);
      }
    }
    return v;
  };

  const rootCubes = doc.roots.filter((id) => doc.get(id).type === 'cube');
  if (rootCubes.length) rootFields.push(emitPart('bb_main', [0, 0, 0], [0, 0, 0], rootCubes, 'partdefinition', true));
  for (const id of doc.roots) {
    const n = doc.get(id);
    if (n.type === 'group') rootFields.push(emitPart(n.name, n.pivot, n.rotation, n.children, 'partdefinition', true));
  }

  const W = tex.width, H = tex.height;
  const rl = version === '1.17'
    ? `new ResourceLocation("${modid}", "${layer}")`
    : `ResourceLocation.fromNamespaceAndPath("${modid}", "${layer}")`;
  const fields = rootFields.map((v) => `\tprivate final ModelPart ${v};`).join('\n');
  const assigns = rootFields.map((v) => `\t\tthis.${v} = root.getChild("${v}");`).join('\n');

  let header, ctor, tail;
  if (version === '1.21.2') {
    header = `public class ${className} extends EntityModel<EntityRenderState> {`;
    ctor = `\tpublic ${className}(ModelPart root) {\n\t\tsuper(root);\n${assigns}\n\t}`;
    tail = `\t@Override\n\tpublic void setupAnim(EntityRenderState state) {\n\t\tsuper.setupAnim(state);\n\t}`;
  } else {
    header = `public class ${className}<T extends Entity> extends EntityModel<T> {`;
    ctor = `\tpublic ${className}(ModelPart root) {\n${assigns}\n\t}`;
    const renderArgs = version === '1.21' ? 'int color' : 'float red, float green, float blue, float alpha';
    const passArgs = version === '1.21' ? 'color' : 'red, green, blue, alpha';
    tail = `\t@Override\n\tpublic void setupAnim(T entity, float limbSwing, float limbSwingAmount, float ageInTicks, float netHeadYaw, float headPitch) {\n\t}\n\n` +
      `\t@Override\n\tpublic void renderToBuffer(PoseStack poseStack, VertexConsumer vertexConsumer, int packedLight, int packedOverlay, ${renderArgs}) {\n` +
      rootFields.map((v) => `\t\t${v}.render(poseStack, vertexConsumer, packedLight, packedOverlay, ${passArgs});`).join('\n') +
      `\n\t}`;
  }

  const imports = [
    'com.mojang.blaze3d.vertex.PoseStack',
    'com.mojang.blaze3d.vertex.VertexConsumer',
    'net.minecraft.client.model.EntityModel',
    'net.minecraft.client.model.geom.ModelLayerLocation',
    'net.minecraft.client.model.geom.ModelPart',
    'net.minecraft.client.model.geom.PartPose',
    'net.minecraft.client.model.geom.builders.CubeDeformation',
    'net.minecraft.client.model.geom.builders.CubeListBuilder',
    'net.minecraft.client.model.geom.builders.LayerDefinition',
    'net.minecraft.client.model.geom.builders.MeshDefinition',
    'net.minecraft.client.model.geom.builders.PartDefinition',
    'net.minecraft.resources.ResourceLocation',
    version === '1.21.2' ? 'net.minecraft.client.renderer.entity.state.EntityRenderState' : 'net.minecraft.world.entity.Entity',
  ].filter((i) => !(version === '1.21.2' && /PoseStack|VertexConsumer/.test(i)));

  return `// Made with DragAndDrop3D
// Exported for ${JAVA_VERSIONS[version]} (Mojang mappings). Texture size: ${W}x${H}.
// Paste this class into your mod and adjust the package name and imports as needed.

${imports.map((i) => `import ${i};`).join('\n')}

${header}
\t// This layer location should be baked with EntityRendererProvider.Context in the entity renderer and passed into this model's constructor
\tpublic static final ModelLayerLocation LAYER_LOCATION = new ModelLayerLocation(${rl}, "main");
${fields}

${ctor}

\tpublic static LayerDefinition createBodyLayer() {
\t\tMeshDefinition meshdefinition = new MeshDefinition();
\t\tPartDefinition partdefinition = meshdefinition.getRoot();

${lines.join('\n')}
\t\treturn LayerDefinition.create(meshdefinition, ${W}, ${H});
\t}

${tail}
}
`;
}
