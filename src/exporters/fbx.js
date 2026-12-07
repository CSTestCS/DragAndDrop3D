// ASCII FBX 7.4 export for general 3D tools (Blender, Maya, Unity, ...).
// Groups become Null nodes and cubes become Mesh nodes, keeping the hierarchy and local
// pivots/rotations. 1 unit = 1 Minecraft pixel (UnitScaleFactor = 1 cm).
import { cubeFaces, quadOrder } from '../geometry.js';

const num = (x) => {
  const v = Math.round(x * 1e6) / 1e6;
  return Object.is(v, -0) ? '0' : String(v);
};
const esc = (s) => String(s).replace(/["\n\r]/g, '_');

function hexToRgb(hex) {
  const h = hex.replace('#', '');
  const n = parseInt(h.length === 3 ? h.split('').map((c) => c + c).join('') : h, 16);
  return [((n >> 16) & 255) / 255, ((n >> 8) & 255) / 255, (n & 255) / 255];
}

export function exportFBX(doc, tex, opts = {}) {
  const textureFile = opts.textureFile || null;
  const W = tex.width, H = tex.height;
  let nextId = 1000000;
  const newId = () => nextId++;
  const objects = [];
  const connections = [];
  const counts = { Model: 0, Geometry: 0, Material: 0, Texture: 0, Video: 0 };

  const modelBlock = (id, name, kind, node) => {
    counts.Model++;
    return `\tModel: ${id}, "Model::${esc(name)}", "${kind}" {
\t\tVersion: 232
\t\tProperties70:  {
\t\t\tP: "RotationOrder", "enum", "", "",0
\t\t\tP: "InheritType", "enum", "", "",1
\t\t\tP: "DefaultAttributeIndex", "int", "Integer", "",0
\t\t\tP: "Lcl Translation", "Lcl Translation", "", "A",${node.pivot.map(num).join(',')}
\t\t\tP: "Lcl Rotation", "Lcl Rotation", "", "A",${node.rotation.map(num).join(',')}
\t\t\tP: "Lcl Scaling", "Lcl Scaling", "", "A",1,1,1
\t\t\tP: "Visibility", "Visibility", "", "A",${node.visible ? 1 : 0}
\t\t}
\t\tShading: T
\t\tCulling: "CullingOff"
\t}`;
  };

  // materials: one per distinct colour, all sharing the texture if present
  let texId = null;
  if (textureFile && tex.hasImage) {
    texId = newId();
    const videoId = newId();
    counts.Texture++;
    counts.Video++;
    objects.push(`\tVideo: ${videoId}, "Video::texture", "Clip" {
\t\tType: "Clip"
\t\tProperties70:  {
\t\t\tP: "Path", "KString", "XRefUrl", "", "${esc(textureFile)}"
\t\t}
\t\tUseMipMap: 0
\t\tFilename: "${esc(textureFile)}"
\t\tRelativeFilename: "${esc(textureFile)}"
\t}`);
    objects.push(`\tTexture: ${texId}, "Texture::texture", "" {
\t\tType: "TextureVideoClip"
\t\tVersion: 202
\t\tTextureName: "Texture::texture"
\t\tProperties70:  {
\t\t\tP: "UseMaterial", "bool", "", "",1
\t\t}
\t\tMedia: "Video::texture"
\t\tFileName: "${esc(textureFile)}"
\t\tRelativeFilename: "${esc(textureFile)}"
\t\tModelUVTranslation: 0,0
\t\tModelUVScaling: 1,1
\t\tTexture_Alpha_Source: "None"
\t\tCropping: 0,0,0,0
\t}`);
    connections.push(`\tC: "OO",${videoId},${texId}`);
  }
  const materials = new Map();
  const materialFor = (color) => {
    const key = texId ? 'textured' : color;
    if (materials.has(key)) return materials.get(key);
    const id = newId();
    counts.Material++;
    const rgb = texId ? [1, 1, 1] : hexToRgb(color);
    objects.push(`\tMaterial: ${id}, "Material::${texId ? 'textured' : 'color_' + color.replace('#', '')}", "" {
\t\tVersion: 102
\t\tShadingModel: "lambert"
\t\tMultiLayer: 0
\t\tProperties70:  {
\t\t\tP: "DiffuseColor", "Color", "", "A",${rgb.map(num).join(',')}
\t\t\tP: "DiffuseFactor", "Number", "", "A",1
\t\t}
\t}`);
    if (texId) connections.push(`\tC: "OP",${texId},${id}, "DiffuseColor"`);
    materials.set(key, id);
    return id;
  };

  const geometryBlock = (id, cube) => {
    counts.Geometry++;
    const verts = [], index = [], normals = [], uvs = [], uvIndex = [];
    let vi = 0;
    for (const face of cubeFaces(cube)) {
      const order = quadOrder(face);
      const poly = [];
      for (const k of order) {
        verts.push(...face.corners[k]);
        normals.push(...face.normal);
        uvs.push(face.uv[k][0] / W, 1 - face.uv[k][1] / H);
        uvIndex.push(vi);
        poly.push(vi++);
      }
      poly[3] = -poly[3] - 1; // FBX marks the last index of a polygon with bitwise NOT
      index.push(...poly);
    }
    return `\tGeometry: ${id}, "Geometry::${esc(cube.name)}", "Mesh" {
\t\tVertices: *${verts.length} {
\t\t\ta: ${verts.map(num).join(',')}
\t\t}
\t\tPolygonVertexIndex: *${index.length} {
\t\t\ta: ${index.join(',')}
\t\t}
\t\tGeometryVersion: 124
\t\tLayerElementNormal: 0 {
\t\t\tVersion: 101
\t\t\tName: ""
\t\t\tMappingInformationType: "ByPolygonVertex"
\t\t\tReferenceInformationType: "Direct"
\t\t\tNormals: *${normals.length} {
\t\t\t\ta: ${normals.map(num).join(',')}
\t\t\t}
\t\t}
\t\tLayerElementUV: 0 {
\t\t\tVersion: 101
\t\t\tName: "UVMap"
\t\t\tMappingInformationType: "ByPolygonVertex"
\t\t\tReferenceInformationType: "IndexToDirect"
\t\t\tUV: *${uvs.length} {
\t\t\t\ta: ${uvs.map(num).join(',')}
\t\t\t}
\t\t\tUVIndex: *${uvIndex.length} {
\t\t\t\ta: ${uvIndex.join(',')}
\t\t\t}
\t\t}
\t\tLayerElementMaterial: 0 {
\t\t\tVersion: 101
\t\t\tName: ""
\t\t\tMappingInformationType: "AllSame"
\t\t\tReferenceInformationType: "IndexToDirect"
\t\t\tMaterials: *1 {
\t\t\t\ta: 0
\t\t\t}
\t\t}
\t\tLayer: 0 {
\t\t\tVersion: 100
\t\t\tLayerElement:  {
\t\t\t\tType: "LayerElementNormal"
\t\t\t\tTypedIndex: 0
\t\t\t}
\t\t\tLayerElement:  {
\t\t\t\tType: "LayerElementMaterial"
\t\t\t\tTypedIndex: 0
\t\t\t}
\t\t\tLayerElement:  {
\t\t\t\tType: "LayerElementUV"
\t\t\t\tTypedIndex: 0
\t\t\t}
\t\t}
\t}`;
  };

  const emit = (node, parentModelId) => {
    const mid = newId();
    if (node.type === 'group') {
      objects.push(modelBlock(mid, node.name, 'Null', node));
      connections.push(`\tC: "OO",${mid},${parentModelId}`);
      for (const c of node.children) emit(doc.get(c), mid);
    } else {
      const gid = newId();
      objects.push(geometryBlock(gid, node));
      objects.push(modelBlock(mid, node.name, 'Mesh', node));
      connections.push(`\tC: "OO",${mid},${parentModelId}`);
      connections.push(`\tC: "OO",${gid},${mid}`);
      connections.push(`\tC: "OO",${materialFor(node.color)},${mid}`);
    }
  };
  for (const id of doc.roots) emit(doc.get(id), 0);

  const now = new Date();
  const total = counts.Model + counts.Geometry + counts.Material + counts.Texture + counts.Video + 1;
  const def = (type, count) => (count ? `\tObjectType: "${type}" {\n\t\tCount: ${count}\n\t}\n` : '');
  return `; FBX 7.4.0 project file
; Created by DragAndDrop3D
; ----------------------------------------------------

FBXHeaderExtension:  {
\tFBXHeaderVersion: 1003
\tFBXVersion: 7400
\tCreationTimeStamp:  {
\t\tVersion: 1000
\t\tYear: ${now.getFullYear()}
\t\tMonth: ${now.getMonth() + 1}
\t\tDay: ${now.getDate()}
\t\tHour: ${now.getHours()}
\t\tMinute: ${now.getMinutes()}
\t\tSecond: ${now.getSeconds()}
\t\tMillisecond: 0
\t}
\tCreator: "DragAndDrop3D"
}
GlobalSettings:  {
\tVersion: 1000
\tProperties70:  {
\t\tP: "UpAxis", "int", "Integer", "",1
\t\tP: "UpAxisSign", "int", "Integer", "",1
\t\tP: "FrontAxis", "int", "Integer", "",2
\t\tP: "FrontAxisSign", "int", "Integer", "",1
\t\tP: "CoordAxis", "int", "Integer", "",0
\t\tP: "CoordAxisSign", "int", "Integer", "",1
\t\tP: "OriginalUpAxis", "int", "Integer", "",1
\t\tP: "OriginalUpAxisSign", "int", "Integer", "",1
\t\tP: "UnitScaleFactor", "double", "Number", "",1
\t\tP: "OriginalUnitScaleFactor", "double", "Number", "",1
\t}
}

Definitions:  {
\tVersion: 100
\tCount: ${total}
\tObjectType: "GlobalSettings" {
\t\tCount: 1
\t}
${def('Model', counts.Model)}${def('Geometry', counts.Geometry)}${def('Material', counts.Material)}${def('Texture', counts.Texture)}${def('Video', counts.Video)}}

Objects:  {
${objects.join('\n')}
}

Connections:  {
${connections.join('\n')}
}
`;
}
