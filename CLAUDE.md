# The Movie Chain Game

A movie/actor chain trivia game with a bold arcade look. Mobile-first, also works on desktop. Live at https://moviechaingame.com (hosted on Netlify, domain registered at Porkbun).

## Files
- `lib/game.mjs`: ALL game logic and TMDB access: answer judging, follow-up picks, hints, leaderboard checks, and the `/api/*` router. Shared by both hosts below.
- `server.mjs`: local dev server (`npm start`, http://localhost:3000). Serves `public/`, runs `/api/*`, keeps the leaderboard in `data/leaderboard.json` (git-ignored).
- `netlify/functions/api.mjs`: the same `/api/*` routes on Netlify. Leaderboard lives in Netlify Blobs (store `leaderboard`, one key per score, keys sort best-first).
- `public/index.html`: single-file front end (HTML, CSS, JS). Arcade design.
- `public/pool.json`: the shuffled-deck pool of starting movies (500 most-voted films) and actors (top-billed in those films). Rebuild with `npm run pool`.
- `scripts/test-api.mjs`: `npm test` checks the game rules below against live TMDB data. Run it after touching `lib/game.mjs`.
- `cinema-game-mobile.html`: the older Claude-artifact version (design reference only; it judges answers with Claude, not TMDB).

## API
- `GET /api/search?type=movie|person&q=` autocomplete (famous first).
- `POST /api/answer {cur:{type,id}, chain:["movie:603",...], pick?:{id,name}, text?}` → `match` (with the game's `next`), `suggest` (did you mean), `wrong` (with `hints`), `used`, `unknown`.
- `GET /api/scores` top 30. `POST /api/scores {name, score, chain}`: the server re-checks every link against TMDB, rebuilds names/pictures itself, and rejects scores outside 100..1000 per link.

## Game rules
- Two modes: start with a movie (player names an actor in it) or start with an actor (player names one of their movies).
- The GAME continues the chain: after a correct answer it picks a well-known item connected to the player's answer. Score counts the player's answers. Back undoes the player's last answer AND the game's follow-up, and removes its points.
- Never repeat anything already in the chain. Never offer a chain item as a hint.
- Movies only: genre ids 10770 (TV movie) and 99 (documentary) are filtered out; archive-footage credits don't count.
- Wrong answer ends the game. A near-miss spelling gets "Did you mean X?"; suggestions come from TMDB search ranked by fame, never from the connected list, and confirming runs the real check, so a misspelling can never make a wrong answer right. If the typed text exactly matches an obscure person/film but a far more famous near-match exists ("jamie fox"), ask instead of ending.
- Capitalization, punctuation, accents, a missing leading "The" and a typed year are never errors. Name changes are accepted (TMDB also_known_as). Any cast role counts, including voice and small roles.
- Starts come from a shuffled deck per mode, stored in localStorage, no repeats until the pool is exhausted.

## Scoring and design
- 100 base + up to 100 speed bonus; answers under 8 s build a combo up to x5. Ranks: Extra, Bit Player, Supporting, Lead, Box Office, Auteur, Legend at 0, 2, 4, 7, 10, 15, 20 links.
- Bungee font, neon pink/cyan/gold on dark purple, chunky press-down buttons, tilting hero card with the real poster/photo, input docked at the bottom, CUT! cutscene on game over, prefers-reduced-motion respected.

## Deploying
- Netlify project `moviechaingame`. Env var `TMDB_API_KEY` is set there as a secret (functions scope). Never commit `.env`.
- Deploy: `npx netlify-cli deploy --prod` from this folder (or push to GitHub if the repo is linked for continuous deploys).
- TMDB attribution line on the menu is required by TMDB's terms; keep it.
