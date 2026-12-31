/**
 * Where the real surroundings come from (geo/scenery.js): open, keyless tile services, each with a way
 * to go on without it. With js/geo/geocode.js and js/geo/weather.js, the only module that names other
 * hosts. Requests carry no credentials, and no referrer but this site's bare address to OpenFreeMap, whose terms
 * want to know the app; what a service can see is which tiles, so roughly which place, is viewed.
 *
 *  - buildings, streets, water: OpenFreeMap (OpenStreetMap, OpenMapTiles schema; ODbL), else VersaTiles
 *    (the same data in the Shortbread schema);
 *  - elevation: Mapterhorn (Terrarium WebP, various open licences), else the Terrain Tiles on AWS
 *    (Mapzen's compilation, Terrarium PNG);
 *  - land colour: EOX Sentinel-2 cloudless 2016 (CC BY 4.0; later years are non-commercial), else none;
 *  - buildings nobody has mapped yet: VIDA's merge of Google's and Microsoft's detected footprints with OpenStreetMap's
 *    (ODbL), one PMTiles archive on Source Cooperative, else none;
 *  - heights of buildings nobody has measured: Google's Open Buildings 2.5D Temporal, 2023 (CC BY 4.0 or ODbL; Africa,
 *    South and South-East Asia, Latin America), GeoTIFFs read by byte ranges, else none.
 *
 * A service that fails twice without ever answering is left alone and its backup asked instead. Every
 * tile that arrives is also kept in a Cache of this origin, and answers when no service does: a place
 * seen before still opens offline. A tile a service does not have (404: open sea) is an answer too.
 *
 * Pure apart from fetch and caches.
 * @module geo/scenery-source
 */
import { openArchive } from './pmtiles.js';
import { placeOf, readWindow, s2Token, utm, utmZone } from './cog.js';

const VECTOR_INDEX = 'https://tiles.openfreemap.org/planet';
export const SERVICES = {
    vec: [{ name: 'openfreemap', url: null }, { name: 'versatiles', url: 'https://tiles.versatiles.org/tiles/osm/{z}/{x}/{y}' }],
    dem: [{ name: 'mapterhorn', url: 'https://tiles.mapterhorn.com/{z}/{x}/{y}.webp' },
        { name: 'aws', url: 'https://s3.amazonaws.com/elevation-tiles-prod/terrarium/{z}/{x}/{y}.png' }],
    /** The surveyed ground near by comes from there or not at all: what stands in for it has nothing finer, and would be taken for a survey. */
    near: [{ name: 'mapterhorn', url: 'https://tiles.mapterhorn.com/{z}/{x}/{y}.webp' }],
    feet: [{ name: 'vida', archive: 'https://data.source.coop/vida/google-microsoft-osm-open-buildings/pmtiles/goog_msft_osm.pmtiles', head: '../../data/footprints-head.bin' }],
    sat: [{ name: 'eox', url: 'https://tiles.maps.eox.at/wmts/1.0.0/s2cloudless_3857/default/g/{z}/{y}/{x}.jpg' }],
};
/** A download that brings nothing for this long has stalled; a slow one that keeps coming may take its time. */
const STALL_MS = 8000;
/** The tiles kept for later: about a dozen places. */
const CACHE = 'scenery-tiles-1';
const CACHE_TILES = 420;

const fill = (tpl, { z, x, y }) => {
    const k = 2 ** z;
    return tpl.replace('{z}', String(z)).replace('{x}', String(((x % k) + k) % k)).replace('{y}', String(y));
};

/** A tile the service says it does not have. */
export class NoTile extends Error {}

/** The whole body of a URL. Aborts on a stall and tries once more; rejects with NoTile on 404/204. */
async function download(url, signal, { again = true, from = 0, length = 0, priority = 'auto' } = {}) {
    const c = new AbortController(), stop = () => c.abort(signal.reason);
    if (signal?.aborted) throw signal.reason;
    signal?.addEventListener('abort', stop, { once: true });
    let timer = 0;
    const alive = () => {
        clearTimeout(timer);
        timer = setTimeout(() => c.abort(new DOMException('no data for a while', 'TimeoutError')), STALL_MS);
    };
    try {
        alive();
        const res = await fetch(url, {
            credentials: 'omit', referrerPolicy: url.startsWith('https://tiles.openfreemap.org/') ? 'strict-origin' : 'no-referrer', signal: c.signal, priority,
            // (Not through the browser's own cache: it hands out the parts of one file one after the other, seconds late.)
            ...(length ? { headers: { Range: `bytes=${from}-${from + length - 1}` }, cache: 'no-store' } : null),
        });
        // (A file read in parts must be there: gone, it is a failure, not an empty place.)
        if ((res.status === 404 || res.status === 204) && !length) throw new NoTile(url);
        // (A server that ignores the range would send the whole archive, hundreds of gigabytes.)
        if (!res.ok || (length && res.status !== 206)) throw new Error(`HTTP ${res.status}`);
        const parts = [], reader = res.body.getReader();
        let size = 0;
        for (;;) {
            alive();
            const { done, value } = await reader.read();
            if (done) break;
            parts.push(value);
            size += value.length;
        }
        const out = new Uint8Array(size);
        let o = 0;
        for (const p of parts) { out.set(p, o); o += p.length; }
        return out;
    } catch (err) {
        c.abort();                                           // (whatever was still coming of an answer not wanted)
        if (!again || signal?.aborted || err instanceof NoTile) throw err;
        return download(url, signal, { again: false, from, length, priority });
    } finally {
        clearTimeout(timer);
        signal?.removeEventListener('abort', stop);
    }
}

let vectorTpl = null;
/** OpenFreeMap's URL template (its path names the week's data version). Shared by all places, so no one place's abort ends it. */
async function vectorTemplate() {
    vectorTpl ??= download(VECTOR_INDEX).then((b) => {
        const tpl = JSON.parse(new TextDecoder().decode(b)).tiles?.[0];
        if (typeof tpl !== 'string' || !/\{z\}.*\{x\}.*\{y\}/.test(tpl)) throw new Error('unknown index');
        return tpl;
    });
    try {
        return await vectorTpl;
    } catch (err) {
        vectorTpl = null;
        throw err;
    }
}

const archives = new Map();
/**
 * An archive of tiles, opened once for all places. Its beginning, the same for everybody, comes with the app (`head`,
 * scripts/build-heights-index.mjs) and saves a round trip; `live`: read from the service after all.
 */
function archiveAt({ archive: url, head }, live) {
    const key = live ? `${url} live` : url;
    if (!archives.has(key)) {
        const range = (from, length, signal, priority) => download(url, signal, { from, length, priority });
        const own = live || !head ? Promise.resolve(null) : fetch(new URL(head, import.meta.url)).then(async (r) => (r.ok ? new Uint8Array(await r.arrayBuffer()) : null)).catch(() => null);
        const p = own.then((h) => openArchive(range, h)).then((a) => Object.assign(a, { live }));
        p.catch(() => archives.delete(key));
        archives.set(key, p);
    }
    return archives.get(key);
}
/** One tile as an archive stores it. */
async function archived(s, { z, x, y }, signal, priority) {
    const k = 2 ** z, ask = async (live) => (await archiveAt(s, live)).tile(z, ((x % k) + k) % k, y, signal, priority);
    let bytes;
    // (Should the archive have changed under the beginning we know, nothing in it is where that says.)
    try { bytes = await ask(false); } catch (err) { if (signal?.aborted || !s.head) throw err; bytes = await ask(true); }
    if (!bytes) throw new NoTile(s.archive);
    return bytes;
}

// ---- building heights ------------------------------------------------------------------------------
const HEIGHTS = 'https://storage.googleapis.com/storage/v1/b/open-buildings-temporal-data/o';
/** Where there are any, roughly: [south, north, west, east]. Elsewhere nobody is asked. */
export const HEIGHTS_IN = [[-36, 38, -19, 52], [5, 38, 60, 98], [-12, 29, 91, 142], [-56, 33, -118, -33]];
/** The dataset's year; the S2 level its files are filed by, the layer in them, metres per value, and how far round (m). */
export const HEIGHTS_YEAR = '2023_06_30';
const S2_LEVEL = 7, LAYER = 1, HEIGHT_M = 4, HEIGHT_R = 560;
/** A height as one byte: 0.4 m steps up to 101 m (the data ends at 100); 255 = not known. */
export const HEIGHT_STEP = 0.4;
/** The parts of the height files read last: a place a few steps away reads the same ones, and need not wait for them again. */
const parts = new Map(), PARTS = 40;
/** Forgets them, as a new worker starts (the tests' world changes under them). */
export function forgetHeights() { parts.clear(); searched = cityFiles = null; }
const heightFile = (name) => async (from, length, signal) => {
    const key = `${name} ${from} ${length}`, had = parts.get(key);
    if (had) return had;
    const b = await download(`${HEIGHTS}/${encodeURIComponent(name)}?alt=media`, signal, { from, length });
    parts.set(key, b);
    if (parts.size > PARTS) parts.delete(parts.keys().next().value);
    return b;
};

/**
 * The files that cover a place and what lies round it, from the list of the cities the app knows (data/heights.json,
 * scripts/build-heights-index.mjs), the place's own first; null where the list does not say.
 * @returns {Promise<{files:string[], zone:number, south:boolean}|null>}
 */
let cityFiles = null;
async function cityFilesAt(lat, lon) {
    cityFiles ??= fetch(new URL('../../data/heights.json', import.meta.url)).then((r) => { if (!r.ok) throw new Error(`HTTP ${r.status}`); return r.json(); }).catch(() => { cityFiles = null; return null; });
    const list = await cityFiles, token = s2Token(lat, lon, S2_LEVEL), own = utmZone(lon);
    if (list?.v !== 2 || list.year !== HEIGHTS_YEAR) return null;
    // (A region on the border of two zones is filed in one of them, not always the place's own.)
    const near = list.rows.filter((r) => [0, 1, 59].includes(Math.abs(r[1] - own))).flatMap(([t, zone, south, files]) => {
        const [e, n] = utm(lat, lon, zone, !!south);
        return files.map(([file, x, y]) => ({ name: `v1/geotiffs/${t}_${HEIGHTS_YEAR}/tile_${file}.tif`, own: t === token, zone, south: !!south, by: Math.max(x - e, e - x - list.size, n - y, y - list.size - n) }));
    });
    const main = near.find((f) => f.own && f.by < 0);
    return main ? { zone: main.zone, south: main.south, files: [main, ...near.filter((f) => f !== main && f.zone === main.zone && f.south === main.south && f.by < HEIGHT_R)].map((f) => f.name) } : null;
}

/** The file such a search found last, and where it lies. */
let searched = null;
const covers = (p, lat, lon) => { const [e, n] = utm(lat, lon, p.zone, p.south); return e >= p.x && e < p.x + p.w * p.m && n <= p.y && n > p.y - p.h * p.m; };
/** The file that covers a place, out of the fifty or so of its region, whose names tell nothing. The first that does ends the search, whatever became of the others. */
async function regionFileAt(lat, lon, signal) {
    if (searched && covers(searched.p, lat, lon)) return searched.at;
    const list = JSON.parse(new TextDecoder().decode(await download(`${HEIGHTS}?prefix=v1/geotiffs/${s2Token(lat, lon, S2_LEVEL)}_${HEIGHTS_YEAR}/&fields=items(name)`, signal))).items ?? [];
    if (!list.length) return null;
    const c = new AbortController(), stop = () => c.abort(signal.reason);
    signal?.addEventListener('abort', stop, { once: true });
    try {
        return await new Promise((resolve, reject) => {
            let next = 0, left = list.length, failure = null;
            const probe = async () => {
                while (next < list.length && !c.signal.aborted) {
                    const { name } = list[next++];
                    try {
                        const p = placeOf(await heightFile(name)(0, 4096, c.signal));
                        if (covers(p, lat, lon)) { searched = { p, at: { files: [name], zone: p.zone, south: p.south } }; resolve(searched.at); return; }
                    } catch (err) { failure = err; }
                    if (--left === 0) { if (failure) reject(failure); else resolve(null); }
                }
                if (c.signal.aborted) reject(c.signal.reason);
            };
            for (let i = 0; i < 26; i++) probe();
        });
    } finally {
        signal?.removeEventListener('abort', stop);
        c.abort();
    }
}

/**
 * How high the buildings stand round a place, as the satellites see it.
 * @returns {Promise<{x:number, y:number, m:number, w:number, h:number, zone:number, south:boolean, data:Uint8Array}|null>} UTM corner
 *   (north-west), metres per value, size, zone and hemisphere; `data` in steps of HEIGHT_STEP, 255 where nothing is known; null outside the dataset
 */
async function heightsAt(lat, lon, signal) {
    const at = await cityFilesAt(lat, lon) ?? await regionFileAt(lat, lon, signal);
    if (!at) return null;
    const [e, n] = utm(lat, lon, at.zone, at.south);
    // (The place's own file must be read; what a neighbour adds at the edge may be missing.)
    const parts = (await Promise.all(at.files.map((f, i) => readWindow(heightFile(f), { layer: LAYER, m: HEIGHT_M, x: e, y: n, r: HEIGHT_R }, signal).catch((err) => { if (!i) throw err; return null; })))).filter(Boolean);
    if (!parts.length) return null;
    const { m, x: x0, y: y0 } = parts[0], w = 2 * Math.ceil(HEIGHT_R / m), x = x0 + Math.floor((e - HEIGHT_R - x0) / m) * m, y = y0 - Math.floor((y0 - n - HEIGHT_R) / m) * m, data = new Uint8Array(w * w).fill(255);
    let known = 0;
    for (const g of parts) {
        const di = Math.round((x - g.x) / m), dj = Math.round((g.y - y) / m);
        for (let j = Math.max(0, -dj); j < Math.min(w, g.h - dj); j++) for (let i = Math.max(0, -di); i < Math.min(w, g.w - di); i++) {
            const v = g.data[(j + dj) * g.w + i + di];
            if (!(v >= 0 && v < 400)) continue;
            // (Where two overlap, the one that saw something: a file is empty beyond its region.)
            const s = Math.min(254, Math.round(v / HEIGHT_STEP)), o = j * w + i;
            if (data[o] === 255 || s > data[o]) data[o] = s;
            known++;
        }
    }
    return known ? { x, y, m, w, h: w, zone: at.zone, south: at.south, data } : null;
}

const openCache = () => (typeof caches === 'undefined' ? Promise.reject(new Error('no cache')) : caches.open(CACHE));
const cacheKey = (kind, name, { z, x, y }) => new URL(`scenery-tile/${kind === 'near' ? 'dem' : kind}/${name}/${z}/${x}/${y}`, globalThis.location?.href ?? 'http://localhost/').href;

/** What has come and is not yet in the cache, of all places: also what a place given up meanwhile had brought. */
const fresh = [];

/**
 * One loader per place: `get(kind, tile, read, signal)` answers with read(bytes, service name), from the
 * first service whose tile read() understands (a format that changed counts as a failure), else from the
 * tiles kept earlier. Rejects with NoTile where there is none, or the last error. `used` tells, per
 * kind, how it went: {ok, none, failed, backup, kept}.
 * @param {{offline?:boolean}} [opts]
 */
export function createLoader({ offline = false } = {}) {
    const used = {}, fails = {}, wins = {};
    const from = async (kind, s, tile, signal, priority) => (s.archive ? archived(s, tile, signal, priority) : download(fill(s.url ?? await vectorTemplate(), tile), signal, { priority }));
    return {
        used,
        async get(kind, tile, read, signal, priority) {
            const u = used[kind] ??= { ok: 0, none: 0, failed: 0, backup: 0, kept: 0 };
            let last = new Error('offline');
            for (let i = 0; i < SERVICES[kind].length && !offline; i++) {
                const s = SERVICES[kind][i];
                if (!wins[s.name] && fails[s.name] >= 2) continue;
                try {
                    const bytes = await from(kind, s, tile, signal, priority), out = await read(bytes, s.name);
                    wins[s.name] = true;
                    u.ok++;
                    if (i > 0) u.backup++;
                    fresh.push([cacheKey(kind, s.name, tile), bytes]);
                    return out;
                } catch (err) {
                    if (signal?.aborted) throw err;
                    if (err instanceof NoTile) { wins[s.name] = true; u.none++; throw err; }
                    fails[s.name] = (fails[s.name] ?? 0) + 1;
                    last = err;
                }
            }
            try {
                const cache = await openCache();
                for (const s of SERVICES[kind]) {
                    const hit = await cache.match(cacheKey(kind, s.name, tile));
                    if (!hit) continue;
                    const out = await read(new Uint8Array(await hit.arrayBuffer()), s.name);
                    u.kept++;
                    return out;
                }
            } catch { /* no cache here */ }
            u.failed++;
            throw last;
        },
        /** The heights round a place (heightsAt), from the cache if somebody was here before; null where there are none (one byte in the cache). */
        async heights(lat, lon, signal) {
            const u = used.tall ??= { ok: 0, none: 0, failed: 0, backup: 0, kept: 0 };
            const key = new URL(`scenery-tile/tall/google/${lat.toFixed(3)}/${lon.toFixed(3)}`, globalThis.location?.href ?? 'http://localhost/').href;
            try {
                const hit = await (await openCache()).match(key);
                if (hit) {
                    const b = new Uint8Array(await hit.arrayBuffer());
                    if (b.length === 1) { u.none++; return null; }
                    const [x, y, m, w, h, zone, south] = new Float64Array(b.slice(0, 56).buffer);
                    if (b.length === 56 + w * h) { u.kept++; return { x, y, m, w, h, zone, south: !!south, data: b.slice(56) }; }
                }
            } catch { /* no cache here */ }
            try {
                if (offline) throw new Error('offline');
                const g = await heightsAt(lat, lon, signal);
                if (g) u.ok++; else u.none++;
                const b = new Uint8Array(g ? 56 + g.data.length : 1);
                if (g) { b.set(new Uint8Array(Float64Array.of(g.x, g.y, g.m, g.w, g.h, g.zone, g.south ? 1 : 0).buffer)); b.set(g.data, 56); }
                fresh.push([key, b]);
                return g;
            } catch (err) {
                if (!signal?.aborted) u.failed++;
                throw err;
            }
        },
        /** Keeps what this place downloaded (after the site is up); the oldest tiles make room. */
        async keep() {
            try {
                const cache = await openCache();
                for (const [key, bytes] of fresh.splice(0).slice(-CACHE_TILES)) await cache.put(key, new Response(bytes));
                const keys = await cache.keys();
                for (const k of keys.slice(0, Math.max(0, keys.length - CACHE_TILES))) await cache.delete(k);
            } catch { /* storage full or refused: only a convenience */ }
        },
    };
}
