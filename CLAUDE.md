# The Movie Chain Game

A movie/actor chain trivia game with a bold arcade look. Mobile-first, also works on desktop. Live at https://moviechaingame.com. The site is on GitHub Pages (repo TheScifiWriter/movie-chain-game); the API that holds the TMDB key is a Netlify function at https://moviechaingame.netlify.app/api/*. Domain registered at Porkbun.

## Files
- `lib/game.mjs`: ALL game logic and TMDB access: answer judging, follow-up picks, hints, leaderboard checks, and the `/api/*` router. Shared by both hosts below.
- `server.mjs`: local dev server (`npm start`, http://localhost:3000). Serves `public/`, runs `/api/*`, keeps the leaderboard in `data/leaderboard.json` (git-ignored).
- `netlify/functions/api.mjs`: the same `/api/*` routes on Netlify (API only; `api-site/` is just a redirect page to moviechaingame.com). CORS in `lib/game.mjs` allows moviechaingame.com, thescifiwriter.github.io and localhost. Leaderboard lives in Netlify Blobs (store `leaderboard`, one key per score, keys sort best-first).
- `public/index.html`: single-file front end (HTML, CSS, JS). Arcade design.
- `lib/names.mjs`: generated typo dictionary (~2000 famous movies, 2500 actors) for "did you mean". Rebuilt by `npm run pool`.
- `.github/workflows/pages.yml`: publishes `public/` to GitHub Pages on every push to main.
- `public/pool.json`: the shuffled-deck pool of starting movies (500 most-voted films) and actors (top-billed in those films). Rebuild with `npm run pool`.
- `scripts/test-api.mjs`: `npm test` checks the game rules below against live TMDB data. Run it after touching `lib/game.mjs`.
- `design/`: icon and share-image sources. `logo.png` (the user's film-strip chain logo, transparent, 1254 px) and `favicon.ico` (its hand-tuned 16-64 px sizes) are the source art; don't redraw them. `og.html` is the share-image layout. `node design/render.mjs` copies favicon.ico and renders `public/logo.png` (menu logo), `icon-192/512.png` and `icon-maskable-512.png` (logo on the purple tile), `apple-touch-icon.png` and `og-image.jpg` with headless Edge/Chrome. `node design/render.mjs preview <page.html> <w> <h> <out.png>` screenshots any page for design checks.
- SEO lives in `public/index.html` (title, description, canonical, Open Graph/Twitter tags, JSON-LD WebSite/VideoGame/FAQPage) plus `robots.txt` and `sitemap.xml`. Keep the visible FAQ and the JSON-LD FAQ in step.
- `cinema-game-mobile.html`: the older Claude-artifact version (design reference only; it judges answers with Claude, not TMDB).

## API
- `POST /api/answer {cur:{type,id}, chain:["movie:603",...], pick?:{id,name}, text?}` → `match` (with the game's `next`), `suggest` (`options`: up to 5 did-you-mean choices), `wrong` (with `hints`), `used`, `unknown`.
- There is deliberately NO autocomplete: it made the game too easy (type a first name, see the answer). Players type the full answer; only typos get choices.
- `GET /api/scores` top 30. `POST /api/scores {name, score, chain}`: the server re-checks every link against TMDB, rebuilds names/pictures itself, and rejects scores outside 100..1000 per link.

## Game rules
- Two modes: start with a movie (player names an actor in it) or start with an actor (player names one of their movies).
- The GAME continues the chain: after a correct answer it picks a well-known item connected to the player's answer. Score counts the player's answers. Back undoes the player's last answer AND the game's follow-up, and removes its points.
- Never repeat anything already in the chain. Never offer a chain item as a hint.
- No sequels: two movies in the same TMDB collection (`belongs_to_collection`) can't sit either side of one actor (Ice Age -> Ray Romano -> Ice Age 2 gets status `sequel`, a retry, not a loss). Different series in one franchise are fine (Thor -> Iron Man). The game's follow-ups and hints skip same-series films, and the leaderboard rejects such links.
- Numbered sequels: "Ice Age 2", "harry potter 3", "Rocky II", "toy story two" offer the Nth released film of that TMDB collection as a "Did you mean" choice (a title that carries the number wins). Never auto-accepted, so release-order quirks (Star Wars) cost nothing.
- Movies only: genre ids 10770 (TV movie) and 99 (documentary) are filtered out; archive-footage credits don't count.
- Wrong answer ends the game. A near-miss spelling gets "Did you mean…" with up to 5 choices; they come from TMDB search plus lib/names.mjs, ranked by fame, never from the connected list. A first name or surname alone gets no choices for actors. Subtitles and franchise names ("Endgame", "Harry Potter") offer the full titles, and confirming runs the real check, so a misspelling can never make a wrong answer right. If the typed text exactly matches an obscure person/film but a far more famous near-match exists ("jamie fox"), ask instead of ending.
- Capitalization, punctuation, accents, a missing leading "The" and a typed year are never errors. Name changes are accepted (TMDB also_known_as). Any cast role counts, including voice and small roles.
- Starts come from a shuffled deck per mode, stored in localStorage, no repeats until the pool is exhausted.

## Scoring and design
- 100 base + up to 100 speed bonus; answers under 8 s build a combo up to x5. Ranks: Extra, Bit Player, Supporting, Lead, Box Office, Auteur, Legend at 0, 2, 4, 7, 10, 15, 20 links.
- Bungee font, neon pink/cyan/gold on dark purple, chunky press-down buttons, tilting hero card with the real poster/photo, input docked at the bottom, CUT! cutscene on game over, prefers-reduced-motion respected.

## Deploying
- Front end: push to main; the Pages workflow publishes `public/`. Custom domain moviechaingame.com is set in the repo's Pages settings.
- API: Netlify project `moviechaingame` (site id f325c4fc-0e38-4bda-8c32-17e5425e36e5), env var `TMDB_API_KEY`. Redeploy after changing `lib/` or `netlify/`: with the Netlify connector's deploy-site operation (move `.env` out of the folder while it uploads), or `npx netlify-cli deploy --prod`.
- Never commit `.env`. Commits use the GitHub noreply email (repo-local git config), not a personal address.
- TMDB attribution line on the menu is required by TMDB's terms; keep it.
