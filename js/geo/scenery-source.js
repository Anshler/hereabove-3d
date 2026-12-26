/**
 * Where the real surroundings come from (geo/scenery.js): open, keyless tile services, each with a way
 * to go on without it. With js/geo/geocode.js and js/geo/weather.js, the only module that names other
 * hosts. Requests carry no referrer and no credentials; what a service can see is which tiles, so
 * roughly which place, is viewed.
 *
 *  - buildings, streets, water: OpenFreeMap (OpenStreetMap, OpenMapTiles schema; ODbL), else VersaTiles
 *    (the same data in the Shortbread schema, without building heights);
 *  - elevation: Mapterhorn (Terrarium WebP, various open licences), else the Terrain Tiles on AWS
 *    (Mapzen's compilation, Terrarium PNG);
 *  - land colour: EOX Sentinel-2 cloudless 2016 (CC BY 4.0; later years are non-commercial), else none.
 *
 * A service that fails twice without ever answering is left alone and its backup asked instead. Every
 * tile that arrives is also kept in a Cache of this origin, and answers when no service does: a place
 * seen before still opens offline. A tile a service does not have (404: open sea) is an answer too.
 *
 * Pure apart from fetch and caches.
 * @module geo/scenery-source
 */
const VECTOR_INDEX = 'https://tiles.openfreemap.org/planet';
const SERVICES = {
    vec: [{ name: 'openfreemap', url: null }, { name: 'versatiles', url: 'https://tiles.versatiles.org/tiles/osm/{z}/{x}/{y}' }],
    dem: [{ name: 'mapterhorn', url: 'https://tiles.mapterhorn.com/{z}/{x}/{y}.webp' },
        { name: 'aws', url: 'https://s3.amazonaws.com/elevation-tiles-prod/terrarium/{z}/{x}/{y}.png' }],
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
async function download(url, signal, again = true) {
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
        const res = await fetch(url, { credentials: 'omit', referrerPolicy: 'no-referrer', signal: c.signal });
        if (res.status === 404 || res.status === 204) throw new NoTile(url);
        if (!res.ok) throw new Error(`HTTP ${res.status}`);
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
        if (!again || signal?.aborted || err instanceof NoTile) throw err;
        return download(url, signal, false);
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

const openCache = () => (typeof caches === 'undefined' ? Promise.reject(new Error('no cache')) : caches.open(CACHE));
const cacheKey = (kind, name, { z, x, y }) => new URL(`scenery-tile/${kind}/${name}/${z}/${x}/${y}`, globalThis.location?.href ?? 'http://localhost/').href;

/**
 * One loader per place: `get(kind, tile, read, signal)` answers with read(bytes, service name), from the
 * first service whose tile read() understands (a format that changed counts as a failure), else from the
 * tiles kept earlier. Rejects with NoTile where there is none, or the last error. `used` tells, per
 * kind, how it went: {ok, none, failed, backup, kept}.
 * @param {{offline?:boolean}} [opts]
 */
export function createLoader({ offline = false } = {}) {
    const used = {}, fails = {}, wins = {}, fresh = [];
    const from = async (kind, s, tile, signal) => download(fill(s.url ?? await vectorTemplate(), tile), signal);
    return {
        used,
        async get(kind, tile, read, signal) {
            const u = used[kind] ??= { ok: 0, none: 0, failed: 0, backup: 0, kept: 0 };
            let last = new Error('offline');
            for (let i = 0; i < SERVICES[kind].length && !offline; i++) {
                const s = SERVICES[kind][i];
                if (!wins[s.name] && fails[s.name] >= 2) continue;
                try {
                    const bytes = await from(kind, s, tile, signal), out = await read(bytes, s.name);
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
        /** Keeps what this place downloaded (after the site is up); the oldest tiles make room. */
        async keep() {
            try {
                const cache = await openCache();
                for (const [key, bytes] of fresh.splice(0)) await cache.put(key, new Response(bytes));
                const keys = await cache.keys();
                for (const k of keys.slice(0, Math.max(0, keys.length - CACHE_TILES))) await cache.delete(k);
            } catch { /* storage full or refused: only a convenience */ }
        },
    };
}
