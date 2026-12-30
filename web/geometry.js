// Procedural static geometry. Vertex = position(3) normal(3) material(1).
import { sub, add, scale, cross, norm } from './math.js';

export const M = {
  CARPET: 0, WALL: 1, CEIL: 2, VINYL: 3, METAL: 4, LAMP: 5, PITMAT: 6, DOOR: 7, CLOUD: 8, VINYL2: 9,
  CEDAR: 10, PLASTER: 11, TILE: 12, MOSS: 13, ROCK: 14, LANTERN: 15, BARK: 16, LEAF: 17, BAMBOO: 18,
  RAKEWOOD: 19, PLANK: 20, GLOW: 21, PATH: 22, SHRUB: 23,
};

export class Mesh {
  constructor() { this.v = []; }
  vert(p, n, m) { this.v.push(p[0], p[1], p[2], n[0], n[1], n[2], m); }
  tri(a, b, c, na, nb, nc, m) { this.vert(a, na, m); this.vert(b, nb, m); this.vert(c, nc, m); }
  quad(a, b, c, d, m, n) {
    n = n || norm(cross(sub(b, a), sub(d, a)));
    this.tri(a, b, c, n, n, n, m); this.tri(a, c, d, n, n, n, m);
  }
  // box with chamfer-shaded edges (rounded look from smooth edge normals)
  box(cx, cy, cz, sx, sy, sz, m, bevel = 0) {
    const h = [sx / 2, sy / 2, sz / 2], c = [cx, cy, cz];
    const b = Math.min(bevel, Math.min(...h) * 0.9);
    if (b <= 0) {
      for (let a = 0; a < 3; a++) for (const s of [-1, 1]) {
        const u = (a + 1) % 3, w = (a + 2) % 3;
        const p = (du, dw) => { const q = [0, 0, 0]; q[a] = c[a] + s * h[a]; q[u] = c[u] + du * h[u]; q[w] = c[w] + dw * h[w]; return q; };
        const n = [0, 0, 0]; n[a] = s;
        if (s > 0) this.quad(p(-1, -1), p(1, -1), p(1, 1), p(-1, 1), m, n);
        else this.quad(p(-1, -1), p(-1, 1), p(1, 1), p(1, -1), m, n);
      }
      return;
    }
    // rounded box: map a subdivided cube onto core box + sphere of radius b
    const steps = [-1, -0.0001, 0.0001, 1];
    for (let a = 0; a < 3; a++) for (const s of [-1, 1]) {
      const u = (a + 1) % 3, w = (a + 2) % 3;
      const coords = (axis) => { const core = h[axis] - b; return [-core - b, -core - b * 0.5, -core, core, core + b * 0.5, core + b]; };
      const U = coords(u), W = coords(w);
      const pt = (du, dw) => {
        const q = [0, 0, 0]; q[a] = s * h[a]; q[u] = du; q[w] = dw;
        const core = q.map((v, i) => Math.max(-(h[i] - b), Math.min(h[i] - b, v)));
        const n = norm(sub(q, core));
        return [add(c, add(core, scale(n, b))), n];
      };
      for (let i = 0; i < U.length - 1; i++) for (let j = 0; j < W.length - 1; j++) {
        const A = pt(U[i], W[j]), B = pt(U[i + 1], W[j]), C = pt(U[i + 1], W[j + 1]), D = pt(U[i], W[j + 1]);
        const q = s > 0 ? [A, B, C, D] : [A, D, C, B];
        this.tri(q[0][0], q[1][0], q[2][0], q[0][1], q[1][1], q[2][1], m);
        this.tri(q[0][0], q[2][0], q[3][0], q[0][1], q[2][1], q[3][1], m);
      }
    }
    void steps;
  }
  // tapered cylinder between two points
  tube(a, b, r0, r1, m, seg = 10, caps = true) {
    const axis = norm(sub(b, a));
    const side = norm(cross(axis, Math.abs(axis[1]) > 0.9 ? [1, 0, 0] : [0, 1, 0]));
    const other = cross(axis, side);
    const ring = (i) => { const t = (i / seg) * Math.PI * 2; return add(scale(side, Math.cos(t)), scale(other, Math.sin(t))); };
    for (let i = 0; i < seg; i++) {
      const n0 = ring(i), n1 = ring(i + 1);
      const p0 = add(a, scale(n0, r0)), p1 = add(a, scale(n1, r0)), q0 = add(b, scale(n0, r1)), q1 = add(b, scale(n1, r1));
      this.tri(p0, p1, q1, n0, n1, n1, m); this.tri(p0, q1, q0, n0, n1, n0, m);
      if (caps) { this.tri(b, q0, q1, axis, axis, axis, m); const back = scale(axis, -1); this.tri(a, p1, p0, back, back, back, m); }
    }
  }
  // lumpy ellipsoid: rocks, shrubs, lantern caps
  blob(c, rx, ry, rz, m, lump = 0, seed = 1, detail = 3, flatBase = false) {
    const { verts, faces } = icosphere(detail);
    const pos = verts.map((v) => {
      const k = 1 + lump * (noise3(v[0] * 1.7 + seed, v[1] * 1.7, v[2] * 1.7) - 0.5) * 2
        + lump * 0.45 * (noise3(v[0] * 4.1, v[1] * 4.1 + seed, v[2] * 4.1) - 0.5) * 2;
      let y = v[1] * ry * k;
      if (flatBase && y < -ry * 0.35) y = -ry * 0.35;
      return [c[0] + v[0] * rx * k, c[1] + y, c[2] + v[2] * rz * k];
    });
    const nrm = verts.map(() => [0, 0, 0]);
    for (const [i, j, k] of faces) {
      const n = cross(sub(pos[j], pos[i]), sub(pos[k], pos[i]));
      for (const t of [i, j, k]) nrm[t] = add(nrm[t], n);
    }
    const nn = nrm.map(norm);
    for (const [i, j, k] of faces) this.tri(pos[i], pos[j], pos[k], nn[i], nn[j], nn[k], m);
  }
  data() { return new Float32Array(this.v); }
}

export function icosphere(detail) {
  const t = (1 + Math.sqrt(5)) / 2;
  const verts = [[-1, t, 0], [1, t, 0], [-1, -t, 0], [1, -t, 0], [0, -1, t], [0, 1, t], [0, -1, -t], [0, 1, -t], [t, 0, -1], [t, 0, 1], [-t, 0, -1], [-t, 0, 1]].map(norm);
  let faces = [[0, 11, 5], [0, 5, 1], [0, 1, 7], [0, 7, 10], [0, 10, 11], [1, 5, 9], [5, 11, 4], [11, 10, 2], [10, 7, 6], [7, 1, 8], [3, 9, 4], [3, 4, 2], [3, 2, 6], [3, 6, 8], [3, 8, 9], [4, 9, 5], [2, 4, 11], [6, 2, 10], [8, 6, 7], [9, 8, 1]];
  for (let d = 0; d < detail; d++) {
    const cache = new Map(), next = [];
    const mid = (a, b) => {
      const key = a < b ? a * 100000 + b : b * 100000 + a;
      if (!cache.has(key)) { cache.set(key, verts.length); verts.push(norm(add(verts[a], verts[b]))); }
      return cache.get(key);
    };
    for (const [a, b, c] of faces) {
      const ab = mid(a, b), bc = mid(b, c), ca = mid(c, a);
      next.push([a, ab, ca], [b, bc, ab], [c, ca, bc], [ab, bc, ca]);
    }
    faces = next;
  }
  return { verts, faces };
}

let seedState = 7;
const rand = () => { seedState = (seedState * 48271) % 2147483647; return seedState / 2147483647; };
const hash = (x, y, z) => { const s = Math.sin(x * 127.1 + y * 311.7 + z * 74.7) * 43758.5453; return s - Math.floor(s); };
function noise3(x, y, z) {
  const i = Math.floor(x), j = Math.floor(y), k = Math.floor(z);
  const f = [x - i, y - j, z - k].map((v) => v * v * (3 - 2 * v));
  const l = (a, b, t) => a + (b - a) * t;
  return l(l(l(hash(i, j, k), hash(i + 1, j, k), f[0]), l(hash(i, j + 1, k), hash(i + 1, j + 1, k), f[0]), f[1]),
    l(l(hash(i, j, k + 1), hash(i + 1, j, k + 1), f[0]), l(hash(i, j + 1, k + 1), hash(i + 1, j + 1, k + 1), f[0]), f[1]), f[2]);
}

// ---- the ball room ----------------------------------------------------------
// Dimensions mirror src/balls.blood.
export const ROOM = { x: 4.5, z: 5.0, h: 3.0, pitX: 2.2, pitZ0: -4.6, pitZ1: -1.4, wall: 0.22, pitH: 0.60 };
export const LAMPS = [{ y: 2.15, z: -4.05, half: 1.9 }, { y: 2.6, z: 1.6, half: 1.7 }];

export function buildRoom() {
  const g = new Mesh();
  const { x: X, z: Z, h: H, pitX: px, pitZ0: z0, pitZ1: z1, wall: w, pitH } = ROOM;
  g.quad([-X, 0, Z], [X, 0, Z], [X, 0, -Z], [-X, 0, -Z], M.CARPET);
  g.quad([-X, H, -Z], [X, H, -Z], [X, H, Z], [-X, H, Z], M.CEIL);
  g.quad([-X, 0, -Z], [X, 0, -Z], [X, H, -Z], [-X, H, -Z], M.WALL);
  g.quad([X, 0, Z], [-X, 0, Z], [-X, H, Z], [X, H, Z], M.WALL);
  g.quad([-X, 0, Z], [-X, 0, -Z], [-X, H, -Z], [-X, H, Z], M.WALL);
  g.quad([X, 0, -Z], [X, 0, Z], [X, H, Z], [X, H, -Z], M.WALL);
  // skirting
  g.box(0, 0.05, -Z + 0.012, X * 2, 0.1, 0.024, M.DOOR);
  g.box(0, 0.05, Z - 0.012, X * 2, 0.1, 0.024, M.DOOR);
  g.box(-X + 0.012, 0.05, 0, 0.024, 0.1, Z * 2, M.DOOR);
  g.box(X - 0.012, 0.05, 0, 0.024, 0.1, Z * 2, M.DOOR);
  // padded pit: soft vinyl blocks
  g.quad([-px, 0.004, z1], [px, 0.004, z1], [px, 0.004, z0], [-px, 0.004, z0], M.PITMAT);
  const block = (ax, bx, az, bz, m) => g.box((ax + bx) / 2, pitH / 2, (az + bz) / 2, bx - ax - 0.006, pitH, bz - az - 0.006, m, 0.075);
  const seg = (2 * (px + w)) / 4;
  for (let i = 0; i < 4; i++) {
    const a = -px - w + seg * i;
    block(a, a + seg, z1, z1 + w, i % 2 ? M.VINYL2 : M.VINYL);
    block(a, a + seg, z0 - w, z0, i % 2 ? M.VINYL : M.VINYL2);
  }
  const side = (z1 - z0) / 3;
  for (let i = 0; i < 3; i++) {
    block(-px - w, -px, z0 + side * i, z0 + side * (i + 1), i % 2 ? M.VINYL : M.VINYL2);
    block(px, px + w, z0 + side * i, z0 + side * (i + 1), i % 2 ? M.VINYL2 : M.VINYL);
  }
  // hanging strip lights on thin rods
  for (const l of LAMPS) {
    g.box(0, l.y + 0.05, l.z, l.half * 2 + 0.12, 0.09, 0.22, M.METAL, 0.03);
    g.box(0, l.y - 0.004, l.z, l.half * 2, 0.025, 0.15, M.LAMP);
    for (let i = -8; i <= 8; i++) g.box(i * l.half / 8.5, l.y - 0.02, l.z, 0.018, 0.012, 0.17, M.METAL);
    for (const s of [-1, 1]) g.tube([s * (l.half - 0.2), l.y + 0.09, l.z], [s * (l.half - 0.2), H, l.z], 0.008, 0.008, M.METAL, 6, false);
  }
  // a quiet door and two flat clouds on the walls
  g.box(3.2, 1.05, -Z + 0.03, 1.0, 2.1, 0.05, M.DOOR, 0.015);
  g.box(3.2, 2.14, -Z + 0.035, 1.14, 0.07, 0.07, M.METAL);
  g.blob([2.86, 1.05, -Z + 0.08], 0.035, 0.035, 0.035, M.METAL, 0, 1, 2);
  const cloud = (x, y, z, s, alongZ) => {
    for (const [dx, dy, r] of [[0, 0, 0.3], [0.32, -0.05, 0.22], [-0.33, -0.07, 0.2], [0.1, 0.13, 0.22]]) {
      g.blob(alongZ ? [x, y + dy * s, z + dx * s] : [x + dx * s, y + dy * s, z], alongZ ? 0.012 : r * s, r * s * 0.8, alongZ ? r * s : 0.012, M.CLOUD, 0, 1, 2);
    }
  };
  cloud(-3.0, 1.9, -Z + 0.015, 1.1, false);
  cloud(-X + 0.015, 1.7, -0.8, 1.3, true);
  cloud(X - 0.015, 2.0, 1.6, 1.0, true);
  return g.data();
}

// ---- the garden -------------------------------------------------------------
export const BED = { x: 2.56, z: 1.92, y: 0.04 };
export const STONES = [ // x, z, r, height (x/z/r mirror src/sand.blood)
  [-1.30, -0.55, 0.34, 0.42], [-0.86, -0.28, 0.16, 0.14], [1.28, 0.34, 0.38, 0.27], [1.76, 0.02, 0.17, 0.30], [0.34, -1.12, 0.21, 0.13],
];

export function buildGarden() {
  seedState = 991;
  const g = new Mesh();
  const { x: X, z: Z } = BED;
  // moss ground with soft hummocks
  const gx = 64, gz = 72, ext = [-11, 11, -11, 17];
  const ground = (i, j) => {
    const x = ext[0] + (ext[1] - ext[0]) * i / gx, z = ext[2] + (ext[3] - ext[2]) * j / gz;
    const d = Math.max(Math.abs(x) - X - 0.2, Math.abs(z) - Z - 0.2, 0);
    // hummocks stay clear of the veranda, so no moss pokes through the boards
    const bump = z > Z ? 0 : Math.min(d, 1.2) * 0.14 * (noise3(x * 1.3, 0, z * 1.3) - 0.35);
    return [x, -0.06 + bump + (z > Z ? 0 : 0.03), z];
  };
  for (let i = 0; i < gx; i++) for (let j = 0; j < gz; j++) {
    const a = ground(i, j), b = ground(i, j + 1), c = ground(i + 1, j + 1), d = ground(i + 1, j);
    const cx = (a[0] + c[0]) / 2, cz = (a[2] + c[2]) / 2;
    if (Math.abs(cx) < X - 0.2 && Math.abs(cz) < Z - 0.2) continue;
    g.quad(a, b, c, d, M.MOSS);
  }
  // cedar frame
  g.box(0, 0.035, -Z - 0.075, X * 2 + 0.3, 0.13, 0.15, M.CEDAR, 0.02);
  g.box(0, 0.035, Z + 0.075, X * 2 + 0.3, 0.13, 0.15, M.CEDAR, 0.02);
  g.box(-X - 0.075, 0.035, 0, 0.15, 0.13, Z * 2, M.CEDAR, 0.02);
  g.box(X + 0.075, 0.035, 0, 0.15, 0.13, Z * 2, M.CEDAR, 0.02);
  // veranda boards in the foreground
  for (let i = 0; i < 6; i++) g.box(0, -0.02, Z + 0.34 + i * 0.245, 11, 0.07, 0.232, M.PLANK, 0.008);
  // earthen wall with posts and a tiled cap
  const wz = -3.05;
  g.box(0, 0.55, wz, 12, 1.1, 0.16, M.PLASTER);
  g.box(0, 0.09, wz + 0.1, 12, 0.18, 0.08, M.ROCK);
  for (let x = -6; x <= 6; x += 2) g.box(x, 0.57, wz + 0.09, 0.11, 1.14, 0.05, M.CEDAR, 0.01);
  g.box(0, 1.13, wz, 12, 0.07, 0.26, M.CEDAR, 0.01);
  for (let x = -5.95; x <= 6; x += 0.13) {
    g.tube([x, 1.34, wz], [x, 1.17, wz + 0.24], 0.042, 0.048, M.TILE, 8);
    g.tube([x, 1.34, wz], [x, 1.17, wz - 0.24], 0.042, 0.048, M.TILE, 8, false);
  }
  g.tube([-6, 1.37, wz], [6, 1.37, wz], 0.062, 0.062, M.TILE, 10);
  // stones set into the gravel, each with a mossy skirt
  STONES.forEach(([x, z, r, h], i) => {
    g.blob([x, BED.y + h * 0.3, z], r * 0.98, h, r * 0.9, M.ROCK, 0.17, 3 + i * 5.3, 4, true);
    g.blob([x, BED.y, z], r * 1.05, 0.06, r * 1.0, M.MOSS, 0.1, 9 + i, 3);
  });
  lantern(g, -3.25, -1.55);
  // clipped azaleas and rocks around the edges
  for (const [x, z, r] of [[-3.9, -2.5, 0.55], [-3.2, -2.65, 0.36], [2.4, -2.55, 0.4], [3.05, -2.4, 0.56], [3.7, -2.6, 0.38], [-4.3, 0.4, 0.5], [4.2, -0.6, 0.45]]) {
    g.blob([x, r * 0.42, z], r, r * 0.68, r * 0.85, M.SHRUB, 0.07, x * 3, 4);
  }
  for (const [x, z, r] of [[3.2, -0.9, 0.3], [3.55, -0.65, 0.17], [-3.0, 1.5, 0.2], [0.9, -2.6, 0.2]]) g.blob([x, r * 0.3, z], r, r * 0.7, r * 0.85, M.ROCK, 0.2, z + 11, 3, true);
  for (let i = 0; i < 5; i++) g.blob([3.05 + Math.sin(i * 2.1) * 0.18, 0.0, 2.0 - i * 0.55], 0.27, 0.055, 0.2, M.PATH, 0.08, i + 2, 3);
  maple(g, 3.4, -3.9, 1.0);
  maple(g, -1.6, -6.4, 0.85);
  // bamboo grove behind the wall
  for (let i = 0; i < 46; i++) {
    const x = -7 + rand() * 4.4, z = -3.7 - rand() * 2.6, h = 2.2 + rand() * 1.8, lean = (rand() - 0.5) * 0.25;
    const segs = 6;
    for (let s = 0; s < segs; s++) {
      const a = [x + lean * (s / segs), (h * s) / segs, z], b = [x + lean * ((s + 1) / segs), (h * (s + 1)) / segs - 0.02, z];
      g.tube(a, b, 0.035, 0.032, M.BAMBOO, 7);
      if (s > 2) for (let k = 0; k < 7; k++) leaf(g, [b[0] + (rand() - 0.5) * 0.5, b[1] + (rand() - 0.5) * 0.3, z + (rand() - 0.5) * 0.5], 0.13, 0.026, M.BAMBOO);
    }
  }
  // distant tree line
  for (let i = 0; i < 26; i++) g.blob([-11 + i * 0.9 + rand() * 0.4, 0.5 + rand() * 0.7, -8.4 - rand() * 1.6], 0.8 + rand() * 0.5, 0.9 + rand() * 0.8, 0.7, M.SHRUB, 0.14, i, 3);
  // fallen leaves
  for (let i = 0; i < 150; i++) {
    const x = (rand() - 0.5) * 9, z = -2.8 + rand() * 6;
    if (Math.abs(x) < X + 0.2 && Math.abs(z) < Z + 0.2) continue;
    leaf(g, [x, z > Z + 0.2 ? 0.02 : 0.03, z], 0.05, 0.035, M.LEAF, true);
  }
  return g.data();
}

function leaf(g, c, len, wid, m, flat = false) {
  const a = rand() * Math.PI * 2, tilt = flat ? (rand() - 0.5) * 0.3 : (rand() - 0.5) * 2.2;
  const u = [Math.cos(a) * Math.cos(tilt), Math.sin(tilt), Math.sin(a) * Math.cos(tilt)];
  const v = norm(cross(u, [0, 1, 0]));
  g.quad(add(c, scale(u, -len)), add(c, scale(v, -wid)), add(c, scale(u, len)), add(c, scale(v, wid)), m);
}

function maple(g, x, z, s) {
  const trunk = [[x, 0, z], [x - 0.18 * s, 0.9 * s, z + 0.06], [x - 0.08 * s, 1.55 * s, z + 0.12]];
  g.tube(trunk[0], trunk[1], 0.17 * s, 0.11 * s, M.BARK, 10);
  g.tube(trunk[1], trunk[2], 0.11 * s, 0.08 * s, M.BARK, 10);
  const crowns = [[-1.05, 2.0, 0.55, 0.65], [0.0, 2.45, 0.1, 0.8], [0.85, 2.0, 0.3, 0.6], [-0.35, 1.85, 0.9, 0.48], [0.45, 2.7, -0.3, 0.55]];
  for (const [dx, y, dz, r] of crowns) {
    const c = [x + dx * s, y * s, z + dz * s];
    g.tube(trunk[2], c, 0.05 * s, 0.012 * s, M.BARK, 6, false);
    for (let i = 0; i < 520; i++) {
      const th = rand() * Math.PI * 2, ph = Math.acos(2 * rand() - 1), k = Math.cbrt(rand()) * r * s;
      leaf(g, [c[0] + Math.sin(ph) * Math.cos(th) * k * 1.25, c[1] + Math.cos(ph) * k * 0.55, c[2] + Math.sin(ph) * Math.sin(th) * k], 0.075 * s, 0.05 * s, M.LEAF);
    }
  }
}

function lantern(g, x, z) {
  g.blob([x, 0.05, z], 0.3, 0.09, 0.3, M.LANTERN, 0.05, 4, 3);
  g.tube([x, 0.08, z], [x, 0.56, z], 0.11, 0.085, M.LANTERN, 12);
  g.box(x, 0.6, z, 0.4, 0.09, 0.4, M.LANTERN, 0.03);
  g.box(x, 0.77, z, 0.22, 0.24, 0.22, M.GLOW);
  for (const [dx, dz] of [[-1, -1], [1, -1], [-1, 1], [1, 1]]) g.box(x + dx * 0.125, 0.77, z + dz * 0.125, 0.055, 0.25, 0.055, M.LANTERN, 0.012);
  g.tube([x, 0.89, z], [x, 1.09, z], 0.38, 0.07, M.LANTERN, 6);
  g.blob([x, 1.15, z], 0.075, 0.085, 0.075, M.LANTERN, 0, 1, 2);
}

// Rake in local space: tines at y = 0, head along x, handle towards +z.
export function buildRake() {
  const g = new Mesh();
  g.box(0, 0.087, 0, 0.40, 0.05, 0.06, M.RAKEWOOD, 0.014);
  for (let i = -2; i <= 2; i++) g.tube([i * 0.075, 0, 0], [i * 0.075, 0.072, 0], 0.007, 0.019, M.RAKEWOOD, 8);
  return g.data();
}

// The handle pivots on the head so it can lift clear of the stones.
export const HANDLE = { y: 0.095, len: 1.34, pitch: 0.66 };
export function buildHandle() {
  const g = new Mesh();
  const { y, len, pitch } = HANDLE;
  const at = (t) => [0, y + Math.sin(pitch) * len * t, Math.cos(pitch) * len * t];
  g.tube([0, y, 0.01], at(1), 0.021, 0.018, M.RAKEWOOD, 10);
  g.tube([-0.1, 0.1, 0.02], at(0.16), 0.009, 0.009, M.RAKEWOOD, 6);
  g.tube([0.1, 0.1, 0.02], at(0.16), 0.009, 0.009, M.RAKEWOOD, 6);
  g.tube(at(0.86), at(1), 0.024, 0.024, M.CEDAR, 10);
  return g.data();
}
