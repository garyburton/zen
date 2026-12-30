> **v2 (supersedes the sections below where they differ).** Ball pit is a first-person 3D playroom in the
> spirit of *Playrooms* (without the horror): pale panelled walls, acoustic ceiling, hanging strip lights,
> five-colour balls with true 3D physics, a padded pit to fill. Sand garden is a 3D autumn karesansui with
> plaster wall, lantern, maples, bamboo, veranda and an on-screen wooden rake. See README for controls.

# Zen — Game Design & Technical Spec

Two calm modes, one Blood (0.0.26) wasm simulation core, one WebGL2 renderer, one static page.
No backend, no fail state, no timers. Blood owns physics; JS owns pixels, input, sound and DOM.

## 0. Decisions at a glance

| Topic | Decision | Why |
|---|---|---|
| Camera | Fixed orthographic, 62° elevation, 0° yaw, no pan/zoom | One projection for both modes; sand pattern reads whole-garden; no camera code to tune |
| Ball physics | 2D circles in XZ, PBD, spatial hash, 60 Hz fixed step | "Fluid" behaviour comes from packing + lattice pressure, not from 3D stacking; cheap enough for 4k balls in wasm |
| Ball rendering | Screen-aligned sphere impostor quads, true height in Y | Correct silhouettes and real shadows for 4k balls with one draw call |
| Sand | 512×384 f32 heightfield (1 cm cells), angle-of-repose relaxation, R16F texture | Grooves are geometry, not decals; lighting is per-pixel and free |
| Lighting | HDR RGBA16F → bloom → ACES → grade/vignette/grain; 1 shadow map | Bloom + soft shadow is 80 % of the "expensive" look |
| Audio | 100 % procedural WebAudio, no files | Zero asset pipeline; all parameters in one place |
| UI | DOM/CSS overlay, not canvas | Accessible, free, no redraw cost; canvas is reserved for the world |
| State boundary | One caller-owned `@repr(C)` struct `Zen` in wasm memory, pointer from `blood_alloc` | No globals, no GC, no handle indirection; JS reads render buffers straight out of wasm memory |

Units: metres, seconds, radians. World X = right, Z = toward viewer, Y = up. Screen Y grows downward.

## 1. Camera & presentation

- Orthographic camera at elevation 62° above horizontal, looking toward −Z (yaw 0, roll 0).
  View dir `d = (0, −0.883, −0.469)`; camera up `u = (0, 0.469, −0.883)`; right `r = (1, 0, 0)`.
  Clip: near 0, far 60; camera target `(0, 0.4, 0)`, distance 40 (irrelevant under ortho).
- Screen mapping: `sx = x`, `sy = 0.469·y − 0.883·z`. Ground circles project as ellipses 0.883 as tall as wide; spheres stay circles.
- Framing (world metres visible, width × height): ball pit **14.4 × 8.1** at 16:9; sand garden **6.6 × 3.7**. Fit width on landscape, fit height on portrait/aspect < 1.3. `ppm = canvas_w / view_w` (≈ 133 px/m at 1920 wide → ball radius 0.06 m = 8 px; at 2560 wide = 10.6 px).
- Picking: JS forms the ray `o = target + r·(sx·view_w/2) + u·(sy·view_h/2)` with `sx, sy ∈ [−1, 1]` (sy down), `dir = d` (ortho ray), intersects `y = h_pick`: balls `h_pick = 0.10`, sand `h_pick = 0.0`. No zoom/pan/rotate ever.
- Balls on screen: all of them (that is the point). High 4096, Medium 2880, Low 1600 active. 4k impostors ≈ 12 M fragments at 1080p worst case; acceptable on an M1/Iris Xe with the shader in §3.6 (budget in §8.6).
- Ball radius 0.06 m, sim shape is a circle; only the render lifts Y.

## 2. Art direction (shared)

Palette (sRGB hex; JS converts to linear floats when filling the light uniforms, ball colours go to the GPU as sRGB8):

| Role | Hex | Notes |
|---|---|---|
| Room floor | `#2B2A3E` | woven rug `#3C3550`, seam `#6B5B8C` |
| Room walls / pit rim | `#241F33` / wood `#8A6A4F` | rim top edge `#B08A66` |
| Ball palette (8) | `#F2A7A0` `#F6D38B` `#A8D8B9` `#9BC4E2` `#C7B0E6` `#F4EFE4` `#E88F6E` `#5E7FA8` | weighted 1.0, 1.0, 0.9, 0.9, 0.8, 0.8, 0.7, 0.5 |
| Key light | `#FFD9A0` | warm, elevation 50°, azimuth 215° → `L = normalize(−0.47, 0.77, −0.42)` |
| Sky ambient | `#8FA6C8` | hemisphere top |
| Ground bounce ambient | `#40364A` | hemisphere bottom |
| Fill light | `#7C93B8` | dir `normalize(0.45, −0.35, 0.55)`, 0.28 |
| Rim / fresnel | `#A9C4E8` | 0.22 strength |
| Pit glow (point) | `#FFB877` | at `(0, 2.6, 0)`, radius 5.5 m, intensity `0.55 + 0.35·f` |
| Sand albedo | `#D8C6A2` | cavity/shadow tint `#9A866B` |
| Sand sun (garden mode) | `#FFE0B0` | elevation 28°, azimuth 240°, intensity 1.35 |
| Stone | `#6E6A66`, highlights `#9C968E`, moss rim `#6F7F5A` | |
| Deep shadow / vignette colour | `#140F1C` | |
| UI paper / ink / accent | `#F2EAD9` / `#2A2634` / `#E7A977` | |

Garden mode swaps the key light (lower, warmer, stronger), drops the shadow map (§5.6), and keeps bloom/tonemap/grade/vignette/grain identical so both modes feel like one product.

## 3. Lighting, shadows, post

### 3.1 Light rig
Per frame, JS computes: key light dir/colour/intensity, fill, hemisphere ambient (sky 0.34, ground 0.16), rim, pit point light. Balls: `Hemisphere(n) = mix(ambGround, ambSky, n.y·0.5 + 0.5)`.

### 3.2 Shadow map (ball pit only)
- 2048² (High) / 1536² (Med) / 1024² (Low) `DEPTH_COMPONENT24` texture + FBO, orthographic light camera covering `x ∈ [−8, 8], z ∈ [−5.5, 5.5], y ∈ [−0.2, 2.2]` (room + heap + rim).
- Depth pass re-renders the ball impostors and room boxes with the light matrix (triangle-free: quads still write gl_FragDepth). PCF 3×3; bias: normal-offset `worldPos + n·0.02` then depth bias 0.0012; texel ≈ 0.008 m at 2048.
- Room + pit walls also cast, so the pit interior is genuinely darker when empty.

### 3.3 Bloom
- HDR scene FBO `RGBA16F` (requires `EXT_color_buffer_float`; if missing → Low path). Threshold 0.85 with knee 0.15 (`soft = clamp((lum − 0.85 + 0.15)/0.30, 0, 1); w = max(lum − 0.85, 0)·soft`).
- Downsample chain 1/2, 1/4, 1/8 (High adds 1/16); each level blurred separable 9-tap Gaussian, σ = 1.8 texels; upsample additive, weights `[1, 0.8, 0.6, 0.45]`.
- Composite adds `bloom · 0.55`. Bloom toggle → strength 0. `Reduce motion` → strength 0.35, no level 1/16.

### 3.4 Post chain (composite pass to canvas)
1. `c = scene + bloom·strength`
2. Exposure 1.15, ACES filmic: `x(2.51x+0.03)/(x(2.43x+0.59)+0.14)`.
3. FXAA-lite (5-tap luma-weighted blend, 1 px radius) on the tonemapped image (no MSAA anywhere).
4. Grade: lift `+0.030·#1A1E33`, gain `(1.02, 1.00, 0.97)`, saturation 1.03.
5. Vignette: `v = smoothstep(0.45, 1.05, length((uv−0.5)·vec2(1.25,1.0))·1.35); c = mix(c, #140F1C, v·0.55)`.
6. Grain: `(hash(uv·u_res + floor(u_time·24)) − 0.5) · (1.5/255) · (0.4 + 0.6·luma)`.
7. Gamma 2.2, then 1/255 dither.

### 3.5 Uniforms (shared frame block)

| Uniform | Type | Value / source |
|---|---|---|
| `u_viewProj` | mat4 | ortho · view, computed per resize |
| `u_right`, `u_up`, `u_dir` | vec3 ×3 | camera basis (§1), `u_dir` toward scene |
| `u_time` | float | seconds, frozen when paused |
| `u_res` | vec2 | drawing-buffer size |
| `u_keyDir`, `u_keyColor` | vec3, vec3 | key light |
| `u_fillDir`, `u_fillColor` | vec3, vec3 | fill × 0.28 |
| `u_ambSky`, `u_ambGround` | vec3 ×2 | 0.34 / 0.16 |
| `u_rimColor` | vec3 | 0.22 × `#A9C4E8` |
| `u_pitCenter` | vec2 | (0,0) |
| `u_pitFill` | float | `f` from wasm (`zen_progress`) |
| `u_pitGlow` | vec3 + float | colour, `0.55 + 0.35 f` |
| `u_shadowMat` | mat4 | light viewProj |
| `u_shadowTexel` | float | 1/shadowRes |
| `u_exposure`, `u_bloom`, `u_grain`, `u_vignette` | float ×4 | 1.15, 0.55, 1.0 (0 when off), 0.55 |
| `u_reset` | float | 0; 1 while sand "smooth" animates |
| `tShadow` | sampler2D | shadow depth |
| `tHeight` | sampler2D (R16F) | sand heightfield |
| `u_sandTexel`, `u_sandOrigin`, `u_sandSpan` | float, vec2, vec2 | 1/512, garden min corner, 5.12×3.84 |
| `u_sandAlbedo`, `u_sandShade`, `u_reposeK` | vec3, vec3, float | sand colours; cavity strength 0.85 |
| `u_stones[8]` | vec4 ×8 | `(x, z, radius, height)`; w ≤ 0 unused |
| mode-only | — | pit glow zero in sand mode; sand, stone, moss uniforms zero in ball mode |

### 3.6 Ball fragment formula (sketch)

```glsl
// in: uv ∈ [-1,1]², centre ws, pole ws, radius r, albedo, ao(0..1), seed
float w = sqrt(max(0.0, 1.0 - dot(uv,uv)));         // back-face of sphere, discard if uv.x²+uv.y²>1
vec3 n = normalize(u_right*uv.x + u_up*uv.y + (-u_dir)*w);
vec3 p = centre + n * r;
float sh = pcf3x3(p + n*0.02);                        // 1.0 if no shadow map
float ndl = max(dot(n, u_keyDir), 0.0);
vec3 hemi = mix(u_ambGround, u_ambSky, n.y*0.5 + 0.5);
float band = mix(1.0, 0.84, smoothstep(0.55, 0.75, 0.5 + 0.5*sin(6.0*dot(pole, n) + seed*6.283)));
float aoL = ao * (inPit ? mix(0.45, 1.0, clamp(centre.y/0.56, 0.0, 1.0)) : 1.0);
vec3 h = normalize(u_keyDir + (-u_dir));
float spec = pow(max(dot(n, h), 0.0), 64.0) * 0.5 * sh;
float fres = pow(1.0 - max(dot(n, -u_dir), 0.0), 3.0);
vec3 col = albedo*band*(hemi*aoL + u_keyColor*ndl*sh)
         + u_keyColor*spec + u_rimColor*fres*aoL;
// plus pit point light: + albedo * u_pitGlow * max(dot(n, Lp),0) / (1 + d²/4)
```
`gl_FragDepth` from the ortho depth of `centre.y − r·w` along `−u_dir`, mapped by `u_viewProj` depth terms. Rolling: pole updated per frame in wasm from velocity (`ω = (up × v)/r`, Rodrigues), so the band visibly rolls.

### 3.7 Sand fragment formula (sketch)

```glsl
vec2 wuv = (ws.xz - u_sandOrigin) / u_sandSpan;
float h   = texture(tHeight, wuv).r;                    // metres
float hx  = texture(tHeight, wuv + vec2(u_sandTexel,0)).r - texture(tHeight, wuv - vec2(u_sandTexel,0)).r;
float hz  = texture(tHeight, wuv + vec2(0,u_sandTexel)).r - texture(tHeight, wuv - vec2(0,u_sandTexel)).r;
vec3 n = normalize(vec3(-hx, 2.0*0.01, -hz));           // cell = 0.01 m
float lap = texture(tHeight, wuv+vec2(T,0)).r + ... - 4.0*h;
float cav = clamp(1.0 - u_reposeK * max(lap, 0.0) * 180.0, 0.35, 1.0);   // groove/valley darkening
float grain = 0.94 + 0.06*hash(floor(ws.xz*220.0));    // 1 grain ≈ 4.5 mm
float sh = 1.0; for each stone: sh *= 1.0 - 0.45*softShadow(stone, n);
vec3 col = u_sandAlbedo*grain*mix(u_sandShade, u_sandAlbedo, sh*cav*0.8)
         * (hemi*0.55 + u_keyColor*max(dot(n,u_keyDir),0.0)*sh*1.35)
         + u_keyColor * pow(max(dot(n,h),0.0), 8.0) * 0.03 * cav;
// moss ring: mix toward #6F7F5A by smoothstep on per-stone distance noise
```

## 4. Mode 1 — Ball pit (tidy)

### 4.1 Room
Room x ∈ [−6.5, 6.5], z ∈ [−4, 4], walls 1.5 m high and 0.2 m thick. Pit interior x ∈ [−1.8, 1.8], z ∈ [−1.2, 1.2], rim 0.56 m high, wall thickness 0.12 m, centred at origin. Low shelf, rug, 3 paper lanterns and a doorway frame are 6 static boxes/quads with the flat lit material. Collision: balls collide with the room's inner rectangle and with the pit's **outer** rim rectangle when outside; balls whose centre is inside the pit interior collide with the pit's inner rectangle instead. No ramp: the only way in is pouring.

### 4.2 Controls

| Input | Action |
|---|---|
| Move mouse / drag (touch) | Soft attractor at cursor (plane y = 0.10) |
| Hold LMB / touch down | Gather: attract free balls, capture up to 48 |
| Release LMB / lift touch / Space | Pour: release all carried balls toward the cursor point |
| RMB | Clear carry without splash (balls settle where they are, dropping gently) |
| Esc / P | Pause overlay |

No zoom, no pan, no keyboard movement. Camera never moves.

### 4.3 Gather & carry
- Attractor: radius 1.5 m, acceleration `16·(1 − d/1.5)²` m/s² toward cursor, applied to free balls **outside** the pit only (pit balls are never picked up → progress is monotonic).
- Capture when `d < 0.35 m` and `carried < 48`; captured ball gets `state = carried` and `slot = carried++`, keeps its XZ position until slot targets are computed.
- Carried target: ring around cursor, `ρ = 0.10 + 0.045·√slot`, `θ = slot·2.399 + 0.6·t` (golden angle, slow rotation). Steered by a critically damped spring in PBD: position projected toward the target by 0.35 per substep, velocity set from the displacement; carried balls ignore ball-ball collisions and walls but may not leave the room rectangle.
- Carried render Y = `0.42 + 0.10·sin(0.9·t + slot·0.7)` (a softly bobbing cluster).
- On release: `state = free`, `drop_t = 0`; the ball freezes at its current XZ for `0.45 s` while Y eases from 0.42 to its resting Y (cubic ease-in), then collisions resume and it gets velocity `(cursorVel·0.4 + 0.25·rand unit)`.

### 4.4 Pour, splash, pit liquidity
`f = clamp(in_pit / C, 0, 1)` with `in_pit` = balls whose XZ centre is inside the pit interior (recounted every 4th substep). `C`: High 3000, Med 2000, Low 1100.

- Fill surface: `H = 0.56·f^0.85`; mound `M = 0.10·f·(1 − rn²)`, `rn = clamp(max(|x|/1.8, |z|/1.2), 0, 1)`; heap height `Hh = H + M`.
- Pit ball render Y = `Hh·(0.84 + 0.16·hash1(i))` (depth variation reads as stacked layers); free balls on the floor sit at `y = r = 0.06`.
- **Pressure / levelling**: all pit balls share the one analytic heap surface `Hh`, so the surface is level by construction; locally, every pit ball with ≥ 2 contacts is pulled toward the nearest site of a hex lattice (spacing 0.12 m, odd rows offset 0.06 m) with acceleration `6·Δx` m/s², clamped to 0.4 m/s², damped. PBD stiffness stays 0.75 globally; keeping the lattice soft avoids visible snapping while giving dense, level packing that fills the pit as a liquid would.
- **Splash**: a release over the pit adds a source `(x, z, ttl = 0.6 s, s = 0.5 + 0.6·√(n/48))` to an 8-slot ring. Each substep pit balls within 1.2 m get radial acceleration `2.2·s·e^(−d/0.6)·(ttl/0.6)`; rendered mound gets `+0.03·s·e^(−d/0.6)·(ttl/0.6)`.
- **Jostle**: while a source is live, pit balls within 1.0 m receive a deterministic noise acceleration of `0.5·(ttl/0.6)` m/s² (xorshift, 60 Hz reseed).
- Balls landing in the pit add to `in_pit` on the landing tick; `f` and the fill height are recomputed once per fixed step.

### 4.5 Physics core

| Parameter | Value |
|---|---|
| Fixed step | 1/60 s; 1 step/frame typical, max 3 |
| Solver | PBD, 2 position iterations |
| Pair correction | `overlap = 2r − d`; move each ball `0.5·0.75·overlap` along the normal; velocity-level friction 0.15 inside the pit only |
| Broadphase | uniform hash, cell 0.12 m, grid 112×70 at origin (−6.7, −4.2); 3×3 neighbourhood, 1 rebuild/step via counting sort |
| Contact count | u16 per ball per step (neighbours within 2.2r) → AO `1/(1 + 0.30·count)` normally, `1/(1 + 0.10·count)` in the pit |
| Damping | `v *= e^(−2.0·dt)`; max speed 2.6 m/s |
| Wall response | position projection (zero penetration); velocity component into the wall removed (no bounce), tangential component kept |

Per fixed step: (1) snapshot prev XZ, damp and clamp velocities; (2) cursor forces, capture, carried spring; (3) predict positions; (4) rebuild hash; (5) 2× PBD pair solve + contact counts; (6) constraints (room, pit rim/inner walls, carried targets, lattice pull); (7) `v = (p − p_prev)/dt`, damp, clamp; (8) `in_pit`, splash decay, jostle; (9) instance pack (once per *frame*, using interpolation `lerp(prev, cur, alpha)`).

### 4.6 Progress, unlocks, round end
- Progress = `f`, shown as a 44 px ring at bottom-centre and nothing else. It cannot decrease (pit balls are not gatherable).
- Milestones at f = 0.25 / 0.50 / 0.75 / 1.00, cumulative and purely cosmetic: +1 pad voice in the ambient chord; +1 paper lantern glows; +1 ball colour added to the palette (taupe, moss, dawn); +0.15 pit light. Unlocks persist in `localStorage` across sessions.
- At f ≥ 0.98: a single soft chime, 4 s warm bloom swell, card "Room at rest" with two choices: **Stay** (keep playing; pour more balls, they heap above the rim) and **New room** (same palette, re-seeded scatter, progress 0). No timer, no score, no fail state, no end state.

## 5. Mode 2 — Sand garden (karesansui)

### 5.1 Field
- Garden extent 5.12 × 3.84 m centred at origin, grid **512 × 384** cells, 1 cm cells, row-major `idx = y·512 + x` with `x = (wx + 2.56)·100`, `y = (wz + 1.92)·100`.
- `h` in metres, range 0..0.08, base surface `h0(x,z) = 0.006 + 0.003·sin(0.8x+0.7)·sin(1.1z+0.3) + 0.002·sin(3.1x)·sin(2.7z)`.
- Seven stones, plan circles with sand-proof footprints (cells fully inside `r + 0.02 m` are excluded from stamping; rendering uses a rock-shaded sphere impostor scaled by `(r, height, r)` with hash bump):

| # | x | z | r (m) | height (m) |
|---|---|---|---|---|
| 1 | −1.35 | −0.55 | 0.34 | 0.16 |
| 2 | 0.95 | −0.75 | 0.26 | 0.12 |
| 3 | 1.55 | 0.60 | 0.38 | 0.20 |
| 4 | −0.55 | 0.85 | 0.22 | 0.10 |
| 5 | −2.05 | 0.75 | 0.16 | 0.08 |
| 6 | 0.15 | 0.05 | 0.14 | 0.07 |
| 7 | 0.45 | 1.15 | 0.30 | 0.15 |

### 5.2 Rake tool
- Head radius 0.11 m; comb period 0.035 m (3.5 cells); groove depth 0.006 m; ridge profile `p(d) = (0.5 + 0.5·cos(2π·d/0.035))^1.5`; target `h0 + 0.006·p`.
- Stroke samples arrive from JS as `(x, z, pen)` triples, linearly interpolated at 0.4 cm spacing. Speed clamp 1.2 m/s. Only samples with `pen = 1` stamp.
- Stamp a cell at `(cx,cz)` when within the head: `h ← mix(h, target, 0.55)`. Three pattern modes:
  - **Lines** (default, nearest stone > 0.95 m): `d` = perpendicular distance from the stroke centre-line (through the sample, along the stroke direction).
  - **Rings** (nearest stone within 0.95 m): stamp only the annulus `|r − R_stone − 0.02| ≤ 0.055` around that stone centre; `d = (r − R_stone − 0.02)/0.035`. Works with any drag direction, so circling the stone draws concentric rings.
  - **Swirl** (Shift held; pivot = cursor position when Shift went down): rings around the pivot with spiral phase, `d = (r − 0.05·θ)/0.035`.
- Displacement: each stamp moves the sand under the head forward by `0.05·step_len` along the stroke (a 5 % advection), skipping stone cells — sand berms build in front of stones and at the end of strokes.
- RMB (or "Float" tool): no grooves; relax cells under the head toward `h0` with factor 0.35 per stamp.
- Rake collision with stones: the effective rake centre is the cursor pushed out of every stone circle by `R_stone + 0.02 m` (slides around the stone).

### 5.3 Relaxation (angle of repose)
- `t = 0.0058 m` per cell (30°), 8 neighbours; for each non-stone donor cell and axial neighbour with `Δ = h[c] − h[n] > t`: transfer `0.25·(Δ − t)`; diagonal neighbours use threshold `1.414·t` and factor `0.177`. Transfers into stone footprint cells are dropped (sand cannot enter a stone); transfers out of a stone cell never happen.
- Runs every fixed step on the dirty band expanded by 8 cells, and over the whole grid every 8th step (High/Med) or 16th (Low). Order: row-major sequential (Gauss–Seidel), which converges faster than Jacobi and needs no scratch buffer.
- Fade: `h += (h0 − h)·min(1, dt/480)` — patterns remain legible for ~5 min and are gone by ~15 min unless re-raked.
- Smooth-all (`zen_smooth_sand`): for 3 s, run the fade at τ = 1.2 s instead of 480 s; rake input is ignored.
- Dirty rect: union of all stamped cells and relax bands since the last upload, **rows only** (`x0 = 0, x1 = 512`) so JS can upload contiguous rows.

### 5.4 Moment to moment
Drag to rake; grooves appear under the tines; rings form near stones; Shift swirls; RMB floats mistakes away. Wind moves 3 maple-leaf sprites (spawned every 20–40 s, drift 0.15 m/s with curl noise, landing after 25 s) and slowly drifts the sun azimuth ±6° over 90 s. A faint warm mist quad (alpha 0.04) drifts across the lower third. Nothing else moves; no score, no goal. `Smooth` (relax everything to `h0`) and `Reset` (re-seed leaves, smooth all) live in the settings panel; both need a 1.2 s hold-to-confirm ring. Stones are fixed.

### 5.5 Sand texture upload
- Texture `R16F`, 512×384, `LINEAR`/`CLAMP_TO_EDGE`, `RED`/`FLOAT` upload. `gl.pixelStorei(UNPACK_ALIGNMENT, 4)`.
- Upload only on dirty: `const d = Number(zen_sand_dirty(ptr));` rows `y0 = (d >>> 10) & 1023`, `y1 = (d >>> 20) & 1023`; source view `new Float32Array(memory.buffer, sandPtr + 4·512·y0, 512·(y1−y0+1))`; `gl.texSubImage2D(TEXTURE_2D, 0, 0, y0, 512, y1−y0+1, RED, FLOAT, src)`. Typical upload ≤ 40 rows (≤ 80 KB). The getter resets the rect.
- 512×384 f32 = 768 KB in wasm memory; 512×384 R16F = 384 KB on GPU.

### 5.6 Rendering
One full-garden quad in the garden's bounding box, fragment shader §3.7, no shadow map. Stone shadows are analytic in the shader from `u_stones`; stone bodies are impostor spheres with a darker rock shader (hash bump on the normal, larger specular, moss ring at the base via `smoothstep` on world Y). Leaves and mist are additive/alpha quads. The wasm sim never touches the GPU; only the height texture crosses the boundary.

## 6. Audio (procedural WebAudio, zero files)

Graph: `voices → master (0.8) → DynamicsCompressor(threshold −18 dB, ratio 4, attack 0.01, release 0.25) → destination`. Created on the first pointerdown/keydown; all gains ramp with `setTargetAtTime`, never stepped.

| Layer | Recipe | Level |
|---|---|---|
| Drone | 2 triangle oscs at D2 73.42 Hz and A2 110.0 Hz, lowpass 240 Hz Q 0.7, LFO 0.07 Hz ±0.08 on gain, 0.4 Hz detune ±3 cents | −20 dB |
| Air | 2 s looping white-noise buffer → bandpass 400 Hz Q 0.5 | −28 dB |
| Pad (ball pit) | 1–4 voices (milestones) drawing from D major pentatonic `[D3 146.83, F♯3 185.0, A3 220.0, B3 246.94, E4 329.63]`, triangle + sine octave, attack 2 s / decay 1 s / sustain 0.6 / release 4 s, one note every 6–12 s, through a fixed sense of space: delay 0.42 s feedback 0.35 lowpass 1800 Hz (dry 0.8 / wet 0.35) | −16 dB |
| Ball ping | sine at `180 + 240·rand` Hz, exp decay 40 ms, plus 3 ms noise click highpass 3 kHz; per-voice gain ∝ impact speed, pan from x | pool 24, ≤ 18 triggers/s, peaks −14 dB |
| Roll bed | looping noise → bandpass 700 Hz Q 0.8; gain from `meanSpeed` (`−40 + 14·clamp(speed/1.5)` dB), LFO 0.3 Hz ±2 dB | −34..−22 dB |
| Pour burst | noise → bandpass sweep 400→1200 Hz over 0.6 s + 12 pings scheduled over 0.3 s, fired when `pourCount > 5` | −12 dB |
| Rake | noise → HP 120 Hz → parallel bandpass 1800 Hz Q 0.7 (0.6) and 320 Hz Q 0.9 (0.9); gain `0.14·smooth(clamp(rakeSpeed/0.9))`; playbackRate `0.8 + 0.5·speed`; 12 Hz LFO ±15 % amplitude flutter for grain; stone contact ducks the 1.8 kHz band 50 % | peaks −16 dB |
| Milestone chime | 3-note bell (sine + sine ×2.0 partial, 1.8 s decay), added at 25/50/75/100 % | −18 dB |

`zen_audio(ptr, out[8])` returns per frame: `[impactCount, impactEnergy, pourCount, pourX, pourZ, meanSpeed, rakeSpeed, rakeContact]`. JS maps to the layers above; pan = `clamp(worldX/6.5, −1, 1)·0.8`. Pause ducks master to −12 dB over 0.4 s.

## 7. UI / UX

- `index.html`: `<canvas id="gl">` (full viewport), `<div id="ui">` DOM overlay. No frameworks.
- **Title / mode select**: centred card, serif title "Zen" (Georgia, 600, `clamp(48px, 8vw, 96px)`), two large cards with hairline borders and `backdrop-filter: blur(10px)`: "Ball pit — gather the scattered balls and refill the pit" and "Sand garden — rake quiet patterns around the stones". Soft 1 px `rgba(242,234,217,0.18)` rules, radius 16 px, transitions 220 ms ease.
- **HUD**: top-left mode name + back chevron; top-right mute and settings icons; bottom-centre progress ring (ball pit only): 44 px, 3 px track `rgba(242,234,217,0.15)`, accent `#E7A977`, aria-label "Pit 42 %". Carry counter appears as "12 / 48" beside the cursor for 1 s after a capture.
- **Controls legend**: one line of text, fades out after 12 s or first drag, re-shown from the settings panel.
- **Pause**: translucent full-screen with Resume / Settings / Mode select; the sim stops, audio ducks, `u_time` freezes.
- **Settings**: master volume, ambience, effects (three sliders); quality Low / Medium / High; Bloom; Reduce motion; Grain; "Show controls". Stored in `localStorage["zen.settings.v1"]`; volume/quality applied on next mode entry, toggles apply immediately.
- **Reduce motion**: no grain animation (static noise), no leaf spawns, sun drift off, bloom 0.35, pads play half as often, no 4 s bloom swell.
- **Touch**: no hover; pointerdown = gather/rake, pointerup = pour/release; hit targets ≥ 44 px; UI stacks vertically below 720 px width; portrait uses the height fit for the camera.
- Keyboard: `Esc`/`P` pause, `Space` pour, `1`/`2` choose mode at title, `Shift` swirl.

### Quality tiers

| Tier | Balls N / pit C | Shadow map | HDR | Bloom mips | Sand relax period | FXAA | DPR cap |
|---|---|---|---|---|---|---|---|
| Low | 1600 / 1100 | 1024 | off (RGBA8, clamped) | off | 16 | on | 1.0 |
| Medium | 2880 / 2000 | 1536 | RGBA16F | 3 | 8 | on | 1.25 |
| High | 4096 / 3000 | 2048 | RGBA16F | 4 | 8 | on | 1.5 |

Default: High on `hardwareConcurrency ≥ 4` and WebGL2 renderer not containing "SwiftShader"; else Medium. Sand grid stays 512×384 at every tier (it is cheap).

## 8. Technical architecture

### 8.1 Files

```
/workspace/zen
├─ package.blood
├─ DESIGN.md
├─ src/
│  ├─ zen.blood          Zen state, exports, mode dispatch, accumulator, render pack
│  ├─ balls.blood        scatter, hash, PBD, pit, carry, pour, instances
│  ├─ sand.blood         heightfield, rake stamps, relaxation, stones, dirty rect
│  ├─ math.blood         xorshift32, hash1, smoothstep, clamp, lattice, vec ops
│  ├─ balls_tests.blood  invariants + determinism tests
│  └─ sand_tests.blood   rake/repose/fade tests
├─ web/                  static site root (served as-is)
│  ├─ index.html  style.css
│  ├─ main.js            boot, rAF loop, mode switch, settings wiring
│  ├─ wasm.js            instantiate, memory views, typed API wrapper
│  ├─ renderer.js        passes, FBOs, shadow, bloom, composite, uploads
│  ├─ shaders.js         GLSL ES 3.00 source strings
│  ├─ audio.js  input.js  ui.js
│  └─ zen.wasm           build output (git-ignored)
├─ scripts/build.sh      blood build zen.main --target wasm32-unknown-unknown --emit cdylib -o web/zen.wasm
├─ scripts/serve.sh      python3 -m http.server 8080 --directory web
└─ tests/smoke.mjs       node: instantiate wasm, run ABI checks
```

`package.blood`:

```
Package {
    name: "zen"
    version: "0.1.0"
    entry: "zen.main"
    ffi: Ffi { common: Link { ld_flags: ["--allow-undefined", "--export-memory"] } }
}
```

The module needs no host imports; if wasm-ld leaves any `env.*` stub imports, `wasm.js` supplies no-op functions. `blood_alloc` / `blood_free` are exported by the cdylib runtime (verified in `spike3`), `memory` is exported. Build is reproducible with the 0.0.26 toolchain.

### 8.2 Exported API

```blood
@export("zen_mem_size")    pub fn zen_mem_size() -> u32
@export("zen_init")        pub fn zen_init(mut z: Zen, tier: u32, mode: u32, seed: u32) -> u32
@export("zen_step")        pub fn zen_step(mut z: Zen, dt: f32) -> u32
@export("zen_pointer")     pub fn zen_pointer(mut z: Zen, x: f32, z: f32, buttons: u32) -> u32
@export("zen_stroke")      pub fn zen_stroke(mut z: Zen, mut pts: [f32]) -> u32
@export("zen_balls_ptr")   pub fn zen_balls_ptr(z: Zen) -> u32
@export("zen_balls_len")   pub fn zen_balls_len(z: Zen) -> u32
@export("zen_sand_ptr")    pub fn zen_sand_ptr(z: Zen) -> u32
@export("zen_sand_dirty")  pub fn zen_sand_dirty(mut z: Zen) -> u64
@export("zen_progress")    pub fn zen_progress(z: Zen) -> f32
@export("zen_carry")       pub fn zen_carry(z: Zen) -> u32
@export("zen_audio")       pub fn zen_audio(mut z: Zen, mut out: [f32]) -> u32
@export("zen_restart")     pub fn zen_restart(mut z: Zen, seed: u32) -> u32
@export("zen_smooth_sand") pub fn zen_smooth_sand(mut z: Zen) -> u32
```

| Function | JS call shape | Returns |
|---|---|---|
| `zen_mem_size` | `e.zen_mem_size()` | bytes to pass to `blood_alloc` (≈1.3 MB) |
| `zen_init` | `e.zen_init(ptr, tier, mode, seed)` | ball count `N`; mode 0 = ball pit, 1 = sand; seeds everything |
| `zen_step` | `e.zen_step(ptr, Math.min(dt, 0.05))` | fixed steps actually run (0..3); packs instances for interpolated alpha |
| `zen_pointer` | `e.zen_pointer(ptr, wx, wz, buttons)` | buttons bit 0 = LMB, bit 1 = RMB, bit 2 = Shift, bit 3 reserved (0) |
| `zen_stroke` | `e.zen_stroke(ptr, scratchPtr, n)` with f32 triples `(x, z, pen)` written into a 64-triple scratch | 1 if dirty |
| `zen_balls_ptr` / `_len` | `>>> 0` | pointer to `BallInstance[]`, count to draw |
| `zen_sand_ptr` | `>>> 0` | pointer to f32 heights (always valid) |
| `zen_sand_dirty` | `Number(e.zen_sand_dirty(ptr))` (i64 → BigInt) | `x0 ∣ y0<<10 ∣ x1<<20 ∣ y1<<30 ∣ dirty<<63`; resets to 0 |
| `zen_progress` / `zen_carry` | `.` | `f` in 0..1; carried count |
| `zen_audio` | `e.zen_audio(ptr, scratchPtr, 8)` after zeroing | 8 floats, layout in §6 |
| `zen_restart` / `zen_smooth_sand` | `.` | re-seeds room; starts 3 s smooth |

`zen_init` takes ownership of a struct JS allocated: `ptr = e.blood_alloc(e.zen_mem_size(), 16) >>> 0`; JS never frees it. wasm memory only grows, so the pointer stays valid, but `ArrayBuffer` **views** are invalidated on growth: `wasm.js` keeps one `memory.buffer` identity check and rebuilds every typed array and `DataView` when it changes. All pointers returned are byte offsets in that memory.

### 8.3 `Zen` state (Blood-owned, opaque to JS)

`@repr(C)` flat struct; `MAX_BALLS = 4096`, `MAX_CELLS = 8192`, `MAX_SAND = 512·384`.

| Fields | Type | Bytes |
|---|---|---|
| header: `mode, tier, n_balls, capacity, in_pit, carried, rng, ptr_buttons, sand_x0..sand_y1, smooth_t, step_count` | u32s (≈24 fields) | ~96 |
| header floats: `accum, alpha, time, ptr_x, ptr_z, splash_t, drop_t` misc | f32s (≈10 fields) | ~40 |
| `px, pz, ppx, ppz, vx, vz, drop` (f32), `colour` (u32) | 8 arrays × 4096 | 128 KB |
| `flags, carry_slot` | `[u8; 4096]`×2 | 8 KB |
| `near` | `[u16; 4096]` | 8 KB |
| `cell, cell_idx, cell_start, cell_count` | `[u32; 4096]`, `[u32; 4096]`, `[u32; 8193]`, `[u32; 8192]` | 96 KB |
| `splash` | `[f32; 40]` (8 × x,z,ttl,s,unused) | 160 B |
| `instances` | `[BallInstance; 4096]` | 192 KB |
| `sand` | `[f32; 196608]` | 768 KB |
| `sand_pending` (stroke triples) | `[f32; 64·3]` | 768 B |

`flags` per ball: bit0 `carried`, bit1 `falling`, bit2 `live` (inactive slots are skipped by render length). All state lives here; no `Vec` growth after init, no allocation in the loop, RNG is `rng: u32` inside `Zen`.

### 8.4 `BallInstance` byte layout (JS mirrors these numbers)

| Byte offset | Field | Type | Meaning |
|---|---|---|---|
| 0, 4, 8 | `pos.x, pos.y, pos.z` | f32 ×3 | world centre (y = render height) |
| 12 | `pos.w` | f32 | radius (0.06) |
| 16, 20, 24 | `pole.x, pole.y, pole.z` | f32 ×3 | rolling "north pole", unit |
| 28 | `pole.w` | f32 | AO 0..1 |
| 32 | `colour` | u32 | `0xAABBGGRR`, alpha 255, sRGB |
| 36 | `seed` | f32 | 0..1 hash of index |
| 40, 44 | pad | u32 ×2 | zero |

Size 48, alignment 16 (`simd<f32,4>` ×2 + 16 B); `balls_tests.blood` asserts `size_of<BallInstance>() == 48`. Attributes: 0 = 4×f32 @0, 1 = 4×f32 @16, 2 = 4×u8 normalized @32, 3 = 1×f32 @36; divisor 1; stride 48. Instance buffer is rewritten in full every frame (192 KB memcpy-equivalent, ~0.3 ms).

### 8.5 Timestep & loop

`main.js`: `rAF(t)` → `dt = min((t − last)/1000, 0.05)` → `zen_step(ptr, dt)` → upload sand rows if dirty → `render()` → `ui.tick(zen_progress)`. Blood owns the accumulator: `accum += dt; while accum ≥ 1/60 and steps < 3 { substep(); accum −= 1/60; steps++ }; if steps == 3 { accum = 0 }; alpha = accum·60`. Render interpolation applies to ball XZ only (Y is a function of current state). Paused: JS stops calling `zen_step` and freezes `u_time`.

### 8.6 Memory & performance budgets

| Item | Budget |
|---|---|
| wasm linear memory | 4 MB initial + 1.3 MB state (single `blood_alloc`) |
| wasm ball mode, High 4096 | ≤ 2.0 ms/frame: integrate 0.15, hash build 0.30, 2× pair solve 0.90, constraints/pit 0.20, pack 0.35 |
| wasm sand mode | ≤ 1.0 ms/frame: stamps 0.15, local relax 0.20, amortised full relax 0.35, pack 0.05 |
| wasm Low tier | ≤ 0.8 ms/frame |
| JS render High @1080p, Apple M1 / Iris Xe | ≤ 9 ms: shadow 1.0, scene 3.5, bloom 1.5, composite 0.6, upload 0.4, UI 0.3, slack 1.7 |
| GPU memory High | scene + composite HDR 33 MB (two RGBA16F 1080p) + bloom chain 9 MB + shadow 4 MB |
| frame | 16.6 ms target; sim clamped to 3 steps so a hitch never spirals |
| audio voices | ≤ 24 ping + 2 roll + 6 pads + 2 noise beds |

### 8.7 blood-aid: SIMD and hashing

| Hot path | Technique | Why |
|---|---|---|
| Integrate, damping, pointer force, speed clamp, prev snapshot | SoA f32 arrays, `simd<f32,4>`: 4 balls/lane, 1024 iterations for 4096 balls | Pure elementwise math with no branches; wasm SIMD128 loads/stores are contiguous in SoA |
| Pit membership + lattice pull | 4-wide compare/select on `|x| < 1.8 and |z| < 1.2` | Branch-free inside/outside mask; matches SoA layout |
| Instance pack | 4-wide height/mound computation, then 4 scalar struct stores | Keeps 192 KB/frame packing inside ~0.3 ms; colour/seed fetch stays scalar |
| Spatial hash clear | `simd<u32,4>` zero stores over 8192 cells | 2048 vector stores; trivially vectorisable |
| Hash count/scatter, prefix sum | scalar | Data-dependent increments: no SIMD scatter on wasm |
| Pair solve + contact counts | scalar, cell-ordered | Gather-heavy with early exits (`d² > 4r²`); wasm has no gather and branchy code loses to scalar |
| Sand relaxation | scalar, row-major | Gauss–Seidel sequential dependency between neighbours; 4-wide would need Jacobi and more bandwidth |
| Sand stamp & fade | `simd<f32,4>` over 4-cell runs within a row, masked at the head boundary | Contiguous, branch-light per row |
| RNG | xorshift32 scalar, one state word | Deterministic per seed; independent of lane count so SIMD and scalar paths agree |

`@derive(Copy)` on `BallInstance`, `Stone`, `Splash`; small vector helpers return `simd<f32,4>` by value. Tests assert SIMD integrate equals scalar to 1e-6 and that a fixed seed produces a byte-identical first 600 steps.

### 8.8 Input threading (JS → wasm)

- Pointer: `zen_pointer` overwrites the current cursor state every frame, accumulator-side effects happen in `substep` only.
- Sand strokes: `input.js` accumulates pointermove samples `(x, z, pen)` into a JS array, each `rAF` writes up to 64 triples into the 768-byte scratch (`blood_alloc(64*3*4, 16)`), calls `zen_stroke`. Excess samples are coalesced by taking every other one.
- No other channels. `zen_audio` is the only wasm → JS pull.

## 9. Milestones (build order)

| # | Deliverable | Acceptance checks |
|---|---|---|
| M0 | Toolchain spike (already built: `spike/`, `spike3/`) | `blood build … --emit cdylib` succeeds; `blood_alloc`, `memory`, exports visible in `WebAssembly.Module.exports` |
| M1 | Skeleton: `package.blood`, build/serve scripts, `index.html` + canvas, `wasm.js`, `zen.zen_mem_size/init/step` stubs, clear-colour loop, FPS counter behind `?probe=1` | `blood check`, `blood lint` clean; page loads with no console errors; wasm loads with no unresolved imports; 60 fps at 1080p; `smoke.mjs` passes |
| M2 | Ball physics: scatter, hash, PBD, walls, instanced sphere quads, interpolation | 4096 balls settle with max pair overlap < 0.002 m after 120 steps (Blood test, 500-ball proxy); same seed → identical state hash; wasm step ≤ 2 ms High; all balls visible, none escape the room; Low/Med/High counts switch correctly |
| M3 | Look: HDR FBO, shadow map, bloom chain, ACES/grade/vignette/grain, palette, rolling poles, AO | Bloom toggle visibly changes image; shadows land under balls, pit interior darker than floor; 1080p High ≥ 55 fps on M1; screenshots of a "before/after" lighting pair look correct by eye |
| M4 | Ball pit: attractor, carry 48, pour, pit region, fill height, splash, jostle, progress, milestone hooks | Collect 48 and pour into the pit in under 10 s by hand; `f` rises monotonically; Blood test: 200 balls, C = 150, scripted pour reaches `f = 1.0`; progress ring tracks `f`; room-at-rest card appears once at ≥ 0.98 |
| M5 | Sand: heightfield, rake stamp modes, relaxation, stones, R16F upload, sand shader, smooth/reset | Raked groove depth within ±20 % of 0.006 m (test); no cell exceeds 1.05× repose slope after relax (test); rake at 1.2 m/s holds 60 fps; texture upload ≤ 0.5 ms for 40 rows; pattern still visible after 5 min and < 15 % contrast after 15 min (simulated test); rings form within 0.95 m of a stone; RMB removes grooves |
| M6 | Audio, DOM UI, pause, settings, touch, quality tiers, reduce motion | No audio context before first gesture; ping rate capped at 18/s; settings persist across reload; touch flow works in Chromium device emulation; layout usable at 360 px width; all three tiers launch; `web/` served statically makes no requests outside itself |

## 10. Out of scope / later

- Multiple rooms, procedural room generation, unlockable furniture, ball-pit "currency" beyond cosmetic milestones.
- True 3D stacking/piling physics in the pit (balls are 2D-simulated, height is derived), ball-ball rotation, soft bodies.
- Sand grain advection at cell resolution, water features, koi, moss growth, multi-garden save/slots.
- Any server, leaderboard, analytics, accounts, cloud saves (only `localStorage` settings/unlocks).
- Zoom/pan camera, gamepad, keyboard-only mode select beyond `1`/`2`, remappable keys.
- Audio assets, voice, music files; non-English strings; PWA/offline install; WebGPU renderer.
- Blood `pkg/ui` or other packages — the design assumes `std` only, zero external deps.