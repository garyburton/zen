// WebGL2 renderer: shadow map, multisampled HDR target, bloom, filmic composite.
import * as S from './shaders.js';
import { mul, perspective, ortho, lookAt, norm, sub, cross, scale } from './math.js';
import { icosphere, buildRoom, buildGarden, buildRake, buildHandle, buildHouse, buildWalls, buildTrees, buildRocker, buildPour, scarerMatrix, FOUNTAIN, LAMPS, STONES, ROOM, BED, M } from './geometry.js';

const IDENTITY = new Float32Array([1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1]);
const QUALITY = [
  // balls closer than `near` get the finest mesh, closer than `mid` the next
  { scale: 0.75, shadow: 1024, msaa: 0, near: 1.6, mid: 3.5, detail: [2, 2, 1], caster: 0, grid: [256, 192] },
  { scale: 1.0, shadow: 2048, msaa: 2, near: 1.9, mid: 4.5, detail: [3, 2, 1], caster: 0, grid: [384, 288] },
  { scale: 1.0, shadow: 2048, msaa: 4, near: 2.4, mid: 6.5, detail: [3, 2, 1], caster: 1, grid: [512, 384] },
];

export class Renderer {
  constructor(canvas) {
    this.canvas = canvas;
    const gl = canvas.getContext('webgl2', { antialias: false, powerPreference: 'high-performance' });
    if (!gl) throw new Error('This game needs WebGL2.');
    if (!gl.getExtension('EXT_color_buffer_float')) throw new Error('This game needs float render targets (EXT_color_buffer_float).');
    this.gl = gl;
    this.p = {
      mesh: this.program(S.VS_MESH, S.FS_MESH),
      meshDepth: this.program(S.VS_MESH, S.FS_DEPTH),
      ball: this.program(S.VS_BALL, S.FS_BALL),
      ballDepth: this.program(S.VS_BALL, S.FS_DEPTH),
      sand: this.program(S.VS_SAND, S.FS_SAND),
      drift: this.program(S.VS_DRIFT, S.FS_DRIFT),
      down: this.program(S.VS_FULL, S.FS_DOWN),
      blur: this.program(S.VS_FULL, S.FS_BLUR),
      post: this.program(S.VS_FULL, S.FS_POST),
      sky: this.program(S.VS_FULL, S.FS_SKY),
      fly: this.program(S.VS_FLY, S.FS_FLY),
    };
    const room = buildRoom();
    this.meshes = { room: this.mesh(room), pit: this.mesh(pick(room, [M.VINYL, M.VINYL2])), garden: this.mesh(buildGarden()), rake: this.mesh(buildRake()), handle: this.mesh(buildHandle()), house: this.mesh(buildHouse()), walls: this.mesh(buildWalls()), trees: this.mesh(buildTrees()), rocker: this.mesh(buildRocker()), pour: this.mesh(buildPour()) };
    this.emptyVao = gl.createVertexArray();
    // instance streams by distance (near, mid, far) plus everything for the shadow map
    this.batches = [0, 1, 2, 3].map(() => ({ buf: gl.createBuffer(), vao: null, indices: 0, count: 0, data: new Float32Array(0) }));
    this.lamps = new Float32Array(LAMPS.flatMap((l) => [l.y, l.z, l.half, 0]));
    this.stones = new Float32Array(STONES.flatMap(([x, z, r]) => [x, z, r, 0]));
    this.initHeight();
    this.initDrift();
    this.quality = -1;
    this.setQuality(2);
  }

  program(vs, fs) {
    const gl = this.gl;
    const shader = (type, src) => {
      const s = gl.createShader(type);
      gl.shaderSource(s, src); gl.compileShader(s);
      if (!gl.getShaderParameter(s, gl.COMPILE_STATUS)) throw new Error('shader: ' + gl.getShaderInfoLog(s));
      return s;
    };
    const p = gl.createProgram();
    gl.attachShader(p, shader(gl.VERTEX_SHADER, vs));
    gl.attachShader(p, shader(gl.FRAGMENT_SHADER, fs));
    gl.linkProgram(p);
    if (!gl.getProgramParameter(p, gl.LINK_STATUS)) throw new Error('link: ' + gl.getProgramInfoLog(p));
    const u = {};
    const n = gl.getProgramParameter(p, gl.ACTIVE_UNIFORMS);
    for (let i = 0; i < n; i++) {
      const name = gl.getActiveUniform(p, i).name.replace('[0]', '');
      u[name] = gl.getUniformLocation(p, name);
    }
    return { p, u };
  }

  mesh(data) {
    const gl = this.gl;
    const vao = gl.createVertexArray();
    gl.bindVertexArray(vao);
    gl.bindBuffer(gl.ARRAY_BUFFER, gl.createBuffer());
    gl.bufferData(gl.ARRAY_BUFFER, data, gl.STATIC_DRAW);
    for (const [loc, size, off] of [[0, 3, 0], [1, 3, 12], [2, 1, 24]]) {
      gl.enableVertexAttribArray(loc);
      gl.vertexAttribPointer(loc, size, gl.FLOAT, false, 28, off);
    }
    gl.bindVertexArray(null);
    return { vao, count: data.length / 7 };
  }

  initBall(batch, detail) {
    const gl = this.gl;
    const { verts, faces } = icosphere(detail);
    // coarse shadow casters are swelled slightly to match the true silhouette
    const swell = detail === 0 ? 1.12 : 1;
    batch.vao = gl.createVertexArray();
    gl.bindVertexArray(batch.vao);
    gl.bindBuffer(gl.ARRAY_BUFFER, gl.createBuffer());
    gl.bufferData(gl.ARRAY_BUFFER, new Float32Array(verts.flat().map((v) => v * swell)), gl.STATIC_DRAW);
    gl.enableVertexAttribArray(0);
    gl.vertexAttribPointer(0, 3, gl.FLOAT, false, 0, 0);
    gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, gl.createBuffer());
    gl.bufferData(gl.ELEMENT_ARRAY_BUFFER, new Uint16Array(faces.flat()), gl.STATIC_DRAW);
    gl.bindBuffer(gl.ARRAY_BUFFER, batch.buf);
    for (const [loc, off] of [[1, 0], [2, 16]]) {
      gl.enableVertexAttribArray(loc);
      gl.vertexAttribPointer(loc, 4, gl.FLOAT, false, 32, off);
      gl.vertexAttribDivisor(loc, 1);
    }
    gl.bindVertexArray(null);
    batch.indices = faces.length * 3;
  }

  initHeight() {
    const gl = this.gl;
    this.heightTex = gl.createTexture();
    gl.bindTexture(gl.TEXTURE_2D, this.heightTex);
    gl.texStorage2D(gl.TEXTURE_2D, 1, gl.R16F, BED.w, BED.h);
    params(gl);
  }

  initGrid(w, h) {
    const gl = this.gl;
    const uv = new Float32Array(w * h * 2);
    for (let j = 0; j < h; j++) for (let i = 0; i < w; i++) uv.set([i / (w - 1), j / (h - 1)], (j * w + i) * 2);
    const idx = new Uint32Array((w - 1) * (h - 1) * 6);
    let k = 0;
    for (let j = 0; j < h - 1; j++) for (let i = 0; i < w - 1; i++) {
      const a = j * w + i;
      idx.set([a, a + w, a + 1, a + 1, a + w, a + w + 1], k); k += 6;
    }
    this.gridVao = gl.createVertexArray();
    gl.bindVertexArray(this.gridVao);
    gl.bindBuffer(gl.ARRAY_BUFFER, gl.createBuffer());
    gl.bufferData(gl.ARRAY_BUFFER, uv, gl.STATIC_DRAW);
    gl.enableVertexAttribArray(0);
    gl.vertexAttribPointer(0, 2, gl.FLOAT, false, 0, 0);
    gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, gl.createBuffer());
    gl.bufferData(gl.ELEMENT_ARRAY_BUFFER, idx, gl.STATIC_DRAW);
    gl.bindVertexArray(null);
    this.gridCount = idx.length;
  }

  initDrift() {
    const gl = this.gl;
    this.driftVao = gl.createVertexArray();
    gl.bindVertexArray(this.driftVao);
    gl.bindBuffer(gl.ARRAY_BUFFER, gl.createBuffer());
    gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([-1, -1, 1, -1, -1, 1, 1, 1]), gl.STATIC_DRAW);
    gl.enableVertexAttribArray(0);
    gl.vertexAttribPointer(0, 2, gl.FLOAT, false, 0, 0);
    let s = 17;
    const rnd = () => (s = (s * 48271) % 2147483647) / 2147483647;
    gl.bindBuffer(gl.ARRAY_BUFFER, gl.createBuffer());
    gl.bufferData(gl.ARRAY_BUFFER, new Float32Array(Array.from({ length: 22 * 4 }, rnd)), gl.STATIC_DRAW);
    gl.enableVertexAttribArray(1);
    gl.vertexAttribPointer(1, 4, gl.FLOAT, false, 0, 0);
    gl.vertexAttribDivisor(1, 1);
    gl.bindVertexArray(null);
  }

  setQuality(q) {
    q = Math.max(0, Math.min(2, q | 0));
    if (q === this.quality) return;
    this.quality = q;
    const gl = this.gl, c = QUALITY[q];
    c.detail.forEach((d, i) => this.initBall(this.batches[i], d));
    this.initBall(this.batches[3], c.caster);
    this.initGrid(...c.grid);
    if (this.shadow) { gl.deleteTexture(this.shadow.tex); gl.deleteFramebuffer(this.shadow.fbo); }
    const tex = gl.createTexture();
    gl.bindTexture(gl.TEXTURE_2D, tex);
    gl.texStorage2D(gl.TEXTURE_2D, 1, gl.DEPTH_COMPONENT24, c.shadow, c.shadow);
    params(gl);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_COMPARE_MODE, gl.COMPARE_REF_TO_TEXTURE);
    const fbo = gl.createFramebuffer();
    gl.bindFramebuffer(gl.FRAMEBUFFER, fbo);
    gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.DEPTH_ATTACHMENT, gl.TEXTURE_2D, tex, 0);
    this.shadow = { tex, fbo, size: c.shadow };
    this.width = 0;
    this.resize();
  }

  target(w, h) {
    const gl = this.gl;
    const tex = gl.createTexture();
    gl.bindTexture(gl.TEXTURE_2D, tex);
    gl.texStorage2D(gl.TEXTURE_2D, 1, gl.RGBA16F, w, h);
    params(gl);
    const fbo = gl.createFramebuffer();
    gl.bindFramebuffer(gl.FRAMEBUFFER, fbo);
    gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, tex, 0);
    return { tex, fbo, w, h };
  }

  resize() {
    const gl = this.gl, c = QUALITY[this.quality];
    const dpr = Math.min(window.devicePixelRatio || 1, 1.5);
    const w = Math.max(2, Math.round(this.canvas.clientWidth * dpr * c.scale));
    const h = Math.max(2, Math.round(this.canvas.clientHeight * dpr * c.scale));
    if (w === this.width && h === this.height) return;
    this.width = w; this.height = h;
    this.canvas.width = w; this.canvas.height = h;
    for (const t of this.targets || []) { gl.deleteTexture(t.tex); gl.deleteFramebuffer(t.fbo); }
    if (this.msaa) { gl.deleteFramebuffer(this.msaa.fbo); this.msaa.rb.forEach((r) => gl.deleteRenderbuffer(r)); }
    this.scene = this.target(w, h);
    const hw = Math.max(1, w >> 1), hh = Math.max(1, h >> 1), qw = Math.max(1, w >> 3), qh = Math.max(1, h >> 3);
    this.bloom = [this.target(hw, hh), this.target(hw, hh), this.target(qw, qh), this.target(qw, qh)];
    this.targets = [this.scene, ...this.bloom];
    const samples = Math.min(c.msaa, gl.getParameter(gl.MAX_SAMPLES));
    const fbo = gl.createFramebuffer();
    gl.bindFramebuffer(gl.FRAMEBUFFER, fbo);
    const rb = [[gl.RGBA16F, gl.COLOR_ATTACHMENT0], [gl.DEPTH_COMPONENT24, gl.DEPTH_ATTACHMENT]].map(([fmt, att]) => {
      const r = gl.createRenderbuffer();
      gl.bindRenderbuffer(gl.RENDERBUFFER, r);
      gl.renderbufferStorageMultisample(gl.RENDERBUFFER, samples, fmt, w, h);
      gl.framebufferRenderbuffer(gl.FRAMEBUFFER, att, gl.RENDERBUFFER, r);
      return r;
    });
    this.msaa = { fbo, rb };
  }

  // split the balls by distance and drop those well outside the view
  uploadBalls(view, count, cam) {
    const gl = this.gl;
    const [near, mid, far, caster] = this.batches;
    for (const k of [near, mid, far]) {
      if (k.data.length < count * 8) k.data = new Float32Array(count * 8);
      k.count = 0;
    }
    const [ex, ey, ez] = cam.eye;
    let fx = cam.target[0] - ex, fy = cam.target[1] - ey, fz = cam.target[2] - ez;
    const fl = Math.hypot(fx, fy, fz) || 1;
    fx /= fl; fy /= fl; fz /= fl;
    const { near: nearD, mid: midD } = QUALITY[this.quality];
    for (let i = 0; i < count * 8; i += 8) {
      const x = view[i] - ex, y = view[i + 1] - ey, z = view[i + 2] - ez;
      const d = Math.sqrt(x * x + y * y + z * z);
      if (x * fx + y * fy + z * fz < d * 0.45 - 0.25) continue;
      const k = d < nearD ? near : d < midD ? mid : far;
      const o = k.count++ * 8, a = k.data;
      a[o] = view[i]; a[o + 1] = view[i + 1]; a[o + 2] = view[i + 2]; a[o + 3] = view[i + 3];
      a[o + 4] = view[i + 4]; a[o + 5] = view[i + 5]; a[o + 6] = view[i + 6]; a[o + 7] = view[i + 7];
    }
    for (const k of [near, mid, far]) {
      gl.bindBuffer(gl.ARRAY_BUFFER, k.buf);
      gl.bufferData(gl.ARRAY_BUFFER, k.data.subarray(0, k.count * 8), gl.DYNAMIC_DRAW);
    }
    gl.bindBuffer(gl.ARRAY_BUFFER, caster.buf);
    gl.bufferData(gl.ARRAY_BUFFER, view, gl.DYNAMIC_DRAW);
    caster.count = count;
  }

  uploadSandRows(y0, y1, view) {
    const gl = this.gl;
    gl.bindTexture(gl.TEXTURE_2D, this.heightTex);
    gl.texSubImage2D(gl.TEXTURE_2D, 0, 0, y0, BED.w, y1 - y0 + 1, gl.RED, gl.FLOAT, view);
  }

  // o: { scene: 0|1, cam: {eye,target,fov}, rake: matrix|null, day (garden light), time, bloom, grain }
  render(o) {
    const gl = this.gl;
    const viewProj = mul(perspective(o.cam.fov, this.width / this.height, 0.05, 60), lookAt(o.cam.eye, o.cam.target));
    let lightVP;
    if (o.scene === 0) {
      lightVP = mul(ortho(-5.6, 5.6, -5.6, 5.6, 0.5, 9), lookAt([0.9, 6, 1.5], [0, 0, 0], [0, 0, -1]));
    } else {
      const c = [0, 0, -0.2], sun = o.day.light;
      lightVP = mul(ortho(-7, 7, -5.5, 5.5, 1, 20), lookAt([c[0] + sun[0] * 9, sun[1] * 9, c[2] + sun[2] * 9], c));
    }

    gl.bindFramebuffer(gl.FRAMEBUFFER, this.shadow.fbo);
    gl.viewport(0, 0, this.shadow.size, this.shadow.size);
    gl.enable(gl.DEPTH_TEST);
    gl.depthMask(true);
    gl.clear(gl.DEPTH_BUFFER_BIT);
    gl.enable(gl.POLYGON_OFFSET_FILL);
    gl.polygonOffset(1.5, 2);
    this.drawScene(o, lightVP, lightVP, true);
    gl.disable(gl.POLYGON_OFFSET_FILL);

    gl.bindFramebuffer(gl.FRAMEBUFFER, this.msaa.fbo);
    gl.viewport(0, 0, this.width, this.height);
    if (o.scene === 0) gl.clearColor(0.02, 0.018, 0.016, 1);
    else gl.clearColor(...o.day.horizon, 1);
    gl.clear(gl.COLOR_BUFFER_BIT | gl.DEPTH_BUFFER_BIT);
    if (o.scene === 1) this.sky(o);
    this.drawScene(o, viewProj, lightVP, false);

    gl.bindFramebuffer(gl.READ_FRAMEBUFFER, this.msaa.fbo);
    gl.bindFramebuffer(gl.DRAW_FRAMEBUFFER, this.scene.fbo);
    gl.blitFramebuffer(0, 0, this.width, this.height, 0, 0, this.width, this.height, gl.COLOR_BUFFER_BIT, gl.NEAREST);
    this.post(o);
  }

  sky(o) {
    const gl = this.gl, p = this.p.sky, t = Math.tan(o.cam.fov / 2);
    const f = norm(sub(o.cam.target, o.cam.eye)), r = norm(cross(f, [0, 1, 0])), u = cross(r, f);
    gl.depthMask(false);
    gl.useProgram(p.p);
    gl.uniform3fv(p.u.uF, f);
    gl.uniform3fv(p.u.uR, scale(r, t * this.width / this.height));
    gl.uniform3fv(p.u.uU, scale(u, t));
    const d = o.day;
    gl.uniform3fv(p.u.uZenith, d.zenith);
    gl.uniform3fv(p.u.uFog, d.horizon);
    gl.uniform3fv(p.u.uGlow, d.glow);
    gl.uniform3fv(p.u.uDisc, d.disc);
    gl.uniform3fv(p.u.uDiscDir, d.discDir);
    gl.uniform1f(p.u.uNight, d.night);
    gl.uniform1f(p.u.uTime, o.time);
    gl.bindVertexArray(this.emptyVao);
    gl.drawArrays(gl.TRIANGLES, 0, 3);
    gl.depthMask(true);
  }

  use(prog, o, viewProj, lightVP, depthOnly) {
    const gl = this.gl;
    gl.useProgram(prog.p);
    const u = prog.u;
    if (u.uViewProj) gl.uniformMatrix4fv(u.uViewProj, false, viewProj);
    if (u.uTime) gl.uniform1f(u.uTime, o.time);
    if (u.uBed) gl.uniform2f(u.uBed, BED.x, BED.z);
    if (depthOnly) return u;
    if (u.uLightViewProj) gl.uniformMatrix4fv(u.uLightViewProj, false, lightVP);
    if (u.uEye) gl.uniform3fv(u.uEye, o.cam.eye);
    if (u.uScene) gl.uniform1i(u.uScene, o.scene);
    const d = o.day;
    if (d) {
      if (u.uSunDir) gl.uniform3fv(u.uSunDir, d.light);
      if (u.uSunCol) gl.uniform3fv(u.uSunCol, d.sun);
      if (u.uAmbSky) gl.uniform3fv(u.uAmbSky, d.ambSky);
      if (u.uAmbGround) gl.uniform3fv(u.uAmbGround, d.ambGround);
      if (u.uFog) gl.uniform3fv(u.uFog, d.horizon);
      if (u.uZenith) gl.uniform3fv(u.uZenith, d.zenith);
      if (u.uNight) gl.uniform1f(u.uNight, d.night);
    }
    if (u.uLantern) gl.uniform3f(u.uLantern, -3.25, 0.77, -1.55);
    if (u.uRoom) gl.uniform2f(u.uRoom, ROOM.x, ROOM.z);
    if (u.uPit) gl.uniform3f(u.uPit, ROOM.pitX, ROOM.pitZ0, ROOM.pitZ1);
    if (u.uSandY) gl.uniform1f(u.uSandY, BED.y);
    if (u.uPool) gl.uniform2f(u.uPool, FOUNTAIN.x - 0.47 * FOUNTAIN.scale, FOUNTAIN.z);
    // haze begins just beyond what the camera is looking at, however far back it sits
    if (u.uFogStart) gl.uniform1f(u.uFogStart, 6.5);
    if (u.uLamps) gl.uniform4fv(u.uLamps, this.lamps);
    if (u.uShadow) {
      gl.activeTexture(gl.TEXTURE1);
      gl.bindTexture(gl.TEXTURE_2D, this.shadow.tex);
      gl.uniform1i(u.uShadow, 1);
      gl.activeTexture(gl.TEXTURE0);
    }
    return u;
  }

  drawMesh(prog, mesh, model, o, vp, lvp, depthOnly) {
    const gl = this.gl;
    const u = this.use(prog, o, vp, lvp, depthOnly);
    gl.uniformMatrix4fv(u.uModel, false, model);
    gl.bindVertexArray(mesh.vao);
    gl.drawArrays(gl.TRIANGLES, 0, mesh.count);
  }

  drawScene(o, vp, lvp, depthOnly) {
    const gl = this.gl;
    // the shadow texture must not stay bound while it is being written
    gl.activeTexture(gl.TEXTURE1); gl.bindTexture(gl.TEXTURE_2D, null); gl.activeTexture(gl.TEXTURE0);
    const meshProg = depthOnly ? this.p.meshDepth : this.p.mesh;
    if (o.scene === 0) {
      // only the padded pit casts: the ceiling and fittings must not shade the whole room
      this.drawMesh(meshProg, depthOnly ? this.meshes.pit : this.meshes.room, IDENTITY, o, vp, lvp, depthOnly);
      this.use(depthOnly ? this.p.ballDepth : this.p.ball, o, vp, lvp, depthOnly);
      gl.enable(gl.CULL_FACE);
      const [near, mid, far, caster] = this.batches;
      for (const k of depthOnly ? [caster] : [near, mid, far]) {
        if (!k.count) continue;
        gl.bindVertexArray(k.vao);
        gl.drawElementsInstanced(gl.TRIANGLES, k.indices, gl.UNSIGNED_SHORT, 0, k.count);
      }
      gl.disable(gl.CULL_FACE);
    } else {
      this.drawMesh(meshProg, this.meshes.garden, IDENTITY, o, vp, lvp, depthOnly);
      if (!depthOnly) {
        this.drawMesh(meshProg, this.meshes.walls, IDENTITY, o, vp, lvp, false);
        this.drawMesh(meshProg, this.meshes.trees, IDENTITY, o, vp, lvp, false);
      }
      this.drawMesh(meshProg, this.meshes.rocker, scarerMatrix(o.scarer), o, vp, lvp, depthOnly);
      if (!depthOnly) {
        this.drawMesh(meshProg, this.meshes.house, IDENTITY, o, vp, lvp, false);
        if (o.scarer > FOUNTAIN.tipAt - 0.15 && o.scarer < FOUNTAIN.knockAt - 0.4) this.drawMesh(meshProg, this.meshes.pour, IDENTITY, o, vp, lvp, false);
      }
      if (o.rake) {
        this.drawMesh(meshProg, this.meshes.rake, o.rake.head, o, vp, lvp, depthOnly);
        this.drawMesh(meshProg, this.meshes.handle, o.rake.handle, o, vp, lvp, depthOnly);
      }
      // the sand only receives shadows: its relief is finer than the shadow map can resolve
      if (depthOnly) { gl.bindVertexArray(null); return; }
      const u = this.use(this.p.sand, o, vp, lvp, false);
      gl.bindTexture(gl.TEXTURE_2D, this.heightTex);
      gl.uniform1i(u.uHeight, 0);
      if (u.uStones) gl.uniform4fv(u.uStones, this.stones);
      gl.bindVertexArray(this.gridVao);
      gl.drawElements(gl.TRIANGLES, this.gridCount, gl.UNSIGNED_INT, 0);
      this.use(this.p.drift, o, vp, lvp, false);
      gl.bindVertexArray(this.driftVao);
      gl.drawArraysInstanced(gl.TRIANGLE_STRIP, 0, 4, 22);
      if (o.day.night > 0.7) {
        // fireflies: the same seeds, drawn as soft additive lights
        const f = this.use(this.p.fly, o, vp, lvp, false);
        gl.uniform1f(f.uAspect, this.width / this.height);
        gl.enable(gl.BLEND); gl.blendFunc(gl.ONE, gl.ONE); gl.depthMask(false);
        gl.drawArraysInstanced(gl.TRIANGLE_STRIP, 0, 4, 22);
        gl.depthMask(true); gl.disable(gl.BLEND);
      }
    }
    gl.bindVertexArray(null);
  }

  post(o) {
    const gl = this.gl;
    gl.disable(gl.DEPTH_TEST);
    gl.bindVertexArray(this.emptyVao);
    const pass = (prog, src, dst, set) => {
      gl.bindFramebuffer(gl.FRAMEBUFFER, dst.fbo);
      gl.viewport(0, 0, dst.w, dst.h);
      gl.useProgram(prog.p);
      gl.bindTexture(gl.TEXTURE_2D, src.tex);
      gl.uniform1i(prog.u.uTex, 0);
      set(prog.u);
      gl.drawArrays(gl.TRIANGLES, 0, 3);
    };
    const [a, b, c, d] = this.bloom;
    if (o.bloom > 0) {
      pass(this.p.down, this.scene, a, (u) => { gl.uniform2f(u.uTexel, 1 / this.width, 1 / this.height); gl.uniform1f(u.uThreshold, 1.15); });
      pass(this.p.blur, a, b, (u) => gl.uniform2f(u.uDir, 1 / a.w, 0));
      pass(this.p.blur, b, a, (u) => gl.uniform2f(u.uDir, 0, 1 / a.h));
      pass(this.p.down, a, c, (u) => { gl.uniform2f(u.uTexel, 1.5 / a.w, 1.5 / a.h); gl.uniform1f(u.uThreshold, 0); });
      pass(this.p.blur, c, d, (u) => gl.uniform2f(u.uDir, 1 / c.w, 0));
      pass(this.p.blur, d, c, (u) => gl.uniform2f(u.uDir, 0, 1 / c.h));
    }
    gl.bindFramebuffer(gl.FRAMEBUFFER, null);
    gl.viewport(0, 0, this.width, this.height);
    const P = this.p.post;
    gl.useProgram(P.p);
    [[this.scene, P.u.uScene], [a, P.u.uBloom0], [c, P.u.uBloom1]].forEach(([t, loc], i) => {
      gl.activeTexture(gl.TEXTURE0 + i);
      gl.bindTexture(gl.TEXTURE_2D, t.tex);
      gl.uniform1i(loc, i);
    });
    gl.uniform1f(P.u.uBloom, o.bloom);
    gl.uniform1f(P.u.uGrain, o.grain);
    gl.uniform1f(P.u.uTime, o.time);
    gl.uniform1f(P.u.uExposure, o.scene === 0 ? 0.92 : o.day.exposure);
    gl.uniform1f(P.u.uMoonlit, o.scene === 0 ? 0 : o.day.night);
    gl.drawArrays(gl.TRIANGLES, 0, 3);
    for (let i = 2; i >= 0; i--) { gl.activeTexture(gl.TEXTURE0 + i); gl.bindTexture(gl.TEXTURE_2D, null); }
    gl.bindVertexArray(null);
  }
}

function params(gl) {
  for (const [k, v] of [[gl.TEXTURE_MIN_FILTER, gl.LINEAR], [gl.TEXTURE_MAG_FILTER, gl.LINEAR], [gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE], [gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE]]) gl.texParameteri(gl.TEXTURE_2D, k, v);
}

// keep only the triangles with the given materials
function pick(data, mats) {
  const out = [];
  for (let i = 0; i < data.length; i += 7) if (mats.includes(data[i + 6])) for (let k = 0; k < 7; k++) out.push(data[i + k]);
  return new Float32Array(out);
}

