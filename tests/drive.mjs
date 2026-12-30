// Headless Chromium (CDP) driver: plays both rooms with synthetic input and takes screenshots.
import { spawn } from 'node:child_process';
import fs from 'node:fs';

const CHROME = process.env.CHROME || '/opt/hermes/tools/chromium-1254/chrome-linux64/chrome';
const URL0 = process.env.URL || 'http://127.0.0.1:8123/index.html';
const OUT = process.env.OUT || '/workspace/hermes/cache/scratch';
const PORT = 9333;
const [W, H] = (process.env.SIZE || '1440x900').split('x').map(Number);
const chrome = spawn(CHROME, ['--headless=new', '--no-sandbox', '--use-gl=angle', '--use-angle=swiftshader',
  '--enable-unsafe-swiftshader', `--remote-debugging-port=${PORT}`, `--window-size=${W},${H}`, '--hide-scrollbars', 'about:blank'], { stdio: 'ignore' });
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

let ws, id = 0;
const pending = new Map(), logs = [];
const send = (method, params = {}) => new Promise((res, rej) => {
  pending.set(++id, { res, rej });
  ws.send(JSON.stringify({ id, method, params }));
});
const js = async (expression) => {
  const r = await send('Runtime.evaluate', { expression, awaitPromise: true, returnByValue: true });
  if (r.exceptionDetails) throw new Error(r.exceptionDetails.exception?.description || r.exceptionDetails.text);
  return r.result.value;
};
const shot = async (name) => {
  const r = await send('Page.captureScreenshot', { format: 'png' });
  fs.writeFileSync(`${OUT}/${name}.png`, Buffer.from(r.data, 'base64'));
  console.log('shot', name);
};
const open = async (query) => {
  await send('Page.navigate', { url: URL0 + query }); await sleep(5000);
  if (query.includes('probe')) for (let i = 0; i < 60 && !(await js('!!window.__zen')); i++) await sleep(500);
};
const fire = (type, x, y, button = 0) => js(`document.querySelector('#gl').dispatchEvent(new PointerEvent('${type}',
  { clientX: ${x}, clientY: ${y}, button: ${button}, buttons: ${button === 2 ? 2 : 1}, pointerId: 1, pointerType: 'mouse', bubbles: true }))`);
const path = async (pts, ms = 90) => {
  await fire('pointerdown', ...pts[0]);
  for (const p of pts.slice(1)) { await fire('pointermove', ...p); await sleep(ms); }
};

async function main() {
  let url;
  for (let i = 0; i < 60 && !url; i++) {
    try { url = (await (await fetch(`http://127.0.0.1:${PORT}/json`)).json()).find((t) => t.type === 'page')?.webSocketDebuggerUrl; } catch {}
    if (!url) await sleep(200);
  }
  ws = new WebSocket(url);
  await new Promise((r) => ws.addEventListener('open', r));
  ws.addEventListener('message', (ev) => {
    const m = JSON.parse(ev.data);
    if (m.method === 'Runtime.consoleAPICalled' && /error|warn/.test(m.params.type)) logs.push(m.params.args.map((a) => a.value || a.description).join(' '));
    if (m.method === 'Runtime.exceptionThrown') logs.push(m.params.exceptionDetails.exception?.description);
    if (m.method === 'Log.entryAdded' && m.params.entry.level === 'error') logs.push(m.params.entry.text);
    const p = pending.get(m.id);
    if (p) { pending.delete(m.id); m.error ? p.rej(new Error(JSON.stringify(m.error))) : p.res(m.result); }
  });
  await send('Page.enable'); await send('Runtime.enable'); await send('Log.enable');
  await send('Emulation.setDeviceMetricsOverride', { width: W, height: H, deviceScaleFactor: 1, mobile: false });
  const which = process.argv[2] || 'all';
  if (which === 'audio') {
    // render each garden sound offline and confirm it produces signal
    await open('');
    for (const [name, call] of [['water', 'a.water(1, 0)'], ['splash', 'a.splash(1, 0)'], ['clack', 'a.clack(1, 0)'], ['rake', 'a.rakeSet(true)'], ['birds', 'a.birds(1); a.nextBird = 0.1; a.birds(1)'], ['garden-idle', 'a.lastPad = 0']]) {
      const r = await js(`(async () => {
        const { ZenAudio } = await import('./audio.js');
        window.AudioContext = function () { return new OfflineAudioContext(2, 44100, 44100); };
        const a = new ZenAudio(); a.setMode(1); a.start(); a.droneGain.gain.value = 0; a.airGain.gain.value = 0;
        ${call};
        const d = (await a.ctx.startRendering()).getChannelData(0);
        let peak = 0, sq = 0; for (const v of d) { peak = Math.max(peak, Math.abs(v)); sq += v * v; }
        return { peak: +peak.toFixed(3), rms: +Math.sqrt(sq / d.length).toFixed(4) };
      })()`);
      console.log(name, JSON.stringify(r));
    }
  }
  if (which === 'perf') {
    // software rendering: only useful for comparing the settings with each other
    for (const mode of [0, 1]) for (const q of [2, 0]) {
      await open(`?mode=${mode}&probe=1&nolock=1`);
      await js(`(() => { const s = document.querySelector('#set-quality'); s.value = '${q}'; s.dispatchEvent(new Event('change')); })()`);
      await sleep(4000);
      await js(`window.__f = 0; (function t() { window.__f++; requestAnimationFrame(t); })()`);
      await sleep(12000);
      console.log('room', mode, 'quality', q, 'fps', ((await js('window.__f')) / 12).toFixed(2));
    }
    await js(`localStorage.clear()`);
  }
  if (which === 'touch') {
    await send('Emulation.setTouchEmulationEnabled', { enabled: true });
    await open('?mode=0&probe=1'); await shot('z_touch_ball');
    await open('?mode=1&probe=1'); await shot('z_touch_sand');
  }
  const cx = W / 2, cy = H / 2;
  if (which === 'trees') {
    for (const [name, hour] of [['noon', 12], ['gold', 17.8]]) {
      await open(`?mode=1&nolock=1&probe=1&hour=${hour}`);
      for (const [view, yaw] of [['back', 0], ['left', 1.3], ['right', -1.1]]) {
        await js(`window.__zen.place({ x: 0, z: 1.6, yaw: ${yaw}, pitch: -0.08 })`);
        await sleep(5000);
        await shot(`z_trees_${name}_${view}`);
      }
    }
  }
  if (which === 'day') {
    for (const [name, hour] of [['dawn', 6.3], ['noon', 12], ['gold', 17.8], ['sunset', 18.7], ['night', 23]].filter(([n]) => !process.env.ONLY || process.env.ONLY.split(',').includes(n))) {
      await open(`?mode=1&nolock=1&probe=1&hour=${hour}`);
      await shot(`z_day_${name}`);
      // and look up at the sky towards the sun
      await js(`window.__zen.place({ x: 0, z: 2.6, yaw: ${name === 'dawn' ? -0.62 : 0.6}, pitch: -0.1 })`);
      await sleep(5000);
      await shot(`z_sky_${name}`);
    }
  }
  if (which === 'quality') {
    await open('?mode=1&probe=1&nolock=1');
    const pick = (q) => js(`(() => { const s = document.querySelector('#set-quality'); s.value = '${q}'; s.dispatchEvent(new Event('change')); })()`);
    const state = () => js(`document.querySelector('#gl').width + 'px wide, saved ' + localStorage.getItem('zen.settings.v2')`);
    await js(`window.__zen.place({ x: 0.5, z: 2.0, yaw: 0.3, pitch: -0.7 })`);
    for (const q of [0, 2]) { await pick(q); await sleep(3000); console.log('quality', q, await state(), 'player x', await js('window.__zen.player.x.toFixed(2)')); }
    await js(`document.querySelector('#settings-btn').click()`);
    console.log('menu shows', await js(`document.querySelector('#set-quality').value`));
    await shot('z_quality');
    await js(`localStorage.clear()`);
  }

  if (which === 'all' || which === 'title') { await open(''); await shot('z_title'); }

  const key = (t, k) => js(`window.dispatchEvent(new KeyboardEvent('${t}', { key: '${k}' }))`);
  const place = (o) => js(`window.__zen.place(${JSON.stringify(o)})`);

  if (which === 'all' || which === 'sand') {
    await open('?mode=1&probe=1&nolock=1');
    await shot('z_sand_0');
    await place({ x: -0.6, z: 1.9, yaw: 0, pitch: -0.75 });
    await sleep(2500);
    await key('keydown', ' ');
    await sleep(2500);
    // strafe across the bed, then walk forward: grooves should follow the path
    await key('keydown', 'd'); await sleep(9000); await key('keyup', 'd');
    await key('keydown', 'w'); await sleep(5000); await key('keyup', 'w');
    await sleep(1500);
    await shot('z_sand_1');
    await key('keydown', ' ');
    await sleep(3000);
    await place({ x: 1.5, z: 0.4, yaw: -0.5, pitch: -0.4 });
    await sleep(5000);
    await shot('z_fountain');
    await place({ x: 0, z: -1.2, yaw: Math.PI, pitch: -0.2 });
    await sleep(5000);
    await shot('z_house');
  }

  if (which === 'all' || which === 'drop') {
    await open('?mode=0&probe=1&nolock=1');
    await place({ x: 0, z: 2.0, yaw: 0, pitch: -0.55 });
    await sleep(2500);
    await fire('pointerdown', cx, cy);
    await sleep(14000);
    await fire('pointerup', cx, cy);
    console.log('hands:', await js(`document.querySelector('#hands').textContent`));
    await place({ x: 0, z: -0.88, yaw: 0, pitch: -0.7 });
    await sleep(14000);
    await shot('z_drop_0');
    await key('keydown', ' ');
    await sleep(2200);
    await shot('z_drop_1');
    await sleep(9000);
    // software GL draws about a frame a second: step long enough for the balls to land
    await sleep(60000);
    await shot('z_drop_2');
    console.log('hud:', await js(`document.querySelector('#progress-label').textContent`));
  }
  console.log('console errors:', logs.length ? logs.slice(0, 8).join('\n') : 'none');
  ws.close(); chrome.kill();
}
main().catch((e) => { console.error(e); chrome.kill(); process.exit(1); });
