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

- **Ball pit** (first person) - click to capture the mouse (Esc pauses), WASD to walk, hold to gather an
  armful, stand at the padded pit and right-click or press Space to drop it in. On phones: drag to look,
  hold to gather, joystick to walk, **Drop** button.
- **Sand garden** (first person) - walk about, press Space / click (or the **Set rake down** button) to put the
  rake on the sand; the grooves follow wherever you move it, by walking or looking. Press again to lift.
  R or **Smooth the sand** levels it. The garden runs a 10 minute day: you arrive at 4pm, sunset follows,
  then a moonlit night with lantern and fireflies, and sunrise, with birdsong around sunrise and sundown. Settings can hold it at one time. Trickling water and a shishi-odoshi (deer scarer) knock nearby.

## Layout

```
src/zen.blood      state struct and exports
src/player.blood   walking, aim, armful, rake head
src/balls.blood    3D sphere physics (position-based, counting-sort grid, sleeping), gather, pour, AO
src/sand.blood     512x384 heightfield, rake stamps, angle-of-repose slumping
web/main.js        cameras, input, frame loop
web/renderer.js    WebGL2: shadow map, MSAA HDR target, bloom, ACES
web/shaders.js     lighting and procedural materials
web/geometry.js    the playroom, the garden and the rake, all built in code
web/daylight.js    the garden's day and night
web/audio.js       procedural WebAudio
tests/sim.mjs      headless simulation checks (node tests/sim.mjs)
tests/drive.mjs    headless Chromium play-through and screenshots (serve web/ on :8123 first)
```

Blood owns the rules and the shared dimensions; the page owns input, cameras, drawing and sound.
`vercel.json` serves `web/` as a static site, so `web/zen.wasm` is committed after `bash scripts/build.sh`.
