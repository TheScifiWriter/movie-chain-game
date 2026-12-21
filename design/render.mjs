// Renders the favicon set and the link-sharing image into public/ with headless Edge (or Chrome).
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

// Icon variants: rounded with transparent corners (favicons), full-bleed (Apple), padded full-bleed (Android maskable).
const svg = fs.readFileSync(path.join(here, 'icon.svg'), 'utf8');
fs.writeFileSync(path.join(pub, 'icon.svg'), svg);
// The site logo: the same mark without its tile, cropped close.
fs.writeFileSync(path.join(pub, 'logo.svg'), svg.replace(/<rect class="plate"[^>]*\/>\s*/, '').replace('viewBox="0 0 512 512"', 'viewBox="36 36 440 440"'));
const full = svg.replace('rx="112"', 'rx="0"');
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'mcg-'));
const page = (name, body) => { const f = path.join(tmp, name + '.html'); fs.writeFileSync(f, `<!DOCTYPE html><html><body style="margin:0;overflow:hidden;background:transparent">${body}</body></html>`); return pathToFileURL(f).href; };
const fit = s => s.replace('<svg ', '<svg style="display:block;width:100vw;height:100vh" ');
const rounded = page('rounded', fit(svg));
// Tiny favicons: no sprocket holes (they turn to mush at 16-48 px).
const plain = svg.split(/\r?\n/).filter(l => !l.includes('stroke-dasharray')).join('\n');
const small = page('small', fit(plain));
const bleed = page('bleed', fit(full));
const maskable = page('maskable', `<div style="width:100vw;height:100vh;background:#1c0b33;display:grid;place-items:center">${full.replace('<svg ', '<svg style="width:80vw;height:80vw" ')}</div>`);

const jobs = [
  [pathToFileURL(path.join(here, 'og.html')).href, 1200, 630, 'og-image.jpg'],
  [small, 16, 16, null, 'f16'], [small, 32, 32, null, 'f32'], [small, 48, 48, null, 'f48'],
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
  const icoParts = {};
  for (const [url, w, h, out, key] of jobs) {
    await send('Emulation.setDeviceMetricsOverride', { width: w, height: h, deviceScaleFactor: 1, mobile: false });
    await send('Page.navigate', { url });
    await sleep(300);
    await send('Runtime.evaluate', { expression: 'document.fonts.ready.then(() => new Promise(r => setTimeout(r, 400)))', awaitPromise: true });
    const jpg = out?.endsWith('.jpg');
    const shot = await send('Page.captureScreenshot', { format: jpg ? 'jpeg' : 'png', ...(jpg ? { quality: 90 } : {}), clip: { x: 0, y: 0, width: w, height: h, scale: 1 } });
    const buf = Buffer.from(shot.data, 'base64');
    if (out) { fs.writeFileSync(path.isAbsolute(out) ? out : path.join(pub, out), buf); console.log(`${out}  ${w}x${h}  ${buf.length} bytes`); }
    if (key) icoParts[w] = buf;
  }
  // favicon.ico with 16, 32 and 48 px PNGs inside.
  const sizes = mode === 'preview' ? [] : [16, 32, 48], head = Buffer.alloc(6 + 16 * sizes.length);
  head.writeUInt16LE(0, 0); head.writeUInt16LE(1, 2); head.writeUInt16LE(sizes.length, 4);
  let offset = head.length;
  sizes.forEach((s, i) => {
    const e = 6 + 16 * i, png = icoParts[s];
    head.writeUInt8(s, e); head.writeUInt8(s, e + 1); head.writeUInt16LE(1, e + 4); head.writeUInt16LE(32, e + 6);
    head.writeUInt32LE(png.length, e + 8); head.writeUInt32LE(offset, e + 12); offset += png.length;
  });
  if (sizes.length) fs.writeFileSync(path.join(pub, 'favicon.ico'), Buffer.concat([head, ...sizes.map(s => icoParts[s])]));
  if (sizes.length) console.log('favicon.ico  16/32/48');
} finally {
  try { ws?.close(); } catch {}
  proc.kill();
}
