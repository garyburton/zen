import fs from 'node:fs';
const bytes = fs.readFileSync(new URL('../web/zen.wasm', import.meta.url));
const mod = new WebAssembly.Module(bytes);
const inst = new WebAssembly.Instance(mod, { env: new Proxy({}, { get: () => () => 0 }) });
const e = inst.exports;
const sp = e.blood_alloc(e.zen_mem_size() >>> 0, 16) >>> 0;
const scratch = e.blood_alloc(196608 * 4 + 16, 16) >>> 0;
e.zen_init(sp, 2, 1, 99);
function stats(label) {
  const packed = Number(e.zen_copy_sand(sp, scratch, 196608));
  const y0 = packed & 0xffff, y1 = (packed >>> 16) & 0xffff;
  if (y0 > y1 || y1 > 383) { console.log(label, 'no rows'); return; }
  const f = new Float32Array(e.memory.buffer, scratch, (y1 - y0 + 1) * 512);
  let mn = 1e9, mx = -1e9, sum = 0;
  for (const v of f) { mn = Math.min(mn, v); mx = Math.max(mx, v); sum += v; }
  console.log(label, 'rows', y0, y1, 'min', mn.toFixed(4), 'max', mx.toFixed(4), 'mean', (sum / f.length).toFixed(4));
}
stats('after init');
for (let i = 0; i < 60; i++) e.zen_step(sp, 1 / 60);
stats('after 60 steps');
