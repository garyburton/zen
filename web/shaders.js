// GLSL ES 3.00 sources for Zen
export const VS_QUAD = `#version 300 es
const vec2 P[4] = vec2[4](vec2(-1.,-1.), vec2(1.,-1.), vec2(-1.,1.), vec2(1.,1.));
out vec2 vUv;
void main(){ vUv = P[gl_VertexID]*0.5+0.5; gl_Position = vec4(P[gl_VertexID],0.,1.); }`;

export const FS_DUMMY = `#version 300 es
precision highp float; out vec4 o; void main(){ o = vec4(1.); }`;

// ---------- fullscreen / post ------------------------------------------------
export const FS_DOWN = `#version 300 es
precision highp float; in vec2 vUv; out vec4 o; uniform sampler2D tSrc; uniform vec2 uPx;
void main(){
  vec3 c = texture(tSrc, vUv).rgb;
  vec3 a = texture(tSrc, vUv + vec2(uPx.x, 0.)).rgb;
  vec3 b = texture(tSrc, vUv - vec2(uPx.x, 0.)).rgb;
  vec3 d = texture(tSrc, vUv + vec2(0., uPx.y)).rgb;
  vec3 e = texture(tSrc, vUv - vec2(0., uPx.y)).rgb;
  c = (c*2. + a + b + d + e) / 6.;
  float l = dot(c, vec3(0.2126, 0.7152, 0.0722));
  float soft = clamp((l - 0.85 + 0.15) / 0.30, 0., 1.);
  float w = max(l - 0.85, 0.) * soft;
  o = vec4(c * (w / max(l, 1e-4)), 1.);
}`;

export const FS_BLUR = `#version 300 es
precision highp float; in vec2 vUv; out vec4 o; uniform sampler2D tSrc; uniform vec2 uDir;
void main(){
  vec3 c = texture(tSrc, vUv).rgb * 0.227027;
  c += texture(tSrc, vUv + uDir*1.3846).rgb * 0.316216;
  c += texture(tSrc, vUv - uDir*1.3846).rgb * 0.316216;
  c += texture(tSrc, vUv + uDir*3.2308).rgb * 0.070270;
  c += texture(tSrc, vUv - uDir*3.2308).rgb * 0.070270;
  o = vec4(c, 1.);
}`;

export const FS_COMPOSITE = `#version 300 es
precision highp float; in vec2 vUv; out vec4 o;
uniform sampler2D tScene; uniform sampler2D tBloom;
uniform float uExposure, uBloom, uVignette, uGrain, uTime;
uniform vec2 uRes;
float hash(vec2 p){ return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453); }
vec3 aces(vec3 x){ return clamp(x*(2.51*x+0.03)/(x*(2.43*x+0.59)+0.14), 0., 1.); }
void main(){
  vec3 c = texture(tScene, vUv).rgb + texture(tBloom, vUv).rgb * uBloom;
  c *= uExposure;
  c = aces(c);
  // grade
  c = c * vec3(1.02, 1.0, 0.97) + vec3(0.012, 0.014, 0.026);
  float l = dot(c, vec3(0.2126, 0.7152, 0.0722));
  c = mix(vec3(l), c, 1.04);
  // vignette
  float v = smoothstep(0.45, 1.05, length((vUv - 0.5) * vec2(1.25, 1.0)) * 1.35);
  c = mix(c, vec3(0.078, 0.059, 0.11), v * uVignette);
  // grain
  float g = (hash(vUv * uRes + floor(uTime * 24.0)) - 0.5) * (1.5/255.0) * (0.4 + 0.6*l) * uGrain;
  c += g;
  c = pow(max(c, 0.), vec3(1.0/2.2));
  o = vec4(c, 1.);
}`;

// ---------- room (floor + boxes) ---------------------------------------------
export const VS_BOX = `#version 300 es
layout(location=0) in vec3 aPos; layout(location=1) in vec3 aNormal; layout(location=2) in vec4 aColor;
uniform mat4 uViewProj;
out vec3 vN; out vec4 vC; out vec3 vP;
void main(){ vN = aNormal; vC = aColor; vP = aPos; gl_Position = uViewProj * vec4(aPos, 1.0); }`;

export const FS_LIT = `#version 300 es
precision highp float; in vec3 vN; in vec4 vC; in vec3 vP; out vec4 o;
uniform vec3 uKeyDir, uKeyColor, uAmbSky, uAmbGround, uFillDir, uFillColor, uRimColor;
void main(){
  vec3 n = normalize(vN);
  vec3 hemi = mix(uAmbGround, uAmbSky, n.y*0.5+0.5);
  vec3 alb = pow(vC.rgb, vec3(2.2));
  vec3 col = alb * (hemi*0.55 + uKeyColor*max(dot(n, uKeyDir), 0.0) + uFillColor*max(dot(n, uFillDir), 0.0));
  o = vec4(col, 1.0);
}`;

export const VS_FLOOR = `#version 300 es
layout(location=0) in vec3 aPos;
uniform mat4 uViewProj;
out vec3 vP;
void main(){ vP = aPos; gl_Position = uViewProj * vec4(aPos, 1.0); }`;

export const FS_FLOOR = `#version 300 es
precision highp float; in vec3 vP; out vec4 o;
uniform vec3 uKeyDir, uKeyColor, uAmbSky, uAmbGround, uPitGlow;
uniform vec2 uPit; uniform float uPitFill, uGarden;
float hash(vec2 p){ return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453); }
void main(){
  vec2 p = vP.xz;
  vec3 base = vec3(0.016, 0.015, 0.028);              // #2B2A3E room floor (linear)
  // woven rug: soft stripes
  float st = 0.5 + 0.5*sin(p.x*11.0 + sin(p.y*2.3)*1.2);
  vec3 rug = mix(base, vec3(0.045, 0.036, 0.066), st*0.5);
  float rugMask = smoothstep(5.2, 3.8, length((p - vec2(0.0,-0.2)) * vec2(0.55, 0.9)));
  vec3 alb = mix(base, rug, rugMask);
  alb += (hash(floor(p*60.0)) - 0.5) * 0.004;
  // pit interior (darker, warm from glow)
  float inset = abs(p.x) < 1.8 && abs(p.y) < 1.2 ? 1.0 : 0.0;
  alb *= mix(1.0, 0.35, inset);
  vec3 hemi = uAmbSky*0.22 + uAmbGround*0.30;
  float ndl = max(uKeyDir.y, 0.0);
  vec3 col = alb * (hemi + uKeyColor * ndl * 0.9);
  // pit warm glow pooling on the floor
  float d = length(p - uPit);
  col += alb * uPitGlow * (0.55 + 0.35*uPitFill) * exp(-d*d*0.16) * 2.2;
  // garden mode: dark stone surround
  if (uGarden > 0.5) {
    float out_ = step(2.56, abs(p.x)) + step(1.92, abs(p.y));
    col = mix(col, vec3(0.006,0.005,0.009), clamp(out_, 0., 1.));
  }
  o = vec4(col, 1.0);
}`;

// ---------- balls -------------------------------------------------------------
export const VS_BALL = `#version 300 es
layout(location=0) in vec2 aQuad;
layout(location=1) in vec4 aPosR;   // xyz centre, w radius
layout(location=2) in vec4 aPole;   // xyz pole, w ao
layout(location=3) in vec4 aColour; // rgba bytes (normalized), seed in aSeed
layout(location=4) in float aSeed;
uniform mat4 uViewProj; uniform mat4 uLightVP;
uniform vec3 uRight, uUp, uViewDir;
out vec2 vUv; out vec3 vCentre; out float vRadius; out vec3 vPole; out float vAO; out vec4 vColour; out float vSeed; out vec4 vLightPos; out float vDepth;
void main(){
  vec3 c = aPosR.xyz;
  float r = aPosR.w;
  vec3 wp = c + (uRight * aQuad.x + uUp * aQuad.y) * r;
  vec4 cp = uViewProj * vec4(wp, 1.0);
  gl_Position = cp;
  vUv = aQuad;
  vCentre = c; vRadius = r; vPole = aPole.xyz; vAO = aPole.w; vColour = aColour; vSeed = aSeed;
  vLightPos = uLightVP * vec4(c + (uRight*aQuad.x + uUp*aQuad.y)*r, 1.0);
  vDepth = aPosR.z;
}`;

export const FS_BALL = `#version 300 es
precision highp float;
in vec2 vUv; in vec3 vCentre; in float vRadius; in vec3 vPole; in float vAO; in vec4 vColour; in float vSeed; in vec4 vLightPos;
out vec4 o;
uniform vec3 uKeyDir, uKeyColor, uAmbSky, uAmbGround, uFillDir, uFillColor, uRimColor;
uniform vec3 uRight, uUp, uViewDir, uPitGlow;
uniform vec2 uPit; uniform float uPitFill;
uniform sampler2D uShadow; uniform float uShadowOn, uShadowTexel;
float shadowAt(vec3 p){
  if (uShadowOn < 0.5) return 1.0;
  vec3 s = (uLightVP_in(p)); return s.x;
}
`;
// (FS_BALL is assembled in JS to inject the light matrix / shadow routine cleanly)
export function fsBall() {
  return `#version 300 es
precision highp float;
in vec2 vUv; in vec3 vCentre; in float vRadius; in vec3 vPole; in float vAO; in vec4 vColour; in float vSeed; in vec4 vLightPos;
out vec4 o;
uniform vec3 uKeyDir, uKeyColor, uAmbSky, uAmbGround, uFillDir, uFillColor, uRimColor;
uniform vec3 uRight, uUp, uViewDir, uPitGlow;
uniform vec2 uPit; uniform float uPitFill;
uniform sampler2D uShadow; uniform float uShadowOn, uShadowTexel;
float shadowAt(vec4 lp){
  if (uShadowOn < 0.5) return 1.0;
  vec3 p = lp.xyz / lp.w;
  vec3 uv = p * 0.5 + 0.5;
  if (uv.x < 0.0 || uv.x > 1.0 || uv.y < 0.0 || uv.y > 1.0) return 1.0;
  float sum = 0.0;
  for (int y = -1; y <= 1; y++) {
    for (int x = -1; x <= 1; x++) {
      float d = texture(uShadow, uv.xy + vec2(float(x), float(y)) * uShadowTexel).r;
      sum += (uv.z - 0.0025 > d) ? 0.25 : 1.0;
    }
  }
  return sum / 9.0;
}
void main(){
  float r2 = dot(vUv, vUv);
  if (r2 > 1.0) discard;
  float w = sqrt(1.0 - r2);
  vec3 n = normalize(uRight * vUv.x + uUp * vUv.y - uViewDir * w);
  vec3 p = vCentre + n * vRadius;
  float sh = shadowAt(vLightPos);
  float ndl = max(dot(n, uKeyDir), 0.0);
  vec3 hemi = mix(uAmbGround, uAmbSky, n.y * 0.5 + 0.5);
  float band = mix(1.0, 0.84, smoothstep(0.55, 0.75, 0.5 + 0.5 * sin(6.0 * dot(vPole, n) + vSeed * 6.283)));
  vec3 alb = pow(vColour.rgb, vec3(2.2));
  float ao = vAO;
  vec3 H = normalize(uKeyDir - uViewDir);
  float spec = pow(max(dot(n, H), 0.0), 64.0) * 0.45 * sh;
  float fres = pow(1.0 - max(dot(n, -uViewDir), 0.0), 3.0);
  vec3 col = alb * band * (hemi * ao + uKeyColor * ndl * sh + uFillColor * max(dot(n, uFillDir), 0.0) * ao)
           + uKeyColor * spec + uRimColor * fres * ao;
  // warm pit light
  vec3 lv = vec3(uPit.x - p.x, 2.6 - p.y, uPit.y - p.z);
  float ld = length(lv);
  vec3 Lp = lv / max(ld, 0.001);
  col += alb * uPitGlow * (0.55 + 0.35 * uPitFill) * max(dot(n, Lp), 0.0) / (1.0 + ld * ld / 4.0) * 0.8;
  o = vec4(col, 1.0);
}`;
}

export const VS_BLOB = `#version 300 es
layout(location=0) in vec2 aQuad;
layout(location=1) in vec4 aPosR;
uniform mat4 uViewProj;
out vec2 vUv;
void main(){
  vec3 wp = vec3(aPosR.x + aQuad.x * aPosR.w * 2.1, 0.004, aPosR.z + aQuad.y * aPosR.w * 2.1);
  gl_Position = uViewProj * vec4(wp, 1.0);
  vUv = aQuad;
}`;
export const FS_BLOB = `#version 300 es
precision highp float; in vec2 vUv; out vec4 o;
void main(){
  float a = smoothstep(1.0, 0.15, length(vUv));
  o = vec4(0.0, 0.0, 0.0, a * 0.55);
}`;

export const VS_BALL_SHADOW = `#version 300 es
layout(location=0) in vec2 aQuad;
layout(location=1) in vec4 aPosR;
uniform mat4 uLightVP; uniform vec3 uLRight, uLUp;
void main(){ gl_Position = uLightVP * vec4(aPosR.xyz + (uLRight*aQuad.x + uLUp*aQuad.y) * aPosR.w, 1.0); }`;
export const FS_SHADOW = `#version 300 es
precision highp float; out vec4 o; void main(){ o = vec4(1.); }`;

// ---------- sand --------------------------------------------------------------
export const VS_SAND = `#version 300 es
layout(location=0) in vec3 aPos;
uniform mat4 uViewProj;
out vec3 vP;
void main(){ vP = aPos; gl_Position = uViewProj * vec4(aPos, 1.0); }`;

export function fsSand() {
  return `#version 300 es
precision highp float;
in vec3 vP; out vec4 o;
uniform sampler2D tHeight;
uniform vec2 uSandOrigin, uSandSpan;
uniform vec3 uKeyDir, uKeyColor, uAmbSky, uAmbGround, uSandAlbedo, uSandShade, uStone;
uniform float uSandTexel;
uniform vec4 uStones[8];
float hash(vec2 p){ return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453); }
void main(){
  vec2 uv = (vP.xz - uSandOrigin) / uSandSpan;
  float e = uSandTexel * 1.25;
  float h  = texture(tHeight, uv).r;
  float hl = texture(tHeight, uv - vec2(e, 0.)).r;
  float hr = texture(tHeight, uv + vec2(e, 0.)).r;
  float hd = texture(tHeight, uv - vec2(0., e)).r;
  float hu = texture(tHeight, uv + vec2(0., e)).r;
  float dx = e * 5.12;                       // metres between the two samples (1.25 texels)
  float dhx = (hr - hl) / (2.0 * dx);        // slope d h / d x
  float dhz = (hu - hd) / (2.0 * dx);        // slope d h / d z
  vec3 n = normalize(vec3(-dhx * 2.6, 1.0, -dhz * 2.6));
  // groove shading: sand is slightly darker in valleys
  float lap = hl + hr + hu + hd - 4.0 * h;
  float cav = clamp(1.0 + lap * 360.0, 0.52, 1.14);
  float grain = 0.86 + 0.14 * hash(floor(vP.xz * 240.0));
  // stone occlusion (analytic, soft)
  float sh = 1.0;
  for (int i = 0; i < 8; i++) {
    float r = uStones[i].z;
    if (r <= 0.0) continue;
    vec2 d = vP.xz - uStones[i].xy;
    float dist = length(d) - r;
    float lit = smoothstep(-0.03, 0.07, dist);
    sh *= mix(0.72, 1.0, lit);
    // moss ring just outside the rock
    float moss = smoothstep(0.07, 0.015, abs(dist - 0.02)) * step(-0.02, dist);
    sh *= mix(1.0, 0.95, moss);
  }
  vec3 hemi = mix(uAmbGround, uAmbSky, n.y * 0.5 + 0.5);
  float ndl = max(dot(n, uKeyDir), 0.0);
  vec3 albedo = mix(uSandShade, uSandAlbedo, clamp(sh * cav * 0.9, 0.0, 1.0)) * grain;
  vec3 H = normalize(uKeyDir - normalize(vec3(0., -0.469, -0.883)));
  float spec = pow(max(dot(n, H), 0.0), 10.0) * 0.05 * cav;
  vec3 col = albedo * (hemi * 0.55 + uKeyColor * ndl * sh * 1.25) + uKeyColor * spec;
  // moss tint near stones
  o = vec4(col, 1.0);
}`;
}

export const VS_STONE = `#version 300 es
layout(location=0) in vec2 aQuad;
layout(location=1) in vec4 aStone;   // xyz centre, w radiusXZ
layout(location=2) in vec4 aStoneH;  // x height, y seed
uniform mat4 uViewProj; uniform vec3 uRight, uUp;
out vec2 vUv; out vec3 vPx; out float vH; out float vSeed;
void main(){
  vec3 c = aStone.xyz;
  float r = aStone.w;
  float h = aStoneH.x;
  vec3 wp = c + vec3(uRight.x * aQuad.x * r, 0., 0.) * 0.0;
  // screen-aligned sphere impostor scaled (r, h, r): use billboard with radius = r, height handled in frag
  vec3 off = (uRight * aQuad.x * r) + ((uUp*0.55 + vec3(0.,1.,0.)*0.45) * aQuad.y * h);
  gl_Position = uViewProj * vec4(c + off, 1.0);
  gl_Position.z -= 0.02;
  vUv = aQuad; vH = h; vSeed = aStoneH.y; vPx = c;
}`;

export const FS_STONE = `#version 300 es
precision highp float;
in vec2 vUv; in float vH; in float vSeed; in vec3 vPx; out vec4 o;
uniform vec3 uKeyDir, uKeyColor, uAmbSky, uAmbGround, uRight, uUp, uViewDir;
float hash(vec2 p){ return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453); }
void main(){
  float r2 = dot(vUv, vUv);
  if (r2 > 1.0) discard;
  float w = sqrt(1.0 - r2);
  vec3 n = normalize(uRight * vUv.x + uUp * vUv.y * 0.8 + (-uViewDir) * w);
  // bumpy rock noise
  n = normalize(n + vec3(hash(vUv*7.0 + vSeed) - 0.5, hash(vUv*5.0 + 2.0 + vSeed) - 0.5, hash(vUv*6.0 + 4.0 + vSeed) - 0.5) * 0.45);
  vec3 hemi = mix(uAmbGround, uAmbSky, n.y*0.5+0.5);
  float ndl = max(dot(n, uKeyDir), 0.0);
  vec3 base = vec3(0.155, 0.146, 0.14);
  vec3 col = base * (hemi*0.6 + uKeyColor * ndl) + uKeyColor * pow(max(dot(n, normalize(uKeyDir - uViewDir)), 0.0), 24.0) * 0.25;
  // moss at the base
  float moss = smoothstep(0.35, 0.0, vUv.y + 1.0);
  o = vec4(col, 1.0);
}`;
