import { createZen } from './wasm.js';
import { Renderer, SAND_KEY_DIR } from './renderer.js';
import { ZenAudio } from './audio.js';

const $ = (s) => document.querySelector(s);
const canvas = $('#gl');
const renderer = new Renderer(canvas);
const audio = new ZenAudio();

const params = new URLSearchParams(location.search);
const PROBE = params.has('probe');

// ---- settings --------------------------------------------------------------
const DEFAULT_SETTINGS = { volume: 0.8, quality: null, bloom: true, reduceMotion: false, grain: true };
let settings = { ...DEFAULT_SETTINGS };
try { Object.assign(settings, JSON.parse(localStorage.getItem('zen.settings.v1') || '{}')); } catch {}
function saveSettings() { try { localStorage.setItem('zen.settings.v1', JSON.stringify(settings)); } catch {} }
function defaultQuality() {
  const cores = navigator.hardwareConcurrency || 4;
  const gl = renderer.gl;
  let rend = '';
  try { const ext = gl.getExtension('WEBGL_debug_renderer_info'); if (ext) rend = gl.getParameter(ext.UNMASKED_RENDERER_WEBGL) || ''; } catch {}
  if (cores >= 4 && !/SwiftShader/i.test(rend)) return 2;
  return 1;
}
if (settings.quality === null || settings.quality === undefined) settings.quality = defaultQuality();

// ---- lighting --------------------------------------------------------------
function lin(r, g, b, k) { return [Math.pow(r / 255, 2.2) * k, Math.pow(g / 255, 2.2) * k, Math.pow(b / 255, 2.2) * k]; }
const BALL_KEY_DIR = (() => { const v = [-0.47, 0.77, -0.42]; const l = Math.hypot(...v); return v.map(x => x / l); })();
const FRAME_BALLS = {
  keyColor: lin(255, 217, 160, 1.5), fillColor: lin(124, 147, 184, 0.4),
  ambSky: lin(143, 166, 200, 0.5), ambGround: lin(64, 54, 74, 0.34),
  rimColor: lin(169, 196, 232, 0.34), pitGlow: lin(255, 184, 119, 1.0),
};
const FRAME_SAND = {
  keyColor: lin(255, 224, 176, 1.6), fillColor: lin(124, 147, 184, 0.25),
  ambSky: lin(143, 166, 200, 0.45), ambGround: lin(64, 54, 74, 0.28),
  rimColor: lin(169, 196, 232, 0.1), pitGlow: [0, 0, 0],
};
renderer.frame = FRAME_BALLS;

// ---- runtime state -----------------------------------------------------------
let zen = null;
let mode = 0;           // 0 ball pit, 1 sand
let onTitle = true;
let paused = false;
let restShown = false;
let ready = false;
let lastT = 0, simTime = 0, frozenTime = 0;
const ptr = { x: 0, z: 0, down: false, rdown: false, shift: false, inside: false };
let stroke = [];        // flat triples pending
const buttons = () => (ptr.down ? 1 : 0) | (ptr.rdown ? 2 : 0) | (ptr.shift ? 4 : 0);

function viewFit() {
  const w = canvas.clientWidth, h = canvas.clientHeight;
  const aspect = w / Math.max(1, h);
  const vw = onTitle ? 16.8 : (mode === 0 ? 14.4 : 6.6);
  const vh = onTitle ? 9.45 : (mode === 0 ? 8.1 : 3.7);
  const ta = vw / vh;
  if (aspect > ta) { renderer.viewH = vh; renderer.viewW = vh * aspect; }
  else { renderer.viewW = vw; renderer.viewH = vw / aspect; }
}

function screenToWorld(cx, cy) {
  const w = canvas.clientWidth, h = canvas.clientHeight;
  const hw = renderer.viewW / 2, hh = renderer.viewH / 2;
  const sx = (cx / w) * 2 - 1;
  const sy = 1 - (cy / h) * 2;
  const yPlane = mode === 0 ? 0.10 : 0.0;
  const vy = sy * hh + 0.1876;
  return [sx * hw, (0.469 * yPlane - vy) / 0.883];
}

function enterMode(m, fresh) {
  mode = m;
  restShown = false;
  onTitle = false;
  paused = false;
  $('#title').classList.add('hidden');
  $('#pause').classList.add('hidden');
  $('#settings').classList.add('hidden');
  $('#rest').classList.add('hidden');
  $('#hud').classList.remove('hidden');
  $('#legend').classList.toggle('hidden', m !== 0);
  $('#legend-sand').classList.toggle('hidden', m !== 1);
  $('#progress').classList.toggle('hidden', m !== 0);
  $('#hud-mode').textContent = m === 0 ? 'Ball pit' : 'Sand garden';
  setTimeout(() => { $('#legend').classList.add('hidden'); $('#legend-sand').classList.add('hidden'); }, 9000);
  renderer.mode = m;
  renderer.frame = m === 0 ? FRAME_BALLS : FRAME_SAND;
  renderer.keyDir = m === 0 ? BALL_KEY_DIR : SAND_KEY_DIR;
  viewFit();
  const seed = fresh ? (Math.random() * 0xffffffff) >>> 0 : 1234;
  zen.init(settings.quality, m, seed);
  if (m === 1) { renderer.haveSand = false; uploadSand(); }
  audio.setMode(m);
  stroke = [];
  ptr.down = false; ptr.rdown = false;
}

function backToTitle() {
  onTitle = true;
  paused = false;
  mode = 0;
  renderer.mode = 0;
  renderer.frame = FRAME_BALLS;
  renderer.keyDir = BALL_KEY_DIR;
  $('#title').classList.remove('hidden');
  $('#hud').classList.add('hidden');
  $('#pause').classList.add('hidden');
  $('#settings').classList.add('hidden');
  $('#legend').classList.add('hidden');
  $('#legend-sand').classList.add('hidden');
  zen.init(settings.quality, 0, 1234);
  viewFit();
}

// ---- sand upload --------------------------------------------------------------
function uploadSand() {
  const s = zen.sand();
  if (s) renderer.uploadSandRows(s.y0, s.y1, s.view);
}

// ---- frame loop -----------------------------------------------------------------
let fpsAcc = 0, fpsN = 0, fpsShown = 0;
function frame(t) {
  requestAnimationFrame(frame);
  if (!ready) return;
  const now = t / 1000;
  let dt = Math.min(0.05, Math.max(0, now - lastT));
  lastT = now;

  const active = !paused;
  if (active) {
    simTime += dt;
    if (mode === 0 || onTitle) {
      zen.pointer(ptr.x, ptr.z, onTitle ? 0 : buttons());
      zen.step(dt);
    } else {
      zen.pointer(ptr.x, ptr.z, buttons());
      if (stroke.length >= 6) {
        zen.stroke(stroke);
        stroke = stroke.slice(-3);
      } else if (stroke.length) {
        stroke = [];
      }
      zen.step(dt);
      uploadSand();
    }
  }

  const reduce = settings.reduceMotion;
  const bloom = settings.bloom ? (reduce ? 0.35 : 0.55) : 0;
  const grain = settings.grain && !reduce ? 1 : 0;

  renderer.clear();
  if (mode === 0 || onTitle) {
    const b = zen.balls();
    renderer.drawBalls(b.view, b.count, zen.progress(), t);
  } else {
    renderer.drawSand(t);
  }
  renderer.post(reduce ? frozenTime : t, bloom, grain, 0.55);

  // HUD + audio
  if (!onTitle) {
    const au = zen.audio();
    audio.update(au, dt);
    if (mode === 0) {
      const f = zen.progress();
      const pct = Math.round(f * 100);
      const ring = $('#prog-ring');
      ring.style.strokeDashoffset = String(113.1 * (1 - f));
      $('#progress-label').textContent = pct + '%';
      $('#progress').setAttribute('aria-label', 'Pit ' + pct + ' percent');
      checkMilestones(f);
    }
    if (ptr.x !== undefined && PROBE) { /* keep */ }
  }

  if (PROBE) {
    fpsAcc += dt; fpsN++;
    if (fpsAcc > 0.5) { fpsShown = Math.round(fpsN / fpsAcc); fpsAcc = 0; fpsN = 0; const el = $('#fps'); el.classList.remove('hidden'); el.textContent = fpsShown + ' fps'; }
  }
}

let milestoneIdx = 0;
const MILES = [0.25, 0.5, 0.75, 1.0];
function checkMilestones(f) {
  while (milestoneIdx < MILES.length && f >= MILES[milestoneIdx]) {
    milestoneIdx++;
    audio.chime();
  }
  if (f < 0.05) milestoneIdx = 0;
  if (f >= 0.98 && !restShown) {
    restShown = true;
    $('#rest').classList.remove('hidden');
  }
}

// ---- input -------------------------------------------------------------------------
function pointerPos(e) { return screenToWorld(e.clientX, e.clientY); }

canvas.addEventListener('contextmenu', (e) => e.preventDefault());
canvas.addEventListener('pointerdown', (e) => {
  audio.start();
  try { canvas.setPointerCapture(e.pointerId); } catch {}
  [ptr.x, ptr.z] = pointerPos(e);
  if (e.button === 2) ptr.rdown = true; else ptr.down = true;
  ptr.shift = e.shiftKey;
  if (mode === 1 && !onTitle) pushStroke(ptr.x, ptr.z, e.button === 2 ? 2 : 1);
});
canvas.addEventListener('pointermove', (e) => {
  [ptr.x, ptr.z] = pointerPos(e);
  ptr.shift = e.shiftKey;
  if (mode === 1 && !onTitle && (ptr.down || ptr.rdown)) pushStroke(ptr.x, ptr.z, ptr.rdown ? 2 : 1);
});
function upHandler(e) {
  if (e.button === 2) ptr.rdown = false; else ptr.down = false;
  if (mode === 1 && !onTitle) pushStroke(ptr.x, ptr.z, e.button === 2 ? 2 : 1);
}
canvas.addEventListener('pointerup', upHandler);
canvas.addEventListener('pointercancel', upHandler);

function pushStroke(x, z, pen) {
  if (stroke.length >= 192) stroke = stroke.slice(-3);
  stroke.push(x, z, pen);
}

window.addEventListener('keydown', (e) => {
  if (e.key === 'Escape' || e.key === 'p' || e.key === 'P') {
    if (onTitle) return;
    if (!$('#settings').classList.contains('hidden')) { $('#settings').classList.add('hidden'); return; }
    togglePause();
  }
  if (e.key === ' ' && mode === 0 && !onTitle && !paused) {
    // pour: simulate a release
    zen.pointer(ptr.x, ptr.z, buttons() & ~1);
    ptr.down = false;
  }
  if (onTitle && (e.key === '1' || e.key === '2')) enterMode(e.key === '1' ? 0 : 1, true);
});

function togglePause() {
  paused = !paused;
  $('#pause').classList.toggle('hidden', !paused);
  audio.setPaused(paused);
  if (paused) frozenTime = lastT;
}

// ---- UI wiring ----------------------------------------------------------------------
document.querySelectorAll('.card').forEach((c) => c.addEventListener('click', () => { audio.start(); enterMode(Number(c.dataset.mode), true); }));
$('#back').addEventListener('click', backToTitle);
$('#mute').addEventListener('click', () => {
  audio.muted = !audio.muted;
  audio.setVolume(audio.muted ? 0 : settings.volume);
  $('#mute').classList.toggle('off', audio.muted);
});
$('#settings-btn').addEventListener('click', () => { syncSettingsUI(); $('#settings').classList.remove('hidden'); });
$('#set-close').addEventListener('click', () => { $('#settings').classList.add('hidden'); });
$('#pause-resume').addEventListener('click', togglePause);
$('#pause-settings').addEventListener('click', () => { syncSettingsUI(); $('#settings').classList.remove('hidden'); });
$('#pause-menu').addEventListener('click', backToTitle);
$('#rest-stay').addEventListener('click', () => $('#rest').classList.add('hidden'));
$('#rest-new').addEventListener('click', () => { $('#rest').classList.add('hidden'); enterMode(0, true); });

function syncSettingsUI() {
  $('#set-volume').value = String(settings.volume);
  $('#set-quality').value = String(settings.quality);
  $('#set-bloom').checked = !!settings.bloom;
  $('#set-motion').checked = !!settings.reduceMotion;
  $('#set-grain').checked = !!settings.grain;
}
$('#set-volume').addEventListener('input', (e) => { settings.volume = Number(e.target.value); audio.setVolume(settings.volume); saveSettings(); });
$('#set-quality').addEventListener('change', (e) => { settings.quality = Number(e.target.value); renderer.setQuality(settings.quality); saveSettings(); });
$('#set-bloom').addEventListener('change', (e) => { settings.bloom = e.target.checked; saveSettings(); });
$('#set-motion').addEventListener('change', (e) => { settings.reduceMotion = e.target.checked; saveSettings(); });
$('#set-grain').addEventListener('change', (e) => { settings.grain = e.target.checked; saveSettings(); });

window.addEventListener('resize', () => { viewFit(); renderer.resize(); audio.setVolume(settings.volume); });

// ---- boot ---------------------------------------------------------------------------
async function boot() {
  zen = await createZen('./zen.wasm');
  ready = true;
  renderer.setQuality(settings.quality);
  renderer.mode = 0;
  viewFit();
  zen.init(settings.quality, 0, 1234);
  syncSettingsUI();
  audio.setVolume(settings.volume);
  lastT = performance.now() / 1000;
  if (params.has('mode')) { const m = Number(params.get('mode')); if (m === 0 || m === 1) enterMode(m, false); }
  requestAnimationFrame(frame);
}
boot().catch((err) => {
  console.error(err);
  document.body.insertAdjacentHTML('beforeend', `<pre style="position:fixed;left:16px;bottom:16px;color:#f9a;font-size:12px;max-width:90vw;white-space:pre-wrap">${err.message}</pre>`);
});
