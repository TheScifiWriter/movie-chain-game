// Netlify function: every /api/* request runs here. TMDB_API_KEY is a secret env var set in Netlify,
// so it stays on the server. The shared leaderboard is stored in Netlify Blobs.
import { getStore } from '@netlify/blobs';
import { createGame, handle } from '../../lib/game.mjs';
import names from '../../lib/names.mjs';

let game;
const blobs = () => getStore('leaderboard');
const store = {
  async keys() { const { blobs: b } = await blobs().list(); return b.map(x => x.key); },
  async get(k) { return blobs().get(k, { type: 'json' }); },
  async put(k, v) { await blobs().setJSON(k, v); },
};

export default async (req) => {
  const apiKey = Netlify.env.get('TMDB_API_KEY');
  if (!apiKey) return Response.json({ error: 'Server is missing TMDB_API_KEY' }, { status: 503 });
  game ||= createGame({ apiKey, names });
  return handle(req, { game, store });
};

export const config = {
  path: '/api/*',
  rateLimit: { windowLimit: 240, windowSize: 60, aggregateBy: ['ip', 'domain'] },
};
