// Renders the app icons, menu logo and link-sharing image into public/ with headless Edge (or Chrome).
// Run: node design/render.mjs   (Windows; needs Edge or Chrome installed, and internet for the web fonts)
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const here = path.dirname(fileURLToPath(import.meta.url));
const pub = path.join(here, '..', 'public');
const browser = ['C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe', 'C:/Program Files/Google/Chrome/Application/chrome.exe']
  .find(p => fs.existsSync(p));
if (!browser) throw new Error('Edge or Chrome not found');

// Source art: design/logo.png (the film-strip chain logo, transparent) and design/favicon.ico (hand-tuned small sizes).
fs.copyFileSync(path.join(here, 'favicon.ico'), path.join(pub, 'favicon.ico'));
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'mcg-'));
const logo = pathToFileURL(path.join(here, 'logo.png')).href;
const page = (name, body) => { const f = path.join(tmp, name + '.html'); fs.writeFileSync(f, `<!DOCTYPE html><html><body style="margin:0;overflow:hidden;background:transparent">${body}</body></html>`); return pathToFileURL(f).href; };
// The logo on the game's dark purple tile. radius: rounded corners (0 = full-bleed for Apple), size: how much of the tile it fills.
const tile = (name, radius, size) => page(name, `<div style="width:100vw;height:100vh;border-radius:${radius}%;background:radial-gradient(circle at 50% 30%,#4a1670,#1c0b33 60%,#0a0713);display:grid;place-items:center"><img src="${logo}" style="width:${size}%;height:${size}%;filter:drop-shadow(0 0 4vw rgba(255,61,129,.35))"></div>`);
const rounded = tile('rounded', 22, 86), bleed = tile('bleed', 0, 82), maskable = tile('maskable', 0, 66);
const bare = page('bare', `<img src="${logo}" style="display:block;width:100vw;height:100vh">`);

const jobs = [
  [bare, 300, 300, 'logo.png'],
  [pathToFileURL(path.join(here, 'og.html')).href, 1200, 630, 'og-image.jpg'],
  [rounded, 192, 192, 'icon-192.png'], [rounded, 512, 512, 'icon-512.png'],
  [maskable, 512, 512, 'icon-maskable-512.png'],
  [bleed, 180, 180, 'apple-touch-icon.png'],
];
// Preview mode, for design work: node design/render.mjs preview <page.html> <width> <height> <out.png>
const [mode, pv, pw, ph, pout] = process.argv.slice(2);
if (mode === 'preview') jobs.splice(0, jobs.length, [pathToFileURL(path.resolve(pv)).href, +pw, +ph, path.resolve(pout)]);

const port = 9300 + Math.floor(Math.random() * 500);
const proc = spawn(browser, ['--headless=new', '--disable-gpu', '--hide-scrollbars', `--remote-debugging-port=${port}`, `--user-data-dir=${path.join(tmp, 'profile')}`, 'about:blank'], { stdio: 'ignore' });
let ws, id = 0; const waiting = new Map(), events = [];
const send = (method, params = {}) => new Promise(res => { const i = ++id; waiting.set(i, res); ws.send(JSON.stringify({ id: i, method, params })); });
const sleep = ms => new Promise(r => setTimeout(r, ms));
try {
  let targets;
  for (let i = 0; i < 50 && !targets; i++) { try { targets = await (await fetch(`http://127.0.0.1:${port}/json/list`)).json(); } catch { await sleep(200); } }
  const target = targets.find(t => t.type === 'page');
  ws = new WebSocket(target.webSocketDebuggerUrl);
  await new Promise(r => ws.addEventListener('open', r));
  ws.addEventListener('message', e => { const m = JSON.parse(e.data); if (m.id && waiting.has(m.id)) { waiting.get(m.id)(m.result || m.error); waiting.delete(m.id); } else events.push(m); });
  await send('Page.enable');
  await send('Emulation.setDefaultBackgroundColorOverride', { color: { r: 0, g: 0, b: 0, a: 0 } });
  for (const [url, w, h, out] of jobs) {
    await send('Emulation.setDeviceMetricsOverride', { width: w, height: h, deviceScaleFactor: 1, mobile: false });
    await send('Page.navigate', { url });
    await sleep(300);
    await send('Runtime.evaluate', { expression: 'document.fonts.ready.then(() => new Promise(r => setTimeout(r, 400)))', awaitPromise: true });
    const jpg = out?.endsWith('.jpg');
    const shot = await send('Page.captureScreenshot', { format: jpg ? 'jpeg' : 'png', ...(jpg ? { quality: 90 } : {}), clip: { x: 0, y: 0, width: w, height: h, scale: 1 } });
    const buf = Buffer.from(shot.data, 'base64');
    if (out) { fs.writeFileSync(path.isAbsolute(out) ? out : path.join(pub, out), buf); console.log(`${out}  ${w}x${h}  ${buf.length} bytes`); }
  }
} finally {
  try { ws?.close(); } catch {}
  proc.kill();
}
