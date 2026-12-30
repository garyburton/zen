# Zen: notes for agents

A calm browser game with two first-person rooms: a ball pit (gather armfuls, drop them in the pit) and a
Japanese sand garden (rake gravel, water and a shishi-odoshi). Simulation in **Blood** (wasm), drawing in
hand-written WebGL2. No npm, no third-party libraries, no asset files.

- Repo: https://github.com/garyburton/zen (`master`)
- Live: https://zen-garyburtons-projects.vercel.app. **Every push to `master` deploys to production.**

## The owner

Gary plays it as a personal project. He wants it to stay calming and look good, with lighting that
matters. Keep replies short and casual, fetch docs before guessing, and finish with screenshots.

Decisions he has made (do not undo them without asking):

- Ball pit takes its look from the game *Playrooms*, without the horror.
- Balls are **dropped**, not poured or thrown. An armful that bursts apart looks wrong.
- Armfuls are small (32 to 40). Balls must look round, not faceted.
- The sand garden is first person with a press-to-set-down / press-to-lift rake, because on a phone his
  thumb hid the rake. If he dislikes the toggle, the agreed fallback is hold to set down, release to lift.

## Layout

```
src/zen.blood      @repr(C) state struct, exports
src/balls.blood    3D sphere physics (position-based, counting-sort grid, sleeping), gather, drop, AO
src/sand.blood     512x384 heightfield (1 cm cells), rake stamp, slumping
web/main.js        cameras, controls, rake, deer-scarer timing, frame loop
web/wasm.js        wrapper round the wasm exports
web/renderer.js    shadow map, MSAA HDR target, ball LOD batches, bloom, ACES
web/shaders.js     lighting and procedural materials (material ids match `M` in geometry.js)
web/geometry.js    playroom, garden, tea house, rake, fountain
web/audio.js       procedural WebAudio
tests/             sim.mjs (headless physics), drive.mjs (headless browser)
DESIGN.md          original spec; its v2 note at the top wins where they differ
```

Blood owns simulation only. JS owns input, cameras, drawing and sound.

## Build, run, test

Needs Blood 0.0.26, clang and `wasm-ld`; `scripts/build.sh` reads `BLOOD_CC` and `BLOOD_WASM_LD`.

```bash
bash scripts/build.sh          # check + build web/zen.wasm
blood lint                     # keep at 0 findings
node tests/sim.mjs             # must end ALL OK
bash scripts/serve.sh 8123     # drive.mjs expects this port
node tests/drive.mjs <title|ball|drop|sand|walk|touch|audio|perf>
```

`web/zen.wasm` is committed: Vercel serves `web/` as static files and builds nothing. **Rebuild and commit
it after any `.blood` change.** After pushing, compare hashes of the live files with `web/`.

`drive.mjs` has a sandbox Chromium path by default (`CHROME`, `URL`, `OUT`, `SIZE` override it).
`?mode=0|1` opens a room directly, `?nolock=1` skips pointer lock, `?probe=1` shows fps and exposes
`window.__zen`.

## Keep these in step

| Value | Blood | JS / GLSL |
|---|---|---|
| Room and pit size | `balls.blood` constants | `ROOM` in geometry.js; pit mat occlusion in shaders.js |
| Stones | `init_sand` in sand.blood (x, z, r) | `STONES` in geometry.js |
| Rake tine spacing | `TINE_P`, `HEAD_HALF` | `buildRake` |
| Max balls 2600 | array sizes in zen.blood | scratch buffer in wasm.js |
| Ball instance, 8 floats | `INST`, `pack_instances` | renderer.js attributes, `FS_BALL` |
| Exports | `ffi.symbols` in package.blood | wasm.js |

The fountain position is also written literally in the water shader.

## Traps already hit

- Blood has no `let mut`. Integer overflow traps, so hashes need `@overflow(wrap)`.
- A ball that is still falling must never sleep, or it freezes in mid-air. `sim.mjs` checks for floaters.
- Carried balls sit in non-overlapping slots. Just-dropped neighbours are separated without gaining speed.
- The sand does not cast shadows: its relief is finer than the shadow map and turns to noise.
- The headless browser uses software GL (about 1 fps). Wait long enough for physics to advance, and never
  quote its frame rate. Real-device performance, touch feel and sound have not been checked by an agent.
- Never commit `.env.local` or `.vercel/` (ignored).

## Open ideas

- Filling the whole pit takes 65+ armfuls; fewer total balls was offered if it feels like a chore.
