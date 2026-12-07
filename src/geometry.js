// Cube face geometry in the cube's local frame, matching Minecraft's entity box UV mapping.
import { cubeUVRects } from './uv.js';

export const FACE_NORMALS = {
  north: [0, 0, -1],
  south: [0, 0, 1],
  east: [1, 0, 0],
  west: [-1, 0, 0],
  up: [0, 1, 0],
  down: [0, -1, 0],
};

/**
 * Physical box corners in the pivot frame. Inflate (Minecraft's CubeDeformation) grows the
 * box on every side without changing its UV size.
 */
export function cubeBounds(cube) {
  const g = cube.inflate || 0;
  const lo = cube.from.map((v) => v - g);
  const hi = cube.from.map((v, i) => v + cube.size[i] + g);
  return [lo, hi];
}

/**
 * Returns faces: [{name, normal, corners:[TL,TR,BR,BL], uv:[[u,v] x4]}] where corners are
 * positions in the cube's pivot frame and uv are texel coordinates (v down).
 */
export function cubeFaces(cube) {
  const [lo, hi] = cubeBounds(cube);
  const [lx, ly, lz] = lo;
  const [hx, hy, hz] = hi;
  const corners = {
    north: [[hx, hy, lz], [lx, hy, lz], [lx, ly, lz], [hx, ly, lz]],
    south: [[lx, hy, hz], [hx, hy, hz], [hx, ly, hz], [lx, ly, hz]],
    east: [[hx, hy, hz], [hx, hy, lz], [hx, ly, lz], [hx, ly, hz]],
    west: [[lx, hy, lz], [lx, hy, hz], [lx, ly, hz], [lx, ly, lz]],
    // up/down rects are listed in Blockbench orientation (flipped); corners match them.
    up: [[lx, hy, lz], [hx, hy, lz], [hx, hy, hz], [lx, hy, hz]],
    down: [[lx, ly, hz], [hx, ly, hz], [hx, ly, lz], [lx, ly, lz]],
  };
  const rects = cubeUVRects(cube);
  return Object.keys(corners).map((name) => {
    const [u1, v1, u2, v2] = rects[name];
    return {
      name,
      normal: FACE_NORMALS[name],
      corners: corners[name],
      uv: [[u1, v1], [u2, v1], [u2, v2], [u1, v2]],
    };
  });
}

function sub(a, b) { return [a[0] - b[0], a[1] - b[1], a[2] - b[2]]; }
function cross(a, b) { return [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]]; }
function dot(a, b) { return a[0] * b[0] + a[1] * b[1] + a[2] * b[2]; }

/**
 * Quad order (as corner indices) that winds counter-clockwise seen from outside.
 * Returns [i0, i1, i2, i3] to be split as (i0,i1,i2) (i0,i2,i3).
 */
export function quadOrder(face) {
  const [tl, tr, br, bl] = face.corners;
  const n = cross(sub(br, bl), sub(tr, bl));
  // BL, BR, TR, TL is CCW if n points along the normal
  return dot(n, face.normal) >= 0 ? [3, 2, 1, 0] : [0, 1, 2, 3];
}
