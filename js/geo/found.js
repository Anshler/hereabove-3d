/**
 * Buildings the map does not have, and heights nobody has measured, for the sky view's surroundings (geo/scenery.js).
 *
 * Volunteers have drawn every house in Paris and one in ten in Saigon. The rest was found by machines in satellite
 * pictures (geo/scenery-source.js): outlines with a confidence and no height. One is taken where the map has none
 * there, nor a street or water. Where the map already covers nearly all that was found, it is complete, and what is
 * left over is more likely a court, a tent or a house torn down than a gap: there nothing is added.
 *
 * Heights seen by satellite stand in for missing ones. Checked against 32 000 surveyed buildings in seven cities:
 * low houses within about one floor (3 m), blocks and towers of 25–80 m right on the whole, higher ones too low.
 *
 * Pure.
 * @module geo/found
 */
import { polygonsOf, ringArea2 } from './mvt.js';
import { utm } from './cog.js';
import { hash } from './town.js';
import { HEIGHT_STEP, HEIGHTS_IN } from './scenery-source.js';
import { column } from './anchor.js';

/** Within this (m) the map is judged; built on less than this share of it, houses may be missing. */
const THIN_R = 350, THIN = 0.11;
/**
 * Is it worth asking for more buildings here? Yes in the parts of the world where most houses were found by machine and
 * never drawn; elsewhere only where the map shows streets but few houses. (Tokyo and Paris need nothing.)
 * @param {{lat:number, lon:number, vec:object[]}} o the map's tiles nearest the place, with their `layers`
 */
export function mayLack({ lat, lon, vec }) {
    if (inHeights(lat, lon)) return true;
    let built = 0, streets = 0;
    for (const t of vec) {
        const L = t.layers, k = 2 ** t.z, s = Math.sin(lat * Math.PI / 180), m = 40075016.7 * Math.cos(lat * Math.PI / 180) / k;
        const X = (lon + 180) / 360 * k - t.x, Y = (0.5 - Math.log((1 + s) / (1 - s)) / (4 * Math.PI)) * k - t.y;
        const by = (r) => { let d = Infinity; for (let i = 0; i < r.length; i += 2) d = Math.min(d, (r[i] - X) ** 2 + (r[i + 1] - Y) ** 2); return d * m * m; };
        for (const f of L?.building ?? []) if (f.type === 3) for (const p of polygonsOf(f.rings)) if (by(p[0]) < THIN_R ** 2) built += Math.abs(ringArea2(p[0])) / 2 * m * m;
        for (const f of L?.transportation ?? []) if (f.type === 2 && f.tags.class !== 'path' && f.tags.class !== 'track') for (const r of f.rings) if (by(r) < THIN_R ** 2) streets++;
    }
    return streets > 2 && built < THIN * Math.PI * THIN_R ** 2;
}
/** Are there heights seen by satellite here? */
export const inHeights = (lat, lon) => HEIGHTS_IN.some(([s, n, w, e]) => lat >= s && lat <= n && lon >= w && lon <= e);

/** Surer than this (0…1) it must be; small ones surer still. Microsoft's carry no number and count as sure. */
const SURE = 0.68, SURE_SMALL = 0.74, SMALL_M2 = 28;
/** The map is complete where it covers this share of what was found, over blocks of an eighth of a tile (150 m) and those beside them. */
const COMPLETE = 0.82, BLOCKS = 8;
const MAP = 1, STREET = 2, WATER = 3;
/** Tiles repeat what lies this far (share of a tile) over their border; an outline that reaches it goes on beyond. */
const OVER = 0.0185;

/**
 * Decides once for all which of a tile's found buildings are taken: `tile.houses`. The answer depends on that tile and
 * the map there alone, not on where the viewer stands or how much of the place is being built, so a house seen in the
 * first glimpse of a place is there for good. Each house is judged and taken whole, by the tile its middle is in.
 * @param {{z:number, x:number, y:number, features:object[]}} tile
 * @param {{z:number, x:number, y:number, layers:object}} on the map's tile that holds it
 * @param {{fill:Function, clip:Function, middle:Function, half:(tags:object) => number}} kit geo/scenery.js's; `half`: a carriageway's half width, 0 for none
 */
function judge(tile, on, { fill, clip, middle, half }) {
    const k = 2 ** tile.z, m = 40075016.7 / Math.cosh(Math.PI * (1 - 2 * (tile.y + 0.5) / k)) / k, n = 2 * Math.ceil(m * (0.5 + OVER) + 2), there = new Uint8Array(n * n);
    const s = 2 ** (tile.z - on.z), dx = tile.x - on.x * s, dy = tile.y - on.y * s;
    /** Metres about the tile's middle, north up: from its own units, and from the map tile's. */
    const own = (r) => r.map((v, i) => (i % 2 ? 0.5 - v : v - 0.5) * m), map = (r) => r.map((v, i) => (i % 2 ? 0.5 - (v * s - dy) : v * s - dx - 0.5) * m), L = on.layers;
    for (const f of L.water ?? []) if (f.type === 3 && f.tags.brunnel !== 'tunnel') fill(f.rings.map(map), n, 1, (i) => { there[i] = WATER; });
    // Carriageways as wide as they surely are: their full width is only usual, and narrows between the houses.
    for (const f of L.transportation ?? []) {
        const w = f.type === 2 ? 0.45 * half(f.tags) : 0;
        if (w) for (const r of f.rings.map(map)) for (let i = 0; i + 3 < r.length; i += 2) {
            const [ax, ay, bx, by] = r.slice(i, i + 4), l = Math.hypot(bx - ax, by - ay) || 1, u = (by - ay) * w / l, v = (ax - bx) * w / l;
            fill([[ax + u, ay + v, bx + u, by + v, bx - u, by - v, ax - u, ay - v]], n, 1, (q) => { there[q] = STREET; });
        }
    }
    for (const f of L.building ?? []) if (f.type === 3) fill(f.rings.map(map), n, 1, (i) => { there[i] = MAP; });

    const all = new Float32Array(BLOCKS * BLOCKS), known = new Float32Array(BLOCKS * BLOCKS), list = [];
    for (const f of tile.features) {
        if (f.type !== 3) continue;
        for (const p of polygonsOf(f.rings)) {
            const cut = p[0].some((v) => v < -OVER || v > 1 + OVER), rings = cut ? p.map(clip).filter((r) => r.length >= 6) : p;
            if (!rings.length) continue;
            const [u, v] = middle(rings[0]);
            if (!(u >= 0 && u < 1 && v >= 0 && v < 1)) continue;
            const flat = rings.map(own), area = Math.abs(ringArea2(flat[0])) / 2, sure = Number(f.tags.confidence) || 1, b = Math.floor(v * BLOCKS) * BLOCKS + Math.floor(u * BLOCKS);
            if (area < 9) continue;
            let cells = 0, onMap = 0;
            fill(flat, n, 1, (i) => { cells++; if (there[i] === MAP) onMap++; });
            all[b] += cells;
            known[b] += onMap;
            // (OpenStreetMap's own share of the merge is older than the map we have: what is not there now is gone.)
            if (f.tags.bf_source !== 'osm' && sure >= (area < SMALL_M2 ? SURE_SMALL : SURE)) list.push({ rings, flat, u, v });
        }
    }
    const complete = (i, j) => {
        let a = 0, q = 0;
        for (let v = Math.max(0, j - 1); v <= Math.min(BLOCKS - 1, j + 1); v++) for (let u = Math.max(0, i - 1); u <= Math.min(BLOCKS - 1, i + 1); u++) { a += all[v * BLOCKS + u]; q += known[v * BLOCKS + u]; }
        return q > COMPLETE * a;
    };
    tile.houses = list.filter(({ flat, u, v }) => {
        if (complete(Math.floor(u * BLOCKS), Math.floor(v * BLOCKS))) return false;
        let cells = 0, taken = 0, road = 0, wet = 0;
        fill(flat, n, 1, (i) => { cells++; const w = there[i]; if (w === MAP) taken++; else if (w === STREET) road++; else if (w === WATER) wet++; });
        if (!cells || taken > 0.2 * cells || road > 0.3 * cells || wet > 0.4 * cells) return false;
        fill(flat, n, 1, (i) => { there[i] = MAP; });            // (the same house may be in there twice)
        return true;
    }).map(({ rings, u, v }) => ({ rings, u, v, seed: hash(Math.round((column(tile) + u) * 700), Math.round((tile.y + v) * 700)) }));
}

/** Does an outline hold the spot where the viewer arrived? */
function roundUs(r, { hx, hy }) {
    let inside = false;
    for (let i = 0, j = r.length - 2; i < r.length; j = i, i += 2) if ((r[i + 1] > hy) !== (r[j + 1] > hy) && hx < (r[j] - r[i]) * (hy - r[i + 1]) / (r[j + 1] - r[i + 1]) + r[i]) inside = !inside;
    return inside;
}

/**
 * Adds the found buildings the map lacks to `map.buildings` (as readMap makes them, `found: true`, height unknown).
 * @param {object} map readMap's
 * @param {object[]} feet tiles {z, x, y, features}
 * @param {object[]} vec the map's tiles, with their `layers`
 * @param {object} kit judge's, and `project`: a tile's rings into the local frame; `limit` (m); `noHeight`; `home`: the frame's anchor (geo/anchor.js) once the viewer's spot is chosen
 * @returns {number} how many
 */
export function addFound(map, feet, vec, kit) {
    const { project, limit, noHeight, home } = kit, maps = new Map(vec.map((t) => [`${t.z}/${t.x}/${t.y}`, t]));
    let added = 0;
    for (const tile of feet) {
        if (!tile.features?.length) continue;
        if (!tile.houses) {
            const z = vec[0]?.z ?? tile.z, d = 2 ** (tile.z - z), on = maps.get(`${z}/${Math.floor(tile.x / d)}/${Math.floor(tile.y / d)}`);
            if (!on || !(on.layers || on.none)) continue;      // (not to be judged before the map there is known)
            judge(tile, { ...on, layers: on.layers ?? {} }, kit);
        }
        for (const { rings: own, u, v, seed } of tile.houses) {
            const rings = project(tile, own), r = rings[0];
            let near = Infinity;
            for (let i = 0; i < r.length; i += 2) near = Math.min(near, r[i] ** 2 + r[i + 1] ** 2);
            if (near > limit * limit || (home && roundUs(r, home))) continue;
            const [[ax, ay]] = project(tile, [[u, v]]);
            if (ringArea2(r) < 0) for (const q of rings) turn(q);
            map.buildings.push({ rings, h: noHeight, min: 0, ax, ay, seed, colour: undefined, found: true });
            added++;
        }
    }
    return added;
}

function turn(r) {
    for (let i = 0, j = r.length - 2; i < j; i += 2, j -= 2) { let t = r[i]; r[i] = r[j]; r[j] = t; t = r[i + 1]; r[i + 1] = r[j + 1]; r[j + 1] = t; }
}

/** So far (m) from every spot a walk has heights about, it asks for more; and so many spots are kept, those nearest to the viewer. */
const AGAIN_M = 100, SPOTS = 12;
/**
 * Which heights a site goes by; they come in windows 1.1 km wide about spots of 0.001 degrees. On arrival those about the place. After a step those the site before it
 * had, by which every house keeps its height, whether anybody answers or not. Well away from them others are asked for as well (`ahead`), for which no step waits: they
 * are there for one of the next, and by then for houses far off.
 * @param {number[][]|undefined} had [lat, lon] of the spots whose heights the site one steps from was built with (site.home.tall)
 * @param {number[][]} asked those asked for ahead before
 * @returns {{now:number[][], ahead:number[][]}}
 */
export function heightSpots(had, asked, lat, lon) {
    const here = [Number(lat.toFixed(3)), Number(lon.toFixed(3))];
    if (!had?.length) return { now: [here], ahead: [] };
    const off = ([a, b]) => 111320 * Math.hypot(a - lat, ((b - lon + 540) % 360 - 180) * Math.cos(lat * Math.PI / 180)), near = (list, n) => { const by = list.map(off).sort((a, b) => a - b)[n - 1] ?? Infinity; return list.filter((p) => off(p) <= by); };
    const now = near(had, SPOTS), ahead = near(asked.filter((p) => !had.some((q) => q[0] === p[0] && q[1] === p[1])), 4);
    if (![...now, ...ahead].some((p) => off(p) < AGAIN_M)) ahead.push(here);
    return { now, ahead };
}

/**
 * Gives buildings without a height the one the satellites saw: the median over the outline (`whole`: before a tile border cut it).
 * @param {object[]} buildings
 * @param {object|object[]|null} seen heightsAt's grid (geo/scenery-source.js), or several: the first that holds a house has the say
 * @param {(e:number, n:number) => [number, number]} place latitude and longitude of a point of the local frame
 * @param {(b:object) => boolean} lacks
 * @returns {number} how many
 */
export function measure(buildings, seen, place, lacks) {
    return [seen].flat().reduce((n, g) => n + (g ? measureBy(buildings, g, place, lacks) : 0), 0);
}
function measureBy(buildings, seen, place, lacks) {
    // Over a house or two the two maps differ by a turn and a scale: from three points (in the file's own zone and hemisphere). But where each house
    // stands is worked out for itself, or it would lie on other values, and be of another height, as soon as one looks from elsewhere.
    const at = (e, n) => utm(...place(e, n), seen.zone, seen.south), o = at(0, 0), a = at(1000, 0), b = at(0, 1000), k = 1 / (1000 * seen.m), ux = (a[0] - o[0]) * k, uy = (a[1] - o[1]) * k, vx = (b[0] - o[0]) * k, vy = (b[1] - o[1]) * k;
    let done = 0;
    const got = [], x9 = (o[0] - seen.x) / seen.m, y9 = (seen.y - o[1]) / seen.m, far = (v, n) => v < -4 || v > n + 4;
    for (const q of buildings) {
        if (q.seen || !lacks(q)) continue;
        const r = q.whole ?? q.rings[0];
        if (far(x9 + ux * r[0] + vx * r[1], seen.w) || far(y9 - uy * r[0] - vy * r[1], seen.h)) continue;
        const m = r.length / 2, xs = new Float64Array(m), ys = new Float64Array(m), foot = at(r[0], r[1]), X = (foot[0] - seen.x) / seen.m, Y = (seen.y - foot[1]) / seen.m;
        let x0 = Infinity, x1 = -Infinity, y0 = Infinity, y1 = -Infinity;
        for (let i = 0; i < m; i++) {
            const e = r[2 * i] - r[0], n = r[2 * i + 1] - r[1], x = xs[i] = X + ux * e + vx * n, y = ys[i] = Y - uy * e - vy * n;
            x0 = Math.min(x0, x); x1 = Math.max(x1, x); y0 = Math.min(y0, y); y1 = Math.max(y1, y);
        }
        if (x0 < 0 || y0 < 0 || x1 >= seen.w || y1 >= seen.h) continue;
        got.length = 0;
        for (let j = Math.floor(y0); j <= y1; j++) for (let i = Math.floor(x0); i <= x1; i++) {
            let inside = false;
            for (let u = 0, v = m - 1; u < m; v = u++) if ((ys[u] > j + 0.5) !== (ys[v] > j + 0.5) && i + 0.5 < (xs[v] - xs[u]) * (j + 0.5 - ys[u]) / (ys[v] - ys[u]) + xs[u]) inside = !inside;
            if (inside) got.push(seen.data[j * seen.w + i]);
        }
        // (A narrow house may lie between the values' middles.)
        if (!got.length) got.push(seen.data[Math.floor((y0 + y1) / 2) * seen.w + Math.floor((x0 + x1) / 2)]);
        got.sort((p, s) => p - s);
        const v = got[got.length >> 1];
        if (v === 255 || v * HEIGHT_STEP < 1.6) continue;      // nothing stood there in the data's year: estimated like the others
        q.h = Math.max(2.8, v * HEIGHT_STEP);
        q.seen = true;
        done++;
    }
    return done;
}
