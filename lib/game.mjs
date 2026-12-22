// Core game logic, shared by the local server (server.mjs) and the Netlify function.
// Everything that touches TMDB happens here, on the server, so the API key never reaches the browser.

const BAD_GENRES = [99, 10770]; // documentary, TV movie
const MAX_PER_LINK = 1000;      // (100 base + 100 speed bonus) x combo 5
const year = d => (d || '').slice(0, 4);
const NUMS = { one: 1, two: 2, three: 3, four: 4, five: 5, six: 6, seven: 7, eight: 8, nine: 9, ten: 10, ii: 2, iii: 3, iv: 4, v: 5, vi: 6, vii: 7, viii: 8, ix: 9, x: 10 };
const ROMAN = [, 'I', 'II', 'III', 'IV', 'V', 'VI', 'VII', 'VIII', 'IX', 'X'];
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

export function createGame({ apiKey, names = { movie: [], person: [] }, fetchImpl = fetch }) {
  if (!apiKey) throw new Error('Missing TMDB_API_KEY');
  // Typo dictionary of famous titles and people (lib/names.mjs).
  const dict = {
    movie: names.movie.map(([id, name, orig, sub, img, fame]) => ({ id, type: 'movie', name, img, sub, fame, alt: orig ? [orig] : [] })),
    person: names.person.map(([id, name, img, fame]) => ({ id, type: 'person', name, img, sub: 'Actor', fame })),
  };
  // Star power (lib/names.mjs): how often someone was billed near the top of a big film.
  const star = new Map(names.person.map(p => [p[0], p[4] || 0]));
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
    // Faces most people know first: star power, with a nudge for top billing; TMDB popularity breaks ties
    // (and ranks people outside the dictionary, who all come after those in it).
    const good = out.filter(p => p.order <= 8 && p.img);
    const fame = p => (star.get(p.id) || 0) * (p.order <= 2 ? 1.15 : 1) + Math.min(p.pop, 50) / 100;
    return (good.length ? good : out).sort((a, b) => fame(b) - fame(a) || a.order - b.order);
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

  // Sequels don't link: two movies in the same TMDB collection (Ice Age 1-5, The Matrix trilogy...)
  // can't sit either side of one actor. Different series in one franchise (Thor, Iron Man) are fine.
  async function seriesOf(movieId) {
    try { const m = await tmdb(`/movie/${+movieId}`); return { id: m.belongs_to_collection?.id || null, name: m.belongs_to_collection?.name || '', title: m.title }; }
    catch { return { id: null, name: '', title: '' }; }
  }
  async function notSameSeries(list, series) {
    if (!series || !list.length || list[0].type !== 'movie') return list;
    const ids = await Promise.all(list.map(m => seriesOf(m.id).then(x => x.id)));
    return list.filter((m, i) => ids[i] !== series);
  }

  async function pickNext(item, exclude, avoidSeries) {
    let r = ranked(await credits(item.type, item.id), exclude);
    if (item.type === 'person') r = await notSameSeries(r.slice(0, 12), avoidSeries);
    if (!r.length) return null;
    const top = r.slice(0, item.type === 'person' ? 6 : 3); // person -> one of their 6 best-known films; movie -> one of its 3 best-known stars
    return strip(top[Math.floor(Math.random() * top.length)]);
  }
  async function hints(cur, exclude, avoidSeries) {
    try { return (await notSameSeries(ranked(await credits(cur.type, cur.id), exclude).slice(0, 8), avoidSeries)).slice(0, 3).map(x => x.name); }
    catch { return []; }
  }

  // Judge one answer.
  // cur: {type,id,name}. chain: ["movie:603", "person:6384", ...]. Either pick {id,name} (autocomplete / "did you mean" yes) or text.
  async function answer({ cur, chain = [], pick, text, noNext = false }) {
    const want = cur.type === 'movie' ? 'person' : 'movie';
    const exclude = new Set(chain.map(k => k.replace(':', '')));
    exclude.add(cur.type + cur.id);
    const conn = await credits(cur.type, cur.id);
    const typed = (pick?.name || text || '').trim();
    // The movie just before this actor in the chain (for the no-sequels rule).
    const prevKey = cur.type === 'person' ? [...chain].reverse().find(k => k.startsWith('movie:')) : null;
    const prev = prevKey ? seriesOf(prevKey.slice(6)) : Promise.resolve({ id: null });

    let found = null, real = null;
    if (pick?.id) {
      found = conn.byId.get(+pick.id) || null;
      if (!found) real = { id: +pick.id, type: want, name: typed };
    } else {
      if (!typed) return { status: 'unknown' };
      const tf = forms(typed, true);
      found = conn.list.find(x => sameName(tf, [x.name, ...(x.alt || [])])) || null;
      if (!found && want === 'movie' && norm(typed).length >= 4) {
        // "Sweeney Todd" for "Sweeney Todd: The Demon Barber of Fleet Street": the main title of exactly
        // one of their films counts. (Two or more, like "Avengers", go to the did-you-mean choices.)
        const main = n => n.split(/\s*:\s+|\s+[-–—]\s+/)[0];
        const hits = conn.list.filter(x => sameName(tf, [x.name, ...(x.alt || [])].map(main)));
        if (hits.length === 1) found = hits[0];
      }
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
          // "Spider-Man" is one film's exact title but also the name of a whole series: ask which one they mean.
          // Decided and listed by title and fame only, never by whether a film is connected.
          if (want === 'movie') {
            const fam = await family(typed, res, exact);
            if (fam.length) return { status: 'suggest', options: fam.map(clean) };
          }
          // The typed name belongs to someone obscure, but a far better-known near-match exists:
          // ask instead of ending the game. Picked by fame only, never by whether it's connected.
          const fame = Math.max(...exact.map(e => e.fame || 0));
          const better = (await suggest(want, typed, res, true)).filter(r => r.fame > fame * 4 + 50);
          if (better.length) return { status: 'suggest', options: [...better.slice(0, 3), exact[0]].map(clean) };
        }
        if (!found && !real) {
          const opts = await suggest(want, typed, res);
          return opts.length ? { status: 'suggest', options: opts.map(clean) } : { status: 'unknown' };
        }
      }
    }

    if (!found) return { status: 'wrong', typed, item: real, hints: await hints(cur, exclude, (await prev).id) };
    if (exclude.has(found.type + found.id)) return { status: 'used', item: strip(found) };
    if (found.type === 'movie') {
      const p = await prev;
      if (p.id && (await seriesOf(found.id)).id === p.id) return { status: 'sequel', item: strip(found), of: p.title };
    }
    exclude.add(found.type + found.id);
    if (noNext) return { status: 'match', item: strip(found) };   // multiplayer: players chain off each other
    // When the player names an actor, the game picks one of their films: not a sequel of the current movie.
    const avoid = found.type === 'person' ? (await seriesOf(cur.id)).id : null;
    const next = await pickNext(found, exclude, avoid);
    return { status: 'match', item: strip(found), next };
  }

  // "Ice Age 2", "Harry Potter 3", "Fast and Furious 7", "Rocky II": the Nth film of a series,
  // whatever its real title. Offered as a "did you mean" choice, so a wrong guess costs nothing.
  async function numberedPart(typed) {
    const m = /^(.+?)(?:\s*(\d{1,2})|\s+(?:part\s+|chapter\s+)?(one|two|three|four|five|six|seven|eight|nine|ten|ii|iii|iv|v|vi|vii|viii|ix|x))\s*$/i.exec(typed.trim());
    if (!m) return null;
    const base = m[1].replace(/\s+(part|chapter|no\.?|#)$/i, '').trim();
    const n = m[2] ? +m[2] : NUMS[m[3].toLowerCase()];
    if (!n || norm(base).length < 3) return null;
    const words = s => s.split(/[\s:,.\-–—]+/).map(norm).filter(w => w && !['the', 'a', 'an', 'collection'].includes(w));
    const want = words(base);
    for (const r of (await search('movie', base, 5).catch(() => [])).slice(0, 3)) {
      const ser = await seriesOf(r.id);
      if (!ser.id) continue;
      const have = new Set(words(ser.name.replace(/\s+collection$/i, '')));
      if (!want.every(w => have.has(w)) && similarity(base, ser.name.replace(/\s+collection$/i, '')) < 0.85) continue;
      let parts;
      try { parts = (await tmdb(`/collection/${ser.id}`)).parts || []; } catch { return null; }
      parts = parts.filter(p => p.release_date && p.release_date <= today() && !(p.genre_ids || []).some(g => BAD_GENRES.includes(g)))
        .sort((a, b) => a.release_date.localeCompare(b.release_date));
      // A title that carries the number itself wins ("Rocky II"); otherwise go by release order.
      const tag = new RegExp(`\\b(${n}|${ROMAN[n] || n})\\b`, 'i');
      const p = parts.find(x => tag.test(x.title.replace(/^.*?(?=\S+$)/, ''))) || parts[n - 1];
      if (!p) return null;
      return { ...asMovie(p), alt: p.original_title !== p.title ? [p.original_title] : [], fame: p.vote_count || 0 };
    }
    return null;
  }

  // The well-known films that share a series name: "spiderman" -> Spider-Man, Spider-Man 2, Spider-Man: Homecoming,
  // The Amazing Spider-Man... Empty unless one of the exact-title films really has sequels among them, so ordinary
  // titles ("Home", "Heat") are still judged as typed.
  async function family(typed, found, exact) {
    const tf = forms(typed, true);
    const inFamily = name => {
      const w = name.split(/[^\p{L}\p{N}']+/u).map(norm).filter(Boolean);
      if (['the', 'a', 'an'].includes(w[0])) w.shift();
      // The series name starts the title, or follows one extra word ("Amazing").
      return (norm(typed).length >= 5 ? [0, 1] : [0]).some(from => w.some((_, i) => i >= from && tf.has(w.slice(from, i + 1).join(''))));
    };
    const all = new Map();
    for (const c of [...exact, ...found, ...dict.movie]) if (!all.has(c.id) && inFamily(c.name)) all.set(c.id, c);
    const exactIds = new Set(exact.map(e => e.id));
    const others = [...all.values()].filter(c => !exactIds.has(c.id) && c.fame >= 1000).sort((a, b) => b.fame - a.fame).slice(0, 12);
    if (!others.length) return [];
    const ids = async l => (await Promise.all(l.map(c => seriesOf(c.id)))).map(x => x.id).filter(Boolean);
    const mine = new Set(await ids(exact.slice(0, 4)));
    if (!(await ids(others)).some(id => mine.has(id))) return [];
    const known = exact.filter((e, i) => i === 0 || e.fame >= 1000);
    return [...known, ...others].sort((a, b) => b.fame - a.fame).slice(0, 10).sort((a, b) => String(a.sub).localeCompare(String(b.sub)));
  }

  // A near-miss spelling: find what the player probably meant, as up to 5 options.
  // Built only from TMDB search ranked by fame, never from the connected list, so the options
  // can't hint at the right answer. A name typed only in part ("Chris") gets no options for actors.
  async function suggest(type, typed, first, skipExact = false) {
    const words = typed.split(/\s+/).filter(w => w.length >= 3).sort((a, b) => b.length - a.length).slice(0, 2);
    const grab = qs => Promise.all(qs.map(q => search(type, q, 20).catch(() => []))).then(r => r.flat());
    const tf = forms(typed, true), tn = norm(typed), multiWord = typed.trim().split(/\s+/).length >= 2;
    const scored = new Map();
    const rate = cands => {
      for (const c of cands) {
        const names = [c.name, ...(c.alt || [])];
        if (skipExact && sameName(tf, names)) continue;
        if (c.fame < (type === 'movie' ? 20 : 200)) continue; // too obscure to be what they meant
        let s = Math.max(...names.map(n => similarity(typed, n)));
        if (type === 'movie') {
          // "Endgame" -> "Avengers: Endgame"; "Harry Potter" -> the Harry Potter films.
          const parts = names.flatMap(n => n.split(/\s*:\s+|\s+[-–—]\s+/));
          if (parts.length > names.length && sameName(tf, parts)) s = Math.max(s, 0.85);
          if (multiWord && tn.length >= 6 && names.some(n => [...forms(n)].some(f => f.startsWith(tn)))) s = Math.max(s, 0.85);
        }
        if (s >= 0.75 && !(scored.get(c.id)?.s >= s)) scored.set(c.id, { c, s });
      }
    };
    rate([...first, ...await grab([typed, ...words]), ...dict[type]]);
    if (type === 'movie') {
      const part = await numberedPart(typed);
      if (part && !(skipExact && sameName(tf, [part.name, ...part.alt])) && part.fame >= 20) scored.set(part.id, { c: part, s: 1 });
    }
    if (![...scored.values()].some(x => x.s >= 0.88)) {
      // TMDB search has no typo tolerance: retry with shorter stems ("titanc" -> "titan").
      const stems = new Set(words.filter(w => w.length >= 5).flatMap(w => [w.slice(0, -1), w.slice(0, -2), w.slice(0, 4)]));
      rate(await grab([...stems].slice(0, 5)));
    }
    let list = [...scored.values()].sort((a, b) => b.s - a.s || b.c.fame - a.c.fame);
    if (!list.length) return [];
    list = list.filter(x => x.s >= list[0].s - 0.12);
    const top = Math.max(...list.map(x => x.c.fame));
    return list.filter(x => x.c.fame >= top * 0.02).slice(0, 5).map(x => x.c);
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
    for (let i = 2; i < items.length; i++) {
      if (items[i].type !== 'movie') continue;
      const [a, b] = await Promise.all([seriesOf(items[i - 2].id), seriesOf(items[i].id)]);
      if (a.id && a.id === b.id) return null; // sequel linked to its own series
    }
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
// The site itself is on GitHub Pages (moviechaingame.com); only these pages may call the API from a browser.
const ORIGINS = /^(https:\/\/(www\.)?moviechaingame\.com|https:\/\/thescifiwriter\.github\.io|http:\/\/(localhost|127\.0\.0\.1)(:\d+)?)$/;

export async function handle(req, { game, store, rooms }) {
  const u = new URL(req.url);
  const route = u.pathname.replace(/^\/api\//, '').replace(/\/$/, '');
  const origin = req.headers.get('origin') || '';
  const cors = ORIGINS.test(origin)
    ? { 'access-control-allow-origin': origin, 'access-control-allow-methods': 'GET, POST, OPTIONS', 'access-control-allow-headers': 'content-type', 'access-control-max-age': '86400', vary: 'Origin' }
    : { vary: 'Origin' };
  if (req.method === 'OPTIONS') return new Response(null, { status: 204, headers: cors });
  const json = (data, status = 200, cache) => new Response(JSON.stringify(data), {
    status, headers: { 'content-type': 'application/json; charset=utf-8', 'cache-control': cache || 'no-store', ...cors },
  });
  try {
    if (route === 'answer' && req.method === 'POST') {
      const b = await req.json();
      const cur = b.cur && { type: b.cur.type === 'movie' ? 'movie' : 'person', id: +b.cur.id };
      if (!cur || !cur.id) return json({ error: 'bad request' }, 400);
      const pick = b.pick && +b.pick.id ? { id: +b.pick.id, name: String(b.pick.name || '').slice(0, 120) } : null;
      const chain = Array.isArray(b.chain) ? b.chain.slice(0, 401).map(String) : [];
      return json(await game.answer({ cur, chain, pick, text: String(b.text || '').slice(0, 120) }));
    }
    if (route === 'scores' && req.method === 'GET') return json(await topScores(store));
    // Multiplayer rooms (lib/rooms.mjs)
    if (rooms && route.startsWith('room/')) {
      const op = route.slice(5);
      if (op === 'state' && req.method === 'GET') {
        const code = String(u.searchParams.get('code') || '').toUpperCase().replace(/[^A-Z]/g, '').slice(0, 4);
        const r = await rooms.state(code, u.searchParams.get('since'));
        return json(r.data, r.status);
      }
      if (req.method === 'POST' && ['create', 'join', 'start', 'answer', 'leave', 'again'].includes(op)) {
        const b = await req.json().catch(() => ({}));
        if (b.code) b.code = String(b.code).toUpperCase().replace(/[^A-Z]/g, '').slice(0, 4);
        const r = await rooms[op](b);
        return json(r.data, r.status);
      }
    }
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
