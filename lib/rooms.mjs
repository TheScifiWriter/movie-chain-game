// Online multiplayer rooms: up to 6 players take turns naming the next link of one shared chain.
// A wrong answer (or running out of time) knocks you out; the last player standing wins.
//
// Phones poll GET /api/room/state about once a second. Room state is one JSON document per room code,
// written only with a conditional write (store.room.put(code, data, etag) returns false if someone else
// wrote first), so simultaneous moves never overwrite each other. Turn time-outs are applied lazily:
// whichever request first sees a turn past its deadline knocks that player out.

export const MAX_PLAYERS = 6;
export const TURN_MS = 30000;
const GRACE_MS = 2000;            // network slack on a turn's deadline
const JUDGING_MS = 12000;         // a player whose answer is being checked can't be timed out meanwhile
const ROOM_TTL = 6 * 3600e3;      // rooms are forgotten after six hours
const LETTERS = 'ABCDEFGHJKMNPQRSTVWXYZ'; // no I, L, O, U: easy to read out and type

const rnd = n => Array.from({ length: n }, () => LETTERS[Math.floor(Math.random() * LETTERS.length)]).join('');
const token = () => Array.from(crypto.getRandomValues(new Uint8Array(16)), b => b.toString(16).padStart(2, '0')).join('');
const cleanName = s => String(s || '').replace(/[\u0000-\u001f<>]/g, '').trim().slice(0, 16);
const key = it => it.type + ':' + it.id;

// What phones are allowed to see: everything except the players' secret tokens.
function view(r) {
  const { players, ...rest } = r;
  return { ...rest, players: players.map(({ token, ...p }) => p), now: Date.now() };
}
const err = (status, error) => ({ status, data: { error } });

// A famous starting movie or actor, from the same fame-ranked lists the game uses for "did you mean".
function pickStart(names, mode) {
  if (mode === 'person') {
    const top = [...names.person].filter(p => p[2]).sort((a, b) => (b[4] || 0) - (a[4] || 0)).slice(0, 150);
    const p = top[Math.floor(Math.random() * top.length)];
    return { id: p[0], type: 'person', name: p[1], img: p[2], sub: 'Actor' };
  }
  const top = [...names.movie].filter(m => m[4]).sort((a, b) => (b[5] || 0) - (a[5] || 0)).slice(0, 250);
  const m = top[Math.floor(Math.random() * top.length)];
  return { id: m[0], type: 'movie', name: m[1], img: m[4], sub: m[3] || '' };
}

function nextAlive(r, fromId) {
  const n = r.players.length, i = r.players.findIndex(p => p.id === fromId);
  for (let k = 1; k <= n; k++) { const p = r.players[(i + k) % n]; if (!p.out) return p.id; }
  return null;
}
function log(r, e) { r.log.push({ t: Date.now(), ...e }); if (r.log.length > 30) r.log.shift(); }

// Knock a player out, then either pass the turn on or finish the game.
function knockOut(r, pid, why, turnMs = TURN_MS) {
  const p = r.players.find(x => x.id === pid);
  if (!p || p.out) return;
  p.out = why.kind; p.outAt = r.chain.length; p.outT = Date.now();
  log(r, { pid, ...why });
  const alive = r.players.filter(x => !x.out);
  if (r.status === 'playing' && alive.length <= 1) {
    r.status = 'done'; r.winner = alive[0]?.id || null; r.turn = null; r.deadline = null; r.judging = null;
    log(r, { kind: 'win', pid: r.winner });
  } else if (r.status === 'playing' && r.turn === pid) {
    r.turn = nextAlive(r, pid); r.deadline = Date.now() + turnMs; r.judging = null;
  }
}

// Apply a time-out if the current turn has run out. Returns true if the room changed.
function expire(r, turnMs = TURN_MS, now = Date.now()) {
  if (r.status !== 'playing' || !r.deadline) return false;
  if (r.judging && now - r.judging < JUDGING_MS) return false;
  if (now <= r.deadline + GRACE_MS) return false;
  knockOut(r, r.turn, { kind: 'timeout' }, turnMs);
  return true;
}

export function createRooms({ game, names, store, turnMs = TURN_MS }) {
  const exp = r => expire(r, turnMs);
  // Read-modify-write with retries: fn edits the room in place and returns a result (or an error).
  async function update(code, fn) {
    for (let tries = 0; tries < 6; tries++) {
      const cur = await store.room.get(code);
      if (!cur || !cur.data || Date.now() - cur.data.created > ROOM_TTL) return err(404, 'That room doesn’t exist (or it expired).');
      const r = cur.data;
      const out = await fn(r);
      if (out && out.status >= 400) return out;
      if (out && out.unchanged) return { status: 200, data: { ...out.data, room: view(r) } };
      r.v++;
      if (await store.room.put(code, r, cur.etag)) return { status: 200, data: { ...(out?.data || {}), room: view(r) } };
      await new Promise(res => setTimeout(res, 40 + Math.random() * 120));
    }
    return err(409, 'The room is busy. Try again.');
  }
  const auth = (r, b) => r.players.find(p => p.id === b.pid && p.token === b.token);

  async function create(b) {
    const name = cleanName(b.name);
    if (!name) return err(400, 'Pick a name first.');
    for (let tries = 0; tries < 8; tries++) {
      const code = rnd(4), pid = rnd(6), tok = token();
      const r = {
        code, v: 1, created: Date.now(), host: pid, mode: b.mode === 'person' ? 'person' : 'movie', status: 'lobby',
        players: [{ id: pid, name, token: tok, out: false, links: 0 }],
        chain: [], by: [], turn: null, deadline: null, judging: null, winner: null, log: [], round: 0,
      };
      if (await store.room.put(code, r, null)) return { status: 200, data: { code, pid, token: tok, room: view(r) } };
    }
    return err(503, 'Couldn’t make a room. Try again.');
  }

  async function join(b) {
    const name = cleanName(b.name), code = String(b.code || '').toUpperCase().replace(/[^A-Z]/g, '').slice(0, 4);
    if (!name) return err(400, 'Pick a name first.');
    if (code.length !== 4) return err(400, 'Room codes are 4 letters.');
    let me;
    const res = await update(code, r => {
      if (r.status !== 'lobby') return err(409, 'That game has already started.');
      if (r.players.length >= MAX_PLAYERS) return err(409, `That room is full (${MAX_PLAYERS} players).`);
      let nm = name, n = 2;
      while (r.players.some(p => p.name.toLowerCase() === nm.toLowerCase())) nm = `${name.slice(0, 13)} ${n++}`;
      me = { id: rnd(6), name: nm, token: token(), out: false, links: 0 };
      r.players.push(me);
      log(r, { kind: 'join', pid: me.id });
    });
    if (res.status !== 200) return res;
    return { status: 200, data: { ...res.data, code, pid: me.id, token: me.token } };
  }

  async function state(code, since) {
    const cur = await store.room.get(code);
    if (!cur || !cur.data || Date.now() - cur.data.created > ROOM_TTL) return err(404, 'That room doesn’t exist (or it expired).');
    if (exp(structuredClone(cur.data))) return update(code, r => { if (!exp(r)) return { unchanged: true }; });
    if (since && +since === cur.data.v) return { status: 200, data: { same: true, v: cur.data.v, now: Date.now() } };
    return { status: 200, data: { room: view(cur.data) } };
  }

  async function start(b) {
    return update(b.code, r => {
      const me = auth(r, b);
      if (!me) return err(403, 'You’re not in this room.');
      if (me.id !== r.host) return err(403, 'Only the host can start.');
      if (r.status === 'playing') return err(409, 'Already playing.');
      if (r.players.length < 2) return err(409, 'You need at least 2 players.');
      r.mode = b.mode === 'person' ? 'person' : b.mode === 'movie' ? 'movie' : r.mode;
      const first = pickStart(names, r.mode);
      Object.assign(r, { status: 'playing', chain: [first], by: [null], winner: null, judging: null, round: (r.round || 0) + 1 });
      for (const p of r.players) { p.out = false; p.links = 0; delete p.outAt; delete p.outT; }
      r.turn = r.players[0].id; r.deadline = Date.now() + turnMs; r.turnMs = turnMs;
      log(r, { kind: 'start', item: first });
    });
  }

  async function answer(b) {
    const text = String(b.text || '').slice(0, 120);
    const pick = b.pick && +b.pick.id ? { id: +b.pick.id, name: String(b.pick.name || '').slice(0, 120) } : null;
    if (!text.trim() && !pick) return err(400, 'Type an answer.');
    // 1. Claim the turn for judging (so a slow check can't be timed out), and snapshot the chain.
    let snap;
    const claim = await update(b.code, r => {
      const me = auth(r, b);
      if (!me) return err(403, 'You’re not in this room.');
      if (r.status !== 'playing') return err(409, 'The game isn’t running.');
      if (exp(r)) return { data: { status: 'timeout' } };
      if (r.turn !== me.id) return err(409, 'It’s not your turn.');
      r.judging = Date.now();
      snap = { round: r.round, len: r.chain.length, cur: r.chain.at(-1), chain: r.chain.map(key) };
    });
    if (claim.status !== 200 || claim.data.status === 'timeout') return claim;
    // 2. Judge it with the same rules as the solo game (players chain off each other, so no follow-up pick).
    let res;
    try { res = await game.answer({ cur: { type: snap.cur.type, id: snap.cur.id }, chain: snap.chain, pick, text, noNext: true }); }
    catch (e) { await update(b.code, r => { if (r.judging) r.judging = null; else return { unchanged: true }; }); throw e; }
    // 3. Apply the result, unless the room moved on meanwhile.
    return update(b.code, r => {
      const me = auth(r, b);
      if (!me || r.status !== 'playing' || r.round !== snap.round || r.chain.length !== snap.len || r.turn !== me.id) {
        return { unchanged: true, data: { status: 'stale' } };
      }
      r.judging = null;
      if (res.status === 'match') {
        r.chain.push(res.item); r.by.push(me.id); me.links++;
        log(r, { kind: 'match', pid: me.id, item: res.item });
        r.turn = nextAlive(r, me.id); r.deadline = Date.now() + turnMs;
        return { data: { status: 'match', item: res.item } };
      }
      if (res.status === 'wrong') {
        knockOut(r, me.id, { kind: 'wrong', typed: res.typed || pick?.name || text, against: snap.cur.name, hints: (res.hints || []).slice(0, 3) }, turnMs);
        return { data: { status: 'wrong', typed: res.typed, hints: res.hints } };
      }
      // "Did you mean", already used, sequel, not found: the player tries again on the same clock.
      return { data: res };
    });
  }

  async function leave(b) {
    return update(b.code, r => {
      const me = auth(r, b);
      if (!me) return { unchanged: true };
      if (r.status === 'lobby') {
        r.players = r.players.filter(p => p.id !== me.id);
        log(r, { kind: 'leave', pid: me.id, name: me.name });
        if (r.host === me.id && r.players[0]) r.host = r.players[0].id;
      } else {
        if (r.status === 'playing') knockOut(r, me.id, { kind: 'left' }, turnMs);
        me.left = true;
        log(r, { kind: 'leave', pid: me.id, name: me.name });
        if (r.host === me.id) r.host = (r.players.find(p => !p.left) || me).id;
      }
    });
  }

  // Back to the lobby with the same players, for a rematch.
  async function again(b) {
    return update(b.code, r => {
      const me = auth(r, b);
      if (!me) return err(403, 'You’re not in this room.');
      if (me.id !== r.host) return err(403, 'Only the host can do that.');
      if (r.status === 'playing') return err(409, 'Still playing.');
      r.players = r.players.filter(p => !p.left);
      Object.assign(r, { status: 'lobby', chain: [], by: [], turn: null, deadline: null, judging: null, winner: null });
      for (const p of r.players) { p.out = false; p.links = 0; delete p.outAt; delete p.outT; }
      log(r, { kind: 'lobby' });
    });
  }

  return { create, join, state, start, answer, leave, again };
}
