// Builds public/pool.json: the deck of starting movies and actors.
// Movies: the most-voted feature films on TMDB. Actors: people billed near the top of those films.
// Run with `npm run pool` (needs TMDB_API_KEY in .env). The output is public TMDB data, safe to commit.
import fs from 'node:fs';
import path from 'node:path';
import { root } from '../lib/env.mjs';

const KEY = process.env.TMDB_API_KEY;
if (!KEY) { console.error('Missing TMDB_API_KEY'); process.exit(1); }
const BAD = [99, 10770];
const MOVIE_PAGES = 25; // 20 per page

async function tmdb(p, q = {}) {
  const u = new URL('https://api.themoviedb.org/3' + p);
  u.searchParams.set('api_key', KEY);
  for (const k in q) u.searchParams.set(k, q[k]);
  for (let i = 0; ; i++) {
    const r = await fetch(u);
    if (r.ok) return r.json();
    if (i > 3) throw new Error(`TMDB ${r.status} ${p}`);
    await new Promise(s => setTimeout(s, 1000 * (i + 1)));
  }
}
async function pmap(list, n, fn) {
  const out = []; let i = 0;
  await Promise.all(Array.from({ length: n }, async () => { while (i < list.length) { const k = i++; out[k] = await fn(list[k]); } }));
  return out;
}

const pages = await pmap([...Array(MOVIE_PAGES).keys()].map(i => i + 1), 5, page =>
  tmdb('/discover/movie', { sort_by: 'vote_count.desc', include_adult: 'false', page }));
const movies = pages.flatMap(p => p.results)
  .filter(m => m.poster_path && !(m.genre_ids || []).some(g => BAD.includes(g)))
  .map(m => ({ id: m.id, type: 'movie', name: m.title, img: m.poster_path, sub: (m.release_date || '').slice(0, 4), anim: (m.genre_ids || []).includes(16) }));

// Count how often each actor is top-billed across the top movies.
const tally = new Map();
await pmap(movies.filter(m => !m.anim).slice(0, 350), 8, async m => {
  const c = await tmdb(`/movie/${m.id}/credits`);
  for (const p of c.cast) {
    if (p.order > 3 || !p.profile_path || p.known_for_department !== 'Acting') continue;
    const t = tally.get(p.id) || { id: p.id, type: 'person', name: p.name, img: p.profile_path, sub: 'Actor', n: 0, lead: 0 };
    t.n++; if (p.order === 0) t.lead++;
    tally.set(p.id, t);
  }
});
const actors = [...tally.values()]
  .filter(a => a.n >= 2 || a.lead >= 1)
  .sort((a, b) => b.n - a.n)
  .map(({ n, lead, ...a }) => a);

fs.writeFileSync(path.join(root, 'public', 'pool.json'), JSON.stringify({ built: new Date().toISOString().slice(0, 10), movie: movies.map(({ anim, ...m }) => m), person: actors }));
console.log(`pool.json: ${movies.length} movies, ${actors.length} actors`);
