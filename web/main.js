import { createZen } from './wasm.js';
import { Renderer, BED } from './renderer.js';
import { ROOM, STONES, FOUNTAIN } from './geometry.js';
import { ZenAudio } from './audio.js';
import { add, sub, norm, cross } from './math.js';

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

const rake = { x: 0, z: 0.6, angle: 0, lift: 0.12, down: false };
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
  const eye = [player.x, 1.55, player.z];
  const cp = Math.cos(player.pitch);
  const f = [-Math.sin(player.yaw) * cp, Math.sin(player.pitch), -Math.cos(player.yaw) * cp];
  const aspect = canvas.clientWidth / Math.max(1, canvas.clientHeight);
  return { eye, target: add(eye, f), forward: f, aspect, fov: aspect < 1 ? 1.3 : 1.1 };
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
  let x = player.x + f[0] * 0.95, z = player.z + f[2] * 0.95;
  let y = Math.max(0.78, 0.93 + Math.sin(cam.forward[1]) * 0.55);
  // standing at the pit, the arms reach out over it so the balls can be let go inside
  const px = Math.max(-ROOM.pitX + 0.42, Math.min(ROOM.pitX - 0.42, x));
  const pz = Math.max(ROOM.pitZ0 + 0.42, Math.min(ROOM.pitZ1 - 0.42, z));
  const gap = Math.hypot(px - x, pz - z);
  if (gap < 0.95 && (px - player.x) * f[0] + (pz - player.z) * f[2] > 0) { x = px; z = pz; y = Math.max(y, 1.08); }
  return [x, y, z];
}

// ---- player movement ------------------------------------------------------------
function movePlayer(dt) {
  let fwd = (keys.has('w') || keys.has('arrowup') ? 1 : 0) - (keys.has('s') || keys.has('arrowdown') ? 1 : 0) - stick.y;
  let side = (keys.has('d') || keys.has('arrowright') ? 1 : 0) - (keys.has('a') || keys.has('arrowleft') ? 1 : 0) + stick.x;
  const len = Math.hypot(fwd, side);
  player.moving = len > 0.05;
  if (!player.moving) return;
  if (len > 1) { fwd /= len; side /= len; }
  // a slower, deliberate pace in the garden
  const sp = (mode === 1 ? (rake.down ? 0.8 : 1.35) : 1.7) * dt;
  const s = Math.sin(player.yaw), c = Math.cos(player.yaw);
  let x = player.x + (-s * fwd + c * side) * sp;
  let z = player.z + (-c * fwd - s * side) * sp;
  if (mode === 1) {
    x = Math.max(-3.7, Math.min(3.7, x));
    z = Math.max(-1.9, Math.min(3.1, z));
    [x, z] = clearOfStones(x, z, 0.2);
  } else {
    x = Math.max(-ROOM.x + 0.35, Math.min(ROOM.x - 0.35, x));
    z = Math.max(-ROOM.z + 0.35, Math.min(ROOM.z - 0.35, z));
    // slide around the outside of the pit
    const bx = ROOM.pitX + ROOM.wall + 0.3, bz = ROOM.pitZ1 + ROOM.wall + 0.3;
    if (Math.abs(x) < bx && z < bz) {
      if (player.z >= bz - 0.001) z = bz;
      else x = x < 0 ? -bx : bx;
    }
  }
  player.x = x; player.z = z;
}

function drop() {
  if (onTitle || paused || mode !== 0) return;
  zen.drop();
}

// ---- the rake --------------------------------------------------------------------
function clearOfStones(x, z, margin) {
  for (const [sx, sz, r] of STONES) {
    const d = Math.hypot(x - sx, z - sz), min = r + margin;
    if (d < min) { x = sx + ((x - sx) / (d || 1)) * min; z = sz + ((z - sz) / (d || 1)) * min; }
  }
  return [x, z];
}

// the head rests where the view meets the sand, within reach of the handle
function rakeTarget(cam) {
  const f = cam.forward;
  const flat = Math.hypot(f[0], f[2]) || 1e-3;
  const reach = f[1] < -0.05 ? Math.max(0.75, Math.min(1.6, (BED.y - cam.eye[1]) / f[1] * flat)) : 1.6;
  let x = player.x + (f[0] / flat) * reach, z = player.z + (f[2] / flat) * reach;
  x = Math.max(-BED.x + 0.06, Math.min(BED.x - 0.06, x));
  z = Math.max(-BED.z + 0.06, Math.min(BED.z - 0.06, z));
  return clearOfStones(x, z, 0.09);
}

let anchor = [0, 0];
function moveRake(cam, dt) {
  const [x, z] = rakeTarget(cam);
  rake.x = x; rake.z = z;
  rake.lift += ((rake.down ? 0 : 0.13) - rake.lift) * Math.min(1, dt * 10);
  let want = Math.atan2(-cam.forward[0], -cam.forward[2]);
  const dx = x - anchor[0], dz = z - anchor[1], d = Math.hypot(dx, dz);
  if (rake.down && d > 0.022) {
    // the tines trail behind the direction of travel, so the grooves follow your path
    want = Math.atan2(dx, dz);
    if (stroke.length < 6) stroke = [anchor[0], anchor[1], 1];
    stroke.push(x, z, 1);
    if (stroke.length > 180) stroke = stroke.slice(-180);
    anchor = [x, z];
  } else if (rake.down) want = rake.angle;
  else anchor = [x, z];
  // the head is symmetrical: always turn the short way round
  let turn = Math.atan2(Math.sin(want - rake.angle), Math.cos(want - rake.angle));
  if (turn > Math.PI / 2) turn -= Math.PI;
  if (turn < -Math.PI / 2) turn += Math.PI;
  rake.angle += turn * Math.min(1, dt * 9);
}

function rakeMatrices(cam) {
  const y = BED.y - 0.012 + rake.lift;
  const s = Math.sin(rake.angle), c = Math.cos(rake.angle);
  const head = new Float32Array([c, 0, -s, 0, 0, 1, 0, 0, s, 0, c, 0, rake.x, y, rake.z, 1]);
  // the handle runs from the socket back to your hands, just below and right of your eyes
  const f = norm([cam.forward[0], 0, cam.forward[2]]), right = [-f[2], 0, f[0]];
  const socket = [rake.x, y + 0.095, rake.z];
  const hand = [player.x + f[0] * 0.22 + right[0] * 0.2, 0.92, player.z + f[2] * 0.22 + right[2] * 0.2];
  const z = sub(hand, socket);
  const xa = norm(cross([0, 1, 0], z)), ya = norm(cross(z, xa));
  const handle = new Float32Array([xa[0], xa[1], xa[2], 0, ya[0], ya[1], ya[2], 0, z[0], z[1], z[2], 0, socket[0], socket[1], socket[2], 1]);
  return { head, handle };
}

function toggleRake() {
  if (onTitle || paused || mode !== 1 || modal()) return;
  rake.down = !rake.down;
  if (rake.down) { anchor = [rake.x, rake.z]; stroke = []; }
  $('#rake').textContent = rake.down ? 'Lift rake' : 'Set rake down';
  $('#rake').classList.toggle('ready', rake.down);
  audio.rakeSet(rake.down);
}

// ---- the deer scarer ---------------------------------------------------------------
let scarerPhase = 0;
function scarer(dt) {
  const prev = scarerPhase;
  scarerPhase = (scarerPhase + dt) % FOUNTAIN.period;
  const near = Math.hypot(player.x - FOUNTAIN.x, player.z - FOUNTAIN.z);
  const level = 1 / (1 + near * 0.22);
  const right = [Math.cos(player.yaw), -Math.sin(player.yaw)];
  const pan = Math.max(-0.8, Math.min(0.8, ((FOUNTAIN.x - player.x) * right[0] + (FOUNTAIN.z - player.z) * right[1]) / (near || 1)));
  audio.water(level, pan);
  if (prev < FOUNTAIN.tipAt && scarerPhase >= FOUNTAIN.tipAt) audio.splash(level, pan);
  if (prev < FOUNTAIN.knockAt && scarerPhase >= FOUNTAIN.knockAt) audio.clack(level, pan);
}

// ---- mode switching ---------------------------------------------------------
function enter(m) {
  mode = m;
  onTitle = false; paused = false; restShown = false; gathering = false;
  stroke = []; rake.down = false; milestone = 0;
  for (const s of ['#title', '#pause', '#settings', '#rest']) $(s).classList.add('hidden');
  $('#hud').classList.remove('hidden');
  $('#hud-mode').textContent = m === 0 ? 'Ball pit' : 'Sand garden';
  $('#progress').classList.toggle('hidden', m !== 0);
  $('#reticle').classList.toggle('hidden', m !== 0);
  $('#smooth').classList.toggle('hidden', m !== 1);
  $('#rake').classList.toggle('hidden', m !== 1);
  $('#rake').classList.remove('ready');
  $('#rake').textContent = 'Set rake down';
  $('#touch').classList.toggle('hidden', !TOUCH);
  $('#drop').classList.toggle('hidden', m !== 0);
  $('#legend').textContent = m === 1
    ? (TOUCH ? 'Drag to look · Walk with the stick · Set the rake down to draw'
      : 'Click to look around · WASD walk · Space or click sets the rake down and lifts it · R smooths')
    : TOUCH ? 'Drag to look · Hold to gather · Stand at the pit and drop'
      : 'Click to look around · WASD walk · Hold to gather · Right-click or Space to drop';
  showLegend();
  Object.assign(player, m === 0 ? { x: 0, z: 2.4, yaw: 0, pitch: -0.34, moving: false } : { x: 0.15, z: 2.35, yaw: -0.14, pitch: -0.62, moving: false });
  Object.assign(rake, { x: 0.2, z: 0.8, angle: 0, lift: 0.13 });
  scarerPhase = 3;
  zenCount = zen.init(settings.quality, m, (Math.random() * 0xffffffff) >>> 0);
  shownPct = -1; shownCarry = -1;
  audio.setMode(m);
  audio.setPaused(false);
  if (m === 0) audio.water(0, 0);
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
  for (const s of ['#hud', '#pause', '#settings', '#rest', '#legend', '#progress', '#reticle', '#smooth', '#rake', '#touch']) $(s).classList.add('hidden');
  $('#title').classList.remove('hidden');
  zen.init(settings.quality, 0, 1234);
  audio.water(0, 0);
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
    if (!paused && !modal()) movePlayer(dt);
    cam = gardenCamera();
    if (!paused) {
      moveRake(cam, dt);
      if (stroke.length >= 6) { zen.stroke(stroke); stroke = stroke.slice(-3); }
      zen.step(dt);
      const s = zen.sand();
      if (s) renderer.uploadSandRows(s.y0, s.y1, s.view);
      scarer(dt);
    }
    matrix = rakeMatrices(cam);
  }

  renderer.render({
    scene: onTitle ? 0 : mode, cam, rake: matrix, scarer: scarerPhase, time: settings.reduceMotion ? 0 : clock,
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
    $('#drop').classList.toggle('ready', carry > 0);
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
  if (e.pointerType === 'mouse' && !NOLOCK && !locked()) {
    // first click captures the mouse; if that is refused, dragging still works
    try { canvas.requestPointerLock()?.catch?.(() => {}); } catch {}
  } else if (mode === 1 && locked() && e.button === 0) toggleRake();
  if (e.button !== 0) return;
  pointers.set(e.pointerId, { x: e.clientX, y: e.clientY });
  gathering = mode === 0;
});

canvas.addEventListener('pointermove', (e) => {
  if (onTitle || paused || locked()) return;
  const last = pointers.get(e.pointerId);
  if (!last) return;
  look(e.clientX - last.x, e.clientY - last.y, 0.0042);
  last.x = e.clientX; last.y = e.clientY;
});
document.addEventListener('mousemove', (e) => { if (locked() && !paused) look(e.movementX, e.movementY, 0.0022); });
// mousedown also fires while the other button is held, unlike pointerdown
canvas.addEventListener('mousedown', (e) => { if (e.button === 2 && mode === 0 && !modal()) drop(); });
window.addEventListener('mouseup', (e) => { if (e.button === 0) { gathering = false; pointers.clear(); } });

function release(e) {
  pointers.delete(e.pointerId);
  if (!pointers.size) gathering = false;
}
canvas.addEventListener('pointerup', release);
canvas.addEventListener('pointercancel', release);

let hadLock = false;
document.addEventListener('pointerlockchange', () => {
  if (locked()) { hadLock = true; return; }
  // Esc releases the mouse: treat it as pause
  if (hadLock && !onTitle && !modal()) setPause(true);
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
  if (k === ' ') { e.preventDefault(); if (!e.repeat) { if (mode === 0) drop(); else toggleRake(); } return; }
  if (mode === 1 && k === 'e') { if (!e.repeat) toggleRake(); return; }
  if (mode === 1 && k === 'r') { zen.smoothSand(); return; }
  keys.add(k);
});
window.addEventListener('keyup', (e) => keys.delete(e.key.toLowerCase()));
window.addEventListener('blur', () => { keys.clear(); gathering = false; });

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
$('#drop').addEventListener('pointerdown', () => drop());
$('#rake').addEventListener('click', () => { audio.start(); toggleRake(); $('#rake').blur(); });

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
