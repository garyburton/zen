// Pours a lot of balls into the pit, then measures whether pit balls come to rest.
import fs from 'node:fs';
const mod = new WebAssembly.Module(fs.readFileSync(new URL('../web/zen.wasm', import.meta.url)));
const inst = new WebAssembly.Instance(mod, { env: new Proxy({}, { get: () => () => 0 }) });
const e = inst.exports;
const sp = e.blood_alloc(e.zen_mem_size() >>> 0, 16) >>> 0;
const scratch = e.blood_alloc(196608 * 4 + 16, 16) >>> 0;
e.zen_init(sp, 0, 0, 11);
let seed = 99;
const rnd = () => { seed = (seed * 1103515245 + 12345) & 0x7fffffff; return seed / 0x7fffffff; };
for (let r = 0; r < 200 && e.zen_progress(sp) < 0.8; r++) {
  e.zen_pointer(sp, (rnd() * 2 - 1) * 5.6, (rnd() * 2 - 1) * 3.2, 1);
  for (let i = 0; i < 70; i++) e.zen_step(sp, 1 / 60);
  e.zen_pointer(sp, 0, 0, 1);
  for (let i = 0; i < 20; i++) e.zen_step(sp, 1 / 60);
  e.zen_pointer(sp, 0, 0, 0);
  for (let i = 0; i < 50; i++) e.zen_step(sp, 1 / 60);
}
for (let i = 0; i < 300; i++) e.zen_step(sp, 1 / 60);
const count = e.zen_copy_balls(sp, scratch, 4096 * 12) >>> 0;
const before = new Float32Array(e.memory.buffer, scratch, count * 12).slice();
e.zen_step(sp, 1 / 60);
e.zen_copy_balls(sp, scratch, 4096 * 12);
const after = new Float32Array(e.memory.buffer, scratch, count * 12);
let moving = 0, pit = 0, maxD = 0;
for (let i = 0; i < count; i++) {
  if (before[i * 12 + 1] > 0.12) {
    pit++;
    const d = Math.hypot(before[i * 12] - after[i * 12], before[i * 12 + 2] - after[i * 12 + 2]);
    if (d > 0.0005) moving++;
    maxD = Math.max(maxD, d);
  }
}
console.log('fill', e.zen_progress(sp).toFixed(3), 'pit balls', pit, 'still moving >0.5mm/frame:', moving, 'max', (maxD * 1000).toFixed(2), 'mm');
