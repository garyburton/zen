// Thin wrapper around the Blood wasm core.
export async function createZen(url) {
  const buf = await (await fetch(url)).arrayBuffer();
  const mod = await WebAssembly.compile(buf);
  const env = {};
  for (const im of WebAssembly.Module.imports(mod)) {
    if (!env[im.module]) env[im.module] = {};
    env[im.module][im.name] = () => 0;
  }
  const inst = await WebAssembly.instantiate(mod, env);
  const e = inst.exports;
  if (e.__wasm_call_ctors) e.__wasm_call_ctors();

  const statePtr = e.blood_alloc(e.zen_mem_size() >>> 0, 16) >>> 0;
  const scratchFloats = 196608;
  const scratchPtr = e.blood_alloc(scratchFloats * 4 + 16, 16) >>> 0;
  const strokePtr = e.blood_alloc(64 * 3 * 4 + 16, 16) >>> 0;
  const audioPtr = e.blood_alloc(64, 16) >>> 0;

  const f32 = (ptr, len) => new Float32Array(e.memory.buffer, ptr, len);

  return {
    mem: e.memory,
    statePtr,
    init(tier, mode, seed) { return e.zen_init(statePtr, tier, mode, seed) >>> 0; },
    step(dt) { return e.zen_step(statePtr, dt) >>> 0; },
    pointer(x, z, buttons) { return e.zen_pointer(statePtr, x, z, buttons) >>> 0; },
    stroke(pts) {
      const n = Math.min(pts.length / 3, 64);
      if (n < 2) return 0;
      const v = f32(strokePtr, n * 3);
      for (let i = 0; i < n * 3; i++) v[i] = pts[i];
      return e.zen_stroke(statePtr, strokePtr, n * 3) >>> 0;
    },
    balls() {
      const count = e.zen_copy_balls(statePtr, scratchPtr, scratchFloats) >>> 0;
      return { count, view: f32(scratchPtr, count * 12) };
    },
    sand() {
      const packed = Number(e.zen_copy_sand(statePtr, scratchPtr, scratchFloats));
      if (packed === 0) return null;
      const y0 = packed & 0xffff, y1 = (packed >>> 16) & 0xffff;
      if (y0 > y1 || y1 > 383) return null;
      return { y0, y1, view: f32(scratchPtr, (y1 - y0 + 1) * 512) };
    },
    progress() { return e.zen_progress(statePtr); },
    carry() { return e.zen_carry(statePtr) >>> 0; },
    audio() {
      e.zen_audio(statePtr, audioPtr, 8);
      return f32(audioPtr, 8).slice();
    },
    restart(seed) { return e.zen_restart(statePtr, seed) >>> 0; },
    smoothSand() { return e.zen_smooth_sand(statePtr) >>> 0; },
  };
}
