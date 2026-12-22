// Checks the game rules against live TMDB data. `npm test` (needs TMDB_API_KEY in .env).
import '../lib/env.mjs';
import { createGame, submitScore, topScores, cleanName } from '../lib/game.mjs';
import names from '../lib/names.mjs';

const game = createGame({ apiKey: process.env.TMDB_API_KEY, names });
let pass = 0, fail = 0;
const ok = (name, cond, extra = '') => { cond ? pass++ : fail++; console.log(`${cond ? 'PASS' : 'FAIL'}  ${name}${extra ? '  -> ' + extra : ''}`); };
const M = (id, name) => ({ type: 'movie', id, name }), P = (id, name) => ({ type: 'person', id, name });
const ans = (cur, text, chain = []) => game.answer({ cur, chain: [`${cur.type}:${cur.id}`, ...chain], text });

const matrix = M(603, 'The Matrix'), streep = P(5064, 'Meryl Streep'), juno = M(7326, 'Juno'), hanks = P(31, 'Tom Hanks');
const leo = P(6193, 'Leonardo DiCaprio'), cranston = P(17419, 'Bryan Cranston');

let r = await ans(matrix, 'keanu reeves');
ok('plain match, lowercase', r.status === 'match' && r.item.id === 6384, r.status);
ok('game picks a follow-up movie for the answer', r.next && r.next.type === 'movie' && r.next.id !== 603, r.next?.name);
r = await ans(matrix, 'Tom Hanks');
ok('real actor not in movie is wrong', r.status === 'wrong' && r.typed === 'Tom Hanks', r.status);
ok('wrong answer comes with hints', r.hints?.length > 0, (r.hints || []).join(', '));
r = await ans(matrix, 'Keanu Reevs');
const opt = r => (r.options || []).map(o => o.name).join(' | ');
ok('near-miss gets a suggestion', r.status === 'suggest' && r.options[0].id === 6384, r.status + ' ' + opt(r));
r = await game.answer({ cur: matrix, chain: ['movie:603'], pick: { id: 6384, name: 'Keanu Reeves' } });
ok('confirming the suggestion runs the real check', r.status === 'match');
r = await ans(matrix, 'Tom Hnks');
ok('near-miss of a wrong answer: suggestion only, not a match', r.status === 'suggest' || r.status === 'unknown', r.status + ' ' + opt(r));
if (r.status === 'suggest') {
  r = await game.answer({ cur: matrix, chain: ['movie:603'], pick: { id: r.options[0].id, name: r.options[0].name } });
  ok('...and confirming it is still wrong', r.status === 'wrong', r.status);
}
r = await ans(M(508442, 'Soul'), 'jamie fox');
ok('obscure exact name vs famous near-match asks "did you mean"', r.status === 'suggest' && r.options[0].name === 'Jamie Foxx', r.status + ' ' + opt(r));
r = await ans(M(508442, 'Soul'), 'jamie foxx');
ok('...and the right spelling matches', r.status === 'match');
r = await ans(M(508442, 'Soul'), 'Jamie');
ok('a first name alone gives no options (no free hints)', r.status === 'unknown', r.status + ' ' + opt(r));
r = await ans(P(74568, 'Chris Hemsworth'), 'Hemsworth');
ok('typing just a surname gives no options either', r.status !== 'match', r.status + ' ' + opt(r));
r = await ans(leo, 'titanc');
ok('one-word typo is caught', r.status === 'suggest' && r.options.some(o => o.name === 'Titanic'), r.status + ' ' + opt(r));
r = await ans(P(3223, 'Robert Downey Jr.'), 'endgame');
ok('a title\'s subtitle offers the full title', r.status === 'suggest' && r.options.some(o => o.name === 'Avengers: Endgame'), r.status + ' ' + opt(r));
r = await ans(P(11288, 'Robert Pattinson'), 'harry potter');
ok('a franchise name offers its films', r.status === 'suggest' && r.options.length >= 3 && r.options.every(o => /Harry Potter/.test(o.name)), r.status + ' ' + opt(r));
r = await ans(P(1892, 'Matt Damon'), 'Interstelar');
ok('typo in a one-word title', r.status === 'suggest' && r.options[0].name === 'Interstellar', r.status + ' ' + opt(r));
r = await ans(P(1245, 'Scarlett Johansson'), 'lost in translaton');
ok('typo in a longer title', r.status === 'suggest' && r.options[0].name === 'Lost in Translation', r.status + ' ' + opt(r));
r = await ans(M(155, 'The Dark Knight'), 'Heath Leger');
ok('typo in an actor name', r.status === 'suggest' && r.options[0].name === 'Heath Ledger', r.status + ' ' + opt(r));
r = await ans(P(1892, 'Matt Damon'), 'Ocean\'s Eleven');
ok('apostrophes are fine', r.status === 'match', r.item?.name);
r = await ans(streep, 'mamma mia');
ok('"mamma mia" matches "Mamma Mia!"', r.status === 'match', r.item?.name);
r = await ans(juno, 'Ellen Page');
ok('old name Ellen Page accepted for Juno', r.status === 'match', r.item?.name);
r = await ans(hanks, 'toy story');
ok('voice role counts (Toy Story)', r.status === 'match', r.item?.name);
r = await ans(leo, 'departed');
ok('missing leading "The" is fine', r.status === 'match', r.item?.name);
r = await ans(leo, 'Titanic (1997)');
ok('a year in the answer is fine', r.status === 'match', r.item?.name);
r = await ans(leo, 'forrest gump');
ok('real movie without the actor is wrong', r.status === 'wrong', r.status);
r = await ans(cranston, 'Breaking Bad');
ok('TV show never counts', r.status !== 'match', r.status);
r = await ans(matrix, 'keanu reeves', ['person:6384', 'movie:999']);
ok('already-used answer is caught', r.status === 'used', r.status);

// A film's main title counts when it's one of theirs: "Sweeney Todd" = "Sweeney Todd: The Demon Barber of Fleet Street".
r = await game.answer({ cur: P(1283, 'Helena Bonham Carter'), chain: [], text: 'sweeney todd' });
ok('main title of one of their films is a match (Sweeney Todd)', r.status === 'match' && r.item.id === 13885, r.status + ' ' + (r.item?.name || ''));
r = await game.answer({ cur: P(31, 'Tom Hanks'), chain: [], text: 'sweeney todd' });
ok('...but not for someone who was not in it', r.status !== 'match', r.status);

// The game's actor picks are faces people know: the film's big names, not whoever is trending on TMDB.
const known = { 597: ['Kate Winslet', 'Kathy Bates', 'Billy Zane', 'Bill Paxton', 'Frances Fisher'], 13885: ['Helena Bonham Carter', 'Alan Rickman', 'Sacha Baron Cohen', 'Timothy Spall'] };
const pickers = { 597: P(6193, 'Leonardo DiCaprio'), 13885: P(85, 'Johnny Depp') };
const titles = { 597: 'Titanic', 13885: 'Sweeney Todd' };
for (const id of [597, 13885]) {
  const got = new Set();
  for (let i = 0; i < 8; i++) got.add((await game.answer({ cur: pickers[id], chain: [], text: titles[id] })).next?.name);
  ok(`actor picks for ${titles[id]} are its big names`, [...got].every(n => known[id].includes(n)), [...got].join(', '));
}

// Numbered sequels: "Ice Age 2" means the second Ice Age film, whatever its title.
const first = r => (r.options || [])[0]?.name || '';
r = await game.answer({ cur: P(15757, 'Ray Romano'), chain: [], text: 'ice age 2' });
ok('"ice age 2" offers Ice Age: The Meltdown', r.status === 'suggest' && first(r) === 'Ice Age: The Meltdown', r.status + ' ' + first(r));
r = await game.answer({ cur: P(10980, 'Daniel Radcliffe'), chain: [], text: 'harry potter 3' });
ok('"harry potter 3" offers Prisoner of Azkaban', first(r) === 'Harry Potter and the Prisoner of Azkaban', r.status + ' ' + first(r));
r = await game.answer({ cur: P(8167, 'Paul Walker'), chain: [], text: 'fast and furious 7' });
ok('"fast and furious 7" offers Furious 7', first(r) === 'Furious 7', r.status + ' ' + first(r));
r = await game.answer({ cur: P(16483, 'Sylvester Stallone'), chain: [], text: 'rocky 2' });
ok('"rocky 2" offers Rocky II', first(r) === 'Rocky II', r.status + ' ' + first(r));
r = await game.answer({ cur: P(12898, 'Tim Allen'), chain: [], text: 'toy story two' });
ok('"toy story two" offers Toy Story 2', first(r) === 'Toy Story 2', r.status + ' ' + first(r));
r = await game.answer({ cur: P(1892, 'Matt Damon'), chain: [], text: 'Matrix' });
ok('a title ending in x is not read as a Roman numeral', r.status === 'suggest' && r.options.every(o => /matrix/i.test(o.name)), r.status + ' ' + opt(r));

// No sequels: same-series movies can't sit either side of one actor; other series in a franchise can.
r = await game.answer({ cur: P(15757, 'Ray Romano'), chain: ['movie:425', 'person:15757'], text: 'ice age the meltdown' });
ok('sequel of the previous movie does not count', r.status === 'sequel' && r.of === 'Ice Age', r.status + ' ' + (r.of || ''));
r = await game.answer({ cur: P(3223, 'Robert Downey Jr.'), chain: ['movie:1726', 'person:3223'], text: 'Iron Man 3' });
ok('...even a later film in the series', r.status === 'sequel', r.status);
r = await game.answer({ cur: P(9048, 'Clark Gregg'), chain: ['movie:10195', 'person:9048'], text: 'Iron Man' });
ok('another series in the same franchise is fine (Thor -> Iron Man)', r.status === 'match', r.status);
r = await game.answer({ cur: P(3223, 'Robert Downey Jr.'), chain: ['movie:1726', 'person:3223'], text: 'The Avengers' });
ok('Iron Man -> The Avengers is fine', r.status === 'match', r.status);
let seq = 0;
for (let i = 0; i < 8; i++) {
  r = await game.answer({ cur: M(1726, 'Iron Man'), chain: ['movie:1726'], text: 'Robert Downey Jr.' });
  if (/^Iron Man/.test(r.next?.name || '')) seq++;
}
ok('the game never picks a sequel of the current movie', seq === 0, seq + ' sequel picks');
r = await submitScore(game, { keys: async () => [], put: async () => {} }, { name: 'x', score: 300, chain: ['movie:425', 'person:15757', 'movie:950'] });
ok('leaderboard rejects a chain with a sequel link', r.status === 400);

// Follow-up never repeats the chain.
let bad = 0;
for (let i = 0; i < 6; i++) {
  const chain = ['movie:603', 'person:6384', 'movie:604', 'movie:605', 'movie:624860', 'movie:245891'];
  r = await game.answer({ cur: matrix, chain, pick: { id: 6384 } });
  if (r.status === 'used') continue;
}
const c = await game.credits('person', 6384);
const ex = new Set(['movie603', 'person6384', 'movie604', 'movie605']);
for (let i = 0; i < 10; i++) {
  r = await game.answer({ cur: matrix, chain: ['movie:604', 'movie:605'], text: 'Laurence Fishburne' });
  if (r.next && ['movie603', 'movie604', 'movie605'].includes('movie' + r.next.id)) bad++;
}
ok('follow-up never repeats a chain item', bad === 0, `${bad} repeats`);
r = await game.answer({ cur: matrix, chain: ['movie:603'], text: 'keanu reeves' });
const nextNames = new Set();
for (let i = 0; i < 8; i++) nextNames.add((await game.answer({ cur: matrix, chain: ['movie:603'], text: 'keanu reeves' })).next?.name);
ok('follow-ups are well-known and varied', nextNames.size > 1, [...nextNames].join(' | '));
const h = await game.hints(matrix, new Set(['movie603', 'person6384']));
ok('hints never include chain items', !h.includes('Keanu Reeves'), h.join(', '));

// Leaderboard checks.
const mem = {}; const store = { keys: async () => Object.keys(mem), get: async k => mem[k], put: async (k, v) => { mem[k] = v; } };
const good = ['movie:603', 'person:6384', 'movie:245891'];
r = await submitScore(game, store, { name: 'Tester', score: 150, chain: good });
ok('valid chain is saved', r.status === 200, JSON.stringify(r.data));
r = await submitScore(game, store, { name: 'Cheat', score: 5000, chain: good });
ok('impossible score is rejected', r.status === 400);
r = await submitScore(game, store, { name: 'Cheat', score: 150, chain: ['movie:603', 'person:31', 'movie:13'] });
ok('fake chain is rejected', r.status === 400);
const top = await topScores(store);
ok('leaderboard stores names from TMDB, not the client', top[0].chain[1].name === 'Keanu Reeves', top[0].chain.map(x => x.name).join(' > '));
ok('bad names are cleaned', cleanName('<b>f u c k</b>') === 'Anonymous' && cleanName('  Ana  ') === 'Ana');


// A title that is also a series name asks which film, instead of ending the game
const names2 = x => (x.options || []).map(o => o.name);
r = await ans(P(505710, 'Zendaya'), 'spiderman');
ok('"spiderman" for Zendaya asks which one', r.status === 'suggest' && names2(r).includes('Spider-Man: Homecoming') && names2(r).includes('Spider-Man'), r.status + ' ' + opt(r));
const homecoming = (r.options || []).find(o => o.name === 'Spider-Man: Homecoming'), raimi = (r.options || []).find(o => o.name === 'Spider-Man');
r = await game.answer({ cur: P(505710, 'Zendaya'), chain: ['person:505710'], pick: homecoming });
ok('...picking one she is in is right', r.status === 'match', r.status);
r = await game.answer({ cur: P(505710, 'Zendaya'), chain: ['person:505710'], pick: raimi });
ok('...picking the 2002 film is still wrong', r.status === 'wrong', r.status);
r = await ans(hanks, 'spiderman');
ok('same choices for an actor in none of them (no hint)', r.status === 'suggest' && names2(r).length === 10, r.status);
r = await ans(P(3894, 'Christian Bale'), 'batman');
ok('"batman" for Christian Bale offers Batman Begins', names2(r).includes('Batman Begins'), r.status + ' ' + opt(r));
r = await ans(P(380, 'Robert De Niro'), 'the godfather');
ok('"the godfather" for De Niro offers Part II', /part ii\b/i.test(opt(r)), r.status + ' ' + opt(r));
r = await ans(P(83002, 'Jessica Chastain'), 'it');
ok('"it" offers IT Chapter Two, not Wreck-It Ralph', /chapter two/i.test(opt(r)) && !/wreck/i.test(opt(r)), r.status + ' ' + opt(r));
r = await ans(hanks, 'Titanic');
ok('a title that is not a series is still just wrong', r.status === 'wrong', r.status);

console.log(`\n${pass} passed, ${fail} failed`);
process.exit(fail ? 1 : 0);
