import fs from 'node:fs';
const mod = new WebAssembly.Module(fs.readFileSync(new URL('../web/zen.wasm', import.meta.url)));
const inst = new WebAssembly.Instance(mod, { env: new Proxy({}, { get: () => () => 0 }) });
const e = inst.exports;
const sp = e.blood_alloc(e.zen_mem_size() >>> 0, 16) >>> 0;
const scratch = e.blood_alloc(196608 * 4 + 16, 16) >>> 0;
const stroke = e.blood_alloc(4096, 16) >>> 0;
e.zen_init(sp, 2, 1, 3);
const f = new Float32Array(e.memory.buffer, stroke, 60 * 3);
for (let i = 0; i < 60; i++) { f[i * 3] = -1.0 + i * 0.02; f[i * 3 + 1] = -0.5; f[i * 3 + 2] = 1; }
e.zen_stroke(sp, stroke, 180);
e.zen_step(sp, 1 / 60);
const packed = Number(e.zen_copy_sand(sp, scratch, 196608));
const y0 = packed & 0xffff, y1 = (packed >>> 16) & 0xffff;
const s = new Float32Array(e.memory.buffer, scratch, (y1 - y0 + 1) * 512);
let mn = 1e9, mx = -1e9;
for (let i = 0; i < s.length; i++) { mn = Math.min(mn, s[i]); mx = Math.max(mx, s[i]); }
console.log('rows', y0, y1, 'min', mn.toFixed(5), 'max', mx.toFixed(5), 'span', (mx - mn).toFixed(5));
// print a horizontal scan across the stroke at the row nearest z=-0.5
const row = Math.round((-0.5 + 1.92) / 0.01);
const base = (row - y0) * 512;
const col0 = Math.round((-1.0 + 2.56) / 0.01);
let line = [];
for (let i = 0; i < 30; i++) line.push(s[base + col0 + 40 + i].toFixed(4));
console.log('scan', line.join(' '));
// step 120 frames and see if the grooves persist
for (let k = 0; k < 120; k++) e.zen_step(sp, 1 / 60);
const p2 = Number(e.zen_copy_sand(sp, scratch, 196608));
const y0b = p2 & 0xffff, y1b = (p2 >>> 16) & 0xffff;
const s2 = new Float32Array(e.memory.buffer, scratch, (y1b - y0b + 1) * 512);
let mn2 = 1e9, mx2 = -1e9;
for (let i = 0; i < s2.length; i++) { mn2 = Math.min(mn2, s2[i]); mx2 = Math.max(mx2, s2[i]); }
console.log('after 120 steps rows', y0b, y1b, 'min', mn2.toFixed(5), 'max', mx2.toFixed(5));
