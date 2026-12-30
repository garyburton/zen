# Zen

Two calm browser modes — **Ball pit** (gather scattered balls, refill the pit, inspired by *Playrooms*) and **Sand garden** (karesansui raking) — with the simulation written in **Blood** and compiled to WebAssembly, rendered by a small WebGL2 renderer.

Design spec: [`DESIGN.md`](./DESIGN.md) (written by a design subagent; implementation follows it).

## Run

```bash
bash scripts/build.sh     # blood check + blood build -> web/zen.wasm
bash scripts/serve.sh 8080
# open http://127.0.0.1:8080
```

`scripts/build.sh` expects the Blood 0.0.26 toolchain (`~/.blood/bin/blood`), clang in `~/.local/bin/clang`
(`BLOOD_CC`) and `wasm-ld` (`BLOOD_WASM_LD`, from `lld-19` extracted under `~/.local/clang19`).

## Play

- **Ball pit** — hold left button / touch to gather up to 48 balls, release over the pit to pour them in
  (right button drops them without pouring). The pit fills; a progress ring sits bottom-centre; at 98 %
  the room rests. Space pours.
- **Sand garden** — drag to rake straight grooves (turns into concentric rings when you circle close to a
  stone), Shift-drag to swirl rings around the cursor, right-drag to smooth the sand back down. Patterns
  fade over minutes, sand relaxes at its angle of repose.
- `Esc`/`P` pause, `1`/`2` choose a room at the title, settings for quality/bloom/reduce-motion/grain.

## Layout

```
package.blood          Blood package (wasm cdylib, ffi symbol list)
src/zen.blood          Zen state struct, exports, accumulator, pointer/audio plumbing
src/balls.blood        scatter, spatial hash, PBD pair solve, pit fill, carry/pour, instance packing
src/sand.blood         heightfield, rake stamps (lines/rings/swirl/float), repose relaxation, fade
web/index.html|css     DOM overlay UI (title, HUD, pause, settings)
web/main.js            boot, rAF loop, input mapping, mode switching, quality tiers
web/wasm.js            wasm loader + typed API around the Blood exports
web/renderer.js        WebGL2: shadow map, HDR FBO, bloom, ACES/vignette/grain, ball/sand/stone passes
web/shaders.js         GLSL ES 3.00 sources
web/audio.js           procedural WebAudio (drone, air, pads, pings, pour, rake)
tests/smoke.mjs        node ABI + perf smoke test for the wasm core
tests/round.mjs        plays 90 gather/pour rounds in the core (progress reaches 0.85)
tests/drive.mjs        headless Chromium (CDP) driver: gathers, pours, rakes and screenshots
tests/sand_stats.mjs   heightfield statistics
```

## How the Blood/JS boundary works

Blood owns all simulation in one caller-owned `@repr(C)` struct `Zen` (`~2.3 MB`) allocated once by JS via
`blood_alloc`; JS passes the pointer to every export:

```
zen_init(ptr, tier, mode, seed)      zen_step(ptr, dt)            zen_pointer(ptr, x, z, buttons)
zen_stroke(ptr, ptsPtr, n)           zen_copy_balls(ptr, outPtr, n)  zen_copy_sand(ptr, outPtr, n)
zen_progress(ptr)  zen_carry(ptr)    zen_audio(ptr, outPtr, 8)    zen_restart(ptr, seed)  zen_smooth_sand(ptr)
```

Blood writes render instances (12 floats per ball: pos, radius, rolling pole, AO, sRGB colour, seed) and
the sand heightfield into its own memory; the copy exports memcpy them into a JS-allocated scratch region
that WebGL uploads. No pointers into the struct are needed, no globals, no heap traffic after init.

Measured on the sandbox (node): 4096 balls ≈ **0.7 ms/frame**; sand grid 512×384 ≈ **0.14 ms/frame**.
