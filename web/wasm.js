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
  const ioPtr = e.blood_alloc(256, 16) >>> 0;
  const audioPtr = e.blood_alloc(64, 16) >>> 0;
  const f32 = (ptr, len) => new Float32Array(e.memory.buffer, ptr, len);

  // the simulation owns every shared dimension; the page draws from these
  e.zen_layout(ioPtr, 36);
  const l = f32(ioPtr, 36).slice();
  const layout = {
    room: { x: l[0], z: l[1], h: l[2], pitX: l[3], pitZ0: l[4], pitZ1: l[5], wall: l[6], pitH: l[7] },
    eye: l[8], inst: l[9], gridW: l[10], gridH: l[11],
    bed: { x: (l[10] * l[12]) / 2, z: (l[11] * l[12]) / 2, y: l[13], w: l[10], h: l[11] },
    tine: l[14],
    stones: Array.from({ length: l[15] }, (_, i) => [l[16 + i * 3], l[17 + i * 3], l[18 + i * 3]]),
  };

  return {
    init(tier, mode, seed) { return e.zen_init(statePtr, tier, mode, seed) >>> 0; },
    step(dt) { return e.zen_step(statePtr, dt) >>> 0; },
    layout,
    // one frame of intent: [dt, forward, strafe, yaw, pitch, gathering]
    control(values) {
      f32(ioPtr, 6).set(values);
      e.zen_control(statePtr, ioPtr, 6);
    },
    view() {
      e.zen_view(statePtr, ioPtr, 7);
      const [x, z, rx, rz, angle, lift, down] = f32(ioPtr, 7);
      return { x, z, rx, rz, angle, lift, down: down > 0.5 };
    },
    place(x, z) { e.zen_place(statePtr, x, z); },
    rake() { return e.zen_rake(statePtr) === 1; },
    drop() { return e.zen_drop(statePtr) >>> 0; },
    balls() {
      const count = e.zen_copy_balls(statePtr, scratchPtr, scratchFloats) >>> 0;
      return { count, view: f32(scratchPtr, count * layout.inst) };
    },
    sand() {
      const packed = Number(e.zen_copy_sand(statePtr, scratchPtr, scratchFloats));
      const y0 = packed & 0xffff, y1 = (packed >>> 16) & 0xffff;
      if (y0 > y1 || y1 >= layout.gridH) return null;
      return { y0, y1, view: f32(scratchPtr, (y1 - y0 + 1) * layout.gridW) };
    },
    progress() { return e.zen_progress(statePtr); },
    carry() { return e.zen_carry(statePtr) >>> 0; },
    audio() {
      e.zen_audio(statePtr, audioPtr, 8);
      return f32(audioPtr, 8).slice();
    },
    smoothSand() { return e.zen_smooth_sand(statePtr) >>> 0; },
  };
}
