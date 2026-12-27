# Working on Hereabove 3D

How it is built is in [ARCHITECTURE.md](ARCHITECTURE.md), the astronomy in [ASTRONOMY.md](ASTRONOMY.md).

## Running and testing

Requires [Node.js](https://nodejs.org/) 22 or later, for the dev server and tests only. There are
no dependencies to install and no build step.

```sh
npm start            # serves the site at http://localhost:8080
npm test             # unit tests (node:test, zero dependencies)
npm run smoke        # headless Chrome: boots with every external host blocked and checks the
                     # SPEC acceptance criteria (needs Chrome or Edge; set CHROME_PATH if needed)
npm run size         # transfer-size budgets per quality tier
```

Maintenance scripts:

- `npm run vendor` re-fetches the pinned third-party files and verifies their SHA-256.
- `npm run data` rebuilds `data/sky.json`, `data/milkyway.png` and `data/cities.json` from
  `data/raw/`.
- `node scripts/build-seasons.mjs` rebuilds `data/seasons.png` (snow and sea ice through the year) from two files of the NOAA
  Physical Sciences Laboratory, 65 MB, kept in `data/raw/cache/`.
- `npm run preload` regenerates the boot module preload lists in `index.html` after a module is
  added or its static imports change (`npm test` says when they are stale).
- `node scripts/stage-site.mjs _site` stages the site as the deploy does: it writes
  `sw-manifest.json` and stamps the service worker's content-hashed version into `_site/sw.js`.
  `node scripts/serve.mjs --root=_site --subpath=/hereabove-3d/` serves that copy, and
  `node scripts/smoke.mjs --root=_site --subpath=/hereabove-3d/ --offline-reload` checks
  that it reloads offline.
- `node scripts/smoke.mjs --offline --perf=high` runs the performance gates: shader programs and
  draw calls within the tier's budget, no frame drawn while paused, no layout read inside a frame
  during a time-lapse (counts, not timings).
- `node scripts/golden.mjs` compares the 3D view of eight fixed scenes with the goldens in
  `test/golden/`. The goldens are made in CI with its pinned Chrome: run the CI workflow by hand
  with **Render goldens** ticked and commit its `goldens` artifact to `test/golden/`. With another
  Chrome, as on most development machines, the check skips with a notice.

## Link options

They go after the `#`:

- `#intro=0` skips the first-visit intro.
- `#debug=1` shows the performance overlay.
- `#q=low` forces a quality tier (`low`, `medium`, `high` or `max`).
- `#lang=vi` (or `en`) shows the interface in that language for this visit.
- `#t=2027-02-06T16:00:00Z&p=0` freezes time at a moment.
- `#wx=rain` in a Sky view link shows that weather instead of the real one (`clear`, `broken`, `overcast`, `rain`, `snow`, `fog`). It also works typed into
  the address of an open page. The address bar keeps it; Share leaves it out unless asked.
- `#view=sky&up=60` stands in Sky view with your eyes 60 m above the ground (from 1.7 m to a ceiling set
  by the place's tallest buildings, 90 to 320 m).
- `#tab=events` opens a panel tab (`sky`, `details`, `events`, `explore` or `display`; the old
  `layers`, `settings` and `about` open Display at their part).
- `#sw=1` registers the service worker on `localhost` too (it registers by itself only on https
  hosts); `#sw=0` unregisters it and deletes its caches. Without a staged manifest, the worker
  fetches everything from the network first, so edits show up on reload.

## Deploying

The site is plain static files.

- **GitHub Pages, recommended.** In the repository, open **Settings → Pages → Build and deployment
  → Source: GitHub Actions**. Every push to `main` then runs CI, which covers the tests, the size
  budgets, the headless smoke tests, the performance gates and, once goldens are committed to
  `test/golden/` (see above), the golden renders. If CI passes, `.github/workflows/pages.yml` stages the site
  files, stamps the service worker's version and deploys them.
- **Branch deploy.** "Deploy from a branch: `main` / root" also works. `.nojekyll` is included.
  The service worker then has no manifest: it still works offline, but fetches everything from
  the network first instead of installing each version as a whole.
- **Any static host** works too. All URLs are relative, so a sub-path is fine.
