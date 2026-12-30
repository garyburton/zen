// CDP driver: launch headless chromium, drive the game, take screenshots.
import { spawn } from 'node:child_process';
import fs from 'node:fs';

const CHROME = '/opt/hermes/tools/chromium-1254/chrome-linux64/chrome';
const PORT = 9333;
const args = [
  '--headless=new', '--no-sandbox', '--use-gl=angle', '--use-angle=swiftshader',
  '--enable-unsafe-swiftshader', `--remote-debugging-port=${PORT}`,
  '--window-size=1440,900', '--hide-scrollbars', 'about:blank',
];
const chrome = spawn(CHROME, args, { stdio: ['ignore', 'ignore', 'pipe'] });
chrome.stderr.on('data', () => {});
const sleep = (ms) => new Promise(r => setTimeout(r, ms));

async function getWs() {
  for (let i = 0; i < 60; i++) {
    try {
      const list = await (await fetch(`http://127.0.0.1:${PORT}/json`)).json();
      const page = list.find(t => t.type === 'page');
      if (page) return page.webSocketDebuggerUrl;
    } catch {}
    await sleep(200);
  }
  throw new Error('no devtools target');
}

let ws, id = 0; const pending = new Map();
function send(method, params = {}) {
  return new Promise((res, rej) => {
    const mid = ++id;
    pending.set(mid, { res, rej });
    ws.send(JSON.stringify({ id: mid, method, params }));
  });
}
async function evalJs(expr, awaitPromise = false) {
  const r = await send('Runtime.evaluate', { expression: expr, awaitPromise, returnByValue: true });
  if (r.exceptionDetails) throw new Error('JS: ' + JSON.stringify(r.exceptionDetails.exception?.description || r.exceptionDetails.text));
  return r.result.value;
}
const shot = async (name) => {
  const r = await send('Page.captureScreenshot', { format: 'png' });
  fs.writeFileSync(name, Buffer.from(r.data, 'base64'));
  console.log('shot', name);
};

const drag = (x0, y0, x1, y1, steps = 24, button = 0, shift = false) => `(async () => {
  const c = document.querySelector('#gl');
  const fire = (type, x, y) => c.dispatchEvent(new PointerEvent(type, { clientX: x, clientY: y, button: ${button}, buttons: ${button === 0 ? 1 : 2}, pointerId: 1, bubbles: true, shiftKey: ${shift} }));
  fire('pointerdown', ${x0}, ${y0});
  for (let i = 1; i <= ${steps}; i++) {
    fire('pointermove', ${x0} + (${x1} - ${x0}) * i / ${steps}, ${y0} + (${y1} - ${y0}) * i / ${steps});
    await new Promise(r => setTimeout(r, 16));
  }
  return true;
})()`;

async function main() {
  const wsUrl = await getWs();
  ws = new WebSocket(wsUrl);
  await new Promise(r => ws.addEventListener('open', r));
  ws.addEventListener('message', (ev) => {
    const m = JSON.parse(ev.data);
    if (m.id && pending.has(m.id)) { const p = pending.get(m.id); pending.delete(m.id); m.error ? p.rej(new Error(JSON.stringify(m.error))) : p.res(m.result); }
  });
  await send('Page.enable');
  await send('Runtime.enable');
  await send('Emulation.setDeviceMetricsOverride', { width: 1440, height: 900, deviceScaleFactor: 1, mobile: false });

  const which = process.argv[2] || 'all';

  if (which === 'all' || which === 'ball') {
    await send('Page.navigate', { url: 'http://127.0.0.1:8123/index.html?mode=0&probe=1' });
    await sleep(2500);
    await shot('/workspace/hermes/cache/scratch/d_ball_0.png');
    // gather: hold near right side for 2s
    await evalJs(drag(1150, 300, 1000, 380, 2).replace("fire('pointerdown', 1150, 300);", "fire('pointerdown', 1150, 300); await new Promise(r=>setTimeout(r,100));"), true);
    await evalJs(`(async () => { const c=document.querySelector('#gl'); const fire=(t,x,y)=>c.dispatchEvent(new PointerEvent(t,{clientX:x,clientY:y,button:0,buttons:1,pointerId:1,bubbles:true})); for(let i=0;i<80;i++){ fire('pointermove', 1000+Math.sin(i*0.2)*40, 380+Math.cos(i*0.2)*30); await new Promise(r=>setTimeout(r,16)); } return document.querySelector('#progress-label').textContent; })()`, true)
      .then(v => console.log('after gather hud:', v));
    await shot('/workspace/hermes/cache/scratch/d_ball_1.png');
    // drag to pit centre and release
    await evalJs(`(async () => { const c=document.querySelector('#gl'); const fire=(t,x,y)=>c.dispatchEvent(new PointerEvent(t,{clientX:x,clientY:y,button:0,buttons:0,pointerId:1,bubbles:true})); for(let i=0;i<40;i++){ fire('pointermove', 1000+(720-1000)*i/40, 380+(360-380)*i/40); await new Promise(r=>setTimeout(r,16)); } fire('pointerup', 720, 360); return true; })()`, true);
    await sleep(900);
    await shot('/workspace/hermes/cache/scratch/d_ball_2.png');
    console.log('hud after pour:', await evalJs(`document.querySelector('#progress-label').textContent`));
  }

  if (which === 'all' || which === 'sand') {
    await send('Page.navigate', { url: 'http://127.0.0.1:8123/index.html?mode=1&probe=1' });
    await sleep(2200);
    await shot('/workspace/hermes/cache/scratch/d_sand_0.png');
    for (const [x0, y0, x1, y1] of [[300, 240, 1120, 480], [320, 300, 1100, 540], [360, 620, 1080, 660]]) {
      await evalJs(drag(x0, y0, x1, y1, 40), true);
      await evalJs(`(async () => { const c=document.querySelector('#gl'); c.dispatchEvent(new PointerEvent('pointerup',{clientX:${x1},clientY:${y1},button:0,buttons:0,pointerId:1,bubbles:true})); return true; })()`, true);
    }
    await sleep(500);
    // rings around the stone at roughly world (1.55, 0.60) -> compute from screen mapping in page
    await evalJs(`(async () => { const c=document.querySelector('#gl'); const fire=(t,x,y)=>c.dispatchEvent(new PointerEvent(t,{clientX:x,clientY:y,button:0,buttons:1,pointerId:1,bubbles:true}));
      const cx=880, cy=520; fire('pointerdown', cx+60, cy); for(let i=0;i<=60;i++){ const a=i/60*Math.PI*2; fire('pointermove', cx+Math.cos(a)*60, cy+Math.sin(a)*60*0.9); await new Promise(r=>setTimeout(r,16)); } fire('pointerup', cx+60, cy); return true; })()`, true);
    await sleep(600);
    await shot('/workspace/hermes/cache/scratch/d_sand_1.png');
    console.log('page errors:', await evalJs(`(() => { const p=document.querySelector('pre'); return p ? p.textContent : 'none'; })()`));
  }
  ws.close();
  chrome.kill();
}
main().catch((e) => { console.error(e); chrome.kill(); process.exit(1); });
