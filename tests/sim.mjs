// Headless sim test: settle, gather + throw into the pit, rest stability, sand raking, cost.
import fs from 'node:fs';
const mod = new WebAssembly.Module(fs.readFileSync(new URL('../web/zen.wasm', import.meta.url)));
const e = new WebAssembly.Instance(mod, { env: new Proxy({}, { get: () => () => 0 }) }).exports;
const sp = e.blood_alloc(e.zen_mem_size() >>> 0, 16) >>> 0;
const scratch = e.blood_alloc(196608 * 4 + 16, 16) >>> 0;
const inBuf = e.blood_alloc(64, 16) >>> 0;
const strokeBuf = e.blood_alloc(64 * 12 + 16, 16) >>> 0;
let fail = 0;
const check = (ok, msg) => { console.log((ok ? 'ok   ' : 'FAIL ') + msg); if (!ok) fail++; };
const step = (n) => { for (let i = 0; i < n; i++) e.zen_step(sp, 1 / 60); };
const balls = () => { const n = e.zen_copy_balls(sp, scratch, 20800); return new Float32Array(e.memory.buffer, scratch, n * 8).slice(); };
const input = (px, pz, ax, az, gather, hy = 1.0, hz = pz - 0.7) => {
  new Float32Array(e.memory.buffer, inBuf, 10).set([px, pz, 0, ax, 0.1, az, px, hy, hz, gather]);
  e.zen_input(sp, inBuf, 10);
};
function motion() {
  const a = balls(); step(1); const b = balls();
  let moving = 0, max = 0, bad = 0;
  for (let i = 0; i < a.length; i += 8) {
    const d = Math.hypot(a[i] - b[i], a[i + 1] - b[i + 1], a[i + 2] - b[i + 2]);
    if (!Number.isFinite(d)) bad++;
    if (d > 0.0005) moving++;
    max = Math.max(max, d);
  }
  return { moving, max, bad };
}

for (const tier of [0, 2]) {
  let t0 = performance.now();
  const n = e.zen_init(sp, tier, 0, 11);
  console.log(`tier ${tier}: ${n} balls, init ${(performance.now() - t0).toFixed(0)} ms`);
  step(300);
  let m = motion();
  check(m.bad === 0 && m.moving < n * 0.01, `scatter at rest: ${m.moving} moving, max ${(m.max * 1000).toFixed(2)} mm`);

  let rounds = 0, worst = 0, burst = 0;
  for (; rounds < 90 && e.zen_progress(sp) < 0.96; rounds++) {
    // aim at a ball that is still outside the pit
    const b = balls(); let ax = 0, az = 3;
    for (let i = 0; i < b.length; i += 8) {
      const inPit = Math.abs(b[i]) < 2.2 && b[i + 2] > -4.6 && b[i + 2] < -1.4 && b[i + 1] < 1;
      if (!inPit && !(Math.abs(b[i]) < 2.6 && b[i + 2] < -1.0)) { ax = b[i]; az = b[i + 2]; break; }
    }
    input(0, 1, ax, az, 1); step(70);
    const got = e.zen_carry(sp); const before = e.zen_progress(sp) * n; // walk up to the pit, hold the armful over it and let go
    const dx = (rounds % 3 - 1) * 1.2, dz = -2.0 - (Math.floor(rounds / 3) % 3) * 0.95;
    input(dx, -0.6, dx, dz, 0, 1.08, dz); step(60);
    const t = performance.now(); let peak = 0; e.zen_drop(sp);
    const held = balls(); step(12); const soon = balls();
    for (let i = 0; i < held.length; i += 8) if (held[i + 7] > 0) peak = Math.max(peak, Math.hypot(soon[i] - held[i], soon[i + 2] - held[i + 2]));
    burst = Math.max(burst, peak); step(80); worst = Math.max(worst, (performance.now() - t) / 92); if (rounds === 0) console.log("      first armful:", got, "held,", Math.round(e.zen_progress(sp) * n - before), "landed in the pit");
  }
  check(burst < 0.12, `a dropped armful falls, not bursts: most any ball moves sideways in 0.2 s is ${(burst * 100).toFixed(1)} cm`);
  check(e.zen_progress(sp) > (tier ? 0.3 : 0.6), `filled ${(e.zen_progress(sp) * 100).toFixed(1)}% in ${rounds} armfuls, worst ${worst.toFixed(2)} ms/step`);
  input(0, 3, 0, 3, 0); step(300);
  m = motion();
  check(m.bad === 0 && m.moving < n * 0.01, `full pit at rest: ${m.moving} moving, max ${(m.max * 1000).toFixed(2)} mm`);
  const b = balls(); let top = 0, out = 0;
  for (let i = 0; i < b.length; i += 8) {
    top = Math.max(top, b[i + 1]);
    if (Math.abs(b[i]) > 4.5 || Math.abs(b[i + 2]) > 5 || b[i + 1] < 0) out++;
  }
  // nothing may hang in the air: every raised ball rests on a ball, the floor or a pit wall
  let floating = 0;
  for (let i = 0; i < b.length; i += 8) {
    if (b[i + 1] < 0.1) continue;
    const onWall = Math.abs(b[i]) < 2.52 && b[i + 2] < -1.1 && b[i + 1] < 0.7;
    let held = onWall && !(Math.abs(b[i]) < 2.1 && b[i + 2] > -4.5 && b[i + 2] < -1.5);
    for (let j = 0; j < b.length && !held; j += 8) {
      if (j !== i && b[j + 1] < b[i + 1] - 0.02 && Math.hypot(b[j] - b[i], b[j + 1] - b[i + 1], b[j + 2] - b[i + 2]) < 0.19) held = true;
    }
    if (!held) floating++;
  }
  check(floating === 0, `no floating balls (${floating})`);
  check(out === 0, `all inside the room, highest ball ${top.toFixed(2)} m`);
  t0 = performance.now(); step(120);
  console.log(`     resting step ${((performance.now() - t0) / 120).toFixed(2)} ms`);
}

// sand
e.zen_init(sp, 1, 1, 3);
const rows = () => {
  const p = e.zen_copy_sand(sp, scratch, 196608);
  const y0 = Number(p & 0xffffn), y1 = Number((p >> 16n) & 0xffffn);
  return y0 > y1 || y1 > 383 ? null : { y0, y1, v: new Float32Array(e.memory.buffer, scratch, (y1 - y0 + 1) * 512).slice() };
};
const first = rows();
check(first && first.y0 === 0 && first.y1 === 383, 'garden uploads pre-raked');
step(30); rows();
const pts = new Float32Array(e.memory.buffer, strokeBuf, 60 * 3);
for (let i = 0; i < 60; i++) pts.set([-2 + i * 0.06, 0.7, 1], i * 3);
let t0 = performance.now(); e.zen_stroke(sp, strokeBuf, 180); const stampMs = performance.now() - t0;
step(30);
const after = rows();
check(!!after, 'stroke marks rows dirty');
if (after) {
  // across the stroke the profile must alternate: count troughs
  const col = 200; let troughs = 0; const h = [];
  for (let z = 0.52; z < 0.88; z += 0.01) h.push(after.v[(Math.round((z + 1.92) / 0.01) - after.y0) * 512 + col]);
  for (let i = 1; i < h.length - 1; i++) if (h[i] < h[i - 1] && h[i] <= h[i + 1] && h[i] < 0.037) troughs++;
  check(troughs >= 4, `rake leaves ${troughs} grooves, depth ${((Math.max(...h) - Math.min(...h)) * 1000).toFixed(1)} mm (3.5 m stroke ${stampMs.toFixed(1)} ms)`);
}
e.zen_smooth_sand(sp); step(200);
const s = rows();
check(s && s.v.every((h) => Math.abs(h - 0.04) < 0.001), 'smoothing flattens the sand');
console.log(fail ? `${fail} FAILED` : 'ALL OK');
process.exit(fail ? 1 : 0);
