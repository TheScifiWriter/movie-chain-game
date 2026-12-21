# The Movie Chain Game

Chain actors to movies and movies to actors. Stay quick for combos. One wrong answer and it's over.

Play at **https://moviechaingame.com**

## Run locally

1. Node 18 or newer.
2. Create `.env` with your TMDB key (see `.env.example`).
3. `npm install`, then `npm start`, then open http://localhost:3000

`npm test` checks the game rules against live TMDB data. `npm run pool` rebuilds the list of starting movies and actors.

## How the API key stays private

The browser never talks to TMDB's API directly. It calls `/api/*` on this site, and the server (locally `server.mjs`, online a Netlify function) adds the key from an environment variable. Posters and photos load from TMDB's public image CDN, which needs no key.

This product uses the TMDB API but is not endorsed or certified by TMDB.
