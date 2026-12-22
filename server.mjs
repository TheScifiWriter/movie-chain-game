// Local server: serves public/ and the /api routes. `npm start`, then open http://localhost:3000
// Online, the same /api routes run as a Netlify function (netlify/functions/api.mjs).
import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import { root } from './lib/env.mjs';
import { createGame, handle } from './lib/game.mjs';
import { createRooms } from './lib/rooms.mjs';
import names from './lib/names.mjs';

const PORT = process.env.PORT || 3000;
if (!process.env.TMDB_API_KEY) { console.error('Missing TMDB_API_KEY in .env'); process.exit(1); }
const game = createGame({ apiKey: process.env.TMDB_API_KEY, names });

// Leaderboard in a local JSON file (online it lives in Netlify Blobs).
const file = path.join(root, 'data', 'leaderboard.json');
const read = () => { try { return JSON.parse(fs.readFileSync(file, 'utf8')); } catch { return {}; } };
const store = {
  async keys() { return Object.keys(read()); },
  async get(k) { return read()[k] ?? null; },
  async put(k, v) { const d = read(); d[k] = v; fs.mkdirSync(path.dirname(file), { recursive: true }); fs.writeFileSync(file, JSON.stringify(d)); },
};

// Multiplayer rooms live in memory locally (online: Netlify Blobs). The etag is a write counter.
const roomMem = new Map();
store.room = {
  async get(code) { const e = roomMem.get(code); return e ? { data: structuredClone(e.data), etag: String(e.n) } : null; },
  async put(code, data, etag) {
    const e = roomMem.get(code);
    if (etag === null ? e : (!e || String(e.n) !== etag)) return false;
    roomMem.set(code, { data: structuredClone(data), n: (e?.n || 0) + 1 }); return true;
  },
};
const rooms = createRooms({ game, names, store });

const types = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript', '.css': 'text/css', '.svg': 'image/svg+xml', '.json': 'application/json', '.png': 'image/png', '.ico': 'image/x-icon', '.webmanifest': 'application/manifest+json' };
const pub = path.join(root, 'public');

http.createServer(async (req, res) => {
  const u = new URL(req.url, 'http://localhost');
  if (u.pathname.startsWith('/api/')) {
    const body = req.method === 'POST' ? await new Promise(r => { let b = ''; req.on('data', c => { b += c; if (b.length > 1e6) req.destroy(); }); req.on('end', () => r(b)); }) : undefined;
    const r = await handle(new Request('http://localhost' + req.url, { method: req.method, body, headers: { 'content-type': 'application/json' } }), { game, store, rooms });
    res.writeHead(r.status, Object.fromEntries(r.headers));
    return res.end(await r.text());
  }
  const f = path.join(pub, path.normalize(decodeURIComponent(u.pathname === '/' ? '/index.html' : u.pathname)));
  if (!f.startsWith(pub)) { res.writeHead(403); return res.end(); }
  fs.readFile(f, (e, b) => {
    if (e) { res.writeHead(404); return res.end('Not found'); }
    res.writeHead(200, { 'Content-Type': types[path.extname(f)] || 'application/octet-stream' });
    res.end(b);
  });
}).listen(PORT, () => console.log(`The Movie Chain Game: http://localhost:${PORT}`));
