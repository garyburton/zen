// Plays the ball-pit loop in the wasm core: gather at a point, carry to the pit, pour.
import fs from 'node:fs';
const mod = new WebAssembly.Module(fs.readFileSync(new URL('../web/zen.wasm', import.meta.url)));
const inst = new WebAssembly.Instance(mod, { env: new Proxy({}, { get: () => () => 0 }) });
const e = inst.exports;
const sp = e.blood_alloc(e.zen_mem_size() >>> 0, 16) >>> 0;
const scratch = e.blood_alloc(196608 * 4 + 16, 16) >>> 0;
const stroke = e.blood_alloc(4096, 16) >>> 0;

e.zen_init(sp, 0, 0, 7); // low tier: 1600 balls, capacity 1100
const step = (n = 1) => { for (let i = 0; i < n; i++) e.zen_step(sp, 1 / 60); };
let carries = 0;
for (let round = 0; round < 90; round++) {
  // gather at a scattered point on the floor
  const gx = -3.6 + ((round * 37) % 70) / 10;   // -3.6 .. 3.3
  const gz = 2.6 - ((round * 53) % 48) / 10;    // 2.6 .. -2.1
  e.zen_pointer(sp, gx, gz, 1);
  for (let i = 0; i < 80; i++) { e.zen_step(sp, 1 / 60); if (e.zen_carry(sp) >= 48) break; }
  carries += e.zen_carry(sp);
  // move to the pit and release
  e.zen_pointer(sp, 0, 0, 1);
  step(20);
  e.zen_pointer(sp, 0, 0, 0);
  step(60);
}
console.log('total carried', carries, 'progress', e.zen_progress(sp).toFixed(3), 'carry now', e.zen_carry(sp));
// audio pull + restart + sand smooth paths
e.zen_restart(sp, 99); console.log('after restart progress', e.zen_progress(sp).toFixed(3));
e.zen_init(sp, 0, 1, 5);
console.log('smooth', e.zen_smooth_sand(sp));
step(30);
console.log('ok');
