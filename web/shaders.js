// GLSL ES 3.00 sources.
const HEAD = `#version 300 es
precision highp float;
precision highp int;
precision highp sampler2DShadow;
`;

// ---- shared lighting ---------------------------------------------------------
const LIGHT = `
uniform sampler2DShadow uShadow;
uniform mat4 uLightViewProj;
uniform vec3 uEye;
uniform int uScene;          // 0 ball room, 1 garden
uniform vec3 uSunDir;        // key light: sun by day, moon by night
uniform vec3 uSunCol, uAmbSky, uAmbGround, uFog, uZenith;
uniform float uNight;        // 0 day .. 1 night: lamps come on
uniform vec3 uLantern;
uniform float uTime;
uniform float uFogStart;
uniform vec2 uRoom;          // half width, half depth
uniform vec3 uPit;           // half width, far edge, near edge
uniform vec2 uBed;           // sand half width, half depth
uniform float uSandY;
uniform vec2 uPool;          // centre of the fountain basin
uniform vec4 uLamps[2];      // y, z, half length, unused

float hash21(vec2 p){ p = fract(p * vec2(123.34, 456.21)); p += dot(p, p + 45.32); return fract(p.x * p.y); }
float vnoise(vec2 p){
  vec2 i = floor(p), f = fract(p); f = f * f * (3.0 - 2.0 * f);
  return mix(mix(hash21(i), hash21(i + vec2(1, 0)), f.x), mix(hash21(i + vec2(0, 1)), hash21(i + vec2(1, 1)), f.x), f.y);
}
float fbm(vec2 p){ return 0.55 * vnoise(p) + 0.3 * vnoise(p * 2.13) + 0.15 * vnoise(p * 4.37); }

float shadowAt(vec3 p, vec3 n){
  vec4 lp = uLightViewProj * vec4(p + n * 0.012, 1.0);
  vec3 s = lp.xyz / lp.w * 0.5 + 0.5;
  if (s.x < 0.0 || s.x > 1.0 || s.y < 0.0 || s.y > 1.0 || s.z > 1.0) return 1.0;
  float t = 1.0 / float(textureSize(uShadow, 0).x);
  float r = uScene == 0 ? 3.2 : 2.6;
  float a = hash21(gl_FragCoord.xy) * 6.2831;
  float sum = 0.0;
  for (int i = 0; i < 8; i++) {
    float k = float(i);
    vec2 o = vec2(cos(k * 2.3999 + a), sin(k * 2.3999 + a)) * sqrt((k + 0.5) / 8.0) * r * t;
    sum += texture(uShadow, vec3(s.xy + o, s.z - 0.0015));
  }
  return sum / 8.0;
}

float ggx(vec3 n, vec3 v, vec3 l, float rough){
  vec3 h = normalize(v + l);
  float a = rough * rough, a2 = a * a;
  float nh = max(dot(n, h), 0.0);
  float d = a2 / max(3.14159 * pow(nh * nh * (a2 - 1.0) + 1.0, 2.0), 1e-5);
  float f = 0.04 + 0.96 * pow(1.0 - max(dot(v, h), 0.0), 5.0);
  return d * f * 0.25;
}

// albedo and normal in linear space; returns lit radiance
vec3 shade(vec3 p, vec3 n, vec3 albedo, float rough, float ao, float trans){
  vec3 v = normalize(uEye - p);
  vec3 col;
  if (uScene == 0) {
    float sh = shadowAt(p, n);
    // warm-neutral ambient with a little bounce from the floor
    vec3 amb = mix(vec3(0.15, 0.115, 0.095), vec3(0.135, 0.135, 0.15), n.y * 0.5 + 0.5);
    col = albedo * amb * ao;
    for (int i = 0; i < 2; i++) {
      vec4 lm = uLamps[i];
      // diffuse: nearest point on the tube
      vec3 lp = vec3(clamp(p.x, -lm.z, lm.z), lm.x, lm.y) - p;
      float d2 = dot(lp, lp);
      vec3 l = lp * inversesqrt(d2);
      float spread = mix(0.35, 1.0, smoothstep(-0.25, 0.7, l.y));   // the fitting throws mostly downward
      float wrap = max((dot(n, l) + 0.25) / 1.25, 0.0);
      vec3 lc = vec3(1.0, 0.90, 0.75) * 5.6 / (1.0 + 0.85 * d2) * spread;
      float vis = mix(0.18, 1.0, sh) * mix(0.55, 1.0, ao);
      col += albedo * lc * wrap * vis;
      // specular: point on the tube closest to the reflection ray
      vec3 r = reflect(-v, n);
      vec3 p0 = vec3(-lm.z, lm.x, lm.y) - p, seg = vec3(2.0 * lm.z, 0.0, 0.0);
      float rs = dot(r, seg);
      float t = clamp((dot(r, p0) * rs - dot(p0, seg)) / max(dot(seg, seg) - rs * rs, 1e-4), 0.38, 0.62);   // short glint, not a painted dash
      vec3 ls = normalize(p0 + seg * t);
      col += lc * ggx(n, v, ls, rough) * max(dot(n, ls), 0.0) * sh * ao * 0.55;
    }
  } else {
    float sh = shadowAt(p, n);
    vec3 sun = uSunCol;
    vec3 amb = mix(uAmbGround, uAmbSky, n.y * 0.5 + 0.5);
    float ndl = max(dot(n, uSunDir), 0.0);
    col = albedo * (amb * ao + sun * ndl * sh);
    col += sun * ggx(n, v, uSunDir, rough) * ndl * sh;
    col += albedo * sun * trans * pow(max(dot(-v, uSunDir), 0.0), 2.0) * 0.7;
    if (uNight > 0.0) {
      // the stone lantern and the paper screens of the tea house
      vec3 l = uLantern - p;
      float d2 = dot(l, l);
      float flicker = 0.93 + 0.07 * sin(uTime * 7.0) * sin(uTime * 3.1);
      col += albedo * vec3(2.6, 1.25, 0.42) * flicker * uNight * max(dot(n, l * inversesqrt(d2)) * 0.8 + 0.2, 0.0) / (1.0 + d2 * 1.1) * ao;
      vec3 h = vec3(clamp(p.x, -5.0, 5.0), 1.1, 4.55) - p;
      float hd = dot(h, h);
      col += albedo * vec3(1.5, 0.85, 0.38) * uNight * max(dot(n, h * inversesqrt(hd)) * 0.8 + 0.2, 0.0) / (1.0 + hd * 0.35) * ao;
    }
    float fog = 1.0 - exp(-max(distance(uEye, p) - uFogStart, 0.0) * 0.075);
    col = mix(col, uFog, fog);
  }
  return col;
}
`;

// ---- static meshes -------------------------------------------------------------
export const VS_MESH = HEAD + `
layout(location=0) in vec3 aPos;
layout(location=1) in vec3 aNrm;
layout(location=2) in float aMat;
uniform mat4 uViewProj, uModel;
uniform float uTime;
out vec3 vP, vN, vL;
flat out int vMat;
void main(){
  vec4 wp = uModel * vec4(aPos, 1.0);
  vMat = int(aMat + 0.5);
  // breeze through the maple and bamboo leaves
  if ((vMat == 17 && aPos.y > 0.5) || (vMat == 18 && aPos.y > 1.6))
    wp.x += sin(uTime * 1.1 + aPos.x * 2.3 + aPos.z * 3.1 + aPos.y * 1.7) * (vMat == 17 ? 0.018 : 0.028);
  if (vMat == 27 || vMat == 28)
    wp.x += sin(uTime * 0.8 + aPos.x * 0.9 + aPos.z * 1.3) * 0.018 * clamp(aPos.y - 0.8, 0.0, 2.5)
          + sin(uTime * 2.7 + aPos.x * 11.0 + aPos.y * 7.0) * 0.006;
  vP = wp.xyz; vL = aPos; vN = mat3(uModel) * aNrm;
  gl_Position = uViewProj * wp;
}`;

export const FS_MESH = HEAD + LIGHT + `
in vec3 vP, vN, vL;
flat in int vMat;
out vec4 o;

vec3 lin(float r, float g, float b){ return pow(vec3(r, g, b) / 255.0, vec3(2.2)); }

void main(){
  vec3 n = normalize(vN);
  if (vMat == 17 || vMat == 18) n = faceforward(n, -normalize(uEye - vP), n);
  vec3 p = vP;
  // planar coordinates picked from the dominant face
  vec3 an = abs(n);
  vec2 uv = an.y > 0.6 ? p.xz : (an.x > an.z ? p.zy : p.xy);
  vec3 alb = vec3(0.5); float rough = 0.85, ao = 1.0, trans = 0.0;
  vec3 emit = vec3(0.0);

  if (vMat == 0) {             // carpet
    float g = fbm(uv * 90.0);
    alb = lin(132.0, 118.0, 106.0) * (0.8 + 0.4 * g) * (0.93 + 0.14 * fbm(uv * 1.4));
    rough = 0.95;
  } else if (vMat == 1) {      // wall panels with fine seams
    float along = an.x > an.z ? p.z : p.x;
    float seam = 1.0 - smoothstep(0.004, 0.012, abs(fract(along / 1.5 + 0.5) - 0.5) * 1.5);
    alb = lin(214.0, 206.0, 195.0) * (0.96 + 0.07 * fbm(uv * 7.0)) * (1.0 - 0.3 * seam);
    rough = 0.42;
  } else if (vMat == 2) {      // acoustic ceiling tiles
    vec2 f = abs(fract(uv / 0.6) - 0.5);
    float grid = smoothstep(0.482, 0.496, max(f.x, f.y));
    float pit = step(0.74, vnoise(uv * 70.0));
    alb = lin(168.0, 158.0, 148.0) * (1.0 - 0.22 * pit) * (1.0 - 0.35 * grid);
  } else if (vMat == 3 || vMat == 9) {   // padded vinyl
    alb = vMat == 3 ? lin(196.0, 80.0, 112.0) : lin(72.0, 112.0, 164.0);
    alb *= 0.95 + 0.08 * fbm(uv * 55.0);
    rough = 0.36;
  } else if (vMat == 4) {
    alb = lin(70.0, 65.0, 62.0); rough = 0.38;
  } else if (vMat == 5) {
    emit = vec3(1.0, 0.93, 0.82) * 5.5;
  } else if (vMat == 6) {      // mat at the bottom of the pit
    alb = lin(58.0, 70.0, 104.0); rough = 0.5;
  } else if (vMat == 7) {
    alb = lin(122.0, 98.0, 80.0) * (0.92 + 0.14 * fbm(uv * vec2(14.0, 1.4))); rough = 0.55;
  } else if (vMat == 8) {
    alb = lin(236.0, 234.0, 228.0);
  } else if (vMat == 10 || vMat == 19 || vMat == 20) {   // timber
    vec2 w = vMat == 19 ? vec2(vL.x + vL.y, vL.z) : (an.x > an.z ? vec2(p.y + p.x, p.z) : vec2(p.y + p.z, p.x));
    float grain = fbm(vec2(w.x * 46.0 + fbm(w * 3.0) * 4.0, w.y * 2.2));
    alb = vMat == 10 ? lin(92.0, 58.0, 38.0) : (vMat == 19 ? lin(184.0, 140.0, 92.0) : lin(140.0, 98.0, 64.0));
    alb *= 0.62 + 0.75 * grain;
    rough = 0.55;
  } else if (vMat == 11) {     // earthen plaster
    alb = lin(206.0, 178.0, 136.0) * (0.82 + 0.3 * fbm(uv * 3.0)) * (0.94 + 0.12 * vnoise(uv * 60.0));
    alb *= mix(0.68, 1.0, smoothstep(0.1, 0.55, p.y));
  } else if (vMat == 12) {
    alb = lin(78.0, 82.0, 90.0) * (0.85 + 0.3 * fbm(p.xz * 11.0)); rough = 0.42;
  } else if (vMat == 13) {     // moss
    float a = fbm(p.xz * 3.2), b = vnoise(p.xz * 48.0);
    alb = mix(lin(56.0, 74.0, 34.0), lin(104.0, 116.0, 52.0), a) * (0.6 + 0.75 * b);
    alb = mix(alb, lin(120.0, 96.0, 62.0), smoothstep(0.62, 0.8, fbm(p.xz * 1.1 + 7.0)) * 0.7);
    n = normalize(n + vec3(vnoise(p.xz * 30.0) - 0.5, 0.0, vnoise(p.xz * 30.0 + 9.0) - 0.5) * 0.9);
    rough = 0.95;
  } else if (vMat == 14 || vMat == 15 || vMat == 22) {   // stone
    vec2 q = p.xz * 1.0 + p.y * vec2(0.7, 1.3);
    float big = fbm(q * 7.0), speck = vnoise(q * 90.0);
    alb = (vMat == 15 ? lin(158.0, 154.0, 140.0) : (vMat == 22 ? lin(140.0, 136.0, 126.0) : lin(112.0, 108.0, 100.0)));
    alb *= 0.55 + 0.75 * big + 0.3 * (speck - 0.5);
    float moss = smoothstep(0.5, 0.95, n.y) * smoothstep(0.48, 0.66, fbm(q * 4.0 + 3.0));
    alb = mix(alb, lin(78.0, 92.0, 40.0) * (0.7 + 0.6 * speck), moss * (vMat == 14 ? 0.7 : 0.45));
    n = normalize(n + (vec3(vnoise(q * 26.0), vnoise(q * 26.0 + 4.0), vnoise(q * 26.0 + 8.0)) - 0.5) * 0.55);
    rough = 0.72;
    if (vMat == 14) ao = mix(0.45, 1.0, smoothstep(0.02, 0.16, p.y));
  } else if (vMat == 16) {
    alb = lin(84.0, 62.0, 48.0) * (0.6 + 0.8 * fbm(vec2(p.x * 30.0 + p.z * 30.0, p.y * 6.0)));
  } else if (vMat == 17) {     // maple leaves
    float h = hash21(floor(p.xz * 9.0) + floor(p.y * 9.0));
    alb = h < 0.45 ? lin(176.0, 42.0, 30.0) : (h < 0.8 ? lin(214.0, 88.0, 30.0) : lin(226.0, 148.0, 40.0));
    trans = 0.9; rough = 0.6;
  } else if (vMat == 18) {
    alb = lin(112.0, 148.0, 58.0) * (0.75 + 0.5 * vnoise(vec2(p.x * 40.0, p.y * 3.0))); trans = 0.5; rough = 0.45;
  } else if (vMat == 24) {     // still water with spreading ripples
    float d = distance(p.xz, uPool);
    vec3 wn = normalize(vec3(sin(d * 70.0 - uTime * 6.0) * 0.12, 1.0, sin(p.x * 34.0 + uTime * 2.1) * 0.06));
    vec3 v = normalize(uEye - p);
    float fres = 0.04 + 0.96 * pow(1.0 - max(dot(wn, v), 0.0), 4.0);
    emit = mix(vec3(0.015, 0.04, 0.035) * (1.0 - 0.8 * uNight), mix(uFog, uZenith, 0.4), fres + 0.08)
         + uSunCol * pow(max(dot(reflect(-v, wn), uSunDir), 0.0), 60.0) * 0.7;
  } else if (vMat == 26) {     // falling water
    float run = vnoise(vec2(p.y * 55.0 + uTime * 9.0, (p.x + p.z) * 90.0));
    emit = (vec3(0.34, 0.48, 0.58) + vec3(0.5) * smoothstep(0.55, 0.9, run)) * (uAmbSky * 1.6 + uSunCol * 0.16 + 0.05);
  } else if (vMat == 27 || vMat == 28) {   // tree leaves and needles
    float tree = vnoise(p.xz * 0.55);                     // each tree its own green
    float leafy = hash21(floor(p.xz * 17.0) + floor(p.y * 17.0));
    alb = vMat == 27 ? mix(lin(50.0, 90.0, 38.0), lin(124.0, 142.0, 48.0), smoothstep(0.25, 0.75, tree))
                     : mix(lin(30.0, 66.0, 48.0), lin(62.0, 98.0, 50.0), smoothstep(0.25, 0.75, tree));
    alb *= 0.7 + 0.65 * leafy;
    ao = mix(0.55, 1.0, smoothstep(0.6, 3.2, p.y));
    trans = vMat == 27 ? 0.55 : 0.2; rough = 0.62;
  } else if (vMat == 30) {     // the shaded heart of a crown
    alb = lin(40.0, 70.0, 34.0) * (0.75 + 0.5 * vnoise(p.xz * 17.0 + p.y * 13.0));
    ao = mix(0.55, 1.0, smoothstep(0.6, 3.2, p.y)); trans = 0.3;
  } else if (vMat == 29) {     // wooded ridges far off
    vec2 q = vec2(atan(p.z, p.x) * 40.0, p.y * 3.0);
    alb = mix(lin(34.0, 58.0, 44.0), lin(70.0, 92.0, 52.0), fbm(q)) * (0.75 + 0.5 * vnoise(q * 4.0));
  } else if (vMat == 25) {     // paper screens, warmly lit from within
    alb = lin(226.0, 214.0, 188.0) * (0.95 + 0.08 * vnoise(p.xy * 90.0));
    emit = mix(vec3(0.05, 0.036, 0.02), vec3(0.95, 0.52, 0.20), uNight);
  } else if (vMat == 21) {
    emit = vec3(1.0, 0.56, 0.2) * mix(0.55, 3.2 + 0.25 * sin(uTime * 2.3) * sin(uTime * 3.7), uNight);
  } else if (vMat == 23) {     // clipped shrubs
    vec3 q = p * 26.0;
    float leafy = vnoise(q.xz + q.y * 0.7);
    alb = mix(lin(36.0, 66.0, 34.0), lin(96.0, 126.0, 48.0), leafy) * (0.7 + 0.5 * fbm(p.xy * 4.0));
    n = normalize(n + (vec3(vnoise(q.xy), vnoise(q.yz), vnoise(q.zx)) - 0.5) * 1.3);
    ao = mix(0.4, 1.0, smoothstep(0.0, 0.45, p.y));
    trans = 0.25;
  }

  if (uScene == 0) {
    // soft occlusion where surfaces meet the floor and in the corners
    if (vMat <= 2 || vMat == 6) {
      vec2 d = uRoom - abs(p.xz);
      if (vMat == 0 || vMat == 2) ao *= mix(0.62, 1.0, smoothstep(0.0, 0.5, min(d.x, d.y)));
      if (vMat == 1) ao *= mix(0.62, 1.0, smoothstep(0.0, 0.5, p.y)) * mix(0.66, 1.0, smoothstep(0.0, 0.7, max(d.x, d.y)));
      if (vMat == 6) ao *= mix(0.45, 1.0, smoothstep(0.0, 0.35, min(uPit.x - abs(p.x), min(p.z - uPit.y, uPit.z - p.z))));
    }
    if (vMat == 3 || vMat == 9) ao *= mix(0.55, 1.0, smoothstep(0.0, 0.22, p.y));
  }

  vec3 col = emit;
  if (vMat == 25) col += shade(p, n, alb, rough, ao, trans);
  else if (vMat != 5 && vMat != 21 && vMat != 24 && vMat != 26) col = shade(p, n, alb, rough, ao, trans);
  if (vMat == 2) col += alb * 0.045;
  // far ridges fade into the colour of the air, cool and pale
  if (vMat == 29) col = mix(col, mix(uFog, uZenith, 0.6) * 0.75, clamp(length(p.xz) / 55.0, 0.0, 0.6));
  o = vec4(col, 1.0);
}`;

// ---- garden sky ----------------------------------------------------------
export const FS_SKY = HEAD + `
in vec2 vUv;
out vec4 o;
uniform vec3 uF, uR, uU, uZenith, uFog, uGlow, uDisc, uDiscDir;
uniform float uNight, uTime;
float h21(vec2 p){ p = fract(p * vec2(123.34, 456.21)); p += dot(p, p + 45.32); return fract(p.x * p.y); }
float vn(vec2 p){
  vec2 i = floor(p), f = fract(p); f = f * f * (3.0 - 2.0 * f);
  return mix(mix(h21(i), h21(i + vec2(1, 0)), f.x), mix(h21(i + vec2(0, 1)), h21(i + vec2(1, 1)), f.x), f.y);
}
float h31(vec3 p){ p = fract(p * 0.1031); p += dot(p, p.zyx + 31.32); return fract((p.x + p.y) * p.z); }
void main(){
  vec3 d = normalize(uF + uR * (vUv.x * 2.0 - 1.0) + uU * (vUv.y * 2.0 - 1.0));
  float up = max(d.y, 0.0);
  vec3 c = mix(uFog, uZenith, smoothstep(0.0, 0.55, up));
  float s = max(dot(d, uDiscDir), 0.0);
  c += uGlow * (pow(s, 5.0) * 0.22 + pow(s, 48.0) * 0.35) * (1.0 - 0.5 * smoothstep(0.0, 0.5, up));
  // soft banks of cloud, their edges catching the colour of the low sun
  vec2 q = d.xz / (up + 0.16) * vec2(1.1, 1.9) + vec2(uTime * 0.006, 0.0);
  float n = vn(q) * 0.52 + vn(q * 2.3 + 7.0) * 0.27 + vn(q * 5.1) * 0.14 + vn(q * 11.0) * 0.07;
  float mask = smoothstep(0.015, 0.09, up) * smoothstep(0.85, 0.3, up);
  float body = smoothstep(0.52, 0.74, n) * mask;
  float rim = (smoothstep(0.47, 0.56, n) - smoothstep(0.58, 0.74, n)) * mask;
  c = mix(c, mix(uZenith, uFog, 0.55) * 0.85 + uGlow * 0.10, body * 0.8 * (1.0 - 0.6 * uNight));
  c += uGlow * rim * (0.18 + 0.55 * pow(s, 3.0)) * (1.0 - 0.7 * uNight);
  // sun or moon; the moon gets its seas
  float face = 1.0 - uNight * (0.45 * smoothstep(0.45, 0.75, vn(d.xy * 190.0)) + 0.2 * vn(d.xy * 520.0));
  c = mix(c, uDisc * face, smoothstep(0.99945, 0.99964, s) * step(0.001, uDisc.b) * (1.0 - 0.8 * body));
  // stars
  vec3 cell = floor(d * 260.0);
  float star = step(0.9972, h31(cell)) * smoothstep(0.35, 0.0, length(fract(d * 260.0) - 0.5) - 0.12);
  c += vec3(0.8, 0.85, 1.0) * star * smoothstep(0.75, 1.0, uNight) * smoothstep(0.03, 0.2, up) * (0.6 + 0.4 * sin(uTime * 1.7 + h31(cell + 3.0) * 40.0));
  o = vec4(c, 1.0);
}`;

// ---- fireflies ------------------------------------------------------------
export const VS_FLY = HEAD + `
layout(location=0) in vec2 aQuad;
layout(location=1) in vec4 aSeed;
uniform mat4 uViewProj;
uniform float uTime, uAspect;
out vec2 vQ;
out float vGlow;
void main(){
  float t = uTime * (0.10 + aSeed.w * 0.08);
  vec3 c = vec3((aSeed.x - 0.5) * 9.0 + sin(t * 2.1 + aSeed.y * 6.3) * 0.7,
                0.25 + aSeed.y * 0.9 + sin(t * 3.3 + aSeed.z * 6.3) * 0.2,
                -2.9 + aSeed.z * 5.0 + cos(t * 1.7 + aSeed.x * 6.3) * 0.7);
  vGlow = smoothstep(0.1, 0.9, sin(uTime * (0.7 + aSeed.z) + aSeed.x * 40.0));
  vQ = aQuad;
  gl_Position = uViewProj * vec4(c, 1.0);
  gl_Position.xy += aQuad * vec2(1.0 / uAspect, 1.0) * 0.045;
}`;
export const FS_FLY = HEAD + `
in vec2 vQ;
in float vGlow;
out vec4 o;
uniform float uNight;
void main(){
  float r = length(vQ);
  float a = (smoothstep(0.35, 0.0, r) * 4.0 + smoothstep(1.0, 0.0, r) * 0.35) * vGlow * smoothstep(0.7, 1.0, uNight);
  o = vec4(vec3(0.75, 1.0, 0.25) * a, 0.0);
}`;

// ---- balls ------------------------------------------------------------------
export const VS_BALL = HEAD + `
layout(location=0) in vec3 aPos;
layout(location=1) in vec4 aPosR;
layout(location=2) in vec4 aInfo;    // colour index, ao, seed, state
uniform mat4 uViewProj;
out vec3 vP, vN;
flat out vec4 vInfo;
void main(){
  vec3 wp = aPosR.xyz + aPos * aPosR.w;
  vP = wp; vN = aPos; vInfo = aInfo;
  gl_Position = uViewProj * vec4(wp, 1.0);
}`;

export const FS_BALL = HEAD + LIGHT + `
in vec3 vP, vN;
flat in vec4 vInfo;
out vec4 o;
void main(){
  const vec3 pal[5] = vec3[5](vec3(0.52, 0.022, 0.022), vec3(0.80, 0.17, 0.008), vec3(0.83, 0.50, 0.012),
                              vec3(0.022, 0.30, 0.055), vec3(0.012, 0.11, 0.48));
  vec3 n = normalize(vN);
  vec3 alb = pal[int(vInfo.x + 0.5)] * (0.9 + 0.2 * vInfo.z);
  float ao = vInfo.w > 0.5 ? 1.0 : vInfo.y * mix(0.55, 1.0, smoothstep(-0.9, 0.6, n.y));
  vec3 col = shade(vP, n, alb, 0.24 + 0.2 * vInfo.z, ao, 0.0);
  // thin plastic: faint inner glow and a soft rim from the room
  vec3 v = normalize(uEye - vP);
  col += alb * 0.05 * ao;
  col += vec3(0.16, 0.14, 0.12) * pow(1.0 - max(dot(n, v), 0.0), 4.0) * ao;
  o = vec4(col, 1.0);
}`;

// ---- sand -------------------------------------------------------------------
export const VS_SAND = HEAD + `
layout(location=0) in vec2 aUv;
uniform mat4 uViewProj;
uniform highp sampler2D uHeight;
uniform vec2 uBed;
out vec3 vP;
out vec2 vUv;
void main(){
  float h = textureLod(uHeight, aUv, 0.0).r;
  vec3 wp = vec3((aUv.x - 0.5) * 2.0 * uBed.x, h, (aUv.y - 0.5) * 2.0 * uBed.y);
  vP = wp; vUv = aUv;
  gl_Position = uViewProj * vec4(wp, 1.0);
}`;

export const FS_SAND = HEAD + LIGHT + `
in vec3 vP;
in vec2 vUv;
uniform highp sampler2D uHeight;
uniform vec4 uStones[5];
out vec4 o;
void main(){
  vec2 t = 1.0 / vec2(textureSize(uHeight, 0));
  float h = texture(uHeight, vUv).r;
  float hl = texture(uHeight, vUv - vec2(t.x, 0.0)).r, hr = texture(uHeight, vUv + vec2(t.x, 0.0)).r;
  float hu = texture(uHeight, vUv - vec2(0.0, t.y)).r, hd = texture(uHeight, vUv + vec2(0.0, t.y)).r;
  vec3 n = normalize(vec3(-(hr - hl) / 0.015, 1.0, -(hd - hu) / 0.015));
  // grit
  vec2 gp = vP.xz * 150.0;
  vec3 grit = vec3(vnoise(gp) - 0.5, 0.0, vnoise(gp + 17.0) - 0.5);
  n = normalize(n + grit * 0.55);
  float g = hash21(floor(vP.xz * 230.0));
  vec3 alb = vec3(0.60, 0.52, 0.39) * (0.78 + 0.36 * g) * (0.95 + 0.1 * fbm(vP.xz * 2.5));
  if (g > 0.965) alb *= 0.55;
  float ao = clamp(1.0 + (h - uSandY - 0.003) * 34.0, 0.52, 1.08);
  for (int i = 0; i < 5; i++) {
    float d = distance(vP.xz, uStones[i].xy) - uStones[i].z;
    ao *= mix(0.45, 1.0, smoothstep(-0.02, 0.17, d));
  }
  vec2 edge = uBed - abs(vP.xz);
  ao *= mix(0.65, 1.0, smoothstep(0.0, 0.09, min(edge.x, edge.y)));
  vec3 col = shade(vP, n, alb, 0.8, ao, 0.0);
  // mica glints
  if (hash21(floor(vP.xz * 190.0) + 3.0) > 0.996) col *= 1.0 + 0.8 * max(sin(uTime * 0.8 + g * 40.0), 0.0);
  o = vec4(col, 1.0);
}`;

export const FS_DEPTH = HEAD + `
out vec4 o;
void main(){ o = vec4(1.0); }`;

// ---- drifting maple leaves ------------------------------------------------------
export const VS_DRIFT = HEAD + `
layout(location=0) in vec2 aQuad;
layout(location=1) in vec4 aSeed;
uniform mat4 uViewProj;
uniform float uTime;
out vec2 vQ;
out vec3 vP, vN;
flat out float vSeed;
void main(){
  float life = fract(uTime * (0.028 + aSeed.w * 0.018) + aSeed.x);
  vec3 c = vec3(-2.6 + aSeed.y * 6.4 - life * 1.6 + sin(life * 11.0 + aSeed.x * 6.0) * 0.28,
                2.9 * (1.0 - life) + 0.06,
                -2.6 + aSeed.z * 3.9 + life * 0.7 + cos(life * 9.0 + aSeed.y * 6.0) * 0.2);
  float a = life * 17.0 + aSeed.x * 6.28, b = sin(life * 23.0 + aSeed.z * 6.28) * 1.1;
  vec3 u = vec3(cos(a), sin(b) * 0.6, sin(a));
  vec3 w = normalize(cross(u, vec3(0.0, 1.0, 0.25)));
  float fade = smoothstep(0.0, 0.06, life) * smoothstep(1.0, 0.93, life);
  vec3 wp = c + (u * aQuad.x * 0.062 + w * aQuad.y * 0.045) * fade;
  vP = wp; vN = normalize(cross(w, u)); vQ = aQuad; vSeed = aSeed.w;
  gl_Position = uViewProj * vec4(wp, 1.0);
}`;
export const FS_DRIFT = HEAD + LIGHT + `
in vec2 vQ;
in vec3 vP, vN;
flat in float vSeed;
out vec4 o;
void main(){
  float a = atan(vQ.y, vQ.x);
  if (length(vQ) > 0.55 + 0.45 * pow(abs(cos(a * 2.5)), 0.6)) discard;
  vec3 n = faceforward(vN, -normalize(uEye - vP), vN);
  vec3 alb = vSeed < 0.5 ? vec3(0.5, 0.035, 0.012) : vec3(0.75, 0.2, 0.012);
  o = vec4(shade(vP, n, alb, 0.6, 1.0, 0.8), 1.0);
}`;

// ---- post ---------------------------------------------------------------------
export const VS_FULL = HEAD + `
out vec2 vUv;
void main(){
  vec2 p = vec2((gl_VertexID << 1) & 2, gl_VertexID & 2);
  vUv = p;
  gl_Position = vec4(p * 2.0 - 1.0, 0.0, 1.0);
}`;
export const FS_DOWN = HEAD + `
in vec2 vUv; out vec4 o;
uniform sampler2D uTex; uniform vec2 uTexel; uniform float uThreshold;
void main(){
  vec3 c = (texture(uTex, vUv + uTexel * vec2(-1, -1)).rgb + texture(uTex, vUv + uTexel * vec2(1, -1)).rgb
          + texture(uTex, vUv + uTexel * vec2(-1, 1)).rgb + texture(uTex, vUv + uTexel * vec2(1, 1)).rgb) * 0.25;
  float l = max(c.r, max(c.g, c.b));
  c *= max(l - uThreshold, 0.0) / max(l, 1e-4);
  o = vec4(min(c, vec3(8.0)), 1.0);
}`;
export const FS_BLUR = HEAD + `
in vec2 vUv; out vec4 o;
uniform sampler2D uTex; uniform vec2 uDir;
void main(){
  vec3 c = texture(uTex, vUv).rgb * 0.227;
  c += (texture(uTex, vUv + uDir * 1.385).rgb + texture(uTex, vUv - uDir * 1.385).rgb) * 0.316;
  c += (texture(uTex, vUv + uDir * 3.231).rgb + texture(uTex, vUv - uDir * 3.231).rgb) * 0.070;
  o = vec4(c, 1.0);
}`;
export const FS_POST = HEAD + `
in vec2 vUv; out vec4 o;
uniform sampler2D uScene, uBloom0, uBloom1;
uniform float uBloom, uGrain, uTime, uExposure, uMoonlit;
vec3 aces(vec3 x){ return clamp((x * (2.51 * x + 0.03)) / (x * (2.43 * x + 0.59) + 0.14), 0.0, 1.0); }
void main(){
  vec3 c = texture(uScene, vUv).rgb;
  c += (texture(uBloom0, vUv).rgb * 0.55 + texture(uBloom1, vUv).rgb * 0.75) * uBloom;
  c = aces(c * uExposure);
  c = pow(c, vec3(1.0 / 2.2));
  // by moonlight colour drains towards blue, except where a lamp is shining
  float lum = dot(c, vec3(0.299, 0.587, 0.114));
  float warm = smoothstep(0.02, 0.22, c.r - c.b);
  c = mix(c, lum * vec3(0.82, 0.95, 1.22), uMoonlit * 0.5 * (1.0 - warm));
  vec2 q = vUv - 0.5;
  c *= 1.0 - dot(q, q) * 0.55;
  float g = fract(sin(dot(gl_FragCoord.xy + fract(uTime) * 91.7, vec2(12.9898, 78.233))) * 43758.5453);
  c += (g - 0.5) * (uGrain * 0.028 + 1.0 / 255.0);
  o = vec4(c, 1.0);
}`;
