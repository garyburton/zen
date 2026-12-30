import { createZen } from './wasm.js';
import { Renderer, BED } from './renderer.js';
import { ROOM, STONES, HANDLE } from './geometry.js';
import { ZenAudio } from './audio.js';
import { add, norm, cameraRay, mul } from './math.js';

const $ = (s) => document.querySelector(s);
const canvas = $('#gl');
const params = new URLSearchParams(location.search);
const PROBE = params.has('probe');
const NOLOCK = params.has('nolock');
const TOUCH = matchMedia('(pointer: coarse)').matches;
const audio = new ZenAudio();
let renderer, zen;

// ---- settings --------------------------------------------------------------
const KEY = 'zen.settings.v2';
const settings = { volume: 0.8, quality: TOUCH ? 0 : 2, auto: true, bloom: true, reduceMotion: false, grain: true };
try { Object.assign(settings, JSON.parse(localStorage.getItem(KEY) || '{}')); } catch {}
const save = () => { try { localStorage.setItem(KEY, JSON.stringify(settings)); } catch {} };

document.body.classList.toggle('touch', TOUCH);

// ---- state -----------------------------------------------------------------
let mode = 0;                 // 0 ball pit, 1 garden
let onTitle = true;
let paused = false;
let restShown = false;
let lastT = 0, clock = 0;

const player = { x: 0, z: 2.4, yaw: 0, pitch: -0.34, moving: false };
const keys = new Set();
const stick = { x: 0, y: 0 };
let gathering = false;

const rake = { x: 0, z: 0.5, dx: 0, dz: 1, angle: 0, lift: 0.16, pen: 0, pitch: 0 };
let stroke = [];

const locked = () => document.pointerLockElement === canvas;
const modal = () => ['#settings', '#pause', '#rest'].some((s) => !$(s).classList.contains('hidden'));

// ---- cameras ---------------------------------------------------------------
function roomCamera() {
  const eye = [player.x, 1.55, player.z];
  const cp = Math.cos(player.pitch);
  const f = [-Math.sin(player.yaw) * cp, Math.sin(player.pitch), -Math.cos(player.yaw) * cp];
  const aspect = canvas.clientWidth / Math.max(1, canvas.clientHeight);
  return { eye, target: add(eye, f), forward: f, aspect, fov: aspect < 1 ? 1.35 : 1.12 };
}

function gardenCamera() {
  const aspect = canvas.clientWidth / Math.max(1, canvas.clientHeight);
  // back away on narrow screens so the whole bed stays in frame
  const k = Math.max(1, 1.45 / aspect);
  const target = [0, 0.05, -0.2];
  const drift = settings.reduceMotion ? 0 : Math.sin(clock * 0.07) * 0.06;
  // tall screens look down more steeply so the bed fills more of the height
  const tall = Math.min(1, Math.max(0, 1.2 - aspect));
  return { eye: [drift, (3.55 + 1.5 * tall) * k, target[2] + (4.15 - 1.3 * tall) * k], target, aspect, fov: 0.72 };
}

function titleCamera() {
  const sway = settings.reduceMotion ? 0 : Math.sin(clock * 0.11);
  const eye = [sway * 1.4, 1.55, 2.9];
  const aspect = canvas.clientWidth / Math.max(1, canvas.clientHeight);
  return { eye, target: [sway * 0.3, 0.35, -2.5], aspect, fov: aspect < 1 ? 1.3 : 1.05 };
}

// where the centre of view meets the floor, limited to arm's-reach distance
function aimPoint(cam, height, reach) {
  const f = cam.forward;
  let t = f[1] < -0.02 ? (height - cam.eye[1]) / f[1] : 1e3;
  const flat = Math.hypot(f[0], f[2]) || 1e-3;
  t = Math.min(t, reach / flat);
  return [
    Math.max(-ROOM.x + 0.1, Math.min(ROOM.x - 0.1, cam.eye[0] + f[0] * t)),
    height,
    Math.max(-ROOM.z + 0.1, Math.min(ROOM.z - 0.1, cam.eye[2] + f[2] * t)),
  ];
}

function holdPoint(cam) {
  const f = norm([cam.forward[0], 0, cam.forward[2]]);
  const y = 1.55 - 0.62 + Math.sin(cam.forward[1]) * 0.55;
  return [player.x + f[0] * 0.95, Math.max(0.72, y), player.z + f[2] * 0.95];
}

// ---- player movement ------------------------------------------------------------
function movePlayer(dt) {
  let fwd = (keys.has('w') || keys.has('arrowup') ? 1 : 0) - (keys.has('s') || keys.has('arrowdown') ? 1 : 0) - stick.y;
  let side = (keys.has('d') || keys.has('arrowright') ? 1 : 0) - (keys.has('a') || keys.has('arrowleft') ? 1 : 0) + stick.x;
  const len = Math.hypot(fwd, side);
  player.moving = len > 0.05;
  if (!player.moving) return;
  if (len > 1) { fwd /= len; side /= len; }
  const sp = 1.7 * dt;
  const s = Math.sin(player.yaw), c = Math.cos(player.yaw);
  let x = player.x + (-s * fwd + c * side) * sp;
  let z = player.z + (-c * fwd - s * side) * sp;
  x = Math.max(-ROOM.x + 0.35, Math.min(ROOM.x - 0.35, x));
  z = Math.max(-ROOM.z + 0.35, Math.min(ROOM.z - 0.35, z));
  // slide around the outside of the pit
  const bx = ROOM.pitX + ROOM.wall + 0.3, bz = ROOM.pitZ1 + ROOM.wall + 0.3;
  if (Math.abs(x) < bx && z < bz) {
    if (player.z >= bz - 0.001) z = bz;
    else x = x < 0 ? -bx : bx;
  }
  player.x = x; player.z = z;
}

function pour() {
  if (onTitle || paused || mode !== 0) return;
  const cam = roomCamera();
  const t = aimPoint(cam, 0.3, 5);
  zen.pour(t[0], t[1], t[2]);
}

// ---- garden pointer ----------------------------------------------------------
function sandPoint(e) {
  const r = canvas.getBoundingClientRect();
  const cam = gardenCamera();
  const d = cameraRay(cam, ((e.clientX - r.left) / r.width) * 2 - 1, 1 - ((e.clientY - r.top) / r.height) * 2);
  if (d[1] > -0.02) return null;
  const t = (BED.y - cam.eye[1]) / d[1];
  return [cam.eye[0] + d[0] * t, cam.eye[2] + d[2] * t];
}

function moveRake(x, z) {
  x = Math.max(-BED.x + 0.02, Math.min(BED.x - 0.02, x));
  z = Math.max(-BED.z + 0.02, Math.min(BED.z - 0.02, z));
  // the head cannot pass through a stone
  for (const [sx, sz, r] of STONES) {
    const d = Math.hypot(x - sx, z - sz), min = r + 0.09;
    if (d < min) { x = sx + ((x - sx) / (d || 1)) * min; z = sz + ((z - sz) / (d || 1)) * min; }
  }
  rake.x = x; rake.z = z;
}

// extra handle elevation needed to clear any stone lying under it
function handlePitch() {
  let need = 0;
  const y = BED.y + rake.lift + HANDLE.y;
  const hx = Math.sin(rake.angle), hz = Math.cos(rake.angle);
  for (let d = 0.1; d < 1.1; d += 0.05) {
    const x = rake.x + hx * d, z = rake.z + hz * d;
    for (const [sx, sz, r, h] of STONES) {
      if (Math.hypot(x - sx, z - sz) < r + 0.04) need = Math.max(need, Math.atan2(BED.y + h * 1.35 + 0.05 - y, d));
    }
  }
  return Math.min(1.35, Math.max(0, need - HANDLE.pitch));
}

// the rake head only turns once it has travelled a little, like a real one dragged on its handle
let anchor = null;
function dragRake(x, z) {
  moveRake(x, z);
  if (!rake.pen) { anchor = [rake.x, rake.z]; return; }
  const dx = rake.x - anchor[0], dz = rake.z - anchor[1];
  const d = Math.hypot(dx, dz);
  if (d < 0.025) return;
  const ux = dx / d, uz = dz / d;
  // keep turning smoothly, but never let the handle point away from the gardener
  let sign = uz * rake.dz + ux * rake.dx >= 0 ? 1 : -1;
  if (uz * sign < -0.3) sign = -sign;
  const hx = ux * sign, hz = uz * sign;
  const nx = rake.dx + (hx - rake.dx) * 0.55, nz = rake.dz + (hz - rake.dz) * 0.55;
  const l = Math.hypot(nx, nz) || 1;
  rake.dx = nx / l; rake.dz = nz / l;
  if (stroke.length < 6) stroke = [anchor[0], anchor[1], rake.pen];
  if (stroke.length >= 192) stroke = stroke.slice(-189);
  stroke.push(rake.x, rake.z, rake.pen);
  anchor = [rake.x, rake.z];
}

function rakeMatrices() {
  const y = BED.y - 0.012 + rake.lift;
  const s = Math.sin(rake.angle), c = Math.cos(rake.angle);
  const head = new Float32Array([c, 0, -s, 0, 0, 1, 0, 0, s, 0, c, 0, rake.x, y, rake.z, 1]);
  // tilt about the head's x axis, at the height of the socket
  const cp = Math.cos(rake.pitch), sp = Math.sin(rake.pitch), h = HANDLE.y;
  const tilt = new Float32Array([1, 0, 0, 0, 0, cp, -sp, 0, 0, sp, cp, 0, 0, h - h * cp, h * sp, 1]);
  return { head, handle: mul(head, tilt) };
}

// ---- mode switching ---------------------------------------------------------
function enter(m) {
  mode = m;
  onTitle = false; paused = false; restShown = false; gathering = false;
  stroke = []; rake.pen = 0; milestone = 0;
  for (const s of ['#title', '#pause', '#settings', '#rest']) $(s).classList.add('hidden');
  $('#hud').classList.remove('hidden');
  $('#hud-mode').textContent = m === 0 ? 'Ball pit' : 'Sand garden';
  $('#progress').classList.toggle('hidden', m !== 0);
  $('#reticle').classList.toggle('hidden', m !== 0);
  $('#smooth').classList.toggle('hidden', m !== 1);
  $('#touch').classList.toggle('hidden', !(m === 0 && TOUCH));
  $('#legend').textContent = m === 1 ? (TOUCH ? 'Drag to rake' : 'Drag to rake · Right-drag to smooth')
    : TOUCH ? 'Drag to look · Hold to gather · Pour into the pit'
      : 'Click to look around · WASD walk · Hold to gather · Right-click or Space to pour';
  showLegend();
  Object.assign(player, { x: 0, z: 2.4, yaw: 0, pitch: -0.34, moving: false });
  Object.assign(rake, { x: 0.1, z: 0.75, dx: 0, dz: 1, angle: 0, lift: 0.16 });
  zenCount = zen.init(settings.quality, m, (Math.random() * 0xffffffff) >>> 0);
  shownPct = -1; shownCarry = -1;
  audio.setMode(m);
  audio.setPaused(false);
}

let legendTimer = 0;
function showLegend() {
  $('#legend').classList.remove('hidden');
  clearTimeout(legendTimer);
  legendTimer = setTimeout(() => $('#legend').classList.add('hidden'), 9000);
}

function toTitle() {
  onTitle = true; paused = false; mode = 0; gathering = false;
  if (locked()) document.exitPointerLock();
  for (const s of ['#hud', '#pause', '#settings', '#rest', '#legend', '#progress', '#reticle', '#smooth', '#touch']) $(s).classList.add('hidden');
  $('#title').classList.remove('hidden');
  zen.init(settings.quality, 0, 1234);
}

function setPause(p) {
  paused = p;
  gathering = false;
  $('#pause').classList.toggle('hidden', !p);
  audio.setPaused(p);
  if (p && locked()) document.exitPointerLock();
}

// ---- frame loop ------------------------------------------------------------------
let fpsT = 0, fpsN = 0;
// if the machine cannot keep up, lighten the picture (never the ball count mid-game)
let slowT = 0, slowN = 0;
function autoQuality(raw) {
  if (!settings.auto || PROBE || onTitle || paused || document.hidden || raw > 1) return;
  slowT += raw; slowN++;
  if (slowT < 4) return;
  if (slowT / slowN > 1 / 42 && renderer.quality > 0) renderer.setQuality(renderer.quality - 1);
  slowT = 0; slowN = 0;
}
function frame(now) {
  requestAnimationFrame(frame);
  const t = now / 1000;
  const raw = Math.max(0, t - lastT);
  const dt = Math.min(0.05, raw);
  autoQuality(raw);
  lastT = t;
  if (!paused) clock += dt;
  renderer.resize();

  let cam, matrix = null;
  if (onTitle || mode === 0) {
    cam = onTitle ? titleCamera() : roomCamera();
    if (!paused) {
      if (!onTitle) {
        if (!modal()) movePlayer(dt);
        cam = roomCamera();
        const aim = aimPoint(cam, 0.1, 3.4), hold = holdPoint(cam);
        zen.input([player.x, player.z, player.moving ? 1 : 0, aim[0], aim[1], aim[2], hold[0], hold[1], hold[2], gathering || keys.has('e') ? 1 : 0]);
      }
      zen.step(dt);
    }
    const b = zen.balls();
    renderer.uploadBalls(b.view, b.count, cam);
  } else {
    cam = gardenCamera();
    if (!paused) {
      if (stroke.length >= 6) { zen.stroke(stroke); stroke = stroke.slice(-3); }
      zen.step(dt);
      const s = zen.sand();
      if (s) renderer.uploadSandRows(s.y0, s.y1, s.view);
      const lift = rake.pen === 1 ? 0 : rake.pen === 2 ? 0.01 : 0.15;
      rake.lift += (lift - rake.lift) * Math.min(1, dt * 12);
      // swing the handle round rather than snapping it
      let turn = Math.atan2(rake.dx, rake.dz) - rake.angle;
      turn = Math.atan2(Math.sin(turn), Math.cos(turn));
      rake.angle += turn * Math.min(1, dt * 9);
      rake.pitch += (handlePitch() - rake.pitch) * Math.min(1, dt * 8);
    }
    matrix = rakeMatrices();
  }

  renderer.render({
    scene: onTitle ? 0 : mode, cam, rake: matrix, time: settings.reduceMotion ? 0 : clock,
    bloom: settings.bloom ? 0.34 : 0, grain: settings.grain && !settings.reduceMotion ? 1 : 0,
  });

  if (!onTitle && !paused) {
    audio.update(zen.audio(), dt);
    if (mode === 0) updateHud();
  }
  if (PROBE) {
    fpsT += raw; fpsN++;
    if (fpsT > 0.5) { const el = $('#fps'); el.classList.remove('hidden'); el.textContent = Math.round(fpsN / fpsT) + ' fps'; fpsT = 0; fpsN = 0; }
  }
}

let milestone = 0, shownPct = -1, shownCarry = -1, zenCount = 0;
function updateHud() {
  const f = zen.progress(), pct = Math.round(f * 10000), carry = zen.carry();
  if (pct !== shownPct) {
    shownPct = pct;
    $('#prog-ring').style.strokeDashoffset = String(113.1 * (1 - f));
    $('#progress-label').textContent = `${Math.round(f * zenCount)} of ${zenCount} in the pit`;
  }
  if (carry !== shownCarry) {
    shownCarry = carry;
    $('#hands').textContent = carry ? `${carry} in your arms` : '';
    $('#pour').classList.toggle('ready', carry > 0);
  }
  while (milestone < 4 && f >= (milestone + 1) * 0.24) { milestone++; audio.chime(); }
  if (f >= 0.95 && !restShown) {
    restShown = true;
    if (locked()) document.exitPointerLock();
    $('#rest').classList.remove('hidden');
  }
}

// ---- input ----------------------------------------------------------------------
const pointers = new Map();
function look(dx, dy, k) {
  player.yaw -= dx * k;
  player.pitch = Math.max(-1.25, Math.min(0.6, player.pitch - dy * k));
}

canvas.addEventListener('contextmenu', (e) => e.preventDefault());
canvas.addEventListener('pointerdown', (e) => {
  audio.start();
  if (onTitle || paused || modal()) return;
  try { canvas.setPointerCapture(e.pointerId); } catch {}
  if (mode === 1) {
    const p = sandPoint(e);
    if (!p) return;
    rake.pen = 0;
    dragRake(p[0], p[1]);
    rake.pen = e.button === 2 ? 2 : 1;
    pointers.set(e.pointerId, { x: e.clientX, y: e.clientY });
    return;
  }
  if (e.pointerType === 'mouse' && !NOLOCK) {
    if (!locked()) {
      // first click captures the mouse; if that is refused, dragging still works
      try { canvas.requestPointerLock()?.catch?.(() => {}); } catch {}
    }
  }
  if (e.button === 2) return;        // handled by mousedown, which also fires mid-hold
  pointers.set(e.pointerId, { x: e.clientX, y: e.clientY });
  gathering = true;
});

canvas.addEventListener('pointermove', (e) => {
  if (onTitle || paused) return;
  if (mode === 1) {
    const p = sandPoint(e);
    if (p) dragRake(p[0], p[1]);
    return;
  }
  if (locked()) return;
  const last = pointers.get(e.pointerId);
  if (!last) return;
  look(e.clientX - last.x, e.clientY - last.y, 0.0042);
  last.x = e.clientX; last.y = e.clientY;
});
document.addEventListener('mousemove', (e) => { if (locked() && mode === 0 && !paused) look(e.movementX, e.movementY, 0.0022); });

canvas.addEventListener('mousedown', (e) => { if (e.button === 2 && mode === 0 && !modal()) pour(); });
window.addEventListener('mouseup', (e) => { if (e.button === 0 && mode === 0) { gathering = false; pointers.clear(); } });

function release(e) {
  pointers.delete(e.pointerId);
  if (mode === 1) rake.pen = 0;
  if (!pointers.size) gathering = false;
}
canvas.addEventListener('pointerup', release);
canvas.addEventListener('pointercancel', release);

let hadLock = false;
document.addEventListener('pointerlockchange', () => {
  if (locked()) { hadLock = true; return; }
  // Esc releases the mouse: treat it as pause
  if (hadLock && !onTitle && mode === 0 && !modal()) setPause(true);
  hadLock = false;
  gathering = false;
});

window.addEventListener('keydown', (e) => {
  const k = e.key.toLowerCase();
  if (onTitle) {
    if (k === '1' || k === '2') { audio.start(); enter(Number(k) - 1); }
    return;
  }
  if (k === 'escape' || k === 'p') {
    if (!$('#settings').classList.contains('hidden')) { $('#settings').classList.add('hidden'); return; }
    setPause(!paused);
    return;
  }
  if (k === ' ') { e.preventDefault(); if (!e.repeat) pour(); return; }
  keys.add(k);
});
window.addEventListener('keyup', (e) => keys.delete(e.key.toLowerCase()));
window.addEventListener('blur', () => { keys.clear(); gathering = false; rake.pen = 0; });

// touch joystick and pour button
const pad = $('#stick'), nub = $('#nub');
let padId = null;
function padMove(e) {
  const r = pad.getBoundingClientRect();
  let x = (e.clientX - r.left - r.width / 2) / (r.width / 2), y = (e.clientY - r.top - r.height / 2) / (r.height / 2);
  const l = Math.hypot(x, y);
  if (l > 1) { x /= l; y /= l; }
  stick.x = x; stick.y = y;
  nub.style.transform = `translate(${x * 34}px, ${y * 34}px)`;
}
function padEnd() { padId = null; stick.x = stick.y = 0; nub.style.transform = ''; }
pad.addEventListener('pointerdown', (e) => { padId = e.pointerId; try { pad.setPointerCapture(e.pointerId); } catch {} padMove(e); });
pad.addEventListener('pointermove', (e) => { if (e.pointerId === padId) padMove(e); });
pad.addEventListener('pointerup', padEnd);
pad.addEventListener('pointercancel', padEnd);
$('#pour').addEventListener('pointerdown', (e) => { if (e.pointerType !== 'mouse') pour(); else if (e.button === 0) pour(); });

// ---- UI wiring ----------------------------------------------------------------
document.querySelectorAll('.card').forEach((c) => c.addEventListener('click', () => { audio.start(); enter(Number(c.dataset.mode)); }));
$('#back').addEventListener('click', toTitle);
$('#mute').addEventListener('click', () => {
  audio.muted = !audio.muted;
  audio.setVolume(audio.muted ? 0 : settings.volume);
  $('#mute').classList.toggle('off', audio.muted);
});
function openSettings() {
  $('#set-volume').value = String(settings.volume);
  $('#set-quality').value = String(settings.quality);
  $('#set-bloom').checked = settings.bloom;
  $('#set-motion').checked = settings.reduceMotion;
  $('#set-grain').checked = settings.grain;
  if (locked()) { hadLock = false; document.exitPointerLock(); }
  $('#settings').classList.remove('hidden');
}
$('#settings-btn').addEventListener('click', openSettings);
$('#pause-settings').addEventListener('click', openSettings);
$('#set-close').addEventListener('click', () => $('#settings').classList.add('hidden'));
$('#pause-resume').addEventListener('click', () => setPause(false));
$('#pause-menu').addEventListener('click', toTitle);
$('#rest-stay').addEventListener('click', () => $('#rest').classList.add('hidden'));
$('#rest-new').addEventListener('click', () => enter(0));
$('#smooth').addEventListener('click', () => zen.smoothSand());
$('#set-volume').addEventListener('input', (e) => { settings.volume = Number(e.target.value); audio.setVolume(settings.volume); save(); });
$('#set-quality').addEventListener('change', (e) => {
  settings.quality = Number(e.target.value); settings.auto = false; save();
  renderer.setQuality(settings.quality);
  if (mode === 1 && !onTitle) enter(1); else if (!onTitle) enter(0); else zen.init(settings.quality, 0, 1234);
});
for (const [id, key] of [['#set-bloom', 'bloom'], ['#set-motion', 'reduceMotion'], ['#set-grain', 'grain']]) {
  $(id).addEventListener('change', (e) => { settings[key] = e.target.checked; save(); });
}

// ---- boot ------------------------------------------------------------------------
async function boot() {
  renderer = new Renderer(canvas);
  renderer.setQuality(settings.quality);
  zen = await createZen('./zen.wasm');
  zen.init(settings.quality, 0, 1234);
  audio.setVolume(settings.volume);
  if (params.has('mode')) enter(Number(params.get('mode')) === 1 ? 1 : 0);
  if (PROBE) window.__zen = { zen, player, rake };
  lastT = performance.now() / 1000;
  requestAnimationFrame(frame);
}
boot().catch((err) => {
  console.error(err);
  document.body.insertAdjacentHTML('beforeend', `<pre style="position:fixed;left:16px;bottom:16px;color:#f9a;font-size:12px;max-width:90vw;white-space:pre-wrap">${err.message}</pre>`);
});
