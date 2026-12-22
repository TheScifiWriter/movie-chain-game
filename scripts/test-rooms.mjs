// Checks multiplayer rooms (lib/rooms.mjs) with simulated players against live TMDB data.
// `npm run test:rooms` (needs TMDB_API_KEY in .env). Uses an in-memory store and 1.5 s turns.
import '../lib/env.mjs';
import { createGame } from '../lib/game.mjs';
import { createRooms, MAX_PLAYERS } from '../lib/rooms.mjs';
import names from '../lib/names.mjs';

const mem = new Map();
const store = { room: {
  async get(c) { const e = mem.get(c); return e ? { data: structuredClone(e.data), etag: String(e.n) } : null; },
  async put(c, d, etag) { const e = mem.get(c); if (etag === null ? e : (!e || String(e.n) !== etag)) return false; mem.set(c, { data: structuredClone(d), n: (e?.n || 0) + 1 }); return true; },
} };
const game = createGame({ apiKey: process.env.TMDB_API_KEY, names });
const TURN = 1500;
const rooms = createRooms({ game, names, store, turnMs: TURN });
let pass = 0, fail = 0;
const ok = (name, cond, extra = '') => { cond ? pass++ : fail++; console.log(`${cond ? 'PASS' : 'FAIL'}  ${name}${extra ? '  -> ' + extra : ''}`); };
const sleep = ms => new Promise(r => setTimeout(r, ms));

// A correct answer for the current item: the best-billed cast member / film not already in the chain.
async function rightAnswer(room) {
  const cur = room.chain.at(-1), used = new Set(room.chain.map(x => x.type + x.id));
  const c = await game.credits(cur.type, cur.id);
  const hit = c.list.filter(x => !used.has(x.type + x.id)).sort((a, b) => (a.order ?? 99) - (b.order ?? 99))[0];
  return hit.name;
}

// Create and join
let r = await rooms.create({ name: 'Ana' });
ok('create a room', r.status === 200 && /^[A-Z]{4}$/.test(r.data.code), r.data.code);
const code = r.data.code, A = { code, pid: r.data.pid, token: r.data.token };
ok('tokens never sent back in room state', !JSON.stringify(r.data.room).includes(A.token));
r = await rooms.join({ code, name: 'Ben' }); const B = { code, pid: r.data.pid, token: r.data.token };
ok('second player joins', r.status === 200 && r.data.room.players.length === 2);
r = await rooms.join({ code: code.toLowerCase(), name: 'ana' });
ok('code is case-insensitive; duplicate names get a number', r.status === 200 && r.data.room.players.at(-1).name === 'ana 2', r.data.room?.players.at(-1).name);
const C = { code, pid: r.data.pid, token: r.data.token };
r = await rooms.start({ ...B, mode: 'movie' });
ok('only the host can start', r.status === 403);
r = await rooms.join({ code: 'ZZZZ', name: 'X' });
ok('unknown room code is refused', r.status === 404);

// Start
r = await rooms.start({ ...A, mode: 'movie' });
let room = r.data.room;
ok('host starts; the game picks a famous movie', r.status === 200 && room.status === 'playing' && room.chain[0].type === 'movie', room.chain?.[0]?.name);
ok('first turn goes to the first player in line', room.turn === A.pid);
r = await rooms.join({ code, name: 'Late' });
ok('nobody can join a game in progress', r.status === 409);
r = await rooms.answer({ ...B, text: 'Tom Hanks' });
ok('answering out of turn is refused', r.status === 409);

// Correct answer passes the turn on
let ansA = await rightAnswer(room);
r = await rooms.answer({ ...A, text: ansA });
room = r.data.room;
ok('correct answer adds to the chain', r.data.status === 'match' && room.chain.length === 2, ansA);
ok('...and the turn moves to the next player', room.turn === B.pid);
ok('...and counts a link for that player', room.players.find(p => p.id === A.pid).links === 1);

// Did-you-mean and already-used don't knock anyone out
r = await rooms.answer({ ...B, text: room.chain[0].name });
ok('naming something already in the chain is a retry, not a knockout', r.data.status === 'used' && r.data.room.turn === B.pid, r.data.status);

// Wrong answer knocks you out
r = await rooms.answer({ ...B, text: room.chain[1].type === 'person' ? 'Zzzzqx Not A Film' : 'Rowan Atkinson' });
if (r.data.status !== 'wrong') { r = await rooms.answer({ ...B, text: 'The Room' }); }
room = r.data.room;
ok('wrong answer knocks the player out', r.data.status === 'wrong' && room.players.find(p => p.id === B.pid).out === 'wrong', r.data.status);
ok('...and the turn skips to the next player still in', room.turn === C.pid);

// Running out of time knocks you out (applied by the next state poll)
await sleep(TURN + 2300);
r = await rooms.state(code);
room = r.data.room;
ok('time-out knocks the player out', room.players.find(p => p.id === C.pid).out === 'timeout');
ok('last player standing wins', room.status === 'done' && room.winner === A.pid, room.status + ' ' + room.winner);

// Polling with the current version returns a tiny "same" reply
r = await rooms.state(code, room.v);
ok('poll with the latest version: nothing to send', r.data.same === true);

// Rematch
r = await rooms.again(A);
ok('host can take everyone back to the lobby', r.data.room.status === 'lobby' && r.data.room.players.every(p => !p.out));
r = await rooms.start({ ...A, mode: 'person' });
ok('rematch can start with an actor', r.data.room.chain[0].type === 'person', r.data.room.chain[0].name);

// Leaving mid-game counts as out
r = await rooms.leave(A);
room = r.data.room;
ok('leaving mid-game knocks you out and passes the turn', room.players.find(p => p.id === A.pid).out === 'left' && room.turn !== A.pid);

// Room size limit
r = await rooms.create({ name: 'H' }); const code2 = r.data.code;
for (let i = 1; i < MAX_PLAYERS; i++) await rooms.join({ code: code2, name: 'P' + i });
r = await rooms.join({ code: code2, name: 'TooMany' });
ok(`room holds at most ${MAX_PLAYERS} players`, r.status === 409, r.data.error);

// Two moves at once: only one wins, nothing is lost
r = await rooms.create({ name: 'X' }); const code3 = r.data.code;
await Promise.all(['a', 'b', 'c', 'd', 'e'].map(n => rooms.join({ code: code3, name: n })));
r = await rooms.state(code3);
ok('simultaneous joins are all kept', r.data.room.players.length === 6, r.data.room.players.length + ' players');

console.log(`\n${pass} passed, ${fail} failed`);
process.exit(fail ? 1 : 0);
