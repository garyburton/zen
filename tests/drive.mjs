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
const open = async (query) => { await send('Page.navigate', { url: URL0 + query }); await sleep(5000); };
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
  if (which === 'all' || which === 'walk') {
    await open('?mode=0&probe=1&nolock=1');
    const key = (t, k) => js(`window.dispatchEvent(new KeyboardEvent('${t}', { key: '${k}' }))`);
    await js(`window.__f = 0; (function t() { window.__f++; requestAnimationFrame(t); })()`);
    await key('keydown', 'w');
    let p = 2.4;
    // software GL renders only a few frames a second, so walk until the pit stops us
    for (let i = 0; i < 60; i++) {
      await sleep(1000);
      const next = await js(`window.__zen.player.z`);
      if (i > 8 && Math.abs(next - p) < 0.001 && next < -0.8) break;
      p = next;
    }
    await key('keyup', 'w');
    console.log('frames drawn', await js('window.__f'), 'walked to z', p.toFixed(2), Math.abs(p + 0.88) < 0.05 ? '(stopped at the pit)' : '(still short of the pit)');
    await shot('z_walk');
  }
  const cx = W / 2, cy = H / 2;

  if (which === 'all' || which === 'title') { await open(''); await shot('z_title'); }

  if (which === 'all' || which === 'ball') {
    await open('?mode=0&probe=1&nolock=1');
    await shot('z_ball_0');
    await fire('pointerdown', cx, cy);
    await sleep(3500);
    await shot('z_ball_1');
    console.log('hands:', await js(`document.querySelector('#hands').textContent`));
    await fire('pointerup', cx, cy);
    // face the pit and pour
    await js(`Object.assign(window.__zen.player, { x: 0, z: 0.4, yaw: 0, pitch: -0.55 })`);
    await sleep(1200);
    await js(`window.dispatchEvent(new KeyboardEvent('keydown', { key: ' ' }))`);
    await sleep(900);
    await shot('z_ball_2');
    await sleep(3500);
    await shot('z_ball_3');
    console.log('hud:', await js(`document.querySelector('#progress-label').textContent`));
  }

  if (which === 'all' || which === 'sand') {
    await open('?mode=1&probe=1');
    await shot('z_sand_0');
    const line = Array.from({ length: 16 }, (_, i) => [W * 0.2 + i * W * 0.035, H * 0.62 - Math.sin(i / 15 * Math.PI) * H * 0.12]);
    await path(line);
    await fire('pointerup', ...line.at(-1));
    const circle = Array.from({ length: 30 }, (_, i) => { const a = i / 29 * Math.PI * 1.85; return [W * 0.45 + Math.cos(a) * W * 0.09, H * 0.62 + Math.sin(a) * H * 0.1]; });
    await path(circle);
    await sleep(600);
    await shot('z_sand_1');
    await fire('pointerup', ...circle.at(-1));
    await sleep(900);
    await shot('z_sand_2');
  }
  console.log('console errors:', logs.length ? logs.slice(0, 8).join('\n') : 'none');
  ws.close(); chrome.kill();
}
main().catch((e) => { console.error(e); chrome.kill(); process.exit(1); });
