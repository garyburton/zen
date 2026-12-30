// The garden's day: a ten minute cycle that lingers over sunset and sunrise.
// Pure data and interpolation; the shaders do the rest. Colours are linear light.

export const DAY_SECONDS = 600;

// [seconds into the cycle, hour of day]. Entering the garden starts at 4pm, so sunset comes first.
const CLOCK = [[0, 16], [50, 17.8], [110, 18.8], [160, 19.7], [200, 21], [310, 28.6], [350, 29.4], [410, 30.3], [470, 31.5], [530, 36], [600, 40]];

export function hourAt(seconds) {
  const s = ((seconds % DAY_SECONDS) + DAY_SECONDS) % DAY_SECONDS;
  let i = 1;
  while (CLOCK[i][0] < s) i++;
  const [a, ha] = CLOCK[i - 1], [b, hb] = CLOCK[i];
  return (ha + (hb - ha) * ((s - a) / (b - a))) % 24;
}

// light: colour of the key light; disc: what you see in the sky
const NIGHT = { sun: [0.17, 0.27, 0.55], ambSky: [0.034, 0.058, 0.135], ambGround: [0.020, 0.024, 0.042], zenith: [0.003, 0.007, 0.024], horizon: [0.018, 0.033, 0.072], glow: [0.05, 0.08, 0.14], disc: [1.5, 1.65, 1.9], exposure: 1.15, night: 1 };
const KEYS = [
  [0, NIGHT],
  [4.6, NIGHT],
  [5.4, { sun: [0, 0, 0], ambSky: [0.11, 0.12, 0.24], ambGround: [0.055, 0.045, 0.060], zenith: [0.018, 0.038, 0.12], horizon: [0.24, 0.13, 0.18], glow: [0.55, 0.22, 0.18], disc: [0, 0, 0], exposure: 1.15, night: 0.85 }],
  [6.3, { sun: [2.9, 1.65, 1.05], ambSky: [0.40, 0.38, 0.55], ambGround: [0.19, 0.14, 0.125], zenith: [0.11, 0.19, 0.45], horizon: [0.95, 0.48, 0.40], glow: [1.7, 0.70, 0.36], disc: [9, 4.2, 2.0], exposure: 0.98, night: 0.3 }],
  [7.6, { sun: [3.1, 2.05, 1.30], ambSky: [0.33, 0.39, 0.57], ambGround: [0.18, 0.14, 0.11], zenith: [0.17, 0.32, 0.65], horizon: [0.74, 0.66, 0.60], glow: [0.9, 0.65, 0.40], disc: [9, 7, 4.5], exposure: 0.84, night: 0 }],
  [12, { sun: [2.3, 2.12, 1.82], ambSky: [0.30, 0.40, 0.64], ambGround: [0.17, 0.14, 0.10], zenith: [0.12, 0.29, 0.70], horizon: [0.54, 0.65, 0.80], glow: [0.4, 0.38, 0.32], disc: [9, 8.5, 7.5], exposure: 0.64, night: 0 }],
  [16, { sun: [3.2, 2.35, 1.45], ambSky: [0.34, 0.45, 0.66], ambGround: [0.20, 0.16, 0.11], zenith: [0.20, 0.33, 0.60], horizon: [0.62, 0.60, 0.55], glow: [0.80, 0.56, 0.32], disc: [9, 7, 4], exposure: 0.82, night: 0 }],
  [17.8, { sun: [3.9, 1.90, 0.68], ambSky: [0.30, 0.28, 0.48], ambGround: [0.18, 0.11, 0.075], zenith: [0.13, 0.19, 0.46], horizon: [1.00, 0.50, 0.20], glow: [2.1, 0.82, 0.24], disc: [11, 4.8, 1.2], exposure: 0.86, night: 0.08 }],
  [18.8, { sun: [4.6, 1.55, 0.50], ambSky: [0.26, 0.24, 0.44], ambGround: [0.16, 0.10, 0.085], zenith: [0.062, 0.078, 0.27], horizon: [0.92, 0.22, 0.14], glow: [2.4, 0.56, 0.18], disc: [10, 2.2, 0.6], exposure: 1.02, night: 0.35 }],
  [19.7, { sun: [0, 0, 0], ambSky: [0.13, 0.115, 0.28], ambGround: [0.065, 0.045, 0.070], zenith: [0.018, 0.028, 0.12], horizon: [0.28, 0.095, 0.17], glow: [0.55, 0.14, 0.15], disc: [0, 0, 0], exposure: 1.15, night: 0.8 }],
  [21, NIGHT],
  [24, NIGHT],
];

// direction of the key light (kept high enough that the walls never swallow the garden) and of the visible disc
const MOON = [0.36, 0.66, 0.52], MOON_DISC = [-0.30, 0.34, -0.89];
const PATH = [
  // hour, light, disc
  [5.4, [0.68, 0.42, -0.60], [0.60, -0.04, -0.80]],
  [6.3, [0.70, 0.42, -0.58], [0.58, 0.09, -0.81]],
  [9, [0.40, 0.66, 0.20], [0.62, 0.58, -0.52]],
  [12, [-0.42, 0.68, 0.60], [-0.10, 0.90, -0.42]],
  [16, [-0.68, 0.50, 0.40], [-0.66, 0.46, -0.59]],
  [17.8, [-0.78, 0.36, -0.20], [-0.60, 0.19, -0.78]],
  [18.8, [-0.74, 0.40, -0.54], [-0.55, 0.07, -0.83]],
  [19.7, [-0.74, 0.40, -0.54], [-0.52, -0.04, -0.85]],
];

const norm = (v) => { const l = Math.hypot(...v) || 1; return v.map((x) => x / l); };
const mix = (a, b, t) => (Array.isArray(a) ? a.map((x, i) => x + (b[i] - x) * t) : a + (b - a) * t);
function span(list, hour) {
  let i = 1;
  while (i < list.length - 1 && list[i][0] < hour) i++;
  const a = list[i - 1], b = list[i];
  return [a, b, Math.min(1, Math.max(0, (hour - a[0]) / (b[0] - a[0])))];
}

// how busy the birds are (0..1): the dawn chorus, and a gentler one around sundown
export function birdsong(hour) {
  const bell = (from, full, until, gone) => Math.max(0, Math.min(1, (hour - from) / (full - from), (gone - hour) / (gone - until)));
  return Math.max(bell(5.0, 5.9, 7.6, 9.2), 0.7 * bell(16.2, 17.2, 18.8, 19.9));
}

export function daylight(hour) {
  const h = ((hour % 24) + 24) % 24;
  const [a, b, t] = span(KEYS, h);
  const out = { hour: h };
  for (const k of Object.keys(NIGHT)) out[k] = mix(a[1][k], b[1][k], t);
  // sun and moon swap while the key light is dark (5.4 and 19.7)
  if (h > 5.4 && h < 19.7) {
    const [p, q, u] = span(PATH, h);
    out.light = norm(mix(p[1], q[1], u));
    out.discDir = norm(mix(p[2], q[2], u));
  } else {
    out.light = norm(MOON);
    out.discDir = norm(MOON_DISC);
    // no moon in the twilight either side of the swap
    const fade = h > 12 ? Math.min(1, Math.max(0, (h - 19.7) / 1.3)) : Math.min(1, Math.max(0, (5.4 - h) / 0.8));
    out.sun = NIGHT.sun.map((v) => v * fade);
    out.disc = NIGHT.disc.map((v) => v * fade);
  }
  return out;
}
