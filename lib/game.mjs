// Core game logic, shared by the local server (server.mjs) and the Netlify function.
// Everything that touches TMDB happens here, on the server, so the API key never reaches the browser.

const BAD_GENRES = [99, 10770]; // documentary, TV movie
const MAX_PER_LINK = 1000;      // (100 base + 100 speed bonus) x combo 5
const year = d => (d || '').slice(0, 4);
const today = () => new Date().toISOString().slice(0, 10);

// ---------- text matching ----------
export const norm = s => String(s || '').toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '')
  .replace(/&/g, 'and').replace(/[^a-z0-9]/g, '');
// All the forms a name can take that should count as "the same": no leading article, no year.
function forms(s, typed = false) {
  const raw = String(s || '').trim();
  const noYear = !typed ? raw : raw.replace(/\s*[(\[]?\b(18|19|20)\d{2}[)\]]?\s*$/, '');
  const out = new Set();
  for (const v of [raw, noYear]) {
    const n = norm(v);
    if (!n) continue;
    out.add(n);
    const art = norm(v.replace(/^\s*(the|a|an)\s+/i, ''));
    if (art) out.add(art);
  }
  return out;
}
const sameName = (typedForms, names) => names.some(n => [...forms(n)].some(f => typedForms.has(f)));
function lev(a, b) {
  if (a === b) return 0;
  const m = a.length, n = b.length; if (!m || !n) return m || n;
  let prev = Array.from({ length: n + 1 }, (_, j) => j);
  for (let i = 1; i <= m; i++) {
    const cur = [i];
    for (let j = 1; j <= n; j++) cur[j] = Math.min(prev[j] + 1, cur[j - 1] + 1, prev[j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1));
    prev = cur;
  }
  return prev[n];
}
function similarity(typed, name) {
  const a = norm(typed), best = [...forms(name)].map(b => 1 - lev(a, b) / Math.max(a.length, b.length));
  return Math.max(...best);
}

export function createGame({ apiKey, fetchImpl = fetch }) {
  if (!apiKey) throw new Error('Missing TMDB_API_KEY');
  const cache = new Map();
  async function tmdb(p, q = {}) {
    const u = new URL('https://api.themoviedb.org/3' + p);
    u.searchParams.set('api_key', apiKey);
    for (const k in q) u.searchParams.set(k, q[k]);
    const ck = p + '?' + new URLSearchParams(q);
    if (cache.has(ck)) return cache.get(ck);
    const pr = (async () => {
      for (let i = 0; ; i++) {
        const r = await fetchImpl(u);
        if (r.ok) return r.json();
        if (r.status === 404) { const e = new Error('not found'); e.status = 404; throw e; }
        if (i >= 2 || r.status !== 429 && r.status < 500) throw new Error('TMDB ' + r.status);
        await new Promise(s => setTimeout(s, 600 * (i + 1)));
      }
    })();
    cache.set(ck, pr);
    pr.catch(() => cache.delete(ck));
    if (cache.size > 3000) cache.delete(cache.keys().next().value);
    return pr;
  }

  const movieOk = m => !(m.genre_ids || []).some(g => BAD_GENRES.includes(g));
  const asMovie = m => ({ id: m.id, type: 'movie', name: m.title, img: m.poster_path || null, sub: year(m.release_date) });
  const asPerson = p => ({ id: p.id, type: 'person', name: p.name, img: p.profile_path || null, sub: 'Actor' });

  // Everything connected to an item: for a movie its cast, for an actor their films.
  async function credits(type, id) {
    id = +id;
    if (type === 'movie') {
      const j = await tmdb(`/movie/${id}/credits`);
      const list = j.cast.filter(c => !/archive footage/i.test(c.character || '')).map(c => ({
        ...asPerson(c), order: c.order, pop: c.popularity || 0,
        self: /\b(self|himself|herself)\b/i.test(c.character || ''), uncredited: /uncredited/i.test(c.character || ''),
      }));
      return finish(list);
    }
    const j = await tmdb(`/person/${id}/movie_credits`);
    const list = j.cast.filter(m => movieOk(m) && !/archive footage/i.test(m.character || '')).map(m => ({
      ...asMovie(m), alt: m.original_title && m.original_title !== m.title ? [m.original_title] : [],
      order: m.order ?? 99, pop: m.popularity || 0, votes: m.vote_count || 0, date: m.release_date || '',
      self: /\b(self|himself|herself)\b/i.test(m.character || ''), uncredited: /uncredited/i.test(m.character || ''),
    }));
    return finish(list);
  }
  function finish(list) {
    const byId = new Map();
    for (const it of list) if (!byId.has(it.id)) byId.set(it.id, it); // a person can appear twice (two roles)
    return { byId, list: [...byId.values()] };
  }

  // Well-known connections first, for the game's next pick and for hints.
  function ranked(c, exclude) {
    const t = today(), out = c.list.filter(x => !exclude.has(x.type + x.id) && !x.self && !x.uncredited);
    if (out[0]?.type === 'movie') {
      const good = out.filter(m => m.date && m.date <= t && m.votes >= 150 && m.order <= 12 && m.img);
      return (good.length ? good : out.filter(m => m.date && m.date <= t)).sort((a, b) => b.votes - a.votes);
    }
    const good = out.filter(p => p.order <= 8 && p.img);
    return (good.length ? good : out).sort((a, b) => (b.pop - a.pop) + (a.order - b.order) * 2);
  }
  const strip = ({ order, pop, votes, date, alt, self, uncredited, fame, ...it }) => it;
  const clean = ({ alt, fame, ...it }) => it;

  async function search(type, q, limit = 8) {
    q = String(q || '').trim().slice(0, 80);
    if (!q) return [];
    if (type === 'movie') {
      const j = await tmdb('/search/movie', { query: q, include_adult: 'false' });
      return j.results.filter(movieOk).sort((a, b) => score(b) - score(a)).slice(0, limit)
        .map(m => ({ ...asMovie(m), alt: m.original_title !== m.title ? [m.original_title] : [], fame: m.vote_count || 0 }));
    }
    const j = await tmdb('/search/person', { query: q, include_adult: 'false' });
    // Famous people first, so "jamie fox" lists Jamie Foxx above a little-known Jamie Fox.
    return j.results.filter(p => p.known_for_department === 'Acting')
      .sort((a, b) => (b.popularity || 0) - (a.popularity || 0)).slice(0, limit)
      .map(p => ({ ...asPerson(p), fame: (p.popularity || 0) * 100 }));
  }
  // TMDB's movie search ranks loosely; nudge popular, well-voted films up so "Dune" finds the famous one.
  const score = m => Math.log10(1 + (m.vote_count || 0)) * 2 + Math.log10(1 + (m.popularity || 0));

  async function akas(id) {
    try { const j = await tmdb(`/person/${+id}`); return [j.name, ...(j.also_known_as || [])]; } catch { return []; }
  }

  async function pickNext(item, exclude) {
    const r = ranked(await credits(item.type, item.id), exclude);
    if (!r.length) return null;
    const top = r.slice(0, item.type === 'person' ? 10 : 6);
    return strip(top[Math.floor(Math.random() * top.length)]);
  }
  async function hints(cur, exclude) {
    try { return ranked(await credits(cur.type, cur.id), exclude).slice(0, 3).map(x => x.name); } catch { return []; }
  }

  // Judge one answer.
  // cur: {type,id,name}. chain: ["movie:603", "person:6384", ...]. Either pick {id,name} (autocomplete / "did you mean" yes) or text.
  async function answer({ cur, chain = [], pick, text }) {
    const want = cur.type === 'movie' ? 'person' : 'movie';
    const exclude = new Set(chain.map(k => k.replace(':', '')));
    exclude.add(cur.type + cur.id);
    const conn = await credits(cur.type, cur.id);
    const typed = (pick?.name || text || '').trim();

    let found = null, real = null;
    if (pick?.id) {
      found = conn.byId.get(+pick.id) || null;
      if (!found) real = { id: +pick.id, type: want, name: typed };
    } else {
      if (!typed) return { status: 'unknown' };
      const tf = forms(typed, true);
      found = conn.list.find(x => sameName(tf, [x.name, ...(x.alt || [])])) || null;
      if (!found) {
        const res = await search(want, typed);
        let exact = res.filter(r => sameName(tf, [r.name, ...(r.alt || [])]));
        if (!exact.length && want === 'person') {
          // Name changes and stage names: Ellen Page -> Elliot Page.
          for (const r of res.slice(0, 3)) if (sameName(tf, await akas(r.id))) exact.push(r);
        }
        found = exact.map(r => conn.byId.get(r.id)).find(Boolean) || null;
        if (!found && exact.length) {
          real = exact[0];
          // The typed name belongs to someone obscure, but a far better-known near-match exists:
          // ask instead of ending the game. Picked by fame only, never by whether it's connected.
          const fame = Math.max(...exact.map(e => e.fame || 0));
          const better = res.find(r => !exact.includes(r) && r.fame > fame * 4 + 50 && similarity(typed, r.name) >= 0.8);
          if (better) return { status: 'suggest', item: clean(better) };
        }
        if (!found && !real) {
          const sug = await suggest(want, typed, res);
          return sug ? { status: 'suggest', item: clean(sug) } : { status: 'unknown' };
        }
      }
    }

    if (!found) return { status: 'wrong', typed, item: real, hints: await hints(cur, exclude) };
    if (exclude.has(found.type + found.id)) return { status: 'used', item: strip(found) };
    exclude.add(found.type + found.id);
    const next = await pickNext(found, exclude);
    return { status: 'match', item: strip(found), next };
  }

  // A near-miss spelling: find what the player probably meant. Never looks at the connected list,
  // so a suggestion can't hint at the right answer.
  async function suggest(type, typed, first) {
    let cands = first.slice();
    const words = typed.split(/\s+/).filter(w => w.length >= 3).sort((a, b) => b.length - a.length).slice(0, 2);
    if (words.length > 1 || !cands.length) {
      for (const r of await Promise.all(words.map(w => search(type, w, 20).catch(() => [])))) cands.push(...r);
    }
    const tn = norm(typed);
    let best = null, bs = 0;
    for (const c of cands) {
      let s = similarity(typed, c.name);
      if (tn.length >= 4 && [...forms(c.name)].some(f => f.startsWith(tn))) s = Math.max(s, 0.8);
      if (s > bs) { bs = s; best = c; }
    }
    if (!best || bs < 0.7) return null;
    return best;
  }

  async function details(type, id) {
    if (type === 'movie') { const m = await tmdb(`/movie/${+id}`); return asMovie(m); }
    const p = await tmdb(`/person/${+id}`); return asPerson(p);
  }

  // Check a finished chain before it goes on the shared leaderboard.
  // Returns the chain rebuilt from TMDB data (so names and pictures can't be faked).
  async function verifyChain(keys) {
    if (!Array.isArray(keys) || keys.length < 2 || keys.length > 401) return null;
    const items = keys.map(k => { const m = /^(movie|person):(\d+)$/.exec(k); return m && { type: m[1], id: +m[2] }; });
    if (items.some(x => !x) || new Set(keys).size !== keys.length) return null;
    for (let i = 1; i < items.length; i++) if (items[i].type === items[i - 1].type) return null;
    const out = [await details(items[0].type, items[0].id)];
    for (let i = 1; i < items.length; i++) {
      const c = await credits(items[i - 1].type, items[i - 1].id);
      const hit = c.byId.get(items[i].id);
      if (!hit) return null;
      out.push(strip(hit));
    }
    return out;
  }

  return { search: (t, q) => search(t, q, 6).then(r => r.map(clean)), answer, verifyChain, credits, hints };
}

// ---------- leaderboard ----------
const BLOCK = /(fuck|shit|cunt|nigg|fag|bitch|rape|nazi|hitler|whore|slut|dick|cock|pussy|retard)/i;
export function cleanName(s) {
  let n = String(s || '').replace(/[\u0000-\u001f<>]/g, '').replace(/\s+/g, ' ').trim().slice(0, 18);
  if (!n || BLOCK.test(n.replace(/[^a-z]/gi, ''))) n = 'Anonymous';
  return n;
}
export async function submitScore(game, store, body) {
  const score = Math.floor(+body.score);
  const chain = await game.verifyChain(body.chain);
  if (!chain) return { status: 400, data: { error: 'That chain did not check out.' } };
  const links = Math.floor(chain.length / 2); // start, you, game, you, game...
  if (!(score >= links * 100 && score <= links * MAX_PER_LINK)) return { status: 400, data: { error: 'Score does not match the chain.' } };
  const entry = { name: cleanName(body.name), score, links, start: chain[0].name, t: Date.now(), chain };
  const key = `${String(1e9 - score).padStart(10, '0')}-${String(entry.t)}-${Math.random().toString(36).slice(2, 8)}`;
  await store.put(key, entry);
  const keys = await store.keys();
  return { status: 200, data: { ok: true, rank: keys.sort().indexOf(key) + 1 } };
}
export async function topScores(store, n = 30) {
  const keys = (await store.keys()).sort().slice(0, n);
  const rows = await Promise.all(keys.map(k => store.get(k).catch(() => null)));
  return rows.filter(Boolean);
}

// ---------- HTTP routing (web Request -> Response), used by both hosts ----------
export async function handle(req, { game, store }) {
  const u = new URL(req.url);
  const route = u.pathname.replace(/^\/api\//, '').replace(/\/$/, '');
  const q = Object.fromEntries(u.searchParams);
  const json = (data, status = 200, cache) => new Response(JSON.stringify(data), {
    status, headers: { 'content-type': 'application/json; charset=utf-8', 'cache-control': cache || 'no-store' },
  });
  try {
    if (route === 'search' && req.method === 'GET') {
      const type = q.type === 'movie' ? 'movie' : 'person';
      return json(await game.search(type, q.q), 200, 'public, max-age=3600');
    }
    if (route === 'answer' && req.method === 'POST') {
      const b = await req.json();
      const cur = b.cur && { type: b.cur.type === 'movie' ? 'movie' : 'person', id: +b.cur.id };
      if (!cur || !cur.id) return json({ error: 'bad request' }, 400);
      const pick = b.pick && +b.pick.id ? { id: +b.pick.id, name: String(b.pick.name || '').slice(0, 120) } : null;
      const chain = Array.isArray(b.chain) ? b.chain.slice(0, 401).map(String) : [];
      return json(await game.answer({ cur, chain, pick, text: String(b.text || '').slice(0, 120) }));
    }
    if (route === 'scores' && req.method === 'GET') return json(await topScores(store));
    if (route === 'scores' && req.method === 'POST') {
      const r = await submitScore(game, store, await req.json());
      return json(r.data, r.status);
    }
    return json({ error: 'not found' }, 404);
  } catch (e) {
    console.error(route, e);
    return json({ error: 'upstream' }, 502);
  }
}
