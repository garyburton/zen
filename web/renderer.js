// WebGL2 renderer for Zen
import * as S from './shaders.js';

const CAM_DIR = (() => { const v = [0, -0.883, -0.469]; const l = Math.hypot(...v); return v.map(x => x / l); })();
const CAM_UP = (() => { const v = [0, 0.469, -0.883]; const l = Math.hypot(...v); return v.map(x => x / l); })();
const CAM_RIGHT = [1, 0, 0];
const KEY_DIR = (() => { const v = [-0.47, 0.77, -0.42]; const l = Math.hypot(...v); return v.map(x => x / l); })();
const FILL_DIR = (() => { const v = [0.45, -0.35, 0.55]; const l = Math.hypot(...v); return v.map(x => x / l); })();

const STONES = [
  [-1.35, -0.55, 0.34, 0.16], [0.95, -0.75, 0.26, 0.12], [1.55, 0.60, 0.38, 0.20],
  [-0.55, 0.85, 0.22, 0.10], [-2.05, 0.75, 0.16, 0.08], [0.15, 0.05, 0.14, 0.07],
  [0.45, 1.15, 0.30, 0.15],
];

function cross(a, b) { return [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]]; }
function norm(a) { const l = Math.hypot(...a) || 1; return a.map(x => x / l); }
function dot(a, b) { return a[0] * b[0] + a[1] * b[1] + a[2] * b[2]; }

export const SAND_KEY_DIR = (() => { const v = [-0.52, 0.52, -0.68]; const l = Math.hypot(...v); return v.map(x => x / l); })();
const L_RIGHT = norm(cross([0, 1, 0], KEY_DIR));
const L_UP = norm(cross(KEY_DIR, L_RIGHT));

export class Renderer {
  constructor(canvas) {
    this.canvas = canvas;
    const gl = canvas.getContext('webgl2', { antialias: false, alpha: false, depth: true, premultipliedAlpha: false, powerPreference: 'high-performance' });
    if (!gl) throw new Error('WebGL2 not available');
    this.gl = gl;
    this.hdr = !!gl.getExtension('EXT_color_buffer_float');
    gl.getExtension('OES_texture_float_linear');
    this.mode = 0;
    this.keyDir = KEY_DIR;
    this.viewW = 14.4; this.viewH = 8.1;
    this.quality = 2;
    this.programs = {};
    this.build();
    this.resize();
  }

  prog(vs, fs) {
    const gl = this.gl;
    const mk = (type, src) => {
      const s = gl.createShader(type); gl.shaderSource(s, src); gl.compileShader(s);
      if (!gl.getShaderParameter(s, gl.COMPILE_STATUS)) throw new Error('shader: ' + gl.getShaderInfoLog(s) + '\n' + src.split('\n').slice(0, 4).join('\n'));
      return s;
    };
    const p = gl.createProgram();
    gl.attachShader(p, mk(gl.VERTEX_SHADER, vs)); gl.attachShader(p, mk(gl.FRAGMENT_SHADER, fs));
    gl.linkProgram(p);
    if (!gl.getProgramParameter(p, gl.LINK_STATUS)) throw new Error('link: ' + gl.getProgramInfoLog(p));
    const u = {};
    const n = gl.getProgramParameter(p, gl.ACTIVE_UNIFORMS);
    for (let i = 0; i < n; i++) { const info = gl.getActiveUniform(p, i); u[info.name.replace('[0]', '')] = gl.getUniformLocation(p, info.name); }
    return { p, u };
  }

  build() {
    const gl = this.gl;
    this.pBall = this.prog(S.VS_BALL, S.fsBall());
    this.pShadow = this.prog(S.VS_BALL_SHADOW, S.FS_SHADOW);
    this.pBlob = this.prog(S.VS_BLOB, S.FS_BLOB);
    this.pLit = this.prog(S.VS_BOX, S.FS_LIT);
    this.pFloor = this.prog(S.VS_FLOOR, S.FS_FLOOR);
    this.pSand = this.prog(S.VS_SAND, S.fsSand());
    this.pStone = this.prog(S.VS_STONE, S.FS_STONE);
    this.pQuad = this.prog(S.VS_QUAD, S.FS_DUMMY);
    this.pDown = this.prog(S.VS_QUAD, S.FS_DOWN);
    this.pBlur = this.prog(S.VS_QUAD, S.FS_BLUR);
    this.pComp = this.prog(S.VS_QUAD, S.FS_COMPOSITE);

    // fullscreen quad (triangle strip, 4 verts)
    this.quadBuf = gl.createBuffer();
    gl.bindBuffer(gl.ARRAY_BUFFER, this.quadBuf);
    gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([-1, -1, 1, -1, -1, 1, 1, 1]), gl.STATIC_DRAW);
    this.quadVao = gl.createVertexArray();
    gl.bindVertexArray(this.quadVao);
    gl.enableVertexAttribArray(0);
    gl.vertexAttribPointer(0, 2, gl.FLOAT, false, 0, 0);

    // ball instances
    this.maxBalls = 4096;
    this.instBuf = gl.createBuffer();
    gl.bindBuffer(gl.ARRAY_BUFFER, this.instBuf);
    gl.bufferData(gl.ARRAY_BUFFER, this.maxBalls * 48, gl.DYNAMIC_DRAW);
    this.ballVao = gl.createVertexArray();
    gl.bindVertexArray(this.ballVao);
    gl.bindBuffer(gl.ARRAY_BUFFER, this.quadBuf);
    gl.enableVertexAttribArray(0); gl.vertexAttribPointer(0, 2, gl.FLOAT, false, 0, 0);
    gl.bindBuffer(gl.ARRAY_BUFFER, this.instBuf);
    gl.enableVertexAttribArray(1); gl.vertexAttribPointer(1, 4, gl.FLOAT, false, 48, 0); gl.vertexAttribDivisor(1, 1);
    gl.enableVertexAttribArray(2); gl.vertexAttribPointer(2, 4, gl.FLOAT, false, 48, 16); gl.vertexAttribDivisor(2, 1);
    gl.enableVertexAttribArray(3); gl.vertexAttribPointer(3, 4, gl.UNSIGNED_BYTE, true, 48, 32); gl.vertexAttribDivisor(3, 1);
    gl.enableVertexAttribArray(4); gl.vertexAttribPointer(4, 1, gl.FLOAT, false, 48, 36); gl.vertexAttribDivisor(4, 1);

    // stone instances
    this.stoneBuf = gl.createBuffer();
    const sd = new Float32Array(STONES.length * 8);
    STONES.forEach((s, i) => {
      sd.set([s[0], s[3] * 0.55, s[1], s[2]], i * 8);
      sd.set([s[3], i * 0.137 + 0.31, 0, 0], i * 8 + 4);
    });
    gl.bindBuffer(gl.ARRAY_BUFFER, this.stoneBuf);
    gl.bufferData(gl.ARRAY_BUFFER, sd, gl.STATIC_DRAW);
    this.stoneVao = gl.createVertexArray();
    gl.bindVertexArray(this.stoneVao);
    gl.bindBuffer(gl.ARRAY_BUFFER, this.quadBuf);
    gl.enableVertexAttribArray(0); gl.vertexAttribPointer(0, 2, gl.FLOAT, false, 0, 0);
    gl.bindBuffer(gl.ARRAY_BUFFER, this.stoneBuf);
    gl.enableVertexAttribArray(1); gl.vertexAttribPointer(1, 4, gl.FLOAT, false, 32, 0); gl.vertexAttribDivisor(1, 1);
    gl.enableVertexAttribArray(2); gl.vertexAttribPointer(2, 4, gl.FLOAT, false, 32, 16); gl.vertexAttribDivisor(2, 1);

    // room static geometry (floor, pit rim)
    this.buildRoom();

    // sand height texture
    this.sandTex = gl.createTexture();
    gl.bindTexture(gl.TEXTURE_2D, this.sandTex);
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.R16F, 512, 384, 0, gl.RED, gl.FLOAT, null);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
    this.haveSand = false;

    // garden plane
    this.sandVao = gl.createVertexArray();
    gl.bindVertexArray(this.sandVao);
    const q = new Float32Array([
      -2.56, 0, -1.92, 2.56, 0, -1.92, -2.56, 0, 1.92,
      -2.56, 0, 1.92, 2.56, 0, -1.92, 2.56, 0, 1.92,
    ]);
    gl.bindBuffer(gl.ARRAY_BUFFER, this.textBuf = gl.createBuffer());
    gl.bufferData(gl.ARRAY_BUFFER, q, gl.STATIC_DRAW);
    gl.enableVertexAttribArray(0); gl.vertexAttribPointer(0, 3, gl.FLOAT, false, 0, 0);

    gl.bindVertexArray(null);
    gl.enable(gl.DEPTH_TEST);
    gl.depthFunc(gl.LEQUAL);
    gl.disable(gl.CULL_FACE);
  }

  pushQuad(arr, p0, p1, p2, p3, col) {
    const n = norm(cross([p1[0] - p0[0], p1[1] - p0[1], p1[2] - p0[2]], [p2[0] - p0[0], p2[1] - p0[1], p2[2] - p0[2]]));
    // keep horizontal faces pointing up, vertical faces pointing away from the pit centre
    if (p0[1] === p1[1] && p1[1] === p2[1] && n[1] < 0) { n[0] = -n[0]; n[1] = -n[1]; n[2] = -n[2]; }
    if (p0[1] !== p1[1] || p1[1] !== p2[1]) {
      const cx = (p0[0] + p1[0] + p2[0] + p3[0]) / 4, cz = (p0[2] + p1[2] + p2[2] + p3[2]) / 4;
      if (n[0] * cx + n[2] * cz < 0) { n[0] = -n[0]; n[1] = -n[1]; n[2] = -n[2]; }
    }
    for (const p of [p0, p1, p2, p0, p2, p3]) arr.push(p[0], p[1], p[2], n[0], n[1], n[2], col[0], col[1], col[2], col[3]);
  }

  buildRoom() {
    const gl = this.gl;
    const v = [];
    const wood = [0x8a / 255, 0x6a / 255, 0x4f / 255, 1];
    const top = [0xb0 / 255, 0x8a / 255, 0x66 / 255, 1];
    const inner = [0x5a / 255, 0x43 / 255, 0x33 / 255, 1];
    const y0 = 0, y1 = 0.56, ox = 1.92, oz = 1.32, ix = 1.80, iz = 1.20;
    // top ring (4 quads)
    this.pushQuad(v, [-ox, y1, -oz], [ox, y1, -oz], [ox, y1, oz], [-ox, y1, oz], top);
    // inner cutout handled by drawing four top strips instead of one: rebuild
    v.length = 0;
    this.pushQuad(v, [-ox, y1, -oz], [ox, y1, -oz], [ix, y1, -iz], [-ix, y1, -iz], top);   // north
    this.pushQuad(v, [-ox, y1, oz], [ox, y1, oz], [ix, y1, iz], [-ix, y1, iz], top);       // south
    this.pushQuad(v, [-ox, y1, -oz], [-ix, y1, -iz], [-ix, y1, iz], [-ox, y1, oz], top);   // west
    this.pushQuad(v, [ox, y1, -oz], [ix, y1, -iz], [ix, y1, iz], [ox, y1, oz], top);       // east
    // outer sides
    this.pushQuad(v, [-ox, y0, -oz], [ox, y0, -oz], [ox, y1, -oz], [-ox, y1, -oz], wood);
    this.pushQuad(v, [-ox, y0, oz], [ox, y0, oz], [ox, y1, oz], [-ox, y1, oz], wood);
    this.pushQuad(v, [-ox, y0, -oz], [-ox, y0, oz], [-ox, y1, oz], [-ox, y1, -oz], wood);
    this.pushQuad(v, [ox, y0, -oz], [ox, y0, oz], [ox, y1, oz], [ox, y1, -oz], wood);
    // inner sides
    this.pushQuad(v, [-ix, 0.05, -iz], [-ix, 0.05, iz], [-ix, y1, iz], [-ix, y1, -iz], inner);
    this.pushQuad(v, [ix, 0.05, -iz], [ix, 0.05, iz], [ix, y1, iz], [ix, y1, -iz], inner);
    this.pushQuad(v, [-ix, 0.05, -iz], [ix, 0.05, -iz], [ix, y1, -iz], [-ix, y1, -iz], inner);
    this.pushQuad(v, [-ix, 0.05, iz], [ix, 0.05, iz], [ix, y1, iz], [-ix, y1, iz], inner);

    this.roomVao = gl.createVertexArray();
    gl.bindVertexArray(this.roomVao);
    this.roomBuf = gl.createBuffer();
    gl.bindBuffer(gl.ARRAY_BUFFER, this.roomBuf);
    gl.bufferData(gl.ARRAY_BUFFER, new Float32Array(v), gl.STATIC_DRAW);
    gl.enableVertexAttribArray(0); gl.vertexAttribPointer(0, 3, gl.FLOAT, false, 40, 0);
    gl.enableVertexAttribArray(1); gl.vertexAttribPointer(1, 3, gl.FLOAT, false, 40, 12);
    gl.enableVertexAttribArray(2); gl.vertexAttribPointer(2, 4, gl.FLOAT, false, 40, 24);
    this.roomVerts = v.length / 10;

    // floor quad
    this.floorVao = gl.createVertexArray();
    gl.bindVertexArray(this.floorVao);
    this.floorBuf = gl.createBuffer();
    gl.bindBuffer(gl.ARRAY_BUFFER, this.floorBuf);
    gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([
      -16, 0, -12, 16, 0, -12, -16, 0, 12,
      -16, 0, 12, 16, 0, -12, 16, 0, 12,
    ]), gl.STATIC_DRAW);
    gl.enableVertexAttribArray(0); gl.vertexAttribPointer(0, 3, gl.FLOAT, false, 0, 0);
    gl.bindVertexArray(null);
  }

  setQuality(q) {
    this.quality = q;
    this.shadowSize = q === 0 ? 1024 : q === 1 ? 1536 : 2048;
    this.useHdr = this.hdr && q > 0;
    this.bloomOn = q > 0;
    this.resize(true);
  }

  resize(force) {
    const dprCap = this.quality === 0 ? 1.0 : this.quality === 1 ? 1.25 : 1.5;
    const dpr = Math.min(window.devicePixelRatio || 1, dprCap);
    const w = Math.max(2, Math.floor(this.canvas.clientWidth * dpr));
    const h = Math.max(2, Math.floor(this.canvas.clientHeight * dpr));
    if (!force && w === this.w && h === this.h) return false;
    const gl = this.gl;
    this.canvas.width = w; this.canvas.height = h;
    this.w = w; this.h = h;
    const mk = (ww, hh) => {
      const t = gl.createTexture();
      gl.bindTexture(gl.TEXTURE_2D, t);
      gl.texImage2D(gl.TEXTURE_2D, 0, this.useHdr ? gl.RGBA16F : gl.RGBA8, ww, hh, 0, gl.RGBA, this.useHdr ? gl.HALF_FLOAT : gl.UNSIGNED_BYTE, null);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
      const fbo = gl.createFramebuffer();
      gl.bindFramebuffer(gl.FRAMEBUFFER, fbo);
      gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, t, 0);
      if (hh > 0) {
        const d = gl.createRenderbuffer();
        gl.bindRenderbuffer(gl.RENDERBUFFER, d);
        gl.renderbufferStorage(gl.RENDERBUFFER, gl.DEPTH_COMPONENT24, ww, hh);
        gl.framebufferRenderbuffer(gl.FRAMEBUFFER, gl.DEPTH_ATTACHMENT, gl.RENDERBUFFER, d);
      }
      gl.bindFramebuffer(gl.FRAMEBUFFER, null);
      return { tex: t, fbo, w: ww, h: hh };
    };
    const old = this.scene; if (old) { gl.deleteFramebuffer(old.fbo); gl.deleteTexture(old.tex); }
    this.scene = mk(w, h);
    const bw = Math.max(2, w >> 1), bh = Math.max(2, h >> 1);
    if (this.bloomA) { for (const f of [this.bloomA, this.bloomB]) { gl.deleteFramebuffer(f.fbo); gl.deleteTexture(f.tex); } }
    this.bloomA = mk(bw, bh);
    this.bloomB = mk(bw, bh);
    // shadow map
    if (this.shadowTex) { gl.deleteFramebuffer(this.shadowFbo); gl.deleteTexture(this.shadowTex); }
    const ss = this.shadowSize || 2048;
    this.shadowTex = gl.createTexture();
    gl.bindTexture(gl.TEXTURE_2D, this.shadowTex);
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.DEPTH_COMPONENT24, ss, ss, 0, gl.DEPTH_COMPONENT, gl.UNSIGNED_INT, null);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.NEAREST);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.NEAREST);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
    this.shadowFbo = gl.createFramebuffer();
    gl.bindFramebuffer(gl.FRAMEBUFFER, this.shadowFbo);
    gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.DEPTH_ATTACHMENT, gl.TEXTURE_2D, this.shadowTex, 0);
    gl.drawBuffers([gl.NONE]);
    gl.readBuffer(gl.NONE);
    gl.bindFramebuffer(gl.FRAMEBUFFER, null);
    this.shadowRes = ss;
    return true;
  }

  viewMatrix() {
    const hw = this.viewW / 2, hh = this.viewH / 2;
    return new Float32Array([
      1 / hw, 0, 0, 0,
      0, 0.469 / hh, -0.883 / 8, 0,
      0, -0.883 / hh, -0.469 / 8, 0,
      0, -0.1876 / hh, 0, 1,
    ]);
  }

  lightMatrix() {
    const r = L_RIGHT, u = L_UP, L = KEY_DIR;
    const sx = 1 / 7.5, sy = 1 / 5.5, sz = -0.04;
    return new Float32Array([
      r[0] * sx, u[0] * sy, L[0] * sz, 0,
      r[1] * sx, u[1] * sy, L[1] * sz, 0,
      r[2] * sx, u[2] * sy, L[2] * sz, 0,
      0, 0, 0, 1,
    ]);
  }

  setCommon(f, u) {
    const gl = this.gl;
    gl.uniform3fv(u.uKeyDir, this.keyDir);
    gl.uniform3fv(u.uKeyColor, f.keyColor);
    gl.uniform3fv(u.uFillDir, FILL_DIR);
    gl.uniform3fv(u.uFillColor, f.fillColor);
    gl.uniform3fv(u.uAmbSky, f.ambSky);
    gl.uniform3fv(u.uAmbGround, f.ambGround);
    gl.uniform3fv(u.uRimColor, f.rimColor);
  }

  bindTarget(fbo) { const gl = this.gl; gl.bindFramebuffer(gl.FRAMEBUFFER, fbo); gl.viewport(0, 0, fbo ? fbo.w : this.w, fbo ? fbo.h : this.h); }

  clear() {
    const gl = this.gl;
    gl.bindFramebuffer(gl.FRAMEBUFFER, this.scene.fbo);
    gl.viewport(0, 0, this.w, this.h);
    gl.clearColor(0.078, 0.059, 0.11, 1);
    gl.clear(gl.COLOR_BUFFER_BIT | gl.DEPTH_BUFFER_BIT);
  }

  // ---- ball mode ---------------------------------------------------------
  drawBalls(instView, count, fill, time) {
    const gl = this.gl;
    const vp = this.viewMatrix();
    const lp = this.lightMatrix();
    const f = this.frame;
    // shadow pass
    gl.bindFramebuffer(gl.FRAMEBUFFER, this.shadowFbo);
    gl.viewport(0, 0, this.shadowRes, this.shadowRes);
    gl.clear(gl.DEPTH_BUFFER_BIT);
    gl.colorMask(false, false, false, false);
    gl.useProgram(this.pShadow.p);
    gl.uniformMatrix4fv(this.pShadow.u.uLightVP, false, lp);
    gl.uniform3fv(this.pShadow.u.uLRight, L_RIGHT);
    gl.uniform3fv(this.pShadow.u.uLUp, L_UP);
    gl.bindVertexArray(this.ballVao);
    gl.bindBuffer(gl.ARRAY_BUFFER, this.instBuf);
    gl.bufferSubData(gl.ARRAY_BUFFER, 0, instView);
    gl.drawArraysInstanced(gl.TRIANGLE_STRIP, 0, 4, count);
    gl.colorMask(true, true, true, true);

    // scene
    gl.bindFramebuffer(gl.FRAMEBUFFER, this.scene.fbo);
    gl.viewport(0, 0, this.w, this.h);
    // floor
    gl.disable(gl.DEPTH_TEST);
    gl.useProgram(this.pFloor.p);
    gl.uniformMatrix4fv(this.pFloor.u.uViewProj, false, vp);
    gl.uniform3fv(this.pFloor.u.uKeyDir, this.keyDir);
    gl.uniform3fv(this.pFloor.u.uKeyColor, f.keyColor);
    gl.uniform3fv(this.pFloor.u.uAmbSky, f.ambSky);
    gl.uniform3fv(this.pFloor.u.uAmbGround, f.ambGround);
    gl.uniform3fv(this.pFloor.u.uPitGlow, f.pitGlow);
    gl.uniform2fv(this.pFloor.u.uPit, [0, 0]);
    gl.uniform1f(this.pFloor.u.uPitFill, fill);
    gl.uniform1f(this.pFloor.u.uGarden, this.mode);
    gl.bindVertexArray(this.floorVao);
    gl.drawArrays(gl.TRIANGLES, 0, 6);
    gl.enable(gl.DEPTH_TEST);

    // rim
    gl.useProgram(this.pLit.p);
    gl.uniformMatrix4fv(this.pLit.u.uViewProj, false, vp);
    this.setCommon(f, this.pLit.u);
    gl.bindVertexArray(this.roomVao);
    gl.drawArrays(gl.TRIANGLES, 0, this.roomVerts);

    // soft contact shadows under the balls
    gl.useProgram(this.pBlob.p);
    gl.uniformMatrix4fv(this.pBlob.u.uViewProj, false, vp);
    gl.enable(gl.BLEND);
    gl.blendFunc(gl.ZERO, gl.ONE_MINUS_SRC_ALPHA);
    gl.depthMask(false);
    gl.bindVertexArray(this.ballVao);
    gl.drawArraysInstanced(gl.TRIANGLE_STRIP, 0, 4, count);
    gl.depthMask(true);
    gl.disable(gl.BLEND);

    // balls
    gl.useProgram(this.pBall.p);
    gl.uniformMatrix4fv(this.pBall.u.uViewProj, false, vp);
    gl.uniformMatrix4fv(this.pBall.u.uLightVP, false, lp);
    gl.uniform3fv(this.pBall.u.uRight, CAM_RIGHT);
    gl.uniform3fv(this.pBall.u.uUp, CAM_UP);
    gl.uniform3fv(this.pBall.u.uViewDir, CAM_DIR);
    this.setCommon(f, this.pBall.u);
    gl.uniform3fv(this.pBall.u.uPitGlow, f.pitGlow);
    gl.uniform2fv(this.pBall.u.uPit, [0, 0]);
    gl.uniform1f(this.pBall.u.uPitFill, fill);
    gl.uniform1f(this.pBall.u.uShadowOn, this.quality > 0 ? 1 : 0);
    gl.uniform1f(this.pBall.u.uShadowTexel, 1 / this.shadowRes);
    gl.activeTexture(gl.TEXTURE0);
    gl.bindTexture(gl.TEXTURE_2D, this.shadowTex);
    gl.uniform1i(this.pBall.u.uShadow, 0);
    gl.bindVertexArray(this.ballVao);
    gl.drawArraysInstanced(gl.TRIANGLE_STRIP, 0, 4, count);
    gl.bindVertexArray(null);
  }

  // ---- sand mode ---------------------------------------------------------
  uploadSandRows(y0, y1, view) {
    const gl = this.gl;
    gl.bindTexture(gl.TEXTURE_2D, this.sandTex);
    gl.pixelStorei(gl.UNPACK_ALIGNMENT, 4);
    gl.texSubImage2D(gl.TEXTURE_2D, 0, 0, y0, 512, y1 - y0 + 1, gl.RED, gl.FLOAT, view);
    this.haveSand = true;
  }

  drawSand(time) {
    const gl = this.gl;
    const vp = this.viewMatrix();
    const f = this.frame;
    gl.bindFramebuffer(gl.FRAMEBUFFER, this.scene.fbo);
    gl.viewport(0, 0, this.w, this.h);

    gl.disable(gl.DEPTH_TEST);
    gl.useProgram(this.pFloor.p);
    gl.uniformMatrix4fv(this.pFloor.u.uViewProj, false, vp);
    gl.uniform3fv(this.pFloor.u.uKeyDir, this.keyDir);
    gl.uniform3fv(this.pFloor.u.uKeyColor, f.keyColor);
    gl.uniform3fv(this.pFloor.u.uAmbSky, f.ambSky);
    gl.uniform3fv(this.pFloor.u.uAmbGround, f.ambGround);
    gl.uniform3fv(this.pFloor.u.uPitGlow, [0, 0, 0]);
    gl.uniform2fv(this.pFloor.u.uPit, [0, 0]);
    gl.uniform1f(this.pFloor.u.uPitFill, 0);
    gl.uniform1f(this.pFloor.u.uGarden, 1);
    gl.bindVertexArray(this.floorVao);
    gl.drawArrays(gl.TRIANGLES, 0, 6);

    gl.enable(gl.DEPTH_TEST);
    gl.useProgram(this.pSand.p);
    gl.uniformMatrix4fv(this.pSand.u.uViewProj, false, vp);
    this.setCommon(f, this.pSand.u);
    gl.uniform3fv(this.pSand.u.uSandAlbedo, [0.46, 0.38, 0.27]);
    gl.uniform3fv(this.pSand.u.uSandShade, [0.13, 0.10, 0.07]);
    gl.uniform2fv(this.pSand.u.uSandOrigin, [-2.56, -1.92]);
    gl.uniform2fv(this.pSand.u.uSandSpan, [5.12, 3.84]);
    gl.uniform1f(this.pSand.u.uSandTexel, 1 / 512);
    const stones = new Float32Array(32);
    STONES.forEach((s, i) => stones.set([s[0], s[1], s[2], s[3]], i * 4));
    gl.uniform4fv(this.pSand.u.uStones, stones);
    gl.activeTexture(gl.TEXTURE0);
    gl.bindTexture(gl.TEXTURE_2D, this.sandTex);
    gl.uniform1i(this.pSand.u.tHeight, 0);
    gl.bindVertexArray(this.sandVao);
    gl.drawArrays(gl.TRIANGLES, 0, 6);

    // stones
    gl.useProgram(this.pStone.p);
    gl.uniformMatrix4fv(this.pStone.u.uViewProj, false, vp);
    gl.uniform3fv(this.pStone.u.uRight, CAM_RIGHT);
    gl.uniform3fv(this.pStone.u.uUp, CAM_UP);
    gl.uniform3fv(this.pStone.u.uViewDir, CAM_DIR);
    this.setCommon(f, this.pStone.u);
    gl.bindVertexArray(this.stoneVao);
    gl.drawArraysInstanced(gl.TRIANGLE_STRIP, 0, 4, STONES.length);
    gl.bindVertexArray(null);
  }

  // ---- post --------------------------------------------------------------
  post(time, bloomStrength, grainOn, vignette) {
    const gl = this.gl;
    gl.disable(gl.DEPTH_TEST);
    gl.bindVertexArray(this.quadVao);
    if (this.bloomOn && bloomStrength > 0.001) {
      // bright + downsample to bloomA
      gl.bindFramebuffer(gl.FRAMEBUFFER, this.bloomA.fbo);
      gl.viewport(0, 0, this.bloomA.w, this.bloomA.h);
      gl.useProgram(this.pDown.p);
      gl.activeTexture(gl.TEXTURE0);
      gl.bindTexture(gl.TEXTURE_2D, this.scene.tex);
      gl.uniform1i(this.pDown.u.tSrc, 0);
      gl.uniform2f(this.pDown.u.uPx, 1 / this.w, 1 / this.h);
      gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4);
      gl.useProgram(this.pBlur.p);
      for (let i = 0; i < 2; i++) {
        gl.bindFramebuffer(gl.FRAMEBUFFER, this.bloomB.fbo);
        gl.bindTexture(gl.TEXTURE_2D, this.bloomA.tex);
        gl.uniform1i(this.pBlur.u.tSrc, 0);
        gl.uniform2f(this.pBlur.u.uDir, 1.5 / this.bloomA.w, 0);
        gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4);
        gl.bindFramebuffer(gl.FRAMEBUFFER, this.bloomA.fbo);
        gl.bindTexture(gl.TEXTURE_2D, this.bloomB.tex);
        gl.uniform2f(this.pBlur.u.uDir, 0, 1.5 / this.bloomA.h);
        gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4);
      }
    }
    gl.bindFramebuffer(gl.FRAMEBUFFER, null);
    gl.viewport(0, 0, this.w, this.h);
    gl.useProgram(this.pComp.p);
    gl.activeTexture(gl.TEXTURE0);
    gl.bindTexture(gl.TEXTURE_2D, this.scene.tex);
    gl.uniform1i(this.pComp.u.tScene, 0);
    gl.activeTexture(gl.TEXTURE1);
    gl.bindTexture(gl.TEXTURE_2D, this.bloomA.tex);
    gl.uniform1i(this.pComp.u.tBloom, 1);
    gl.uniform1f(this.pComp.u.uExposure, 1.15);
    gl.uniform1f(this.pComp.u.uBloom, (this.bloomOn && bloomStrength > 0.001) ? bloomStrength : 0);
    gl.uniform1f(this.pComp.u.uVignette, vignette);
    gl.uniform1f(this.pComp.u.uGrain, grainOn ? 1 : 0);
    gl.uniform1f(this.pComp.u.uTime, time);
    gl.uniform2f(this.pComp.u.uRes, this.w, this.h);
    gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4);
  }
}
