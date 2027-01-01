#!/usr/bin/env node
// Transfer-size budgets (SPEC §E.6), enforced in CI:  node scripts/check-size.mjs [--json]
//
// Per quality tier, the initial download is: the page shell (index.html, CSS, manifest),
// the ES modules a boot runs (index.html's own lists, the astro worker's graph and what comes by
// itself soon after: openingModules), the data files and that tier's textures (same selection rules
// as keysForTier in js/core/texture-plan.js, driven by TIERS from js/core/quality.js).
// Bytes as published are budgeted (1 MB = 10⁶ B; stage-site.mjs `shipped`); gzip "wire" sizes are informational
// (GitHub Pages compresses JS/CSS/JSON/SVG/HTML).
//
//   low ≤ 4.03 MB · medium ≤ 4.55 MB · high ≤ 8 MB · staged site ≤ 60 MB
//   (Phase 6 historic-skies, Halley and the spacecraft add ≈ 140 KB of shared JS: the extras
//   selection model, Julian calendar, guest stars, comets and craft, raised by that plus 5 %.)
//   SPEC §E.6 set 3.0 / 3.6 / 4.8 MB from an estimate of ≈ 1.35 MB of JavaScript. The shipped,
//   unminified-by-design module graph (no build step) measures ≈ 2.0 MB raw incl. CSS
//   (≈ 0.6 MB gzipped; three.js + astronomy-engine alone are 1.17 MB raw), so the budgets were
//   re-baselined to the measured sizes plus ≈ 5 % headroom. The derived 2k maps
//   (scripts/build-textures.mjs) then took low from 3.71 to 3.22 MB (incl. the 56 KB water
//   mask it shares with medium) and medium from 4.21 to 4.05 MB, and low and medium were
//   lowered to lock that in. The spec's hard line is asserted in test/repo.tooling.test.mjs: low and
//   medium stay under 6 MB; high may reach 8 MB (raised by the owner on 2026-11-05 to make room for
//   the v2.1 features, since high is the desktop/discrete-GPU tier).
//   plus per-file ceilings for generated data, icons and the social image.
//
//   max (manual only, "no budget") is reported for information and never fails the check. Its
//   8192 px maps (≈ 15.2 MB) took the staged site from ≈ 6.4 to ≈ 21.6 MB: the staging budget
//   went from 12 to 32 MB (≈ 10 MB headroom), still far inside GitHub Pages' 1 GB site limit.

import fs from 'node:fs';
import path from 'node:path';
import zlib from 'node:zlib';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { parseHtml, pageEntries, pageModules, bootModules, crawlModules } from './lib/modgraph.mjs';
import { shipped, siteFiles } from './stage-site.mjs';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const MB = 1e6, KB = 1e3;

// Phase 1 (Eclipse 2027): eclipse path, contacts and framing (≈ 35 KB), totality (≈ 48 KB), and the globe's path ribbon,
// shadow chase and eclipse-aware pin (≈ 46 KB) raise every tier.
// Phase 2 (sky view 2.0): the illustrative landscape, twilight-lit ground and drawn refraction (≈ 45 KB of JS) plus the
// night-sky model (skyglow, ≈ 40 KB) on every tier; medium and high also dropped the two lens-flare textures (68 KB).
// Phase 3 (planets): medallions, the shared impostor shader, the eyepiece card, Galilean moons and libration (≈ 80 KB of JS)
// and Phase 4 (globe): aurora, moonlight, close-zoom lights and sculpted clouds (≈ 48 KB of JS and GLSL, no textures).
// Phase 3 (sky): sidereal tracking, the telescope zoom (true-scale impostors, Jupiter's moons, aperture gain) and the retrograde time-lapse (≈ 43 KB of JS).
// High: 5.73 → 8 MB, the owner's new ceiling for that tier (low and medium keep tight budgets).
// Phase 5 (capture): long-exposure stacking (accum pass, controller, presets) and the postcard / Save image path
// (capture, band, dialogs; ≈ 86 KB of JS and CSS on every tier): low 3.76 → 3.86, medium 4.52 → 4.62 MB (high has room).
// Phase 5 (guided tours): the tour runner and builders (loaded on demand, but crawled), the catalogue, the lower third,
// the Events-tab entry and CSS (≈ 57 KB) raise low and medium by 60 KB (+5 %).
// Phase 5 (vantage points): View from L1 and Earthrise (astro/vantage.js, the rig's vantage flights, the lunar close-up
// relief, menu and caption; ≈ 46 KB of JS, GLSL and CSS) raise low and medium by ≈ 48 KB.
// Phase 5 (find it in the real sky): off-screen pointers, the angle ruler, 'find it' guidance and 'Point at the sky'
// (sky-guide, edge chips, ruler, aim, sky tools and CSS; ≈ 85 KB of JS and CSS) raise low and medium by 90 KB (+5 %).
// Phase 5 (quality): idle supersampling, fast-time star streaks and the time-lapse video export (recorder and MP4
// muxer loaded on demand, but crawled; ≈ 93 KB of JS, GLSL and CSS) raise low and medium by 0.10 MB (+5 %).
// Phase 5 (views): the globe → world-map morph (geo/mapview.js, the rig's map mode, the map shaders' twilight
// lines, picking, map labels) and two observers (astro/parallax.js, the second pin and beams, Sky now's comparison,
// the palette's compare mode; ≈ 80 KB of JS, GLSL and CSS on every tier) raise low and medium by 80 KB + 5 %.
// Phase 5 (solar-system zoom): the orrery (render/orrery.js + GLSL, astro/orrery.js, the rig's system mode, overlay
// pass, labels and UI; ≈ 101 KB of JS).
// Phase 5 batch 2 re-baseline (find it in the real sky, quality, views, solar-system zoom, all four merged): measured low 4.30 / medium 5.06 MB, budgets + ~2.5 %.
// Phase 6 (deep sky): catalogue-star picking and cards, deep-sky objects and sprites, proper motion and the precession layer
// (≈ 95 KB of JS plus 16 KB of proper motions in sky.json, ≈ 110 KB on every tier) raise low and medium by 120 KB (+5 %).
// Phase 6 (events, meteors, year planner, Sun paths): more event sources, the meteor-shower table and generator, the year
// planner and the Sun's paths (astro/meteors.js, planner.js, sunpath.js, render/meteors.js, sunpath.js, ui/year-planner.js; ≈ 117 KB
// of JS and CSS on every tier) raise low and medium by 125 KB (+5 %).
// Phase 6 (live satellites): near-Earth SGP4, the satellite provider and pass search, their render module and the
// passes UI (astro/sgp4.js, astro/satellites.js, render/satellites.js, ui/sat-passes.js; ≈ 90 KB of JS and CSS on every
// tier) raise low and medium by 95 KB (+5 %).
// Phase 6 (stand on Mars): the Mars sky snapshot, clock and landing sites, Phobos and Deimos, the Mars dome and home
// beam (astro/host-mars.js, mars-clock.js, render/mars-sky.js + GLSL, app/mars-host.js; lazy, but crawled) and the
// host-aware UI (≈ 101 KB of JS, GLSL and CSS on every tier) raise low and medium by 105 KB (+5 %).
// Phase 7 lanes merged (2026-11-04): the engineering lane (texture plan, Earth previews, tier switch, context-loss
// backoff and diagnostics, the service-worker client; ≈ 99 KB) and the UI lane (Tonight card, sky palette, Sky dome,
// event glyphs and .ics, place preview, onboarding, night vision, a11y CSS; ≈ 153 KB): measured low 5.07 / medium
// 5.83 MB, budgets + ~2.5 % (low and medium stay under 6 MB).
// Re-measured 2026-11-05 after the UI redesign, the Vietnamese interface and the Phase 7 review fixes: low 5.16 /
// medium 5.92 MB, so medium has ≈ 0.9 % headroom left: the next feature that adds shared JS or CSS re-baselines first.
// 2026-12-26: the real surroundings in the sky view (geo/scenery.js, mvt.js, its worker, render/scenery.js and GLSL, the
// eye-height control; ≈ 75 KB of JS, most of it loaded only when the sky view opens) and the visibility rules (≈ 13 KB)
// raise low by 150 KB. Medium drops by 75 KB: its 4096 day and city-lights maps as WebP gave back 246 KB. The map tiles themselves come from
// other hosts, only in the sky view, and are not counted.
// Later the same day: the real weather (geo/weather.js, render/weather.js and its GLSL, ui/weather.js) and the
// screen-space air (render/air.js), ≈ 60 KB, nearly all of it loaded only with the sky view: measured low 5.41 /
// medium 5.92 MB. Low gets + ~2.5 %; medium keeps its 6 MB line, so ≈ 1 % is left there.
// 2026-12-27: the living surroundings (geo/town.js, geo/flora.js, their render modules and GLSL, sunshadow.js,
// irradiance.js) are ≈ 330 KB of source, ≈ 115 KB gzipped, and a visit that never steps down into the sky view needs none
// of it at once. So the tiers count what opening the page takes, and what the sky view adds has a line and a budget of
// its own (SKY_ENTRIES: these modules and all that only they lead to; an idle globe fetches them ahead). Together medium
// is over the owner's 6 MB line, opening it is not: both numbers are printed, so nobody has to take that on trust.
// 2026-12-27, later: the owner asked for a look of its own for every weather (rain that bends the light, dark fog, an arctic
// winter, a painted noon). To keep opening the page under 6 MB the clouds and the rain (render/weather.js, cloudscape.js and
// their GLSL, ≈ 90 KB) no longer load with it but with the sky view: its line goes from 480 to 640 KB, of which 90 only moved
// (≈ 218 KB gzipped with all of it: noon, low sun, overcast, rain, fog and winter).
// The same day: rain that falls drop by drop and wets what it falls on (render/rainfall.js, the wet street in scenery.glsl.js),
// ≈ 25 KB raw, 9 KB gzipped: 660 KB.
// The same day, last: thunderstorms and rainbows (render/storm.js, bow.glsl.js, ≈ 41 KB), the aurora over the land (render/aurora-sky.js,
// ≈ 36 KB) and breaking waves (geo/surf.js, waves.js, render/sea.js, ≈ 62 KB), asked for by the owner: measured 801 KB, ≈ 286 KB
// gzipped, budget + ~2.5 %. The waves load with the first open shore only.
// 2026-12-27, after the review: which shores are open at all, a mirror that draws lights out long, rain on water, a winter counted from its real
// days: measured 844 KB (≈ 301 KB gzipped), budget 865 KB.
// The same day, opening the page faster: what a globe just opened does not show (the orrery, satellites, the ruler, meteors and nine
// more render modules, the pass for the street's air), the tabs but Up now, the dialogs, the Eclipse Companion and the picture path
// come in idle moments once the app stands, or with their first use, and the event search left the main thread. The lists in
// index.html went from 4128 to 3493 KB. So the tiers now count what opening the page takes, and no longer the tours, the recorder,
// Mars and all else that a click brings; that has a line and a budget of its own (LATER_BUDGET), so nothing hides by becoming lazy: of
// the 618 KB in it 152 were on demand already. Low goes from 5550 to 4930 KB and medium from 5990 to 5450: measured (4.80 and 5.31
// MB) + ~2 % and 25 KB for the next feature. The sky view's line took over 86 KB that were counted with the page (air.js and its chunks,
// sky-cube.js, scenery-source.js, pmtiles.js, cog.js): 929 KB, none of it new, budget + ~2.5 %.
// 2026-12-28: steps from place to place, asked for by the owner: what makes one place agree with the next and says where one can stand (geo/anchor.js, open-ground.js, stepping.js, tile-store.js)
// and leaner programs (render/lean.js) had already taken the line to 988 KB; the rings, the way there and the change-over (render/steps.js, shaders/step.glsl.js, a place as one object in scenery.js)
// add 71 KB, some 24 of them gzipped: measured 1059 KB, budget + ~2 %. Opening the page takes 10 KB more (where the eye is, the last pass).
// The rules of a step (app/step.js: when one goes, the pointer, the words, who one is afterwards) add 18 KB, 7 of them gzipped: measured 1077 KB, budget 1100.
// 2026-12-28, more variety: raised streets and quays (geo/sunk.js), quarters and how fifty peoples build in them (quarters.js, life.js), fields, shores, boats and graves (land.js, sown.js, things.js),
// with their share of the shaders: + 192 KB, measured 1269 KB, budget + ~2 %.
// 2027-01-02, the Earth from beside every other planet, asked for by the owner: where one can be and what each place has (astro/bodies.js), its words, labels and links are on the
// page from the start: + 25 KB (low 4.95, medium 5.46 MB), budgets + 50, half of it for the grounds still to come. All that draws and computes those worlds (astro/host-worlds.js,
// host-common.js, rings.js, render/near-world.js and its GLSL, app/world-host.js: 84 KB, some 30 gzipped) comes with the first visit and is counted below.
// 2027-01-02, later: the published modules lose their comments and indentation (stage-site.mjs `shipped`), 40 % of their weight, and everything here is measured as it
// is published: low 4.98 → 3.91 MB (2.02 → 1.66 on the wire), medium 5.49 → 4.42, the sky view 2.00 → 1.50, later 899 → 624 KB. All budgets: measured + ~3 %.
export const TIER_BUDGETS = { low: 4030 * KB, medium: 4550 * KB, high: 8 * MB };
export const SKY_ENTRIES = ['js/render/scenery.js', 'js/render/weather.js', 'js/render/aurora-sky.js', 'js/geo/weather.js', 'js/audio/soundscape.js',
    'js/render/sky-cube.js', 'js/geo/scenery-source.js', 'js/geo/scenery-worker.js', 'js/render/steps.js', 'js/app/step.js'];
// 2026-12-28, an empty world: its music in pieces and what is heard from afar (audio/music.js, afar.js) + 17 KB, and the coarser ground before them (geo/ground-lod.js) + 9: measured 1299 KB.
// 2026-12-29: buildings that stand (geo/parts.js) + 14 KB, music that is recorded before it is heard (audio/soundscape.js) + 6: measured 1326 KB, budget + ~2 %.
// 1350 → 1500 KB (2026-12-30): famous buildings as they are (js/geo/landmarks.js, 29 KB; their files, 4.3 MB in all, come one by one when one is near and count for the staged site), soft light
// where things meet (js/render/ambient.js) and walls with depth (js/geo/trim.js, shaders; 14 KB each), measured 1.40 MB. The owner wants no tight limit on what Max may show: this one guards against accidents.
// 1500 → 1600 KB (2026-12-29): vehicles parked in the streets and the small things between wall and kerb, all made in code (js/geo/solids.js, vehicles.js, parking.js, kerbside.js, shaders/vehicle.glsl.js:
// 150 KB of source, some 50 gzipped, no download besides), measured 1.57 MB.
// 1600 → 1800 KB (2026-12-31): trees, grass and hedges leaf by leaf (js/geo/sprigs.js, shaders/leaf.glsl.js), photographed surfaces and rooms (render/matter.js, shaders/matter.glsl.js; their pictures count for the
// staged site and come last), the eye, noon like film and the colours in the shade. What the code draws with it is what the forty megabytes of a game's models would be.
// 1800 → 2000 KB (2026-12-30): everything the map's tiles hold is drawn (js/geo/lines.js, works.js, fixtures.js, grounds.js: rails, viaducts, piers, ropeways, runways, unpaved ways, what the map's points say) and the ground as it was
// measured, with bridges one sees through (js/geo/lay.js, bridges.js): 100 KB of source, some 35 gzipped, and no tile more but four of the ground's height. Measured 1.89 MB.
// 2000 → 2050 KB (2026-12-31): a place is seen before all its programs are linked (render/lean.js, scenery.js: + 8 KB of source, 3 gzipped), measured 2.00 MB.
// (As published, see above.)
export const SKY_BUDGET = 1550 * KB;
/** What a visit fetches by itself soon after the start, besides the boot's own lists. */
export const SOON_ENTRIES = ['js/app/sw-client.js', 'js/astro/satellites.js'];
/** What comes later, all of it together. */
// 650 → 720 KB (2027-01-02): the worlds seen from beside them (above), measured 692 KB. Their maps (assets/textures/mercury … neptune, 3.7 MB in all, 7 to 1367 KB each) count for the
// staged site only: each is fetched when somebody goes there.
// As published (above) 645 KB, with the ground and the sky of every world one can stand on (astro/world-air.js, geo/world-land.js, render/world-*.js and their GLSL: 120 KB of it).
export const LATER_BUDGET = 645 * KB;
/** Tiers that are measured and printed but have no budget (max: a deliberate, manual choice). */
export const INFO_TIERS = ['max'];
// The max tier's 8192 px maps (≈ 15.2 MB) ship with the site; 32 MB keeps headroom (Pages allows 1 GB).
// 32 → 36 MB (2026-12-30): 22 famous buildings (data/landmarks/, 4.3 MB), each fetched only near its place, never with the shell.
// 36 → 60 MB (2026-12-30): photographed surfaces and rooms (data/matter/, 16 MB for max, 4 for high), fetched with the surroundings on those two tiers only.
export const STAGING_BUDGET = 60 * MB;
export const FILE_BUDGETS = {
    'data/milkyway.png': 250 * KB,
    'data/sky.json': 200 * KB,
    'data/cities.json': 200 * KB,
    // The spacecraft ephemerides (scripts/build-craft.mjs; fetched after boot, precached by sw.js).
    'data/craft.json': 48 * KB,
    // The satellites' element sets (scripts/fetch-tle.mjs; fetched after boot, network-first in sw.js).
    'data/tle.json': 4 * KB,
    // The deep-sky showpieces (scripts/build-dso.mjs; fetched after boot, precached by sw.js).
    'data/dso.json': 16 * KB,
    // How long snow and sea ice lie (scripts/build-seasons.mjs; fetched after boot, precached by sw.js).
    'data/seasons.png': 40 * KB,
    // Which files hold the building heights of the cities the app knows (scripts/build-heights-index.mjs; fetched in sky view where there are such heights; about 38 KB gzip).
    'data/heights.json': 96 * KB,
    'data/footprints-head.bin': 17 * KB,
    // Star designations and parallaxes (scripts/build-sky.mjs; fetched on the first star selection, precached).
    'data/starinfo.json': 160 * KB,
    // The max tier's deeper stars (scripts/build-stars.mjs; fetched on max only, outside every tier budget).
    'data/stars8.json': 1300 * KB,
    // The Vietnamese strings (core/i18n.js; fetched before the UI mounts, only when Vietnamese is active; outside
    // every tier budget). Re-baselined 2026-11-05 from 160 KB: the app's and astro modules' sentences (events,
    // object cards, light time, tours) brought it to ≈ 1850 keys, 168 KB raw (≈ 50 KB gzip).
    // 200 → 225 KB (2027-01-02): what an event shows and where to look, every world one can stand on or float beside: 206 KB, 62 gzipped.
    'data/i18n/vi.json': 225 * KB,
    // The 512 px Earth previews (scripts/build-textures.mjs): they ride ahead of the module graph, so they stay tiny.
    'assets/textures/earth_day_preview.webp': 16 * KB,
    'assets/textures/earth_night_preview.webp': 10 * KB,
    'assets/og.jpg': 250 * KB,
    // The install dialog's screenshots (manifest.webmanifest; fetched by the browser, never by the app).
    'assets/screenshots/globe-wide.jpg': 150 * KB,
    'assets/screenshots/globe-narrow.jpg': 150 * KB,
    'assets/icons/favicon.svg': 12 * KB,
    'assets/icons/icon-192.png': 60 * KB,
    'assets/icons/icon-512.png': 150 * KB,
    'assets/icons/icon-maskable-512.png': 150 * KB,
};

/** SPEC §C.5 ASSETS, used only if js/render/textures.js cannot be read. */
const FALLBACK_ASSETS = {
    dayPreview: 'assets/textures/earth_day_preview.webp', nightPreview: 'assets/textures/earth_night_preview.webp',
    day4k: 'assets/textures/earth_day_4096.webp', day2k: 'assets/textures/earth_day_2048.webp',
    night4k: 'assets/textures/earth_night_4096.webp', night2k: 'assets/textures/earth_night_2048.webp',
    roughness2k: 'assets/textures/earth_roughness_2048.webp', clouds2k: 'assets/textures/earth_clouds_2048.webp',
    brc4k: 'assets/textures/earth_bump_roughness_clouds_4096.jpg', moon: 'assets/textures/moon_1024.jpg',
    milkyway: 'data/milkyway.png',
    day8k: 'assets/textures/earth_day_8192.jpg', night8k: 'assets/textures/earth_night_8192.jpg',
    clouds8k: 'assets/textures/earth_clouds_8192.webp', moon4k: 'assets/textures/moon_4096.webp',
};
/** SPEC §E.6 tier table, used only if js/core/quality.js cannot be imported. */
const FALLBACK_TIERS = {
    low: { dayTex: 'day2k', oceanMask: 'roughness2k', clouds: 'none', flare: false },
    medium: { dayTex: 'day4k', oceanMask: 'roughness2k', clouds: 'clouds2k', flare: true },
    high: { dayTex: 'day4k', oceanMask: 'roughness', clouds: 'brc4k', flare: true },
};

/** Bytes as published: our own modules without their comments (stage-site.mjs `shipped`). */
const sizes = new Map();
const size = (rel) => {
    if (sizes.has(rel)) return sizes.get(rel);
    let s = null;
    try { s = /^js\//.test(rel) ? shipped(rel).length : fs.statSync(path.join(ROOT, rel)).size; } catch { /* missing */ }
    sizes.set(rel, s);
    return s;
};
const COMPRESSIBLE = /\.(m?js|css|json|webmanifest|svg|html|txt|md)$/i;
const wire = (rel) => {
    const s = size(rel);
    if (s === null) return 0;
    return COMPRESSIBLE.test(rel) ? zlib.gzipSync(shipped(rel), { level: 9 }).length : s;
};

/** key → url, parsed from js/core/texture-plan.js (read, not imported, so this stays synchronous). */
export function readAssets() {
    try {
        const src = fs.readFileSync(path.join(ROOT, 'js/core/texture-plan.js'), 'utf8');
        const block = src.slice(src.indexOf('export const ASSETS'));
        const map = {};
        for (const m of block.matchAll(/(\w+)\s*:\s*\{\s*url\s*:\s*['"]([^'"]+)['"]/g)) map[m[1]] ??= m[2];
        if (Object.keys(map).length >= 5) return { assets: map, source: 'js/core/texture-plan.js' };
    } catch { /* fall through */ }
    return { assets: FALLBACK_ASSETS, source: 'SPEC §C.5 (textures.js not found)' };
}

/** TIERS from js/core/quality.js (pure module) or the spec table. */
export async function readTiers() {
    try {
        const mod = await import(pathToFileURL(path.join(ROOT, 'js/core/quality.js')).href);
        const tiers = mod.TIERS;
        if (tiers?.low && tiers?.medium && tiers?.high) return { tiers, source: 'js/core/quality.js' };
    } catch { /* fall through */ }
    return { tiers: FALLBACK_TIERS, source: 'SPEC §E.6 (quality.js not importable)' };
}

/** A max-tier map's 4096 stand-in, loaded first (mirrors INTERIM in js/core/texture-plan.js). */
const INTERIM = { day8k: 'day4k', night8k: 'night4k', clouds8k: 'brc4k', moon4k: 'moon' };

/**
 * Texture keys loaded at boot + idle for a tier (mirrors keysForTier: the previews first, the night
 * map follows the day map, and a max map comes after its 4096 stand-in, which takes its place in
 * the order). test/repo.textures.test.mjs checks it against the real keysForTier.
 */
export function tierTextureKeys(cfg) {
    const day = cfg.dayTex === 'day2k' ? 'day2k' : cfg.dayTex === 'day8k' ? 'day8k' : 'day4k';
    const night = { day2k: 'night2k', day4k: 'night4k', day8k: 'night8k' }[day];
    const clouds = ['clouds2k', 'brc4k', 'clouds8k'].includes(cfg.clouds) ? cfg.clouds : null;
    const moon = cfg.moonTex === 'moon4k' ? 'moon4k' : 'moon';
    const stand = (k) => INTERIM[k] ?? k;
    const keys = ['dayPreview', 'nightPreview', stand(day), stand(night)];
    const push = (k) => { if (k && !keys.includes(k)) keys.push(k); };
    push({ roughness2k: 'roughness2k', roughness: 'brc4k' }[cfg.oceanMask]);
    push(stand(clouds));
    push(stand(moon));
    push('milkyway');
    for (const k of [day, night, clouds, moon]) if (INTERIM[k]) push(k);
    return keys;
}

/** The modules a boot runs: index.html's preload lists, the astro worker's graph, and SOON_ENTRIES with what they import. */
function openingModules(importMap) {
    const { core, view3d } = bootModules(ROOT);
    const worker = crawlModules(ROOT, [{ path: 'js/astro/worker.js', context: 'worker' }], importMap).modules;
    return new Set([...core, ...view3d, ...worker, ...crawlModules(ROOT, SOON_ENTRIES.map((path) => ({ path })), importMap).modules]);
}

/** The page shell and module graph; falls back to "all of js/ + vendor JS" without a v2 index.html. */
export function shellAndModules() {
    const html = fs.readFileSync(path.join(ROOT, 'index.html'), 'utf8');
    const doc = parseHtml(html);
    const shell = ['index.html'];
    for (const l of doc.links) {
        const rel = (l.rel ?? '').toLowerCase();
        if ((rel.includes('stylesheet') || rel.includes('manifest')) && l.href && !/^[a-z]+:/i.test(l.href)) {
            shell.push(l.href.replace(/^\.\//, ''));
        }
    }
    const { entries } = pageEntries(doc);
    if (entries.length && entries.every((e) => size(e.path) !== null)) {
        const all = pageModules(ROOT), g = pageModules(ROOT, SKY_ENTRIES), opening = openingModules(doc.importMap);
        return {
            shell, modules: g.modules.filter((m) => opening.has(m)), later: g.modules.filter((m) => !opening.has(m)), sky: all.modules.filter((m) => !g.modules.includes(m)),
            mode: 'what opening index.html runs', missing: all.missing, external: all.external,
        };
    }
    const all = siteFiles(ROOT).filter((f) => /\.m?js$/.test(f) && (f.startsWith('js/') || f.startsWith('vendor/')));
    return { shell, modules: all, later: [], sky: [], mode: 'approximate: all js/ + vendor JS (index.html has no local module entry yet)', missing: [], external: [] };
}

const fmt = (b) => (b >= MB ? `${(b / MB).toFixed(2)} MB` : `${(b / KB).toFixed(0)} KB`);

async function main() {
    const problems = [];
    const { assets, source: assetSource } = readAssets();
    const { tiers, source: tierSource } = await readTiers();
    const { shell, modules, later, sky, mode, missing, external } = shellAndModules();
    for (const m of missing) problems.push(`module graph: missing ${m.path} (imported by ${m.from})`);
    if (external.length) {
        console.warn(`warning: ${external.length} module(s) load from the network and are not counted `
            + `(offline-first requires vendoring): ${[...new Set(external)].slice(0, 4).join(', ')}`);
    }

    const sum = (files) => files.reduce((a, f) => a + (size(f) ?? 0), 0);
    const sumWire = (files) => files.reduce((a, f) => a + wire(f), 0);
    const data = ['data/sky.json', 'data/cities.json'];
    const base = [...new Set([...shell, ...modules, ...data])];
    const baseBytes = sum(base);

    const rows = [];
    for (const name of ['low', 'medium', 'high', ...INFO_TIERS]) {
        if (!tiers[name]) continue;
        const keys = tierTextureKeys(tiers[name]);
        const tex = keys.map((k) => assets[k]).filter(Boolean);
        for (const k of keys) if (!assets[k]) problems.push(`${name}: no ASSETS entry for texture key "${k}"`);
        for (const t of tex) if (size(t) === null) problems.push(`${name}: missing ${t}`);
        const raw = baseBytes + sum(tex);
        const gz = sumWire(base) + sumWire(tex);
        const budget = TIER_BUDGETS[name] ?? null;
        rows.push({ name, raw, gz, budget, keys });
        if (budget !== null && raw > budget) problems.push(`${name} tier: ${fmt(raw)} > budget ${fmt(budget)}`);
    }

    const skyBytes = sum(sky);
    if (skyBytes > SKY_BUDGET) problems.push(`sky view: ${fmt(skyBytes)} > budget ${fmt(SKY_BUDGET)}`);

    const laterBytes = sum(later);
    if (laterBytes > LATER_BUDGET) problems.push(`later: ${fmt(laterBytes)} > budget ${fmt(LATER_BUDGET)}`);

    const staged = siteFiles(ROOT);
    const stagedBytes = sum(staged);
    if (stagedBytes > STAGING_BUDGET) problems.push(`staged site: ${fmt(stagedBytes)} > ${fmt(STAGING_BUDGET)}`);
    const fileRows = [];
    for (const [f, budget] of Object.entries(FILE_BUDGETS)) {
        const s = size(f);
        fileRows.push({ f, s, budget });
        if (s !== null && s > budget) problems.push(`${f}: ${fmt(s)} > ${fmt(budget)}`);
    }

    if (process.argv.includes('--json')) {
        console.log(JSON.stringify({ ok: !problems.length, mode, tiers: rows, sky: { modules: sky, bytes: skyBytes, budget: SKY_BUDGET }, later: { modules: later, bytes: laterBytes, budget: LATER_BUDGET }, staged: { files: staged.length, bytes: stagedBytes },
            files: fileRows, problems }, null, 2));
    } else {
        console.log(`JS: ${modules.length} modules (${mode}); shell ${shell.join(', ')}`);
        console.log(`textures: ${assetSource}; tiers: ${tierSource}`);
        console.log(`  base (shell + JS + sky/cities data)  ${fmt(baseBytes)}`);
        for (const r of rows) {
            const verdict = r.budget === null ? 'info' : r.raw <= r.budget ? 'ok  ' : 'FAIL';
            const limit = r.budget === null ? 'no budget' : fmt(r.budget);
            console.log(`  ${verdict}  ${r.name.padEnd(6)} ${fmt(r.raw).padStart(9)} raw / ${limit}`
                + `   ≈ ${fmt(r.gz)} wire   [${r.keys.join(', ')}]`);
        }
        const medium = rows.find((r) => r.name === 'medium');
        console.log(`  ${skyBytes <= SKY_BUDGET ? 'ok  ' : 'FAIL'}  sky view adds ${fmt(skyBytes)} raw / ${fmt(SKY_BUDGET)}   ≈ ${fmt(sumWire(sky))} wire, ${sky.length} modules (medium with it: ${fmt((medium?.raw ?? 0) + skyBytes)})`);
        console.log(`  ${laterBytes <= LATER_BUDGET ? 'ok  ' : 'FAIL'}  later adds ${fmt(laterBytes)} raw / ${fmt(LATER_BUDGET)}   ≈ ${fmt(sumWire(later))} wire, ${later.length} modules (in idle moments or with a click; medium with it: ${fmt((medium?.raw ?? 0) + laterBytes)})`);
        console.log(`  ${stagedBytes <= STAGING_BUDGET ? 'ok  ' : 'FAIL'}  staged ${fmt(stagedBytes).padStart(9)} / ${fmt(STAGING_BUDGET)} (${staged.length} files)`);
        for (const r of fileRows) {
            if (r.s === null) continue;
            console.log(`  ${r.s <= r.budget ? 'ok  ' : 'FAIL'}  ${r.f.padEnd(36)} ${fmt(r.s).padStart(9)} / ${fmt(r.budget)}`);
        }
        if (problems.length) console.log(`\n${problems.length} problem(s):\n  ${problems.join('\n  ')}`);
        console.log(problems.length ? 'FAIL' : 'PASS');
    }
    process.exit(problems.length ? 1 : 0);
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) await main();
