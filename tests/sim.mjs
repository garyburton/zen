// Headless game test: plays both rooms through the same controls the page uses.
import fs from 'node:fs';
const mod = new WebAssembly.Module(fs.readFileSync(new URL('../web/zen.wasm', import.meta.url)));
const e = new WebAssembly.Instance(mod, {}).exports;
const sp = e.blood_alloc(e.zen_mem_size() >>> 0, 16) >>> 0;
const scratch = e.blood_alloc(196608 * 4 + 16, 16) >>> 0;
const io = e.blood_alloc(256, 16) >>> 0;
const f32 = (ptr, n) => new Float32Array(e.memory.buffer, ptr, n);

e.zen_layout(io, 36);
const L = f32(io, 36).slice();
const [roomX, roomZ, , pitX, pitZ0, pitZ1, wall, , eye, inst, gridW, gridH, cell, , tine] = L;
const stones = Array.from({ length: L[15] }, (_, i) => [L[16 + i * 3], L[17 + i * 3], L[18 + i * 3]]);

let fail = 0;
const check = (ok, msg) => { console.log((ok ? 'ok   ' : 'FAIL ') + msg); if (!ok) fail++; };
const view = () => { e.zen_view(sp, io, 7); const [x, z, rx, rz, angle, lift, down] = f32(io, 7); return { x, z, rx, rz, angle, lift, down }; };
const frames = (n, { fwd = 0, side = 0, yaw = 0, pitch = -0.7, gather = 0 } = {}) => {
  for (let i = 0; i < n; i++) {
    f32(io, 6).set([1 / 60, fwd, side, yaw, pitch, gather]);
    e.zen_control(sp, io, 6);
    e.zen_step(sp, 1 / 60);
  }
};
const step = (n) => { for (let i = 0; i < n; i++) e.zen_step(sp, 1 / 60); };
const balls = () => { const n = e.zen_copy_balls(sp, scratch, 196608); return f32(scratch, n * inst).slice(); };
const inPit = (x, y, z) => Math.abs(x) < pitX && z > pitZ0 && z < pitZ1 && y < 1.05;
function motion() {
  const a = balls(); step(1); const b = balls();
  let moving = 0, max = 0, bad = 0;
  for (let i = 0; i < a.length; i += inst) {
    const d = Math.hypot(a[i] - b[i], a[i + 1] - b[i + 1], a[i + 2] - b[i + 2]);
    if (!Number.isFinite(d)) bad++;
    if (d > 0.0005) moving++;
    max = Math.max(max, d);
  }
  return { moving, max, bad };
}
// where to stand to reach into the pit: along the front and both sides
const SPOTS = [
  ...[-1.5, -0.5, 0.5, 1.5].map((x) => ({ x, z: pitZ1 + wall + 0.3, yaw: 0 })),
  ...[-4.0, -3.1, -2.2].flatMap((z) => [
    { x: -(pitX + wall + 0.3), z, yaw: -Math.PI / 2 }, { x: pitX + wall + 0.3, z, yaw: Math.PI / 2 }]),
];

for (const tier of [0, 2]) {
  let t0 = performance.now();
  const n = e.zen_init(sp, tier, 0, 11);
  console.log(`tier ${tier}: ${n} balls, init ${(performance.now() - t0).toFixed(0)} ms`);
  step(300);
  let m = motion();
  check(m.bad === 0 && m.moving < n * 0.01, `scatter at rest: ${m.moving} moving`);
  frames(300, { fwd: 1 });
  check(Math.abs(view().z - (pitZ1 + wall + 0.3)) < 0.02, `walking forward stops at the pit (z ${view().z.toFixed(2)})`);
  frames(400, { side: 1 });
  check(Math.abs(view().x - (roomX - 0.35)) < 0.02, `strafing stops at the wall (x ${view().x.toFixed(2)})`);

  let rounds = 0, worst = 0, burst = 0;
  for (; rounds < 150 && e.zen_progress(sp) < 0.96; rounds++) {
    // stand near a stray ball, look at it and gather
    const b = balls(); let ax = 0, az = 3;
    for (let i = 0, seen = 0; i < b.length; i += inst) {
      if (Math.abs(b[i]) < pitX + 0.4 && b[i + 2] < pitZ1 + 0.5) continue;
      ax = b[i]; az = b[i + 2];
      if (seen++ >= (rounds % 5) * 7) break;
    }
    const px = ax - Math.sign(ax || 1) * 0.9, pz = az + (az > 3 ? -1.2 : 1.2);
    const yaw = Math.atan2(px - ax, pz - az), pitch = Math.atan2(0.1 - eye, Math.hypot(ax - px, az - pz));
    e.zen_place(sp, px, Math.min(roomZ - 0.35, pz));
    frames(90, { yaw, pitch, gather: 1 });
    const got = e.zen_carry(sp), before = e.zen_progress(sp) * n;
    const spot = SPOTS[rounds % SPOTS.length];
    e.zen_place(sp, spot.x, spot.z);
    frames(60, { yaw: spot.yaw });
    const t = performance.now();
    const held = balls(); e.zen_drop(sp); step(12); const soon = balls();
    for (let i = 0; i < held.length; i += inst) if (held[i + 7] > 0) burst = Math.max(burst, Math.hypot(soon[i] - held[i], soon[i + 2] - held[i + 2]));
    step(80);
    worst = Math.max(worst, (performance.now() - t) / 92);
    if (rounds === 0) console.log(`      first armful: ${got} held, ${Math.round(e.zen_progress(sp) * n - before)} landed in the pit`);
  }
  check(burst < 0.15, `a dropped armful falls, not bursts (max sideways in 0.2 s: ${(burst * 100).toFixed(1)} cm)`);
  check(e.zen_progress(sp) >= 0.9, `the pit fills by dropping from its edges: ${(e.zen_progress(sp) * 100).toFixed(1)}% in ${rounds} armfuls, worst ${worst.toFixed(2)} ms/step`);
  step(300);
  m = motion();
  check(m.bad === 0 && m.moving < n * 0.01, `full pit at rest: ${m.moving} moving`);
  const b = balls(); let floating = 0, out = 0, top = 0;
  for (let i = 0; i < b.length; i += inst) {
    const [x, y, z] = [b[i], b[i + 1], b[i + 2]];
    top = Math.max(top, y);
    if (Math.abs(x) > roomX || Math.abs(z) > roomZ || y < 0) out++;
    if (y < 0.1) continue;
    let ok = Math.abs(x) < pitX + wall + 0.1 && z < pitZ1 + wall + 0.1 && y < 0.7 && !(Math.abs(x) < pitX - 0.1 && z < pitZ1 - 0.1 && z > pitZ0 + 0.1);
    for (let j = 0; j < b.length && !ok; j += inst) if (j !== i && b[j + 1] < y - 0.02 && Math.hypot(b[j] - x, b[j + 1] - y, b[j + 2] - z) < 0.19) ok = true;
    if (!ok) floating++;
  }
  check(floating === 0, `no floating balls (${floating})`);
  check(out === 0, `all inside the room, highest ball ${top.toFixed(2)} m`);
}

// ---- sand garden ---------------------------------------------------------------
e.zen_init(sp, 1, 1, 3);
const sand = () => {
  const p = e.zen_copy_sand(sp, scratch, 196608);
  const y0 = Number(p & 0xffffn), y1 = Number((p >> 16n) & 0xffffn);
  return y0 > y1 || y1 >= gridH ? null : { y0, y1, v: f32(scratch, (y1 - y0 + 1) * gridW).slice() };
};
const full = sand();
check(full && full.y0 === 0 && full.y1 === gridH - 1, 'garden uploads pre-raked');
const height = full.v;
const refresh = () => { const s = sand(); if (s) height.set(s.v, s.y0 * gridW); };
const at = (x, z) => height[Math.round((z + gridH * cell / 2) / cell - 0.5) * gridW + Math.round((x + gridW * cell / 2) / cell - 0.5)];
const across = () => { const h = []; for (let x = -0.3; x < 0.15; x += cell) h.push(at(x, 1.0)); return h; };

const plain = across();
e.zen_place(sp, -0.1, 3.0);
frames(30, { pitch: -0.72 });
frames(90, { fwd: 1, pitch: -0.72 });
refresh();
check(across().every((v, i) => v === plain[i]), 'walking with the rake lifted leaves the sand alone');
e.zen_place(sp, -0.1, 3.0);
frames(30, { pitch: -0.72 });
check(e.zen_rake(sp) === 1, 'rake goes down');
frames(100, { fwd: 1, pitch: -0.72 });
refresh();
const h = across();
let troughs = 0;
for (let i = 1; i < h.length - 1; i++) if (h[i] < h[i - 1] && h[i] <= h[i + 1] && h[i] < 0.037) troughs++;
check(troughs >= 4, `walking with the rake down leaves ${troughs} grooves along the path`);
check(Math.abs((Math.max(...h) - Math.min(...h)) - 0.022) < 0.008, `groove depth ${((Math.max(...h) - Math.min(...h)) * 1000).toFixed(1)} mm (tine spacing ${(tine * 100).toFixed(1)} cm)`);
check(e.zen_rake(sp) === 0, 'rake lifts');
let inside = 0;
for (const [sx, sz, r] of stones) {
  e.zen_place(sp, sx, sz + 1.6);
  for (const yaw of [-0.2, 0, 0.2]) { frames(5, { yaw, pitch: -0.75 }); const v = view(); if (Math.hypot(v.rx - sx, v.rz - sz) < r + 0.08) inside++; }
}
check(inside === 0, 'the rake head stays out of the stones');
e.zen_smooth_sand(sp); step(200); refresh();
check(height.every((v) => Math.abs(v - L[13]) < 0.001), 'smoothing flattens the sand');
// ---- the garden's day -------------------------------------------------------------
const { daylight, hourAt, birdsong, DAY_SECONDS } = await import('../web/daylight.js');
let jump = 0, at18 = 0, lightSwap = 0, prev = daylight(hourAt(0));
for (let s = 0.1; s <= DAY_SECONDS + 1; s += 0.1) {
  const d = daylight(hourAt(s));
  for (const k of ['sun', 'ambSky', 'horizon', 'zenith']) d[k].forEach((v, i) => { jump = Math.max(jump, Math.abs(v - prev[k][i])); });
  // the key light may only change sides while it is dark
  if (Math.hypot(...d.light.map((v, i) => v - prev.light[i])) > 0.2) lightSwap = Math.max(lightSwap, Math.hypot(...d.sun), Math.hypot(...prev.sun));
  if (!at18 && d.hour >= 18.8) at18 = s;
  prev = d;
}
check(jump < 0.03, `the light changes smoothly (largest step ${jump.toFixed(4)} per tenth of a second)`);
check(lightSwap < 0.05, `sun and moon trade places in the dark (brightness ${lightSwap.toFixed(3)})`);
check(at18 > 60 && at18 < 150, `sunset arrives ${Math.round(at18)} s after entering`);
check(birdsong(6.3) === 1 && birdsong(18) > 0.5 && birdsong(12) === 0 && birdsong(23) === 0, 'birds sing at dawn and sundown only');
console.log(fail ? `${fail} FAILED` : 'ALL OK');
process.exit(fail ? 1 : 0);
