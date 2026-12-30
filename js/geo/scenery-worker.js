/**
 * Scenery worker: downloads a place's map tiles (geo/scenery-source.js), builds its site
 * (geo/scenery.js) and answers skyline requests as the viewer rises. Started by render/scenery.js the
 * first time it is needed.
 *
 * In:  {op:'site', id, lat, lon, tier, offline?, whole?, exact?, home?} · {op:'skyline', id, eyeM, at?} · {op:'cancel'}
 * Out: {id, building:true} (it hears nothing until the site is there; with shore:true once waves are found to come there) · {id, site, skyline, hills, missing, partial} ·
 *      {id, eyeM, skyline} · {id, error}; typed arrays are
 *      transferred, except the terrain positions and wall plans kept here for the skyline. `missing`: what
 *      could not be had, of 'map' | 'terrain' | 'stretch' (either, only farther off) | 'feet' | 'colour' | 'tall' (empty: all of it). `partial`: only the neighbourhood,
 *      the whole site follows under the same id (never with `whole`, when the place is on screen already). `exact`: one stands at lat, lon itself,
 *      not at the finest spot near by; `home`: site.home of the site one steps from (geo/scenery.js buildSite), or what an address has kept of it; null on arrival.
 *
 * A place's decoded tiles stay here until another asks for others: one a few steps away, or another quality of the same one,
 * fetches and decodes only what it has not (geo/tile-store.js), and is built whole at once where that takes no more than a second.
 * Nobody stepping on for a while, they go.
 * @module geo/scenery-worker
 */
import { LAYERS, TAGS, SHORTBREAD, Z_DEM_NEAR, tilePlan, firstTiles, lacking, decodeTerrarium, doubled, fromShortbread, openWater, buildSite, skyline } from './scenery.js';
import { decodeTile } from './mvt.js';
import { inflate } from './pmtiles.js';
import { createLoader, NoTile } from './scenery-source.js';
import { heightSpots, inHeights, mayLack } from './found.js';
import { HORIZON_SAMPLES } from './horizon.js';
import { detailTile } from './detail.js';
import { createTileStore } from './tile-store.js';

/** Room for the neighbourhood's own tiles at once; few enough that on a slow line the far ones do not starve them. */
const PARALLEL = 16;
/** How long the satellite colour may keep the finished terrain and buildings waiting. */
const COLOUR_GRACE_MS = 2500;
/**
 * How long the finished neighbourhood waits for the buildings the map lacks and their heights: without them it is not shown
 * early, for no house may pop up in a street one stands in. And how long the whole place waits for them.
 */
const EXTRA_WAIT_MS = 3000, EXTRA_MOST_MS = 9000;
/** The found buildings' layer, and what is read of each. */
const FEET_LAYER = 'goog_msft_osm_building_footprints', FEET = new Set([FEET_LAYER]), FEET_TAGS = new Set(['bf_source', 'confidence']);
/** What the skylines are made of, of the last two places built: whoever takes a step stands in the one while the other is made ready. {id, terrain, edges}, the newest last. */
const sites = [];
let abort = null;
/** What the last whole place took to build (ms), and up to where the next one, all of whose tiles are here, needs no neighbourhood first. */
let lastMs = Infinity;
const AT_ONCE_MS = 1000;
/** The street texture goes out once, with the first site. */
let sent = false;

/** An image's RGBA pixels, exactly as stored. */
async function pixels(bytes) {
    const img = await createImageBitmap(new Blob([bytes]), { colorSpaceConversion: 'none', premultiplyAlpha: 'none' });
    const ctx = new OffscreenCanvas(img.width, img.height).getContext('2d', { willReadFrequently: true });
    ctx.drawImage(img, 0, 0);
    const size = img.width;
    img.close();
    return { size, data: ctx.getImageData(0, 0, size, size).data };
}

const READ = {
    vec(bytes, service) {
        const layers = service === 'versatiles' ? fromShortbread(decodeTile(bytes, SHORTBREAD)) : decodeTile(bytes, LAYERS, TAGS);
        // A full tile without one layer we know is a schema we do not.
        if (bytes.length > 4000 && !Object.values(layers).some((l) => l.length)) throw new Error('unknown schema');
        return { layers };
    },
    async dem(bytes) {
        const p = await pixels(bytes);
        const data = decodeTerrarium(p.data, p.size);
        for (let i = 0; i < data.length; i += 997) if (!(data[i] > -12000 && data[i] < 9000)) throw new Error('not elevations');
        return p.size === 256 ? { size: 512, data: doubled(data, 256) } : { size: p.size, data };
    },
    /** The surveyed ground near by comes from its own service or not at all: what stands in for that has nothing finer, and would be taken for a survey. */
    near(bytes, service) { if (service !== 'mapterhorn') throw new NoTile(service); return READ.dem(bytes); },
    sat: (bytes) => pixels(bytes),
    async feet(bytes) {
        const layers = decodeTile(bytes[0] === 0x1f && bytes[1] === 0x8b ? await inflate(bytes) : bytes, FEET, FEET_TAGS);
        return { features: layers[FEET_LAYER] };
    },
};

/** The decoded tiles of the place built last, and of the one being loaded. */
const store = createTileStore();
/** How long (ms) they wait for the next step: they are tens of megabytes, and decoded again in a third of a second. Less where memory is short. */
const KEEP_MS = 180e3, KEEP_SMALL_MS = 30e3;
let letGo;
function keepTiles(tier) {
    clearTimeout(letGo);
    letGo = setTimeout(() => store.clear(), tier === 'low' || /** @type {any} */ (navigator).deviceMemory <= 4 ? KEEP_SMALL_MS : KEEP_MS);
}
/** The found buildings and heights of the last few places: another quality of a place asks for them again at once. */
const kept = new Map();
function keepFor(key, signal, make) {
    const old = kept.get(key);
    if (old && !old.signal.aborted) return old.p;            // (what was given up for another place comes to nothing)
    const e = { signal, p: make() };
    e.p.then(() => { e.signal = NEVER; }, () => { if (kept.get(key) === e) kept.delete(key); });
    kept.delete(key);
    kept.set(key, e);
    if (kept.size > 24) kept.delete(kept.keys().next().value);
    return e.p;
}
/** Where on this walk heights were asked for beside the steps (geo/found.js heightSpots). */
let ahead = [];
/** The signal of what is here already: leaving the place it was loaded for takes nothing away. */
const NEVER = new AbortController().signal;

/**
 * Fills the plan's tiles, those of the neighbourhood (`first`) before all others; what cannot be had stays empty.
 * `plan.feet` and `plan.tall` are extras: a place is whole without them, and does not wait for them for ever.
 * @param {() => void} onFirst the neighbourhood is there, with its extras
 */
async function load(plan, { lat, lon, home }, first, loader, signal, onFirst) {
    const mid = (list) => {
        const x = list.reduce((s, t) => s + t.x, 0) / list.length, y = list.reduce((s, t) => s + t.y, 0) / list.length;
        return list.slice().sort((a, b) => Math.hypot(a.x - x, a.y - y) - Math.hypot(b.x - x, b.y - y));
    };
    // (What is here from the last place is not asked for again.)
    const lacks = (list) => list.filter((t) => !store.has(t)), kinds = ['vec', 'dem', 'sat'].map((k) => lacks(mid(plan[k])).map((t) => [k, t]));
    const jobs = kinds.flat().filter(([, t]) => first.has(t)).concat(kinds.flat().filter(([, t]) => !first.has(t)));
    let next = 0, shapes = lacks(plan.vec).length + lacks(plan.dem).length, shaped, begin = jobs.filter(([, t]) => first.has(t)).length, over = false;
    const ready = new Promise((resolve) => { shaped = resolve; });
    // The extras come beside the queue, or the far tiles would hold them up.
    const wait = (ms) => new Promise((r) => setTimeout(r, ms)), extra = (first1) => lacks(plan.feet).filter((t) => first.has(t) === first1).map(async (t) => {
        try { store.put('feet', t, await keepFor(`${t.z}/${t.x}/${t.y}`, signal, () => loader.get('feet', t, READ.feet, signal, first1 ? 'auto' : 'low'))); } catch (err) { t.none = err instanceof NoTile; t.lost = !t.none; if (t.none) store.put('feet', t, { none: true }); }
    });
    // (One walk, one set of heights: no house grows or shrinks with a step. The spots they are about, and what came: null where there are none.)
    const spots = plan.heights ? heightSpots(home?.tall, home?.judged ? ahead : [], lat, lon) : { now: [], ahead: [] }, grid = (at, i, s) => keepFor(String(at), s, () => loader.heights(...at, s)).then((g) => { plan.tall[i] = g; }, () => { /* `missing` says so */ });
    ahead = spots.ahead;
    plan.tallAt = [...spots.now, ...ahead];
    plan.tall = plan.tallAt.map(() => undefined);
    const tall = plan.heights ? Promise.all(spots.now.map((at, i) => grid(at, i, signal))) : null;
    ahead.forEach((at, i) => { grid(at, spots.now.length + i, NEVER); });
    const t0 = performance.now(), took = plan.took = {}, at = (k) => () => { took[k] = Math.round(performance.now() - t0); };
    // Where the map is likely whole nobody is asked for more; elsewhere at once, or when the map has shown itself thin.
    let mapped;
    // (One walk, one answer: no house comes or goes with a step.)
    const ask = home?.feet !== undefined ? Promise.resolve(home.feet) : inHeights(lat, lon) ? Promise.resolve(true) : new Promise((r) => { mapped = r; }).then(() => mayLack({ lat, lon, vec: plan.vec.filter((t) => first.has(t)) }));
    ask.then((y) => { plan.asked = y; });
    const near = ask.then((y) => (y ? Promise.all(extra(true)).then(at('feet')) : null)), extras = Promise.all([near, tall?.then(at('tall'))]);
    let maps = lacks(plan.vec).filter((t) => first.has(t)).length;
    const start = async () => {
        const inTime = await Promise.race([extras.then(() => true), wait(EXTRA_WAIT_MS)]);
        // (A tile that stalled may come when the whole place has gone out already.)
        if (inTime && !over && !signal.aborted) onFirst();
    };
    const more = ask.then((y) => (y ? Promise.all(extra(false)) : (plan.feet = [], null)));
    const all = Promise.all(Array.from({ length: PARALLEL }, async () => {
        while (next < jobs.length && !signal.aborted) {
            const [kind, tile] = jobs[next++];
            try {
                store.put(kind, tile, await loader.get(kind, tile, tile.z === Z_DEM_NEAR && kind === 'dem' ? READ.near : READ[kind], signal));
            } catch (err) {
                tile.none = err instanceof NoTile;
                if (tile.none) store.put(kind, tile, { none: true });
            }
            if (kind === 'vec' && first.has(tile) && --maps === 0) mapped?.();
            if (first.has(tile) && --begin === 0) { at('core')(); start(); }
            if (kind !== 'sat' && --shapes === 0) shaped();
        }
    }));
    if (!maps) mapped?.();
    if (!begin) { at('core')(); start(); }
    if (!shapes) shaped();
    await Promise.race([all, ready.then(() => wait(COLOUR_GRACE_MS))]);
    await Promise.race([Promise.all([extras, more]), wait(EXTRA_MOST_MS)]);
    over = true;
}

/** So long (ms) the first glimpse of a place waits for its famous buildings once its tiles are here, and so long the whole of it. */
const MARKS_MS = [2000, 9000];
let marksList;
/**
 * The famous buildings one sees from a place (geo/landmarks.js): their files are asked for at once, twice if need be. What it returns waits so long for them, and says what is here, or
 * null; `late`: some are not. What has not come for the whole place stays out for the whole walk (`said`, kept in site.home.marks): no palace takes the place of houses one stands among.
 */
function marksAt(lat, lon, before = {}) {
    const load = (f) => fetch(new URL(`../../data/landmarks/${f}.json`, import.meta.url)).then((r) => { if (!r.ok) throw new Error(`HTTP ${r.status}`); return r.json(); }), file = (f) => load(f).catch(() => load(f));
    const here = new Map();
    let m = null, ids = null;
    const all = before.none ? Promise.resolve() : Promise.all([import('./landmarks.js'), marksList ??= file('index')]).then(([mod, index]) => {
        m = mod;
        ids = m.marksNear(index.rows, lat, lon).filter((id) => before[id] !== 0);
        return Promise.all(ids.map((id) => keepFor(`mark ${id}`, NEVER, () => file(id)).then((f) => { here.set(id, f); }, () => {})));
    }).catch(() => { marksList = undefined; });
    return async (ms) => {
        if (before.none) return null;
        await Promise.race([all, new Promise((r) => setTimeout(r, ms))]);
        if (!ids) return { list: [], said: { ...before, none: 1 }, late: true };
        return ids.length ? { ...m, list: ids.filter((id) => here.has(id)).map((id) => here.get(id)), said: { ...before, ...Object.fromEntries(ids.map((id) => [id, here.has(id) ? 1 : 0])) }, late: here.size < ids.length } : null;
    };
}

/** Sends a built site off: its arrays go over whole, the skyline's own data stays. */
function send(id, s, missing, partial) {
    if (sites.at(-1)?.id === id) sites.pop();
    const current = { id, groundM: s.groundM, terrain: { pos: s.terrain.pos.slice(), A: s.terrain.A, K: s.terrain.K }, edges: s.buildings?.edges ?? null };
    sites.push(current);
    if (sites.length > 2) sites.shift();
    if (s.buildings) delete s.buildings.edges;
    const alt = skyline(current, 1.7, new Float32Array(HORIZON_SAMPLES));
    const hills = skyline({ ...current, edges: null }, 1.7, new Float32Array(360));
    const buffers = new Set([alt.buffer, hills.buffer, s.lamps.buffer, s.soak.buffer, ...(s.walls ? [s.walls.buffer] : [])]);
    const parts = [s.terrain, s.buildings, s.near, s.far, s.town?.solid, s.town?.fine, s.flora?.cards, s.flora?.cast, s.flora?.sprigs, s.flora?.sprigs?.cast, s.flora?.wood, s.coast, s.coast?.mesh, s.open, s.sunk];
    for (const part of parts) for (const v of Object.values(part ?? {}).flat()) if (ArrayBuffer.isView(v)) buffers.add(v.buffer);
    if (!sent) { s.detail = detailTile(); buffers.add(s.detail.buffer); sent = true; }
    postMessage({ id, site: s, skyline: alt, hills, missing, partial }, [...buffers]);
}

/** What the next steps must know of this site's buildings: whether more were asked for than the map has, and whose heights they stand by. */
function remember(home, { asked, heights, tall, tallAt }) {
    home.feet = asked;
    if (heights) home.tall = tallAt.filter((_, i) => tall[i] !== undefined);
}

async function site({ id, lat, lon, tier, offline, whole, exact = false, home = null }) {
    abort?.abort();
    const mine = abort = new AbortController();
    const plan = tilePlan(lat, lon, tier);
    if (!plan) throw new Error('no tiles here');
    const loader = createLoader({ offline }), t0 = performance.now(), first = firstTiles(plan, lat, lon);
    keepTiles(tier);
    store.fill(plan);
    // Nothing to wait for: the whole place is nearly as close as its neighbourhood, on a machine that builds quickly.
    const here = (list) => list.every(store.has), asks = () => inHeights(lat, lon) || mayLack({ lat, lon, vec: plan.vec.filter((t) => first.has(t)) });
    if (lastMs < AT_ONCE_MS && here(plan.vec) && here(plan.dem) && here(plan.sat) && (here(plan.feet) || !asks())) whole = true;
    // The neighbourhood is built and shown as soon as its own tiles are here, while the rest still downloads.
    let stand = null, was, as = null, all = false;
    const known = marksAt(lat, lon, home?.marks);
    // (What knows about shores comes with the first of them; and when it has found one, the sea is sent for at once.)
    const surfOf = () => (openWater(plan.vec) ? import('./surf.js').then((m) => ({ ...m, coastOf(o) {
        const c = m.coastOf(o);
        if (c && tier !== 'low') postMessage({ id, building: true, shore: true });
        return c;
    } }), () => null) : null);
    const onFirst = async () => {
        const surf = whole ? null : await surfOf(), marks = whole ? null : await known(MARKS_MS[0]);
        // (Without them it is not shown yet: they would push other houses aside a moment later.)
        if (whole || all || marks?.late || mine.signal.aborted) return;
        postMessage({ id, building: true });
        const t1 = performance.now(), s = buildSite({ lat, lon, tier, ...plan, first: true, surf, exact, home, marks });
        if (!s || !s.buildings) { postMessage({ id, building: false }); return; }
        stand = s.stand;
        was = s.shore;
        as = { size: s.home.size, scale: s.home.scale, silence: s.home.silence, woods: s.home.woods };
        remember(s.home, plan);
        s.counts.took = plan.took;
        s.counts.loadMs = Math.round(t1 - t0);
        s.counts.buildMs = Math.round(performance.now() - t1);
        s.counts.sources = loader.used;
        send(id, s, [], true);
    };
    plan.heights = tier !== 'low' && inHeights(lat, lon);
    await load(plan, { lat, lon, home }, first, loader, mine.signal, () => { onFirst().catch(() => { stand = as = null; was = undefined; postMessage({ id, building: false }); }); });
    all = true;
    if (mine.signal.aborted) return;
    const missing = lacking(plan, lat, lon, tier, !!home?.judged), lost = (l) => l.filter((t) => !t.none && !t.data).length;
    if (plan.feet.filter((t) => t.lost || (!t.none && !t.features)).length > plan.feet.length / 3) missing.push('feet');
    if (lost(plan.sat) > plan.sat.length / 2) missing.push('colour');
    if (plan.heights && plan.tall.every((g) => g === undefined)) missing.push('tall');      // (failed, or not here yet; null: there are none)
    // (A breath first: a place asked for meanwhile is heard before the long build.)
    await new Promise((r) => setTimeout(r, 0));
    const surf = await surfOf(), marks = await known(MARKS_MS[1]);
    if (mine.signal.aborted) return;
    postMessage({ id, building: true });                 // from here on no message is heard: a newer request replaces the worker
    const t1 = performance.now(), s = buildSite({ lat, lon, tier, ...plan, stand, was, as, surf, exact, home, marks });
    if (!s) throw new Error('no map data');
    remember(s.home, plan);
    lastMs = performance.now() - t1;
    s.counts.took = plan.took;
    s.counts.loadMs = Math.round(t1 - t0);
    s.counts.buildMs = Math.round(lastMs);
    s.counts.sources = loader.used;
    send(id, s, missing, false);
    keepTiles(tier);
    await loader.keep();
}

/**
 * Builds a neighbourhood that exists nowhere and throws it away: the engine has then seen the code run and
 * compiled it, and the first real place takes half the time. A place asked for meanwhile replaces this worker.
 */
function rehearse() {
    postMessage({ building: true });
    const box = (x, y, w, h) => [x, y, x + w, y, x + w, y + h, x, y + h], lat = 48, lon = 11;
    const plan = tilePlan(lat, lon, 'medium'), hill = (x, y) => 30 + 8 * Math.sin(x / 60) * Math.cos(y / 45);
    for (const t of plan.vec) {
        const building = [], transportation = [], landcover = [];
        for (let j = 0; j < 14; j++) for (let i = 0; i < 14; i++) building.push({ type: 3, tags: { render_height: 4 + (i * 7 + j * 3) % 23 }, rings: [box(0.02 + i * 0.07, 0.02 + j * 0.07, 0.03 + 0.01 * (i % 3), 0.02 + 0.015 * (j % 2))] });
        for (let i = 0; i < 14; i++) transportation.push({ type: 2, tags: { class: ['minor', 'secondary', 'service'][i % 3] }, rings: [[0.065 + i * 0.07, 0, 0.065 + i * 0.07, 1]] }, { type: 2, tags: { class: 'minor' }, rings: [[0, 0.065 + i * 0.07, 1, 0.065 + i * 0.07]] });
        landcover.push({ type: 3, tags: { class: 'wood', subclass: 'wood' }, rings: [box(0.4, 0.4, 0.2, 0.2)] }, { type: 3, tags: { class: 'grass', subclass: 'park' }, rings: [box(0.7, 0.1, 0.2, 0.2)] });
        t.layers = { building, transportation, landcover, landuse: [], water: [{ type: 3, tags: {}, rings: [box(0.1, 0.8, 0.5, 0.1)] }], park: [] };
    }
    for (const t of plan.dem) { t.size = 512; t.data = Float32Array.from({ length: 512 * 512 }, (_, i) => hill(i % 512, i >> 9)); }
    for (const t of plan.sat) { t.size = 256; t.data = Uint8ClampedArray.from({ length: 256 * 256 * 4 }, (_, i) => [70, 90, 55, 255][i & 3]); }
    const first = firstTiles(plan, lat, lon);
    buildSite({ lat, lon, tier: 'medium', vec: plan.vec.filter((t) => first.has(t)), dem: plan.dem, sat: plan.sat, first: true });
    postMessage({ building: false });
}

addEventListener('message', async ({ data }) => {
    try {
        if (data.op === 'site') await site(data);
        else if (data.op === 'rehearse') rehearse();
        else if (data.op === 'cancel') abort?.abort();
        else if (data.op === 'skyline' && sites.some((s) => s.id === data.id)) {
            const alt = skyline(sites.find((s) => s.id === data.id), data.eyeM, new Float32Array(HORIZON_SAMPLES), data.at ?? null);
            postMessage({ id: data.id, eyeM: data.eyeM, skyline: alt }, [alt.buffer]);
        }
    } catch (err) {
        postMessage({ id: data.id, error: String(err?.message ?? err) });
    }
});
