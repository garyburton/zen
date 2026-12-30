// Node smoke test for the Zen wasm core.
import fs from 'node:fs';
const bytes = fs.readFileSync(new URL('../web/zen.wasm', import.meta.url));
const mod = new WebAssembly.Module(bytes);
const imports = WebAssembly.Module.imports(mod);
const inst = new WebAssembly.Instance(mod, { env: new Proxy({}, { get: () => () => 0 }) });
const e = inst.exports;
if (e.__wasm_call_ctors) e.__wasm_call_ctors();
console.log('imports:', imports.length, 'exports:', Object.keys(e).join(','));

const memSize = e.zen_mem_size() >>> 0;
const statePtr = e.blood_alloc(memSize, 16) >>> 0;
const scratchPtr = e.blood_alloc(196608 * 4 + 16, 16) >>> 0;
const strokePtrAlloc = e.blood_alloc(4096, 16) >>> 0;
console.log('state bytes:', memSize, 'ptr:', statePtr);

function views() {
  return { f32: new Float32Array(e.memory.buffer), u32: new Uint32Array(e.memory.buffer) };
}
let v = views();

// ---- ball mode ----------------------------------------------------------
let t0 = performance.now();
const n = e.zen_init(statePtr, 2, 0, 12345);
console.log('ball init n =', n, 'in', (performance.now() - t0).toFixed(1), 'ms');
const instPtr = scratchPtr;
let t1 = performance.now();
for (let f = 0; f < 300; f++) {
  try { e.zen_step(statePtr, 1 / 60); }
  catch (err) {
    const tp = e.__blood_last_trap_ptr() >>> 0;
    const dv = new DataView(e.memory.buffer);
    let msg = '';
    for (let i = tp + 4; i < tp + 96; i++) { const c = dv.getUint8(i); if (c >= 32 && c < 127) msg += String.fromCharCode(c); else if (msg) break; }
    console.log('TRAP at frame', f, 'code', dv.getUint32(tp, true), 'msg', msg);
    process.exit(1);
  }
}
const ms = (performance.now() - t1) / 300;
v = views();
let bad = 0, maxAbsX = 0, maxAbsZ = 0;
const count = e.zen_copy_balls(statePtr, instPtr, 4096 * 12);
const base = instPtr / 4;
for (let i = 0; i < count; i++) {
  const o = base + i * 12;
  const x = v.f32[o], y = v.f32[o + 1], z = v.f32[o + 2];
  if (!Number.isFinite(x + y + z)) bad++;
  maxAbsX = Math.max(maxAbsX, Math.abs(x));
  maxAbsZ = Math.max(maxAbsZ, Math.abs(z));
}
console.log('ball step ms/frame (4096):', ms.toFixed(3), 'count', count, 'nonfinite', bad, 'maxX', maxAbsX.toFixed(2), 'maxZ', maxAbsZ.toFixed(2));

// ---- pointer interaction -------------------------------------------------
e.zen_pointer(statePtr, 3.0, 2.0, 1);
for (let f = 0; f < 90; f++) e.zen_step(statePtr, 1 / 60);
console.log('carried after 90 gather steps:', e.zen_carry(statePtr));
e.zen_pointer(statePtr, 0.0, 0.0, 1);
for (let f = 0; f < 30; f++) e.zen_step(statePtr, 1 / 60);
e.zen_pointer(statePtr, 0.0, 0.0, 0);
for (let f = 0; f < 120; f++) e.zen_step(statePtr, 1 / 60);
console.log('progress after pour:', e.zen_progress(statePtr).toFixed(3), 'carry', e.zen_carry(statePtr));
const audioPtr = scratchPtr;
const af = e.zen_audio(statePtr, audioPtr, 8);
const ab = audioPtr / 4;
console.log('audio:', [...v.f32.slice(ab, ab + 8)].map(x => +x.toFixed(3)).join(','));

// ---- sand mode ----------------------------------------------------------
t0 = performance.now();
e.zen_init(statePtr, 2, 1, 99);
console.log('sand init in', (performance.now() - t0).toFixed(1), 'ms');
const strokePtr = strokePtrAlloc;
const sv = views();
const sa = strokePtr / 4;
// rake a line stroke
let k = 0;
for (let i = 0; i <= 40; i++) {
  sv.f32[sa + k * 3] = -2.0 + i * 0.05;
  sv.f32[sa + k * 3 + 1] = 0.2 - i * 0.03;
  sv.f32[sa + k * 3 + 2] = 1;
  k++;
}
e.zen_stroke(statePtr, strokePtr, k * 3);
t1 = performance.now();
for (let f = 0; f < 60; f++) e.zen_step(statePtr, 1 / 60);
console.log('sand step ms/frame:', ((performance.now() - t1) / 60).toFixed(3));
const packed = Number(e.zen_copy_sand(statePtr, scratchPtr, 196608));
console.log('sand dirty packed y0/y1:', packed & 0xffff, (packed >> 16) & 0xffff);
console.log('OK');
