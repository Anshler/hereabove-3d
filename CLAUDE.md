# CLAUDE.md

This file provides guidance to Claude Code (claude.ai/code) when working with code in this repository.

## What this is

Hereabove 3D (v2; until 2026-12-27 "Planet Location Marker"): a static, no-build web app. It renders a real-time 3D Earth with a
beam from the observer to the Sun, the Moon and every planet, the true star sky, a sky view from
the ground, and astronomy computed in the browser by Astronomy Engine. It is deployed to GitHub Pages under
`/hereabove-3d/`.

## Development

```sh
npm start                     # node scripts/serve.mjs → http://localhost:8080 (no-store caching)
npm test                      # node --test "test/**/*.test.mjs" (zero dependencies)
npm run smoke                 # headless Chrome, every non-local host blocked, SPEC §H assertions
npm run size                  # transfer budgets per quality tier, of what is published (our modules without comments: stage-site.mjs)
npm run preload               # regenerate index.html's boot modulepreload lists (scripts/lib/modgraph.mjs)
npm run vendor                # re-fetch pinned vendor files, verify sha256 (vendor/VENDOR.json)
npm run data                  # rebuild data/sky.json, data/milkyway.png, data/cities.json from data/raw
node scripts/build-heights-index.mjs  # data/heights.json, data/footprints-head.bin: shortcuts into the big building files
node scripts/build-rings.mjs  # js/astro/saturn-rings.js, from the ring map in data/raw/textures (npm run vendor fetches it)
npm run textures              # re-encode the derived 2k textures in headless Chrome (vendor/DERIVED.json; --check in CI)
```

- Node 22+ is needed for the tooling only.
- There are no npm dependencies, no bundler and no TypeScript.
- Run a single suite with `node --test "test/astro.*.test.mjs"`.

Useful smoke flags: `--url=/#t=2027-02-06T16:00:00Z&intro=0`, `--out=shot.png`, `--mobile`,
`--tz=UTC`, `--reduced-motion`, `--subpath=/hereabove-3d/`, `--eval="expr"` (awaited,
runs before the screenshot). Failure-matrix and intro checks: `--no-webgl`, `--init="js"` (before
the page's scripts), `--fail=data/sky.json` (forced 404s) and `--at=1000,3000` (timed shots). In
Git Bash, `export MSYS_NO_PATHCONV=1` first or `--url=/#…` is rewritten into a Windows path.

In the browser, `window.__app` exposes:

- `ready`, `version` and `tier`;
- `snapshot()`, the full-detail sky for the current instant;
- `stats()`, which returns fps, frames, draw calls, geometries, textures and beams/labels visible;
- `store`, `clock` and `actions`.

`#debug=1` shows the perf overlay. `#intro=0` skips the first-visit intro.

## Architecture

Read [docs/ARCHITECTURE.md](docs/ARCHITECTURE.md), the contributor guide, and
[docs/ASTRONOMY.md](docs/ASTRONOMY.md), which covers frames, formulas and the accuracy budget,
before larger changes.

```
index.html      import map (three → vendor/three), inline loader, feature detection, error capture
js/main.js      composition root: boot order, wiring, store→module subscriptions, window.__app
js/app/         actions (the UI's only API) · loop (render-on-demand) · labels-feed · intro (the opening shot) ·
                trips (light of the day, chase the sunset, beautiful places) · step (walking) · later (what loads after the start) ·
                world-host (away from the Earth) · sound · fallback
js/core/        store · bus · clock · url-state · quality (tiers, governor) · prefs · tz · format ·
                i18n (t/tn/N_, Intl)                                                               [pure]
js/geo/         cities (offline) · geocode (online, optional) · coords · horizon · scenery (real
                terrain and buildings from open map tiles, built in a worker) · quarters and land (how people build and what grows there)                      [pure]
js/astro/       ae (astronomy-engine) · bodies (and the worlds one can be at) · frames · snapshot · host-* (other worlds' skies) ·
                rings · almanac · events · paths · shadow · photometry · worker + client                                              [pure]
js/data/        catalog (sky.json decoder)                                                         [pure]
js/render/      context · postfx · textures · earth · atmosphere · sky · bodies · ground · beams ·
                pin · labels · trails · flare · near-world (the planet beside one) · world-* (standing on another world) · debug        (three.js; loaded with dynamic import)
js/camera/      rig (orbit / sky view / Earth-lock / fly-to) · picking
js/audio/       soundscape (the place's sound, made in code; loaded when asked for)
js/ui/          DOM interface; talks to the app only via store, clock, actions. Toolbar
                (Globe|Sky|Map · Tools · Share · ⋯), tabs Up now · Details · Events · Explore · Display
data/i18n/      locale tables keyed by the English text (vi.json), fetched only when active
```

**Hard rules (tests enforce them):**

- **Pure modules.** `js/astro`, `js/core`, `js/geo` and `js/data` never import `three`, touch the
  DOM or use `window`. Only `core/prefs.js` touches `globalThis.localStorage`, and it is guarded.
  They import astronomy-engine only through `js/astro/ae.js`, by relative path.
- **Where three.js may appear.** Only `js/render`, `js/camera`, `js/main.js` and `js/app` import
  it. `js/ui` never imports `three` or `js/render`.
- **Static imports in `main.js`.** They must stay free of three.js. The UI and the render stack are
  `import()`ed, so text mode works without WebGL2 or import maps.
- **URLs.** All URLs are relative (`assets/…`, `data/…`). There are no external URLs outside
  `js/geo/geocode.js` (place search), `js/geo/scenery-source.js` (the sky view's map tiles),
  `js/geo/weather.js` and the About credits. Every online source must be able to fail, stall or change its
  format: the app goes on with a backup, kept data or without it, and says so on screen (`NOTICES` in
  `main.js`). Everything else must work offline.
- **No per-frame allocation** of geometries, materials, textures or typed arrays. Reuse scratch
  objects.
- **Shaders.** Every custom `ShaderMaterial` fragment ends with `#include <tonemapping_fragment>`
  and `#include <colorspace_fragment>` (one that is blended with light times cover multiplies by its alpha after them:
  Low mixes what has been through the curve). A first visit waits for Direct3D's compiler, which pastes every call in and
  unrolls what it can count: call a large function once, in a loop bounded by a uniform, or cut a sum into programs (`LAND_PARTS`).
- **Vectors and matrices.** Pure code uses `Float64Array(3)` vectors and row-major
  `Float64Array(9)` matrices. three.js gets column-major `Float64Array(16)`.
- **Clean console.** A healthy boot logs a single `console.info`. The smoke test fails on console
  errors.
- **User-visible strings.** Every on-screen string, aria-label, tooltip, toast and announcement goes
  through `t('English text', {vars})` (or `tn` for counts) from `js/core/i18n.js` as one whole
  phrase with `{placeholders}`, never built from fragments. Module-level tables mark their strings
  with `N_()` and translate where shown. Add the Vietnamese to `data/i18n/vi.json`:
  `test/repo.i18n.test.mjs` fails on missing, stale or placeholder-mismatched keys. Machine formats
  (URL hash, .ics structure, diagnostics) stay unlocalized. Strings built in the astro worker use
  the table the client posts to it.

**Key concepts:**

- **Scene frame.** +Y is the J2000 north pole, 1 unit is one Earth radius, and the Earth's centre
  is at the origin. EQJ maps to the scene with `S: (x, y, z) → (x, z, −y)`.
  - The sky (stars, constellations, Milky Way) is static.
  - The Earth is rotated by `earthMatrix = S·(PN·Rz(GAST))·Sᵀ`, recomputed per snapshot.
  - The equirectangular texture on three's `SphereGeometry` already matches the Earth-fixed frame.
- **Snapshots.** `computeSnapshot(t, observer, out, {detail})` fills a preallocated `Snapshot` in
  the scene frame.
  - `'frame'` detail drives rendering. It is recomputed when sim time moves 0.5 s or more, the
    observer changes or the clock jumps.
  - `'full'` detail, at 4 Hz, is published on the bus as `'readout'` for the panels.
- **Frame loop** (`js/app/loop.js`).
  - **Render on demand.** It draws only when something is dirty (`rc.invalidate()` → loop) or
    animating: camera motion, a clock tween or fast time, the intro, a held pointer, or twinkle.
  - **Strikes.** Every module call is guarded. Three failures hide that module.
  - **Governor.** The governor samples consecutive rendered frames only.
- **Render modules** implement `{object3d, apply(snap), update(fi), setLayers, setViewMode,
  setSelection, setQuality, dispose}`. `main.js` adds them to the scene, and they never add
  themselves. Add a new one in `importRenderStack()` and the `create(...)` list in `main.js`, then
  run `npm run preload` (index.html preloads the boot graph; a repo test checks the list).
- **State.** `store` holds observer, observer2 (the second place, `loc2=`), host (the Earth, or another world: on its ground or beside it; `astro/bodies.js worldTraits` says what a place has),
  selection, view, layers, display, quality, ui and status.
  `clock` owns simulated time (Live, the rate ladder, tweens, range loops, clamped to 1000–3000).
  The URL hash mirrors both (`core/url-state.js`, throttled `replaceState`).
- **Observer chain at boot.** URL hash, then saved prefs, then the largest city in the device
  timezone (canonical `byTz`), then Greenwich. Clicked points take the timezone and name of the
  nearest city within 300 km, otherwise an approximate `Etc/GMT±n` zone.
- **Quality.** There are three automatic tiers (low, medium and high) and a downgrade-only governor
  (DPR first, then tier), plus a manual `max` tier with no size budget (8K maps, every knob at full;
  never auto-picked, never governed). Heavy assets and effects belong on max. Tiers switch in place
  and in stages (`js/app/tier-switch.js`): pause drawing, stage each module's `setQuality` and the
  post chain, compile against the target they will draw into while the new maps upload, then
  commit the DPR and drawing buffer and resume, so no frame pays a synchronous compile.
- **Real surroundings** (`js/geo/scenery.js`, `js/render/scenery.js`). The sky view's ground is the real
  place, from OpenStreetMap, elevation and satellite tiles, and where the map has gaps from found buildings and
  satellite heights (`js/geo/found.js`), seen from street level or higher. Never
  invent the place itself: streets, houses, water and hills come from data, and without data the ground
  stays plain. Façades, plants, street furniture and mist are decoration and must be plausible there
  (region, climate, season, map, satellite). The mood is quiet, misty and lonely: Makoto Shinkai's light,
  but realistic, and each weather has a look of its own (`js/render/moods.js`): noon full of thrown light, low Sun
  the most beautiful hour, fog dark and frightening, rain rich and wet, deep cold an ice-blue desolation, overcast heavy and photographic. Occlusion is soft, roads are dry unless it rained, the air is never brighter than the sky.
  - All light goes through `shade()`, `sunAt()` and `indirect()` (`shaders/scenery.glsl.js`); every new
    material needs a hidden stand-in, or its first draw freezes the page (ARCHITECTURE §7).
  - The viewer turns, rises and steps from place to place (click on the ground: `js/app/step.js`, `js/render/steps.js`): each place is
    built about its own middle, detail is fixed by distance when it is built, and nothing drawn or dealt may hang on local metres
    alone, or it jumps with every step (`js/geo/anchor.js`).
- **Failure handling.**
  - No WebGL2 or no import maps gives text mode with a banner.
  - Context loss pauses rendering behind an overlay, then restores without WebGL warnings,
    re-fetching the current tier's maps. A second loss within 60 s steps down a tier for the
    session (remembered in sessionStorage for the next boot); a third falls back to text mode
    with Retry.
  - A page the browser killed while loading (a phone out of memory) comes back one graphics level lower and says so
    (`js/app/last-start.js`). Max itself is never limited, on phones either: the owner's choice.
  - Missing textures or catalog keep placeholders and show a toast.
  - Boot errors end on the inline loader's error panel, never a blank page.

## graphify

This project has a knowledge graph in `graphify-out/graph.json`.

**Before answering questions about codebase architecture, module relationships, or how components connect:** check the graph first using `/graphify query "<question>"`. The graph has pre-extracted relationships that are faster and more reliable than re-reading all files.

**After making code changes:** rebuild the graph to keep it current:
- Code-only changes: run `/graphify . --update` (AST only, no LLM cost)
- If you added/changed docs or comments: run `/graphify . --update` (will re-extract changed files)

**To explore the graph interactively:** open `graphify-out/graph.html` in a browser, or run `/graphify query "<question>"` to trace any concept through the graph.