/**
 * Scenery worker: downloads a place's map tiles (geo/scenery-source.js), builds its site
 * (geo/scenery.js) and answers skyline requests as the viewer rises. Started by render/scenery.js the
 * first time it is needed.
 *
 * In:  {op:'site', id, lat, lon, tier, offline?, whole?} · {op:'skyline', id, eyeM} · {op:'cancel'}
 * Out: {id, building:true} (it hears nothing until the site is there) · {id, site, skyline, hills, missing, partial} ·
 *      {id, eyeM, skyline} · {id, error}; typed arrays are
 *      transferred, except the terrain positions and wall plans kept here for the skyline. `missing`: what
 *      could not be had, of 'map' | 'terrain' | 'colour' (empty: all of it). `partial`: only the neighbourhood,
 *      the whole site follows under the same id (never with `whole`, when the place is on screen already).
 * @module geo/scenery-worker
 */
import { LAYERS, SHORTBREAD, tilePlan, firstTiles, decodeTerrarium, doubled, fromShortbread, buildSite, skyline } from './scenery.js';
import { decodeTile } from './mvt.js';
import { createLoader, NoTile } from './scenery-source.js';
import { HORIZON_SAMPLES } from './horizon.js';
import { detailTile } from './detail.js';

/** Few enough that on a slow line the tiles underfoot, which come first, are not starved by the far ones. */
const PARALLEL = 12;
/** How long the satellite colour may keep the finished terrain and buildings waiting. */
const COLOUR_GRACE_MS = 2500;
let current = null;      // {id, terrain, edges}
let abort = null;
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
        const layers = service === 'versatiles' ? fromShortbread(decodeTile(bytes, SHORTBREAD)) : decodeTile(bytes, LAYERS);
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
    sat: (bytes) => pixels(bytes),
};

/**
 * Fills the plan's tiles, those of the neighbourhood (`first`) before all others; what cannot be had stays empty.
 * @param {() => void} onFirst the neighbourhood is there
 */
async function load(plan, first, loader, signal, onFirst) {
    const mid = (list) => {
        const x = list.reduce((s, t) => s + t.x, 0) / list.length, y = list.reduce((s, t) => s + t.y, 0) / list.length;
        return list.slice().sort((a, b) => Math.hypot(a.x - x, a.y - y) - Math.hypot(b.x - x, b.y - y));
    };
    const kinds = ['vec', 'dem', 'sat'].map((k) => [...mid(plan[k])].map((t) => [k, t]));
    const jobs = kinds.flat().filter(([, t]) => first.has(t)).concat(kinds.flat().filter(([, t]) => !first.has(t)));
    let next = 0, shapes = plan.vec.length + plan.dem.length, shaped, begin = first.size;
    const ready = new Promise((resolve) => { shaped = resolve; });
    const all = Promise.all(Array.from({ length: PARALLEL }, async () => {
        while (next < jobs.length && !signal.aborted) {
            const [kind, tile] = jobs[next++];
            try {
                Object.assign(tile, await loader.get(kind, tile, READ[kind], signal));
            } catch (err) {
                tile.none = err instanceof NoTile;
            }
            if (first.has(tile) && --begin === 0) onFirst();
            if (kind !== 'sat' && --shapes === 0) shaped();
        }
    }));
    await Promise.race([all, ready.then(() => new Promise((r) => setTimeout(r, COLOUR_GRACE_MS)))]);
}

/** Sends a built site off: its arrays go over whole, the skyline's own data stays. */
function send(id, s, missing, partial) {
    current = { id, terrain: { pos: s.terrain.pos.slice(), A: s.terrain.A, K: s.terrain.K }, edges: s.buildings?.edges ?? null };
    if (s.buildings) delete s.buildings.edges;
    const alt = skyline(current, 1.7, new Float32Array(HORIZON_SAMPLES));
    const hills = skyline({ terrain: current.terrain, edges: null }, 1.7, new Float32Array(360));
    const buffers = new Set([alt.buffer, hills.buffer, s.lamps.buffer, ...(s.walls ? [s.walls.buffer] : [])]);
    const parts = [s.terrain, s.buildings, s.near, s.far, s.town?.solid, s.town?.fine, s.flora?.cards, s.flora?.cast, s.flora?.wood];
    for (const part of parts) for (const v of Object.values(part ?? {}).flat()) if (ArrayBuffer.isView(v)) buffers.add(v.buffer);
    if (!sent) { s.detail = detailTile(); buffers.add(s.detail.buffer); sent = true; }
    postMessage({ id, site: s, skyline: alt, hills, missing, partial }, [...buffers]);
}

async function site({ id, lat, lon, tier, offline, whole }) {
    abort?.abort();
    const mine = abort = new AbortController();
    const plan = tilePlan(lat, lon, tier);
    if (!plan) throw new Error('no tiles here');
    const loader = createLoader({ offline }), t0 = performance.now();
    // The neighbourhood is built and shown as soon as its own tiles are here, while the rest still downloads.
    let stand = null;
    const onFirst = () => {
        if (whole || mine.signal.aborted) return;
        postMessage({ id, building: true });
        const t1 = performance.now(), s = buildSite({ lat, lon, tier, ...plan, first: true });
        if (!s || !s.buildings) { postMessage({ id, building: false }); return; }
        stand = s.stand;
        s.counts.loadMs = Math.round(t1 - t0);
        s.counts.buildMs = Math.round(performance.now() - t1);
        s.counts.sources = loader.used;
        send(id, s, [], true);
    };
    await load(plan, firstTiles(plan, lat, lon), loader, mine.signal, () => { try { onFirst(); } catch { stand = null; postMessage({ id, building: false }); } });
    if (mine.signal.aborted) return;
    const missing = [];
    const lost = (l) => l.filter((t) => !t.none && !t.layers && !t.data).length;
    if (lost(plan.vec) > plan.vec.length / 4) missing.push('map');
    if (lost(plan.dem) > plan.dem.length / 4) missing.push('terrain');
    if (lost(plan.sat) > plan.sat.length / 2) missing.push('colour');
    // (A breath first: a place asked for meanwhile is heard before the long build.)
    await new Promise((r) => setTimeout(r, 0));
    if (mine.signal.aborted) return;
    postMessage({ id, building: true });                 // from here on no message is heard: a newer request replaces the worker
    const t1 = performance.now(), s = buildSite({ lat, lon, tier, ...plan, stand });
    if (!s) throw new Error('no map data');
    s.counts.loadMs = Math.round(t1 - t0);
    s.counts.buildMs = Math.round(performance.now() - t1);
    s.counts.sources = loader.used;
    send(id, s, missing, false);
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
        else if (data.op === 'skyline' && current?.id === data.id) {
            const alt = skyline(current, data.eyeM, new Float32Array(HORIZON_SAMPLES));
            postMessage({ id: data.id, eyeM: data.eyeM, skyline: alt }, [alt.buffer]);
        }
    } catch (err) {
        postMessage({ id: data.id, error: String(err?.message ?? err) });
    }
});
