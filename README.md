# The Movie Chain Game

Chain actors to movies and movies to actors. Stay quick for combos. One wrong answer and it's over.

Play at **https://moviechaingame.com**

## Run locally

1. Node 18 or newer.
2. Create `.env` with your TMDB key (see `.env.example`).
3. `npm install`, then `npm start`, then open http://localhost:3000

`npm test` checks the game rules against live TMDB data. `npm run pool` rebuilds the list of starting movies and actors.

## How the API key stays private

The site is static (GitHub Pages), so it can't hold a secret. The browser never talks to TMDB's API directly: it calls a small API (locally `server.mjs`, online a Netlify function at moviechaingame.netlify.app/api) that adds the key from an environment variable. Posters and photos load from TMDB's public image CDN, which needs no key.

This website uses TMDB and the TMDB APIs but is not endorsed, certified, or otherwise approved by TMDB.

## License

© 2026 Movie Chain Game. All rights reserved. The code is viewable here but is not open source: see [LICENSE](LICENSE). Third-party material belongs to its owners.
