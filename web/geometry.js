// Procedural static geometry. Vertex = position(3) normal(3) material(1).
import { sub, add, scale, cross, norm } from './math.js';

export const M = {
  CARPET: 0, WALL: 1, CEIL: 2, VINYL: 3, METAL: 4, LAMP: 5, PITMAT: 6, DOOR: 7, CLOUD: 8, VINYL2: 9,
  CEDAR: 10, PLASTER: 11, TILE: 12, MOSS: 13, ROCK: 14, LANTERN: 15, BARK: 16, LEAF: 17, BAMBOO: 18,
  RAKEWOOD: 19, PLANK: 20, GLOW: 21, PATH: 22, SHRUB: 23, WATER: 24, SHOJI: 25, STREAM: 26, BROAD: 27, NEEDLE: 28, HILL: 29, CORE: 30,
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
// Filled from the simulation's zen_layout before anything is built.
export const ROOM = {};
export const BED = {};
export const STONES = []; // x, z, radius (from Blood), height (looks only)
const STONE_HEIGHTS = [0.42, 0.14, 0.27, 0.30, 0.13];
let tine = 0;

export function configure(layout) {
  if (layout.stones.length !== STONE_HEIGHTS.length) throw new Error('stone count changed: update STONE_HEIGHTS and uStones');
  Object.assign(ROOM, layout.room);
  Object.assign(BED, layout.bed);
  STONES.splice(0, STONES.length, ...layout.stones.map((s, i) => [...s, STONE_HEIGHTS[i]]));
  tine = layout.tine;
}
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
  for (let i = 0; i < 11; i++) g.box(0, -0.02, Z + 0.34 + i * 0.245, 11, 0.07, 0.232, M.PLANK, 0.008);
  // stones set into the gravel, each with a mossy skirt
  STONES.forEach(([x, z, r, h], i) => {
    g.blob([x, BED.y + h * 0.3, z], r * 0.98, h, r * 0.9, M.ROCK, 0.17, 3 + i * 5.3, 4, true);
    g.blob([x, BED.y, z], r * 1.05, 0.06, r * 1.0, M.MOSS, 0.1, 9 + i, 3);
  });
  lantern(g, -3.25, -1.55);
  fountain(g);
  // clipped azaleas and rocks around the edges
  for (const [x, z, r] of [[-3.9, -2.5, 0.55], [-3.2, -2.65, 0.36], [1.35, -2.6, 0.36], [4.15, -2.5, 0.56], [4.75, -2.6, 0.38], [4.7, 2.0, 0.42], [-4.7, 2.6, 0.5], [-4.3, 0.4, 0.5], [4.2, -0.6, 0.45]]) {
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
  // fallen leaves
  for (let i = 0; i < 150; i++) {
    const x = (rand() - 0.5) * 9, z = -2.8 + rand() * 6;
    if (Math.abs(x) < X + 0.2 && Math.abs(z) < Z + 0.2) continue;
    leaf(g, [x, z > Z + 0.2 ? 0.02 : 0.03, z], 0.05, 0.035, M.LEAF, true);
  }
  return g.data();
}

// ---- the woodland beyond the walls ------------------------------------------
// Three kinds of tree made of many small leaves. Each leaf is lit by the direction it
// sits from its clump's centre, so a crown shades like a soft volume and not a ball.
export function buildTrees() {
  seedState = 4242;
  const g = new Mesh();
  const spot = (x, z) => {
    const s = 0.8 + rand() * 0.45, k = rand();
    if (k < 0.36) cedar(g, x, z, s); else if (k < 0.74) broadleaf(g, x, z, s); else pine(g, x, z, s);
  };
  // behind the back wall, two staggered rows; the maples and bamboo keep their places
  for (let x = 0.2; x <= 11; x += 1.55) if (Math.abs(x - 3.4) > 1.3) spot(x + rand() * 0.6, -5.6 - rand() * 1.2);
  for (let x = -11; x <= 11; x += 1.7) spot(x + rand() * 0.8, -8.4 - rand() * 2.2);
  for (const side of [-1, 1]) for (let z = -4.6; z <= 8; z += 1.75) spot(side * (6.9 + rand() * 1.9), z + rand() * 0.7);
  for (let x = -6; x <= 6; x += 2) spot(x + rand(), 7.6 + rand() * 1.6);
  hills(g, 17, 1.3, 2.4, 1);
  hills(g, 27, 3.2, 4.0, 2);
  return g.data();
}

function sprig(g, centre, p, len, wid, m, lift = 0.45) {
  const n = norm(add(norm(sub(p, centre)), [0, lift, 0]));
  const a = rand() * Math.PI * 2;
  const u = norm([Math.cos(a), (rand() - 0.5) * 1.1, Math.sin(a)]);
  const v = norm(cross(u, n));
  g.quad(add(p, scale(u, -len)), add(p, scale(v, -wid)), add(p, scale(u, len)), add(p, scale(v, wid)), m, n);
}

// an ellipsoid of leaves, thickest near its skin
function clump(g, c, rx, ry, rz, count, len, wid, m, lift) {
  for (let i = 0; i < count; i++) {
    const th = rand() * Math.PI * 2, y = 2 * rand() - 1, ring = Math.sqrt(1 - y * y), k = 0.55 + 0.5 * Math.sqrt(rand());
    sprig(g, c, [c[0] + Math.cos(th) * ring * rx * k, c[1] + y * ry * k, c[2] + Math.sin(th) * ring * rz * k], len, wid, m, lift);
  }
}

function broadleaf(g, x, z, s) {
  const fork = [x + (rand() - 0.5) * 0.3, 1.25 * s, z];
  g.tube([x, -0.1, z], fork, 0.14 * s, 0.09 * s, M.BARK, 8, false);
  const top = 2.5 * s;
  for (const [dx, dy, dz, r] of [[0, 0.35, 0, 0.82], [-0.7, -0.25, 0.15, 0.6], [0.72, -0.15, -0.1, 0.62], [0.1, -0.35, 0.6, 0.55], [-0.15, -0.2, -0.65, 0.55], [0.3, 0.85, 0.15, 0.5]]) {
    const c = [x + dx * s, top + dy * s, z + dz * s];
    g.tube(fork, c, 0.045 * s, 0.012 * s, M.BARK, 5, false);
    clump(g, c, r * s * 0.55, r * s * 0.45, r * s * 0.55, Math.round(120 * r), 0.11 * s, 0.065 * s, M.CORE, 0.2);
    clump(g, c, r * s, r * s * 0.8, r * s, Math.round(330 * r), 0.082 * s, 0.047 * s, M.BROAD, 0.45);
  }
}

// Japanese cedar: a tall dark cone of drooping tiers
function cedar(g, x, z, s) {
  const h = (3.4 + rand() * 1.4) * s;
  g.tube([x, -0.1, z], [x, h * 0.92, z], 0.12 * s, 0.02, M.BARK, 7, false);
  const tiers = 16;
  for (let i = 0; i < tiers; i++) {
    const t = i / (tiers - 1), y = 0.7 * s + t * (h - 0.75 * s), r = (1 - t) * 0.85 * s + 0.13;
    clump(g, [x, y, z], r * 0.55, 0.2 * s, r * 0.55, Math.round(12 + r * 40), 0.13 * s, 0.06 * s, M.CORE, 0.3);
    clump(g, [x + (rand() - 0.5) * 0.12, y, z + (rand() - 0.5) * 0.12], r, 0.26 * s, r, Math.round(30 + r * 95), 0.1 * s, 0.03 * s, M.NEEDLE, 0.7);
  }
}

// garden pine: a leaning, crooked trunk carrying flat cloud-like pads
function pine(g, x, z, s) {
  const lean = (rand() - 0.5) * 1.1;
  const trunk = [[x, -0.1, z], [x + lean * 0.45 * s, 1.0 * s, z + 0.1], [x + lean * 0.2 * s, 1.9 * s, z - 0.08], [x + lean * 0.75 * s, 2.8 * s, z]];
  for (let i = 0; i < 3; i++) g.tube(trunk[i], trunk[i + 1], (0.15 - i * 0.035) * s, (0.115 - i * 0.035) * s, M.BARK, 8, false);
  const pads = [[1, -0.95, 0.2, 0.62], [1, 0.8, 0.55, 0.5], [2, 0.9, 0.05, 0.65], [2, -0.65, 0.4, 0.48], [3, 0.05, 0.2, 0.7]];
  for (const [at, dx, dy, r] of pads) {
    const c = [trunk[at][0] + dx * s, trunk[at][1] + dy * s, trunk[at][2] + (rand() - 0.5) * 0.7 * s];
    g.tube(trunk[at], [c[0], c[1] - 0.08, c[2]], 0.04 * s, 0.015, M.BARK, 5, false);
    clump(g, c, r * s * 0.65, 0.1 * s, r * s * 0.55, Math.round(110 * r), 0.1 * s, 0.045 * s, M.CORE, 0.6);
    clump(g, c, r * s, 0.22 * s, r * s * 0.85, Math.round(260 * r), 0.1 * s, 0.022 * s, M.NEEDLE, 0.9);
  }
}

// distant wooded ridges, left to the haze to soften
function hills(g, radius, low, rise, seed) {
  const steps = 620;
  const height = (i) => {
    const a = (i % steps) / steps * Math.PI * 2, cx = Math.cos(a) * 3.2 + seed * 7, cz = Math.sin(a) * 3.2;
    return low + rise * noise3(cx, seed, cz) + 0.5 * noise3(cx * 5, seed, cz * 5) + 0.28 * noise3(cx * 22, seed, cz * 22)
      + (i % 3 === 1 ? 0.1 + 0.22 * noise3(cx * 41, seed, cz * 41) : 0); // tree tops along the crest
  };
  const at = (i, y) => { const a = i / steps * Math.PI * 2; return [Math.cos(a) * radius, y, Math.sin(a) * radius]; };
  for (let i = 0; i < steps; i++) {
    const a = i / steps * Math.PI * 2;
    g.quad(at(i, -0.5), at(i + 1, -0.5), at(i + 1, height(i + 1)), at(i, height(i)), M.HILL, [-Math.cos(a) * 0.7, 0.7, -Math.sin(a) * 0.7]);
  }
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

// earthen walls with posts and tiled caps close the garden on three sides. Kept apart from
// the other scenery so a low sun is not blocked by them.
export function buildWalls() {
  const g = new Mesh();
  wallRun(g, 'x', -3.05, -5.4, 5.4, 1);
  wallRun(g, 'z', -5.4, -3.05, 4.7, 1);
  wallRun(g, 'z', 5.4, -3.05, 4.7, -1);
  return g.data();
}

function wallRun(g, axis, at, from, to, face) {
  const mid = (from + to) / 2, len = to - from;
  const pt = (u, y, d) => (axis === 'x' ? [u, y, at + d * face] : [at + d * face, y, u]);
  const box = (u, y, d, su, sy, sd, m, bevel) => {
    const [x, , z] = pt(u, y, d);
    g.box(x, y, z, axis === 'x' ? su : sd, sy, axis === 'x' ? sd : su, m, bevel);
  };
  box(mid, 0.55, 0, len, 1.1, 0.16, M.PLASTER);
  box(mid, 0.09, 0.1, len, 0.18, 0.08, M.ROCK);
  for (let u = from + 0.1; u <= to; u += 1.9) box(u, 0.57, 0.09, 0.11, 1.14, 0.05, M.CEDAR, 0.01);
  box(mid, 1.13, 0, len, 0.07, 0.26, M.CEDAR, 0.01);
  for (let u = from + 0.05; u <= to; u += 0.13) {
    g.tube(pt(u, 1.34, 0), pt(u, 1.17, 0.24), 0.042, 0.048, M.TILE, 8);
    g.tube(pt(u, 1.34, 0), pt(u, 1.17, -0.24), 0.042, 0.048, M.TILE, 8, false);
  }
  g.tube(pt(from, 1.37, 0), pt(to, 1.37, 0), 0.062, 0.062, M.TILE, 10);
}

// The tea house behind you. Kept separate so its eaves never shade the whole garden.
export function buildHouse() {
  const g = new Mesh();
  g.box(0, 1.2, 4.72, 11, 2.3, 0.08, M.SHOJI);
  for (let x = -5.4; x <= 5.4; x += 0.3) g.box(x, 1.2, 4.67, 0.022, 2.3, 0.02, M.CEDAR);
  for (const y of [0.1, 0.62, 1.14, 1.66, 2.3]) g.box(0, y, 4.66, 11, 0.035, 0.025, M.CEDAR);
  for (let x = -5.4; x <= 5.4; x += 1.8) g.box(x, 1.2, 4.63, 0.13, 2.4, 0.11, M.CEDAR, 0.015);
  g.box(0, 2.44, 4.55, 11, 0.16, 0.2, M.CEDAR, 0.02);
  for (let x = -5.4; x <= 5.4; x += 0.45) g.tube([x, 2.5, 4.7], [x, 2.25, 3.75], 0.035, 0.035, M.CEDAR, 6);
  for (let x = -5.45; x <= 5.45; x += 0.15) g.tube([x, 2.62, 4.75], [x, 2.3, 3.6], 0.055, 0.062, M.TILE, 8);
  g.quad([-5.6, 2.55, 4.72], [5.6, 2.55, 4.72], [5.6, 3.5, 6.2], [-5.6, 3.5, 6.2], M.TILE, [0, 0.54, -0.84]);
  g.tube([-5.6, 3.52, 6.2], [5.6, 3.52, 6.2], 0.09, 0.09, M.TILE, 10);
  return g.data();
}

// ---- shishi-odoshi, the bamboo deer scarer -----------------------------------
export const FOUNTAIN = { x: 2.9, z: -2.52, scale: 1.35, period: 12, tipAt: 9.3, knockAt: 10.75 };
const REST = 0.42, TIPPED = -0.52, PIVOT_Y = 0.36;

// tube angle over one cycle: fill, tip, pour, swing back and knock on the stone
export function scarerAngle(t) {
  const { tipAt, knockAt } = FOUNTAIN;
  const ease = (v) => v * v * (3 - 2 * v);
  if (t < tipAt - 0.5) return REST - 0.05 * Math.max(0, (t - 6) / (tipAt - 6.5));
  if (t < tipAt) return REST - 0.05 - (REST - 0.05 - TIPPED) * ease((t - tipAt + 0.5) / 0.5);
  if (t < knockAt - 0.45) return TIPPED;
  if (t < knockAt) return TIPPED + (REST - TIPPED) * ((t - knockAt + 0.45) / 0.45) ** 2;
  const s = t - knockAt;
  return REST - 0.09 * Math.abs(Math.sin(s * 14)) * Math.exp(-s * 7);
}

export function scarerMatrix(phase) {
  const { x, z, scale } = FOUNTAIN;
  // positive angle lifts the mouth, which points towards -x
  const a = -scarerAngle(phase), c = Math.cos(a) * scale, s = Math.sin(a) * scale;
  return new Float32Array([c, s, 0, 0, -s, c, 0, 0, 0, 0, scale, 0, x, PIVOT_Y * scale, z, 1]);
}

function fountain(g) {
  const { x, z, scale: k } = FOUNTAIN;
  const at = (dx, y, dz) => [x + dx * k, y * k, z + dz * k];
  // stone basin with water, under the mouth
  g.tube(at(-0.47, -0.02, 0), at(-0.47, 0.1, 0), 0.27 * k, 0.24 * k, M.LANTERN, 18);
  g.tube(at(-0.47, 0.1, 0), at(-0.47, 0.106, 0), 0.19 * k, 0.19 * k, M.WATER, 18);
  for (let i = 0; i < 9; i++) {
    const t = (i / 9) * Math.PI * 2;
    g.blob(at(-0.47 + Math.cos(t) * 0.23, 0.1, Math.sin(t) * 0.23), 0.075 * k, 0.04 * k, 0.075 * k, M.ROCK, 0.18, i, 2);
  }
  // the knocking stone under the tail, and the two pivot posts
  g.blob(at(0.47, 0.06, 0), 0.14 * k, 0.095 * k, 0.12 * k, M.ROCK, 0.1, 5, 3, true);
  for (const dz of [-0.11, 0.11]) g.tube(at(0, 0, dz), at(0, 0.44, dz), 0.038 * k, 0.034 * k, M.BAMBOO, 10);
  g.tube(at(0, 0.36, -0.14), at(0, 0.36, 0.14), 0.014 * k, 0.014 * k, M.CEDAR, 8);
  // spout: a post, a pipe over the mouth and a thin thread of water
  g.tube(at(-0.42, 0, -0.34), at(-0.42, 0.8, -0.34), 0.045 * k, 0.04 * k, M.BAMBOO, 10);
  g.tube(at(-0.42, 0.74, -0.34), at(-0.41, 0.72, 0.0), 0.028 * k, 0.028 * k, M.BAMBOO, 10);
  g.tube(at(-0.41, 0.705, 0), at(-0.4, 0.54, 0), 0.009 * k, 0.012 * k, M.STREAM, 8, false);
  for (let i = 0; i < 12; i++) leaf(g, at(-0.78 + rand() * 0.2, 0.015 + rand() * 0.03, -0.3 + rand() * 0.6), 0.09, 0.022, M.BAMBOO, true);
}

// the rocking tube, around its pivot; mouth at -x
export function buildRocker() {
  const g = new Mesh();
  g.tube([-0.42, 0, 0], [0.5, 0, 0], 0.062, 0.062, M.BAMBOO, 16);
  for (const u of [-0.405, -0.1, 0.24, 0.49]) g.tube([u - 0.012, 0, 0], [u + 0.012, 0, 0], 0.068, 0.068, M.RAKEWOOD, 16);
  g.tube([-0.423, 0, 0], [-0.4205, 0, 0], 0.046, 0.046, M.DOOR, 16);
  return g.data();
}

// water leaving the mouth while the tube is tipped
export function buildPour() {
  const g = new Mesh();
  const { x, z, scale: k } = FOUNTAIN;
  const at = (dx, y) => [x + dx * k, y * k, z];
  g.tube(at(-0.368, 0.152), at(-0.43, 0.135), 0.022 * k, 0.02 * k, M.STREAM, 8, false);
  g.tube(at(-0.43, 0.135), at(-0.47, 0.105), 0.02 * k, 0.014 * k, M.STREAM, 8, false);
  return g.data();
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
  for (let i = -2; i <= 2; i++) g.tube([i * tine, 0, 0], [i * tine, 0.072, 0], 0.007, 0.019, M.RAKEWOOD, 8);
  return g.data();
}

// Unit-length handle along +z, stretched from the head to the hands each frame.
export function buildHandle() {
  const g = new Mesh();
  g.tube([0, 0, 0], [0, 0, 1], 0.019, 0.018, M.RAKEWOOD, 12);
  g.tube([0, 0, 0.8], [0, 0, 0.99], 0.023, 0.023, M.CEDAR, 12);
  g.tube([-0.09, 0, 0.005], [0, 0, 0.13], 0.009, 0.009, M.RAKEWOOD, 8);
  g.tube([0.09, 0, 0.005], [0, 0, 0.13], 0.009, 0.009, M.RAKEWOOD, 8);
  return g.data();
}
