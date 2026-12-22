// Netlify function: every /api/* request runs here. TMDB_API_KEY is a secret env var set in Netlify,
// so it stays on the server. The shared leaderboard is stored in Netlify Blobs.
import { getStore } from '@netlify/blobs';
import { createGame, handle } from '../../lib/game.mjs';
import { createRooms } from '../../lib/rooms.mjs';
import names from '../../lib/names.mjs';

let game, rooms;
const blobs = () => getStore('scores'); // cleared 2026-12-21: the old 'leaderboard' store is kept but no longer read
const store = {
  async keys() { const { blobs: b } = await blobs().list(); return b.map(x => x.key); },
  async get(k) { return blobs().get(k, { type: 'json' }); },
  async put(k, v) { await blobs().setJSON(k, v); },
  // Multiplayer rooms: strongly consistent reads and conditional writes, so every phone sees the latest move
  // and two moves at once can't overwrite each other.
  room: {
    async get(code) { const r = await getStore({ name: 'rooms', consistency: 'strong' }).getWithMetadata(code, { type: 'json' }); return r ? { data: r.data, etag: r.etag } : null; },
    async put(code, data, etag) {
      const r = await getStore({ name: 'rooms', consistency: 'strong' }).setJSON(code, data, etag ? { onlyIfMatch: etag } : { onlyIfNew: true });
      return r?.modified !== false;
    },
  },
};

export default async (req) => {
  const apiKey = Netlify.env.get('TMDB_API_KEY');
  if (!apiKey) return Response.json({ error: 'Server is missing TMDB_API_KEY' }, { status: 503 });
  game ||= createGame({ apiKey, names });
  rooms ||= createRooms({ game, names, store });
  return handle(req, { game, store, rooms });
};

export const config = {
  path: '/api/*',
  rateLimit: { windowLimit: 600, windowSize: 60, aggregateBy: ['ip', 'domain'] },
};
