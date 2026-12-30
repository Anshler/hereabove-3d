/**
 * The sky view's real surroundings: turns open map tiles (elevation, OpenStreetMap vector tiles,
 * satellite colour) into the meshes, ground maps and horizon profile render/scenery.js draws.
 *
 * Local frame: metres east (x), north (y) and up (z) of the ground where the viewer stands. For a
 * site he only ever moves up and down, so meshes are sorted near to far once and split into azimuth
 * sectors for culling. Whoever takes a step gets a site of its own about the new spot (`exact`, `home`): what is
 * made up must be the same there, so it hangs on the map (geo/anchor.js), not on this frame.
 *
 * Shapes and places are measured. A building without a mapped height gets an estimate; façades,
 * roof shapes, street lamps and all small things (geo/town.js) are decoration on the mapped outlines and
 * streets. Nothing is drawn where there is no data.
 *
 * Pure: runs in the scenery worker (geo/scenery-worker.js) and in Node.
 * @module geo/scenery
 */
import { polygonsOf, ringArea2 } from './mvt.js';
import { FACE, between, chooseSides, setSills, hash, armOf, sideOf, inset, isWired, LAMP_M, REACH, regionOf, groundPlan, band, fitStreets, boxOf, dress, wallOf, areaOf, surfaceOf, buildTown } from './town.js';
import { barren, buildFlora, climateOf, kindOf, KIND } from './flora.js';
import { cutsOf, landOf, useOf, wayOf } from './land.js';
import { addFound, measure } from './found.js';
import { giveShops, poiKind } from './poi.js';
import { giveQuarters, peopleOf, scriptOf, useOf as quarterUse } from './quarters.js';
import { NO_HEIGHT, guessHeights } from './heights.js';
import { pylonsOf } from './bridges.js';
import { liftRoads, spanDeck, unbridged } from './highroads.js';
import { layOf } from './lay.js';
import { nestsOf, standParts, tellHeights, untangle } from './parts.js';
import { dipDeg } from './horizon.js';
import { NOWHERE, anchorOf, cellKey, column, gridOf, hash as lots } from './anchor.js';
import { openGround } from './open-ground.js';
import { waysOf } from './parking.js';
import { sunkOf, sunkSheet, buildEdges, lowOver, QUAY_M, WATER_M } from './sunk.js';
import { streetMesh } from './ground-lod.js';
import { HALF, Laid, SOIL, curved, joined, encode, inStreets, inside, isWet, lineOf, madeOf, met, pavedBetween, raise, settle, silenceOf, wandering } from './lines.js';
import { deckOf, stripsOf } from './works.js';

const DEG = Math.PI / 180;
const TAU = 2 * Math.PI;
const MERC_R = 6378137;
/** Earth curvature drop with standard refraction: r² / (2·(7/6)·R). */
const DROP = 1 / (2 * (7 / 6) * 6371008);
/** Azimuth sectors, plus one group (the last) of buildings near enough to span several. */
export const SECTORS = 8;
const NEAR_GROUP_M = 160;
/** Web Mercator's limit: no tiles beyond it. */
export const MAX_LAT = 85;
/** Map layers read from the vector tiles. */
export const LAYERS = new Set(['building', 'water', 'waterway', 'landcover', 'landuse', 'park', 'transportation', 'aeroway', 'poi', 'mountain_peak', 'place']);
/** The tags of those that anything here reads: the names of ten thousand cafés in sixty languages are not among them. */
export const TAGS = new Set(['class', 'subclass', 'brunnel', 'oneway', 'colour', 'hide_3d', 'render_height', 'render_min_height', 'intermittent', 'service', 'surface', 'layer', 'ref', 'ramp']);
/** The same in the backup service's Shortbread schema (fromShortbread). */
export const SHORTBREAD = new Set(['buildings', 'ocean', 'water_polygons', 'water_lines', 'land', 'streets', 'street_polygons', 'aerialways', 'pier_lines', 'pier_polygons', 'pois', 'public_transport', 'place_labels']);
const SB_GREEN = new Set(['forest', 'grass', 'meadow', 'park', 'garden', 'recreation_ground', 'village_green', 'cemetery', 'golf_course', 'scrub', 'heath', 'orchard', 'allotments', 'farmland']);
const SB_ROAD = { motorway: 'motorway', trunk: 'trunk', primary: 'primary', secondary: 'secondary', tertiary: 'tertiary', residential: 'minor', unclassified: 'minor', living_street: 'minor', service: 'service', pedestrian: 'pedestrian', footway: 'path', path: 'path', cycleway: 'path', steps: 'path', track: 'track', busway: 'busway', bus_guideway: 'busway' };
/** … and what runs on rails. */
const SB_RAIL = { rail: 'rail', narrow_gauge: 'rail', funicular: 'rail', tram: 'transit', light_rail: 'transit', subway: 'transit', monorail: 'transit' };

/**
 * How much is loaded and built per quality tier. `vec`, `dem`: 2 = the 2×2 tiles nearest the place,
 * 3 = 3×3; `found`: how far (m) buildings the map lacks are looked for (geo/found.js); `radius` buildings (m); `az` terrain columns; `grow` ring growth in the middle distance;
 * `raster` ground map size (texels).
 */
export const DETAIL = Object.freeze({
    low: Object.freeze({ vec: 2, dem: 2, found: 500, radius: 900, az: 384, grow: 1.04, raster: 512 }),
    medium: Object.freeze({ vec: 2, dem: 3, found: 750, radius: 1300, az: 576, grow: 1.024, fine: 1.07, raster: 1024 }),
    high: Object.freeze({ vec: 3, dem: 3, found: 1400, radius: 2200, az: 896, grow: 1.016, fine: 1.055, raster: 1024 }),
    max: Object.freeze({ vec: 3, dem: 3, found: 1600, radius: 2400, az: 1152, grow: 1.012, fine: 1.045, raster: 2048 }),
});
/** So many openings in the pavement the ground's shader knows. */
export const WELLS = 6;
/** So far (m) one walks before it is judged anew whether waves come to a shore (geo/surf.js). */
const JUDGE_M = 250;
/** What stands in for a tier's numbers while only the neighbourhood is built (buildSite `first`). */
const FIRST = Object.freeze({ radius: 430, az: 384, grow: 1.045, raster: 512 });

/** The viewer stands at most about this far (m) from the place asked for (openSpot). */
const ASIDE = 160;
/** The tiles that neighbourhood needs, out of a plan: all with houses in it, the four nearest of the others, and the far elevation and colour (which say where the open sea is). */
export function firstTiles(plan, latDeg, lonDeg) {
    const [mx, my] = mercator(latDeg, lonDeg), near = (list, n) => {
        const z = Math.max(...list.map((t) => t.z)), d = (t) => Math.hypot((t.x + 0.5) / 2 ** t.z - mx, (t.y + 0.5) / 2 ** t.z - my);
        return list.filter((t) => t.z === z).sort((a, b) => d(a) - d(b)).slice(0, n);
    };
    const houses = (list) => list.filter((t) => distTo(latDeg, lonDeg, t) < FIRST.radius + ASIDE);
    return new Set([...near(plan.vec, 4), ...houses(plan.vec), ...near(plan.dem.filter((t) => t.z === Z_DEM), 4), ...plan.dem.filter((t) => t.z === Z_DEM_FAR || t.z === Z_DEM_NEAR), ...near(plan.sat, 4), ...plan.sat.filter((t) => t.z === Z_SAT_FAR), ...houses(plan.feet)]);
}
const Z_VEC = 14, Z_FEET = 15, Z_DEM = 11, Z_DEM_FAR = 8, Z_SAT = 11, Z_SAT_FAR = 8;
/**
 * The ground about the viewer, seven metres a sample. Mapterhorn has it where a country has surveyed its ground and opened that (most of Europe, North America, Japan, Australia); everywhere else it has no
 * such tile, and what there is came from space: 30 m a sample, with roofs and tree tops in it.
 */
export const Z_DEM_NEAR = 13;
/** The colour of the nearest few kilometres at its own 10 m: what is green between the houses (geo/flora.js). About 60 KB, 100 KB on high. */
const Z_SAT_NEAR = 14;

const clamp = (x, a, b) => Math.min(b, Math.max(a, x));
const smooth = (a, b, x) => { const t = clamp((x - a) / (b - a), 0, 1); return t * t * (3 - 2 * t); };

/** Web Mercator position (0…1, y down) of a place. */
function mercator(latDeg, lonDeg) {
    const s = Math.sin(clamp(latDeg, -MAX_LAT, MAX_LAT) * DEG);
    return [(lonDeg + 180) / 360, 0.5 - Math.log((1 + s) / (1 - s)) / (2 * TAU)];
}

/** An east/north frame (metres) about a place; `mpp`: metres per unit of Mercator there, or at `homeLat`: then two frames differ by where their middle is, and nothing else. */
function createFrame(latDeg, lonDeg, homeLat = latDeg) {
    const [cx, cy] = mercator(latDeg, lonDeg);
    return { cx, cy, mpp: Math.cos(homeLat * DEG) * TAU * MERC_R };
}

/** Latitude and longitude of a point of the frame. */
function placeAt(frame, e, n) {
    const x = frame.cx + e / frame.mpp, y = frame.cy - n / frame.mpp;
    return [Math.atan(Math.sinh(Math.PI * (1 - 2 * y))) / DEG, x * 360 - 180];
}

/** How far (m) a tile is from a place, 0 inside it. */
function distTo(latDeg, lonDeg, { z, x, y }) {
    const k = 2 ** z, [mx, my] = mercator(latDeg, lonDeg), d = (v, a) => Math.max(a - v, 0, v - a - 1);
    return Math.hypot(d(mx * k, x), d(my * k, y)) * TAU * MERC_R * Math.cos(latDeg * DEG) / k;
}

/** n×n tiles at zoom z around a place: centred for odd n, the nearest ones for even n. */
function around(latDeg, lonDeg, z, n) {
    const k = 2 ** z, [mx, my] = mercator(latDeg, lonDeg);
    const lo = (v) => (n % 2 ? Math.floor(v) - (n - 1) / 2 : Math.round(v) - n / 2);
    const x0 = lo(mx * k), y0 = clamp(lo(my * k), 0, k - n);
    const out = [];
    for (let j = 0; j < n; j++) for (let i = 0; i < n; i++) out.push({ z, x: x0 + i, y: y0 + j });
    return out;
}

/**
 * The tiles a place needs. x may lie outside 0…2^z − 1 across the date line (wrap it for the URL).
 * @param {number} latDeg
 * @param {number} lonDeg
 * @param {keyof typeof DETAIL} tier
 * @returns {{vec:object[], dem:object[], sat:object[], feet:object[]}|null} {z, x, y} lists; null beyond ±85°
 */
export function tilePlan(latDeg, lonDeg, tier) {
    if (!(Math.abs(latDeg) <= MAX_LAT) || !Number.isFinite(lonDeg)) return null;
    const d = DETAIL[tier] ?? DETAIL.medium;
    // Mercator tiles shrink toward the poles: as many as reach most of the drawn radius.
    const size = TAU * MERC_R * Math.cos(latDeg * DEG) / 2 ** Z_VEC, n = clamp(Math.ceil(1.5 * d.radius / size) + 1, d.vec, 7);
    return {
        vec: around(latDeg, lonDeg, Z_VEC, n),
        feet: around(latDeg, lonDeg, Z_FEET, 2 * Math.ceil(Math.min(d.found / (size / 2), 4)) + 1).filter((t) => distTo(latDeg, lonDeg, t) < d.found),
        dem: [...around(latDeg, lonDeg, Z_DEM, d.dem), ...around(latDeg, lonDeg, Z_DEM_FAR, 2), ...(d.dem > 2 ? around(latDeg, lonDeg, Z_DEM_NEAR, 2) : [])],
        sat: [...around(latDeg, lonDeg, Z_SAT_NEAR, d.vec), ...around(latDeg, lonDeg, Z_SAT, 3), ...around(latDeg, lonDeg, Z_SAT_FAR, 2)],
    };
}

/** So near (m) nothing may be missing of a place somebody steps to: what he has is better than that. */
const NEAR_BY = 1000;
/**
 * What of a plan's map and terrain could not be had: 'map', 'terrain' (about the viewer: these are not the streets and hills of the place), or only 'stretch', farther off, where at most the skyline's last
 * houses are.
 * @param {{vec:object[], dem:object[]}} plan filled as far as it could be: `none`, where a service has nothing, is an answer
 * @param {boolean} [walking] somebody stands in a whole place already (else a quarter may be missing, unseen)
 * @returns {string[]}
 */
export function lacking({ vec, dem: all }, latDeg, lonDeg, tier, walking = false) {
    const dem = all.filter((t) => t.z !== Z_DEM_NEAR);       // (without that the ground is only smoother)
    const lost = (list) => list.filter((t) => !t.none && !t.layers && !t.data).length, most = walking ? 0 : 0.25, reach = Math.min((DETAIL[tier] ?? DETAIL.medium).radius, NEAR_BY);
    const near = (list, m) => list.filter((t) => distTo(latDeg, lonDeg, t) < m), lacks = (list) => lost(list) > most * list.length, out = [];
    if (lacks(near(vec, reach))) out.push('map');
    if (lacks(near(dem, 3 * reach))) out.push('terrain');
    return out.length || !(lacks(vec) || lacks(dem)) ? out : ['stretch'];
}

/**
 * Terrarium pixels → metres. Browsers that add noise to canvas reads (fingerprint protection) can
 * flip the high byte's last bit, a 256 m step: a pixel that far from all its neighbours is replaced.
 * @param {Uint8ClampedArray|Uint8Array} rgba size × size
 * @param {number} size
 * @returns {Float32Array}
 */
export function decodeTerrarium(rgba, size) {
    const h = new Float32Array(size * size);
    for (let i = 0; i < h.length; i++) h[i] = rgba[4 * i] * 256 + rgba[4 * i + 1] + rgba[4 * i + 2] / 256 - 32768;
    for (let y = 1; y < size - 1; y++) {
        for (let x = 1; x < size - 1; x++) {
            const i = y * size + x, v = h[i];
            const a = h[i - 1], b = h[i + 1], c = h[i - size], d = h[i + size];
            if (Math.min(Math.abs(v - a), Math.abs(v - b), Math.abs(v - c), Math.abs(v - d)) > 180) {
                h[i] = (a + b + c + d - Math.min(a, b, c, d) - Math.max(a, b, c, d)) / 2;
            }
        }
    }
    return h;
}

/** Shortbread layers in the shape of the OpenMapTiles ones. (Heights of buildings where somebody has mapped one, and nothing where not.) */
export function fromShortbread(t) {
    const over = ({ tags: { tunnel, bridge, surface, service } }) => ({ ...((tunnel || bridge) && { brunnel: tunnel ? 'tunnel' : 'bridge' }), ...(surface && { surface }), ...(service && { service }) }), as = (list, tags) => (list ?? []).map((f) => ({ ...f, tags: { ...tags(f.tags), ...over(f) } }));
    const streets = [...t.streets, ...t.street_polygons], strip = /^(runway|taxiway)$/;
    return {
        building: t.buildings.map((f) => ({ ...f, tags: { render_height: Number(f.tags.height) || NO_HEIGHT, render_min_height: Number(f.tags.min_height) || 0, hide_3d: f.tags.hide_3d } })),
        water: [...(t.ocean ?? []).map((f) => ({ ...f, tags: { class: 'ocean' } })), ...t.water_polygons.map((f) => ({ ...f, tags: { ...f.tags, class: f.tags.kind === 'water' ? 'lake' : f.tags.kind } }))],
        waterway: (t.water_lines ?? []).map((f) => ({ ...f, tags: { class: f.tags.kind, brunnel: f.tags.tunnel ? 'tunnel' : undefined } })),
        poi: [...(t.pois ?? []).map((f) => ({ ...f, tags: { class: f.tags.shop ? 'shop' : undefined, subclass: f.tags.information || f.tags.amenity || f.tags.tourism || f.tags.shop || f.tags.historic || (f.tags.leisure === 'pitch' ? f.tags.sport : ''), ...(f.tags.leisure === 'pitch' && { class: 'pitch' }) } })),
            ...(t.public_transport ?? []).filter((f) => f.tags.kind === 'bus_stop').map((f) => ({ ...f, tags: { class: 'bus', subclass: 'bus_stop' } }))],
        landcover: t.land.flatMap((f) => { const k = f.tags.kind, c = SB_GREEN.has(k) ? 'grass' : /^(beach|sand)$/.test(k) ? 'sand' : /rock|shingle|scree/.test(k) ? 'rock' : ''; return c ? [{ ...f, tags: { class: c, subclass: k } }] : []; }),
        landuse: t.land.filter((f) => f.tags.kind === 'playground').map((f) => ({ ...f, tags: { class: 'playground' } })),
        park: [],
        mountain_peak: [],
        place: (t.place_labels ?? []).map((f) => ({ ...f, tags: { class: /capital$/.test(f.tags.kind) ? 'city' : f.tags.kind } })),
        transportation: [...as(streets.filter((f) => SB_ROAD[f.tags.kind]), ({ kind }) => ({ class: SB_ROAD[kind] })), ...as(streets.filter((f) => SB_RAIL[f.tags.kind]), ({ kind }) => ({ class: SB_RAIL[kind], subclass: kind })),
            ...as([...t.pier_lines ?? [], ...t.pier_polygons ?? []], ({ kind }) => ({ class: 'pier', subclass: kind })), ...as(t.aerialways, ({ kind }) => ({ class: 'aerialway', subclass: kind }))],
        aeroway: as(streets.filter((f) => strip.test(f.tags.kind)), ({ kind }) => ({ class: kind })),
    };
}

/** A square grid at twice the resolution, linear between samples (the backup elevation comes in 256 px tiles). */
export function doubled(a, n) {
    const m = 2 * n, out = new Float32Array(m * m);
    for (let y = 0; y < m; y++) {
        const v = Math.min(n - 1, Math.max(0, (y - 0.5) / 2)), j = Math.min(n - 2, v | 0), fy = v - j;
        for (let x = 0; x < m; x++) {
            const u = Math.min(n - 1, Math.max(0, (x - 0.5) / 2)), i = Math.min(n - 2, u | 0), fx = u - i, o = j * n + i;
            out[y * m + x] = (a[o] * (1 - fx) + a[o + 1] * fx) * (1 - fy) + (a[o + n] * (1 - fx) + a[o + n + 1] * fx) * fy;
        }
    }
    return out;
}

/**
 * Joins the tiles of each zoom level into one grid, finest first. `ch`: channels per pixel.
 * Missing tiles stay NaN (elevation) or 0.
 */
function mosaics(tiles, ch) {
    const byZ = new Map();
    for (const t of tiles) byZ.set(t.z, [...(byZ.get(t.z) ?? []), t]);
    return [...byZ].sort((a, b) => b[0] - a[0]).map(([z, list]) => {
        const xs = list.map((t) => t.x), ys = list.map((t) => t.y);
        const X = Math.min(...xs), Y = Math.min(...ys), px = list.find((t) => t.data)?.size ?? 1;
        const w = (Math.max(...xs) - X + 1) * px, h = (Math.max(...ys) - Y + 1) * px;
        const data = ch === 1 ? new Float32Array(w * h).fill(NaN) : new Uint8Array(w * h * ch);
        for (const t of list) {
            if (!t.data || t.size !== px) continue;
            for (let j = 0; j < px; j++) {
                data.set(t.data.subarray(j * px * ch, (j + 1) * px * ch), (((t.y - Y) * px + j) * w + (t.x - X) * px) * ch);
            }
        }
        return { k: 2 ** z * px, x0: X * px, y0: Y * px, w, h, ch, data, any: list.some((t) => t.data) };
    }).filter((m) => m.any);
}

/**
 * Neighbouring tiles both have what lies across their border, each cut off a little beyond it. Of a court or a playground there is one: the whole one if a tile has it, else the pieces' common outline, a rectangle along the
 * longest side of the largest.
 */
function onceEach(list) {
    const area = (r) => { let a = 0; for (let i = 0, n = r.length; i < n; i += 2) { const j = (i + 2) % n; a += r[i] * r[j + 1] - r[j] * r[i + 1]; } return Math.abs(a / 2); };
    const out = [], cut = [], sorted = list.filter((g) => g[0]?.length >= 6).map((g) => ({ g, a: area(g[0]) })).sort((p, q) => q.a - p.a);
    for (const p of sorted) if (p.g.whole) out.push(p.g); else cut.push(p);
    const [mid, on] = [(r) => [r.reduce((s, v, i) => s + (i % 2 ? 0 : v), 0) * 2 / r.length, r.reduce((s, v, i) => s + (i % 2 ? v : 0), 0) * 2 / r.length], (r, s) => { for (let i = 0; i < r.length; i += 2) if (inside([s], r[i], r[i + 1])) return true; return inside([s], ...mid(r)); }];
    const groups = [];
    for (const { g } of cut) {
        // (Pieces of one lie over each other in the strip both tiles have.)
        const r = g[0], own = groups.find((q) => q.sort === g.sort && q.rings.some((s) => on(r, s) || on(s, r)));
        if (own) own.rings.push(r); else groups.push({ sort: g.sort, rings: [r], first: g });
    }
    for (const { sort, rings, first } of groups) {
        if (rings.length === 1) { out.push(first); continue; }
        const r = rings[0];
        let best = 0, u = 1, v = 0;
        for (let i = 0; i < r.length; i += 2) { const j = (i + 2) % r.length, l = Math.hypot(r[j] - r[i], r[j + 1] - r[i + 1]); if (l > best) { best = l; u = (r[j] - r[i]) / l; v = (r[j + 1] - r[i + 1]) / l; } }
        let a0 = Infinity, a1 = -Infinity, b0 = Infinity, b1 = -Infinity;
        for (const s of rings) for (let i = 0; i < s.length; i += 2) { const a = s[i] * u + s[i + 1] * v, b = s[i + 1] * u - s[i] * v; a0 = Math.min(a0, a); a1 = Math.max(a1, a); b0 = Math.min(b0, b); b1 = Math.max(b1, b); }
        // (Counted the way the first piece goes round.)
        out.push(Object.assign([[[a0, b0], [a1, b0], [a1, b1], [a0, b1]].flatMap(([a, b]) => [a * u - b * v, a * v + b * u])], { sort }));
    }
    return out;
}

/** Whether an area is the platform of a line that runs in a tunnel: the map does not say so of the platform itself, and under a river it would be a causeway. */
function tunnelled(roads, frame, tile) {
    const is = (f, under) => f.type === 2 && /^(rail|transit)$/.test(f.tags.class) && (f.tags.brunnel === 'tunnel') === under, areas = roads.filter((f) => f.type === 3 && f.tags.subclass === 'platform');
    if (!areas.length) return () => false;
    const lines = (under) => roads.filter((f) => is(f, under)).flatMap((f) => projectRings(frame, tile, f.rings)), [deep, open] = [lines(true), lines(false)];
    const off = (list, x, y) => { let d = Infinity; for (const r of list) for (let i = 0; i + 3 < r.length; i += 2) { const ax = r[i], ay = r[i + 1], bx = r[i + 2] - ax, by = r[i + 3] - ay, t = clamp(((x - ax) * bx + (y - ay) * by) / (bx * bx + by * by || 1), 0, 1); d = Math.min(d, Math.hypot(x - ax - bx * t, y - ay - by * t)); } return d; };
    const hid = new Set(areas.filter((f) => { const [r] = projectRings(frame, tile, f.rings), x = (r[0] + r[r.length >> 2 << 1]) / 2, y = (r[1] + r[(r.length >> 2 << 1) + 1]) / 2, d = off(deep, x, y); return d < 14 && d < off(open, x, y); }));
    return (f) => hid.has(f);
}

/** The ground is calm to here (m), and as measured from the second number on. */
const CALM = [1200, 2600];
/** What a satellite takes for ground is roofs and tree tops as well: the lowest within so many metres across is what lies under them, then the mean over so many. */
const ROOFS_M = 150, MEAN_M = 90;
/** Slopes (evened out) from which on it is a hillside, and by which it is one altogether. */
const HILLY = [0.04, 0.12];
/** The lowest (`way` 1) or highest (−1) of the (2r + 1)² samples about each; what is not there does not count. */
function extreme(a, n, r, way) {
    const row = new Float32Array(n * n);
    for (let y = 0; y < n; y++) for (let x = 0; x < n; x++) { let m = NaN; for (let k = Math.max(0, x - r); k <= Math.min(n - 1, x + r); k++) { const v = a[y * n + k]; if (v === v && !(m * way <= v * way)) m = v; } row[y * n + x] = m; }
    for (let y = 0; y < n; y++) for (let x = 0; x < n; x++) { let m = NaN; for (let k = Math.max(0, y - r); k <= Math.min(n - 1, y + r); k++) { const v = row[k * n + x]; if (v === v && !(m * way <= v * way)) m = v; } a[y * n + x] = m; }
}
/**
 * Where the ground is only known from space, close by it is what lies under the roofs, evened out: else streets would heave over false hills. Only what is near is worked out. A tile that is missing, or not
 * here yet, counts for nothing: a hole must not spoil the rest, or the first glimpse would stand on other ground than the whole place.
 */
function calmed(frame, g) {
    const cx = frame.cx * g.k - g.x0, cy = frame.cy * g.k - g.y0, r = Math.ceil(CALM[1] / frame.mpp * g.k) + 8, n = Math.min(2 * r, g.w, g.h), px = frame.mpp / g.k;
    const x0 = clamp(Math.floor(cx) - r, 0, g.w - n), y0 = clamp(Math.floor(cy) - r, 0, g.h - n), a = new Float32Array(n * n), wide = (m) => Math.max(1, Math.round((m / px - 1) / 2));
    let there = null;
    for (let y = 0; y < n; y++) a.set(g.data.subarray((y0 + y) * g.w + x0, (y0 + y) * g.w + x0 + n), y * n);
    const known = a.some((v) => v !== v) ? Uint8Array.from(a, (v) => (v === v ? 1 : 0)) : null;
    // (First down, then up again: what is narrower than that goes, and a slope stays where it is.)
    extreme(a, n, wide(ROOFS_M), 1);
    extreme(a, n, wide(ROOFS_M), -1);
    for (let i = 0; i < a.length; i++) if (a[i] !== a[i] || (known && !known[i])) { there ??= new Float32Array(a.length).fill(1); there[i] = 0; a[i] = 0; }
    for (let k = 0; k < 2; k++) { boxBlur(a, n, wide(MEAN_M)); if (there) boxBlur(there, n, wide(MEAN_M)); }
    if (there) for (let i = 0; i < a.length; i++) a[i] = known[i] ? a[i] / there[i] : NaN;
    // On a hillside the slope itself is more than any roofs, and all that would only shave the hill: there the ground is as it was seen.
    const seen = settled({ ...g, w: n, h: n, data: Float32Array.from({ length: n * n }, (_, i) => g.data[(y0 + Math.floor(i / n)) * g.w + x0 + i % n]) }).data, steep = new Float32Array(n * n), s = wide(MEAN_M) + 1;
    for (let y = 0, o = 0; y < n; y++) for (let x = 0; x < n; x++, o++) {
        const l = Math.max(0, x - s), q = Math.min(n - 1, x + s), t = Math.max(0, y - s), b = Math.min(n - 1, y + s), dx = (a[y * n + q] - a[y * n + l]) / ((q - l) * px), dy = (a[b * n + x] - a[t * n + x]) / ((b - t) * px), k = Math.hypot(dx, dy);
        steep[o] = k === k ? smooth(HILLY[0], HILLY[1], k) : 0;
    }
    boxBlur(steep, n, 2 * s);
    for (let i = 0; i < a.length; i++) a[i] += (seen[i] - a[i]) * steep[i];
    return { ...g, x0: g.x0 + x0, y0: g.y0 + y0, w: n, h: n, data: a };
}
/**
 * Past the border of a country that has surveyed its ground its tiles go on for a while, filled with what a satellite saw, blown up: smooth from sample to sample and all humps over some twenty metres. That is told by how much
 * more the ground bends over four samples than over one: 2 to 5.5 times where it is a survey, 6 to 7 in Tijuana and Ciudad Juárez.
 */
function blownUp(frame, g) {
    const cx = Math.floor(frame.cx * g.k - g.x0), cy = Math.floor(frame.cy * g.k - g.y0), R = 60;
    let one = 0, four = 0, n = 0;
    for (let y = Math.max(4, cy - R); y < Math.min(g.h - 4, cy + R); y++) for (let x = Math.max(4, cx - R); x < Math.min(g.w - 4, cx + R); x++) {
        const o = y * g.w + x, a = g.data, v = Math.abs(a[o - 1] - 2 * a[o] + a[o + 1]), w = Math.abs(a[o - 4] - 2 * a[o] + a[o + 4]);
        if (v === v && w === w) { one += v; four += w; n++; }
    }
    // (Not of a plain or of water, which bends nowhere.)
    return n > 2000 && four / n > 0.12 && four > 6 * one;
}
/** Surveyed ground, about the viewer: as it is, but for what is smaller than some twenty metres, which its samples only half catch. */
function settled(g) {
    const { w, h, data } = g, out = new Float32Array(data.length);
    for (let y = 0, o = 0; y < h; y++) for (let x = 0; x < w; x++, o++) {
        if (x > 0 && y > 0 && x < w - 1 && y < h - 1) {
            // (Nearly everywhere all nine are known: what is not makes the sum none.)
            const u = o - w, d = o + w, v = (4 * data[o] + 2 * (data[o - 1] + data[o + 1] + data[u] + data[d]) + data[u - 1] + data[u + 1] + data[d - 1] + data[d + 1]) / 16;
            if (v === v) { out[o] = v; continue; }
        }
        let s = 0, k = 0;
        for (let b = -1; b <= 1; b++) for (let a = -1; a <= 1; a++) { const i = x + a, j = y + b; if (i < 0 || j < 0 || i >= w || j >= h) continue; const v = data[j * w + i]; if (v === v) { const q = (2 - Math.abs(a)) * (2 - Math.abs(b)); s += v * q; k += q; } }
        out[o] = data[o] === data[o] ? s / k : NaN;
    }
    return { ...g, data: out };
}

/**
 * Elevation sampler (m above sea level) over the DEM grids: the finer one, blended out at its edge; the far one where a fine tile is missing; sea level where there is neither.
 * @returns {((e:number, n:number) => number) & {surveyed:boolean, raw:(e:number, n:number) => number}} `surveyed`: a country has measured the ground here (Z_DEM_NEAR); `raw`: as measured, roofs and all (NaN: not known)
 */
function elevationOf(frame, tiles, said) {
    const all = mosaics(tiles.filter((t) => t.z !== Z_DEM_NEAR), 1), fine1 = mosaics(tiles.filter((t) => t.z === Z_DEM_NEAR), 1)[0] ?? null, blown = said ?? (fine1 ? blownUp(frame, fine1) : undefined), close = blown ? null : fine1;
    const at = (g, e, n) => {
        const x = clamp((frame.cx + e / frame.mpp) * g.k - g.x0 - 0.5, 0, g.w - 1.001);
        const y = clamp((frame.cy - n / frame.mpp) * g.k - g.y0 - 0.5, 0, g.h - 1.001);
        const i = x | 0, j = y | 0, u = x - i, v = y - j, o = j * g.w + i, d = g.data;
        return (d[o] * (1 - u) + d[o + 1] * u) * (1 - v) + (d[o + g.w] * (1 - u) + d[o + g.w + 1] * u) * v;
    };
    /** How far inside a grid a spot is: 0 at its edge and beyond, 1 past the twentieth of it. */
    const within = (g, e, n) => { const x = (frame.cx + e / frame.mpp) * g.k - g.x0, y = (frame.cy - n / frame.mpp) * g.k - g.y0; return clamp(Math.min(x, y, g.w - x, g.h - y) / (0.05 * g.w), 0, 1); };
    const orElse = (h, other) => (h === h ? h : other), told = (f, surveyed, raw = () => NaN) => Object.assign(f, { surveyed, raw, blown });
    const [fine, far] = all;
    if (!fine) return told(() => 0, false);
    // (Half a survey, at a border or a coast, is a survey where it is; elsewhere the rest must do.)
    const own = close && settled(close), calm = calmed(frame, fine);
    const rest = (e, n) => {
        const k = smooth(CALM[0], CALM[1], Math.sqrt(e * e + n * n)), h = k < 1 ? at(calm, e, n) : NaN, raw = k > 0 || h !== h ? at(fine, e, n) : h;
        return h === h ? h * (1 - k) + raw * k : raw;
    };
    const near = !own ? rest : (e, n) => {
        const k = within(own, e, n), h = k > 0 ? at(own, e, n) : NaN;
        if (h !== h) return rest(e, n);
        return k >= 1 ? h : h * k + orElse(at(fine, e, n), h) * (1 - k);
    };
    const here = !!own && at(own, 0, 0) === at(own, 0, 0), raw = (e, n) => { const h = own && within(own, e, n) > 0 ? at(own, e, n) : NaN; return h === h ? h : within(fine, e, n) > 0 ? at(fine, e, n) : NaN; };
    if (!far) return told((e, n) => orElse(near(e, n), 0), here, raw);
    return told((e, n) => {
        const w = within(fine, e, n), a = w > 0 ? near(e, n) : NaN;
        if (w >= 1 && a === a) return a;
        const b = orElse(at(far, e, n), orElse(a, 0));
        return a === a ? a * w + b * (1 - w) : b;
    }, here, raw);
}

/** The colour the mosaic paints the open sea with, and the one of ground nobody has seen. */
const PAINTED = [24, 44, 77], PLAIN = [92, 96, 84];
/** From this latitude on white by the painted sea is ice (Antarctica's, Bouvet Island's); every blank island lies nearer the equator (the last is Amchitka, 51.4° N). */
const ICE_LAT = 53;
/**
 * Some small islands the satellite mosaic never saw (Rarotonga, Norfolk Island, Ascension): they are blank in it, pure white cut out of the painted
 * sea with a sharp edge. (Salt and gypsum are as white, but border on no such sea; ice does: ICE_LAT.) Marks what is blank (alpha 1; 0: no tile); false where nothing is.
 * @param {object[]} grids mosaics of 4 channels
 * @param {boolean} [ashore] the map has the sea here: while only the nearest tiles are there and no edge with them, white is taken for blank
 */
export function dropBlanks(grids, ashore = false) {
    // (A few pixels from white to paint: the picture's compression blurs the cut.)
    let cuts = 0, blanks = 0, seen = 0;
    for (const { w, h, data } of grids) {
        const white = (o) => data[o] > 250 && data[o + 1] > 250 && data[o + 2] > 250, sea = (o) => Math.abs(data[o] - PAINTED[0]) < 4 && Math.abs(data[o + 1] - PAINTED[1]) < 4 && Math.abs(data[o + 2] - PAINTED[2]) < 4;
        for (let y = 4; y < h; y += 8) for (let x = 20, o = 4 * (y * w + x); x < w - 20; x++, o += 4) {
            if (data[o + 3]) seen++;
            if (!white(o)) continue;
            blanks++;
            for (const way of [-4, 4]) if (sea(o + 11 * way) && sea(o + 15 * way) && sea(o + 19 * way) && white(o - 4 * way) && white(o - 8 * way)) cuts++;
        }
    }
    if (cuts < 3 && !(ashore && grids.length < 2 && blanks > 0.6 * seen)) return false;
    for (const { w, h, data } of grids) {
        const blank = new Uint8Array(w * h);
        for (let i = 0; i < w * h; i++) if (Math.min(data[4 * i], data[4 * i + 1], data[4 * i + 2]) > 238) blank[i] = 1;
        // (And its edge, where the picture's compression has mixed the two.)
        for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) if (blank[y * w + x]) for (let v = Math.max(0, y - 2); v <= Math.min(h - 1, y + 2); v++) for (let u = Math.max(0, x - 2); u <= Math.min(w - 1, x + 2); u++) data[4 * (v * w + u) + 3] = Math.min(1, data[4 * (v * w + u) + 3]);
    }
    return true;
}

/** Writes the satellite colour (0…255) at (e, n) into out; what stands in for it, and false, without data. `elev`: elevationOf; `ashore`: dropBlanks. */
function colourOf(frame, lat, tiles, elev, ashore) {
    const grids = mosaics(tiles, 4), blank = Math.abs(lat) < ICE_LAT && dropBlanks(grids, ashore);
    return (e, n, out) => {
        for (const g of grids) {
            const x = (frame.cx + e / frame.mpp) * g.k - g.x0 - 0.5, y = (frame.cy - n / frame.mpp) * g.k - g.y0 - 0.5;
            if (x < 0 || y < 0 || x >= g.w - 1 || y >= g.h - 1) continue;
            const i = x | 0, j = y | 0, u = x - i, v = y - j, o = (j * g.w + i) * 4, d = o + g.w * 4;
            const a = Math.min(g.data[o + 3], g.data[o + 7], g.data[d + 3], g.data[d + 7]);
            if (!a) continue;
            if (a < 2) break;                                // (blank here: the coarser ones only smear the sea over it)
            for (let c = 0; c < 3; c++) {
                out[c] = (g.data[o + c] * (1 - u) + g.data[o + 4 + c] * u) * (1 - v) + (g.data[d + c] * (1 - u) + g.data[d + 4 + c] * u) * v;
            }
            return !(blank && out[2] > 2 * out[0]);          // (the paint about the island is no colour of a beach)
        }
        // (Off such an island the blank is sea.)
        [out[0], out[1], out[2]] = blank && elev(e, n) < 0.05 ? PAINTED : PLAIN;
        return false;
    };
}

/** A tile feature's rings in the local frame. */
function projectRings(frame, tile, rings) {
    const k = 2 ** tile.z;
    return rings.map((r) => {
        const out = new Array(r.length);
        for (let i = 0; i < r.length; i += 2) {
            out[i] = ((tile.x + r[i]) / k - frame.cx) * frame.mpp;
            out[i + 1] = (frame.cy - (tile.y + r[i + 1]) / k) * frame.mpp;
        }
        return out;
    });
}

// ---- ground maps --------------------------------------------------------------------------------

/** Scratch for fillRings: where each row's crossings start, and the crossings. (Every house passes through it several times.) */
let rowAt = new Int32Array(4096), crossings = new Float64Array(8192);
/** Even-odd scanline fill of rings (metres) on an n×n grid of `cell` m centred on the viewer, or with him at column u, row v of it (geo/anchor.js gridOf): visit(index). `visit` must not fill again. */
export function fillRings(rings, n, cell, visit, u = n / 2, v = n / 2) {
    let x0 = Infinity, x1 = -Infinity, y0 = Infinity, y1 = -Infinity;
    for (const r of rings) {
        for (let i = 0; i < r.length; i += 2) {
            const x = r[i], y = r[i + 1];
            if (x < x0) x0 = x;
            if (x > x1) x1 = x;
            if (y < y0) y0 = y;
            if (y > y1) y1 = y;
        }
    }
    const k = 1 / cell;
    if (!(x1 * k + u >= 0 && x0 * k + u <= n && y1 * k + v >= 0 && y0 * k + v <= n)) return;
    // The rows whose middle an edge crosses: first counted, then written down, row after row.
    const from = Math.max(0, Math.floor(y0 * k + v - 0.5)), rows = Math.min(n - 1, Math.ceil(y1 * k + v)) - from + 1;
    if (rows < 1) return;
    if (rowAt.length < rows + 2) rowAt = new Int32Array(2 * rows + 2);
    rowAt.fill(0, 0, rows + 2);
    for (let write = 0; write < 2; write++) {
        for (const r of rings) {
            for (let m = r.length, i = 0, p = m - 2; i < m; p = i, i += 2) {
                const ya = r[p + 1] * k + v - 0.5, yb = r[i + 1] * k + v - 0.5;
                if (ya === yb) continue;
                const lo = Math.max(0, Math.ceil(ya < yb ? ya : yb) - from), hi = Math.min(rows, Math.ceil(ya < yb ? yb : ya) - from);
                if (!write) { for (let y = lo; y < hi; y++) rowAt[y + 2]++; continue; }
                const xa = r[p] * k + u, g = (r[i] - r[p]) * k / (yb - ya);
                for (let y = lo; y < hi; y++) crossings[rowAt[y + 1]++] = xa + g * (y + from - ya);
            }
        }
        if (write) break;
        for (let y = 2; y < rows + 2; y++) rowAt[y] += rowAt[y - 1];
        if (crossings.length < rowAt[rows + 1]) crossings = new Float64Array(2 * rowAt[rows + 1]);
    }
    for (let y = 0; y < rows; y++) {
        const a = rowAt[y], b = rowAt[y + 1], o = (y + from) * n;
        for (let i = a + 1; i < b; i++) {
            const c = crossings[i];
            let j = i - 1;
            for (; j >= a && crossings[j] > c; j--) crossings[j + 1] = crossings[j];
            crossings[j + 1] = c;
        }
        for (let i = a; i + 1 < b; i += 2) {
            for (let x = Math.max(0, Math.round(crossings[i])), e = Math.min(n, Math.round(crossings[i + 1])); x < e; x++) visit(o + x);
        }
    }
}

let blurRow = new Float64Array(0), blurFrom = new Float32Array(0);
/** Separable box blur (radius r cells) of a square Float32Array, in place; down the columns row by row, as memory lies. */
export function boxBlur(a, n, r) {
    if (blurRow.length < n) blurRow = new Float64Array(n);
    if (blurFrom.length < n * n) blurFrom = new Float32Array(n * n);
    const w = 1 / (2 * r + 1), last = n - 1, sum = blurRow, src = blurFrom;
    for (let y = 0; y < n; y++) {
        const o = y * n;
        let s = 0;
        for (let i = -r; i <= r; i++) s += a[o + clamp(i, 0, last)];
        for (let i = 0; i < n; i++) {
            src[o + i] = s * w;
            s += a[o + Math.min(last, i + r + 1)] - a[o + Math.max(0, i - r)];
        }
    }
    sum.fill(0, 0, n);
    for (let i = -r; i <= r; i++) for (let x = 0, o = clamp(i, 0, last) * n; x < n; x++) sum[x] += src[o + x];
    for (let y = 0; y < n; y++) {
        const o = y * n, add = Math.min(last, y + r + 1) * n, off = Math.max(0, y - r) * n;
        for (let x = 0; x < n; x++) {
            a[o + x] = sum[x] * w;
            sum[x] += src[add + x] - src[off + x];
        }
    }
}

/** The first three channels of n² RGBA bytes, each blurred twice by one cell: 1 2 3 2 1 along the rows and the columns, in whole numbers. */
export function soften(a, n) {
    const row = 4 * n, last = n - 1, rows = Array.from({ length: 5 }, () => new Int32Array(row));
    /** Row y, summed along itself, into its place among the last five. */
    const along = (y) => {
        const o = clamp(y, 0, last) * row, sums = rows[(y + 5) % 5], end = o + 4 * last;
        for (let c = 0; c < 3; c++) {
            let p = a[o + c], q = p, r = p, s = a[o + 4 + c], i = c;
            for (let k = o + 8 + c; k < o + row; k += 4, i += 4) { const e = a[k]; sums[i] = p + e + 2 * (q + s) + 3 * r; p = q; q = r; r = s; s = e; }
            for (const e = a[end + c]; i < row; i += 4) { sums[i] = p + e + 2 * (q + s) + 3 * r; p = q; q = r; r = s; s = e; }
        }
    };
    // (A row is overwritten only when the sums of the two after it are kept already; those before it are, too.)
    for (let y = -2; y < 2; y++) along(y);
    for (let y = 0; y < n; y++) {
        along(y + 2);
        const p = rows[(y + 3) % 5], q = rows[(y + 4) % 5], r = rows[y % 5], s = rows[(y + 1) % 5], e = rows[(y + 2) % 5], o = y * row;
        // (A hair more than 1/81: a whole number stays one.)
        for (let c = 0; c < 3; c++) for (let x = c; x < row; x += 4) a[o + x] = (p[x] + e[x] + 2 * (q[x] + s[x]) + 3 * r[x]) * 0.01234567902;
    }
}

const f32 = new Float32Array(1), u32 = new Uint32Array(f32.buffer);
/** IEEE half float of a finite number (flushes subnormals to 0, clamps to ±65504). */
export function toHalf(v) {
    f32[0] = clamp(v, -65504, 65504);
    const x = u32[0], e = ((x >>> 23) & 255) - 112;
    return ((x >>> 16) & 0x8000) | (e <= 0 ? 0 : (e << 10) | ((x >>> 13) & 1023));
}

/** The shader's sky visibility at height z in a canyon of depth b is 1 / (1 + CANYON·max(b − z, 0)). */
export const CANYON = 0.075;

/**
 * Ambient occlusion of the ground: how much of the sky each point sees past the surface around it
 * (12 directions, 7 distances to 70 m), stored as the depth of an equivalent canyon, so walls can
 * read it too and open up with height. Worked out at half resolution, or a quarter (`shift` 2) far out.
 */
function canyonDepth(top, n, cell, shift = 1) {
    const m = n >> shift, step = 1 << shift, vis = new Float32Array(m * m), out = new Float32Array(n * n);
    const D = [1.2, 2.6, 5, 10, 20, 38, 70].map((d) => Math.max(d, cell * 1.5)).filter((d, i, a) => i === 0 || d > a[i - 1]);
    const K = D.length, dx = new Int32Array(12 * K), dy = new Int32Array(12 * K), way = new Int32Array(12 * K), inv = new Float32Array(K), far = Math.ceil(D[K - 1] / cell) + 1;
    D.forEach((d, q) => {
        inv[q] = 1 / d;
        for (let k = 0; k < 12; k++) {
            dx[k * K + q] = Math.round(Math.cos(k * TAU / 12) * d / cell);
            dy[k * K + q] = Math.round(Math.sin(k * TAU / 12) * d / cell);
            way[k * K + q] = dy[k * K + q] * n + dx[k * K + q];
        }
    });
    for (let y = 0; y < m; y++) {
        for (let x = 0; x < m; x++) {
            const X = step * x, Y = step * y, o = Y * n + X, z = Math.min(top[o], top[o + 1], top[o + n], top[o + n + 1]) + 0.1;
            let sum = 0;
            if (X >= far && Y >= far && X < n - far && Y < n - far) {
                for (let k = 0, w = 0; k < 12; k++) {
                    let t = 0;
                    for (let q = 0; q < K; q++, w++) {
                        const s = (top[o + way[w]] - z) * inv[q];
                        if (s > t) t = s;
                    }
                    sum += 1 / (1 + t * t);
                }
            } else for (let k = 0; k < 12; k++) {
                let t = 0;
                for (let q = 0, w = k * K; q < K; q++, w++) {
                    const px = X + dx[w], py = Y + dy[w];
                    if (px < 0 || py < 0 || px >= n || py >= n) break;
                    const s = (top[py * n + px] - z) * inv[q];
                    if (s > t) t = s;
                }
                sum += 1 / (1 + t * t);                      // cos² of the horizon's height: cosine-weighted sky
            }
            vis[y * m + x] = sum / 12;
        }
    }
    boxBlur(vis, m, 1);
    for (let y = 0; y < n; y++) for (let x = 0; x < n; x++) out[y * n + x] = (1 / Math.max(vis[(y >> shift) * m + (x >> shift)], 0.04) - 1) / CANYON;
    return out;
}

/** Half widths (m) of waterways that are only a line on the map. */
const STREAM_HALF = { river: 5, canal: 3.5, stream: 1.2, ditch: 0.8, drain: 0.8 };
/** Half widths (m) of drawn streets by OpenMapTiles class. */
const ROAD_HALF = { motorway: 11, trunk: 9, primary: 8, secondary: 6.5, tertiary: 5.5, minor: 4, service: 2.2, pedestrian: 3, path: 1.1, track: 1.4, busway: HALF.busway, rail: HALF.rail };
const LAMP_ROADS = new Set(['primary', 'secondary', 'tertiary', 'minor', 'pedestrian']);

/** Ways with no pavement beside them, and no tracks of wheels. */
const BARE = /^(rail|tram|runway|taxiway|apron|helipad)$/;

/** Texels of a ground map's bare-ground grid. */
export const GROUND_N = 128;

/** Metres of pavement along a street in a town. */
const WALK_M = 2.3;
/**
 * What the ground is where the map says nothing: `town` (x, y): 0 out in the country … 1 where houses stand close and
 * everything is paved; `green` (x, y): the satellite sees grass there, not paving (0…1). Both on coarse grids over the map, read smoothly.
 */
export function soilOf(map, colour, far = 2400, w = NOWHERE) {
    const C = 48, N = 2 * Math.ceil(far / C) + 2, T = gridOf(w, N, C), town = new Float32Array(N * N), c = [0, 0, 0], g = 12, M = 2 * Math.ceil(far / g) + 2, S = gridOf(w, M, g), green = new Float32Array(M * M);
    const clip = (v) => clamp(v, 0, N - 1);
    for (const b of map.buildings) town[clip(Math.floor(b.cy / T.cell + T.v)) * N + clip(Math.floor(b.cx / T.cell + T.u))] += Math.min(b.area, 4 * C * C) / (C * C);
    boxBlur(town, N, 1);
    for (let i = 0; i < N * N; i++) town[i] = smooth(0.05, 0.19, town[i]);
    for (let j = 0; j < M; j++) for (let i = 0; i < M; i++) {
        colour((i - S.u) * S.cell, (j - S.v) * S.cell, c);
        const s = c[0] + c[1] + c[2] + 1;
        green[j * M + i] = c[1] - c[2] < -0.07 * s ? 0 : smooth(0.035, 0.105, (2 * c[1] - c[0] - c[2]) / s);
    }
    const read = (a, n, x, y) => {
        const u = clamp(x, 0, n - 1.001), v = clamp(y, 0, n - 1.001), i = u | 0, j = v | 0, s = u - i, t = v - j, o = j * n + i;
        return (a[o] * (1 - s) + a[o + 1] * s) * (1 - t) + (a[o + n] * (1 - s) + a[o + n + 1] * s) * t;
    };
    const kt = 1 / T.cell, tu = T.u - 0.5, tv = T.v - 0.5, kg = 1 / S.cell, gu = S.u, gv = S.v, { x0, y0, s: k } = w;
    const town01 = (x, y) => read(town, N, x * kt + tu, y * kt + tv), green01 = (x, y) => read(green, M, x * kg + gu, y * kg + gv);
    return { town: town01, green: green01, 
        lawn(x, y) {
            const p = clamp(x * kg + gu, 0, M - 1.001), q = clamp(y * kg + gv, 0, M - 1.001), i = p | 0, j = q | 0, s = p - i, o = (q | 0) * M + i, d = green[o] * (1 - s) + green[o + 1] * s, g = d + (green[o + M] * (1 - s) + green[o + M + 1] * s - d) * (q - j);
            if (g < 0.3199 || g > 0.6801) return g > 0.5;            // (the bound below lies between; most of the land needs no more)
            const X = x * k + x0, Y = y * k + y0;
            return g > 0.42 + 0.16 * town01(x, y) + 0.10 * Math.sin(X * 0.43 + 1.7 * Math.sin(Y * 0.31)) * Math.sin(Y * 0.37);
        } };
}

/** fillRings with soft edges: visit(index, share of the cell inside), so a shore or kerb runs true between the cells. `visit` must not fill again. */
let coverRow = new Float32Array(0);
function coverRings(rings, n, cell, visit) {
    let y0 = Infinity, y1 = -Infinity, x0 = Infinity, x1 = -Infinity;
    for (const r of rings) for (let i = 0; i < r.length; i += 2) {
        const x = r[i], y = r[i + 1];
        if (x < x0) x0 = x;
        if (x > x1) x1 = x;
        if (y < y0) y0 = y;
        if (y > y1) y1 = y;
    }
    const half = n * cell / 2, h = n / 2, SUB = 4;
    if (!(x1 > -half && x0 < half && y1 > -half && y0 < half)) return;
    const from = Math.max(0, Math.floor(y0 / cell + h)), to = Math.min(n - 1, Math.floor(y1 / cell + h)), lines = (to - from + 1) * SUB;
    if (lines < 1) return;
    if (coverRow.length < n + 1) coverRow = new Float32Array(n + 1);
    if (rowAt.length < lines + 2) rowAt = new Int32Array(2 * lines + 2);
    rowAt.fill(0, 0, lines + 2);
    // Every edge leaves its crossings with the lines it passes, SUB to a row: first counted, then written down.
    for (let write = 0; write < 2; write++) {
        for (const r of rings) for (let i = 0, m = r.length; i < m; i += 2) {
            const j = i + 2 < m ? i + 2 : 0, ya = (r[i + 1] / cell + h - from) * SUB - 0.5, yb = (r[j + 1] / cell + h - from) * SUB - 0.5;
            const lo = Math.max(0, Math.ceil(ya < yb ? ya : yb)), hi = Math.min(lines, Math.ceil(ya < yb ? yb : ya));
            if (!write) { for (let k = lo; k < hi; k++) rowAt[k + 2]++; continue; }
            const xa = r[i] / cell + h, xb = r[j] / cell + h;
            for (let k = lo; k < hi; k++) crossings[rowAt[k + 1]++] = xa + (xb - xa) * (k - ya) / (yb - ya);
        }
        if (write) break;
        for (let k = 2; k < lines + 2; k++) rowAt[k] += rowAt[k - 1];
        if (crossings.length < rowAt[lines + 1]) crossings = new Float64Array(2 * rowAt[lines + 1]);
    }
    const row = coverRow;
    for (let y = from; y <= to; y++) {
        let lo = n, hi = 0;
        for (let k = (y - from) * SUB, e = k + SUB; k < e; k++) {
            const c0 = rowAt[k], c1 = rowAt[k + 1];
            for (let i = c0 + 1; i < c1; i++) {
                const v = crossings[i];
                let j = i - 1;
                for (; j >= c0 && crossings[j] > v; j--) crossings[j + 1] = crossings[j];
                crossings[j + 1] = v;
            }
            for (let i = c0; i + 1 < c1; i += 2) {
                const a = clamp(crossings[i], 0, n), b = clamp(crossings[i + 1], 0, n), p = Math.floor(a), q = Math.min(n - 1, Math.floor(b));
                if (b <= a) continue;
                if (p === q) row[p] += b - a; else { row[p] += p + 1 - a; for (let x = p + 1; x < q; x++) row[x] += 1; row[q] += b - q; }
                if (p < lo) lo = p;
                if (q > hi) hi = q;
            }
        }
        for (let x = lo; x <= hi; x++) { if (row[x] > 0) visit(y * n + x, Math.min(1, row[x] / SUB)); row[x] = 0; }
    }
}

/**
 * One ground map: `cover` (R paved, G green, B water, A lamplight on the ground) and `relief`, a mip
 * chain of half floats (the highest surface, m, and canyonDepth). `ground`: the bare ground under it,
 * GROUND_N² pairs of half floats (the second: how leafy the air is over it, leafyAir). `shut`: the canyon the viewer stands in (m). Row 0 = south.
 */
function groundMap(map, elev, z0, n, cell, soil, w = NOWHERE, land = null, deepOf = null) {
    const N = n * n;
    const cover = new Uint8Array(N * 4), built = new Float32Array(N), top = new Float32Array(N);
    // (The fuller coat counts, not their sum: neighbouring tiles both draw what lies near their border.)
    const put = (rings, c) => coverRings(rings, n, cell, (i, a) => {
        const o = 4 * i, rest = 255 * (1 - a);
        for (let q = o; q < o + 3; q++) if (cover[q] > rest && q !== o + c) cover[q] = rest;
        if (c >= 0 && cover[o + c] < 255 * a) cover[o + c] = 255 * a;
    });
    // Where the map is silent the satellite decides: grass, but for the pavements of a town's streets.
    // (In patches of two metres that lie on the map.)
    const S0 = Math.max(1, Math.round(2 / cell)), walk = new Uint8Array(N), P = gridOf(w, 2 * Math.ceil(n / S0 / 2) + 2, S0 * cell), col = (i, o) => clamp(Math.round((i - o) * P.cell / cell + n / 2), 0, n);
    for (const q of map.roads) if (q.line && !q.foot && !q.raw && !BARE.test(q.cls) && soil.town(q.line[0], q.line[1]) > 0.25) fillRings(band(...q.line, q.half + WALK_M), n, cell, (i) => { walk[i] = 1; });
    for (let j = 0; j < P.n; j++) for (let i = 0, y0 = col(j, P.v), y1 = col(j + 1, P.v); i < P.n && y1 > y0; i++) {
        const x0 = col(i, P.u), x1 = col(i + 1, P.u);
        if (x1 <= x0 || !soil.lawn((i + 0.5 - P.u) * P.cell, (j + 0.5 - P.v) * P.cell)) continue;
        for (let v = y0; v < y1; v++) for (let u = x0; u < x1; u++) if (!walk[v * n + u]) cover[4 * (v * n + u) + 1] = 255;
    }
    for (const r of map.green) put(r, 1);
    for (const r of map.sand) put(r, -1);
    for (const r of map.water) put(r, 2);
    // Ground for walking is paved like the squares; the carriageways lie on top of it.
    // (A tram's rails lie in the carriageway, or else in whatever ground there is. What is of anything but tar is marked: geo/lines.js.)
    const mark = map.roads.some((q) => q.soil && q.cls !== 'tram') ? new Laid(n) : null, wide = 3 * cell, order = (q) => (q.cls === 'rail' ? 0 : q.raw ? 1 : 2);
    for (const foot of [true, false]) for (const q of map.roads) if (!!q.foot === foot && (q.cls !== 'tram' || q.street) && q.half * 2 > cell * 0.5) put(q.raw && q.line && cell < 2 ? wandering(q, q.half) : q.rings, foot && !q.soil ? -1 : 0);
    if (mark) for (const k of [0, 1, 2]) for (const q of map.roads) if (order(q) === k && q.cls !== 'tram' && !(q.foot && !q.soil) && q.half * 2 > cell * 0.5) {
        const lay = (r) => coverRings(r, n, cell, (i, a) => mark.put(i, q.soil ?? 0, a));
        if (!q.soil || !q.line) lay(q.rings); else lay(band(...q.line, q.half + wide + (q.raw ? 0.45 : 0)));
        if (q.soil && !q.line) for (const r of q.rings) for (let i = 0, m = r.length; i < m; i += 2) { const j = (i + 2) % m, l = Math.hypot(r[j] - r[i], r[j + 1] - r[i + 1]); if (l > 0.05) lay(band(r[i], r[i + 1], r[j], r[j + 1], l, wide)); }
    }
    // The ground is even enough to be sampled every few metres, linear between. (The far map every ten: the data has no more to say there.)
    const S = Math.max(1, 2 ** Math.floor(Math.log2((cell > 2 ? 10 : 5) / cell))), m = n / S + 1, coarse = new Float32Array(m * m);
    for (let y = 0; y < m; y++) for (let x = 0; x < m; x++) coarse[y * m + x] = elev((x * S - n / 2) * cell, (y * S - n / 2) * cell) - z0;
    const share = Float64Array.from({ length: S }, (_, q) => (q + 0.5) / S);
    for (let y = 0, t = 0; y < n; y++) {
        const j = Math.floor(y / S), v = (y + 0.5) / S - j;
        for (let i = 0, o = j * m; i < n / S; i++, o++) {
            const a = coarse[o], b = coarse[o + 1], c = coarse[o + m], d = coarse[o + m + 1];
            for (let q = 0; q < S; q++) { const u = share[q]; top[t++] = (a * (1 - u) + b * u) * (1 - v) + (c * (1 - u) + d * u) * v; }
        }
    }
    // Calm water lies as much lower (geo/lay.js): the light over it, and what it mirrors, begin there.
    if (deepOf) {
        const deep = new Float32Array(m * m), told = new Uint8Array(m * m);
        for (let y = 0; y < m; y++) for (let x = 0; x < m; x++) { const p = Math.min(n - 1, y * S) * n + Math.min(n - 1, x * S), d = deepOf((x * S - n / 2) * cell, (y * S - n / 2) * cell); if (d === d && p >= 0) { deep[y * m + x] = d; told[y * m + x] = 1; } }
        for (let y = 0, t = 0; y < n; y++) for (let x = 0, j = Math.floor(y / S), v = (y + 0.5) / S - j; x < n; x++, t++) {
            if (cover[4 * t + 2] < 128 || cover[4 * t + 2] < cover[4 * t]) continue;
            const i = Math.floor(x / S), u = (x + 0.5) / S - i, o = j * m + i, a = (1 - u) * (1 - v) * told[o], b = u * (1 - v) * told[o + 1], c = (1 - u) * v * told[o + m], d = u * v * told[o + m + 1], all = a + b + c + d;
            if (all > 0) top[t] -= (deep[o] * a + deep[o + 1] * b + deep[o + m] * c + deep[o + m + 1] * d) / all;
        }
    }
    for (const b of map.buildings) {
        if (b.min > 3) continue;                         // a roof on stilts shades little
        fillRings(b.rings, n, cell, (i) => {
            if (b.h > built[i]) built[i] = b.h;
            if (b.deck > top[i]) top[i] = b.deck;
        });
    }
    // Lamplight pools: soft discs round each lamp, stopped by the walls they meet.
    const R = 19, rc = Math.ceil(R / cell), reach2 = 1.0001 * (R / cell) ** 2;
    const solid = (x, y) => built[Math.floor(y) * n + Math.floor(x)] > 2.5;
    // How many built cells lie below and left of each: whether a rectangle is empty takes four looks.
    const N1 = n + 1, houses = new Int32Array(N1 * N1);
    for (let y = 0; y < n; y++) for (let x = 0, sum = 0; x < n; x++) { if (built[y * n + x] > 2.5) sum++; houses[(y + 1) * N1 + x + 1] = houses[y * N1 + x + 1] + sum; }
    const empty = (x0, y0, x1, y1) => houses[(y1 + 1) * N1 + x1 + 1] - houses[y0 * N1 + x1 + 1] - houses[(y1 + 1) * N1 + x0] + houses[y0 * N1 + x0] === 0;
    for (let k = 0; k < map.lamps.length; k += 4) {
        const cx = map.lamps[k] / cell + n / 2, cy = map.lamps[k + 1] / cell + n / 2, fx = Math.floor(cx), fy = Math.floor(cy), inside = fx >= 0 && fy >= 0 && fx < n && fy < n;
        for (let y = Math.max(0, Math.floor(cy - rc)); y <= Math.min(n - 1, cy + rc); y++) {
            for (let x = Math.max(0, Math.floor(cx - rc)); x <= Math.min(n - 1, cx + rc); x++) {
                const dx = x + 0.5 - cx, dy = y + 0.5 - cy;
                if (dx * dx + dy * dy > reach2) continue;
                const l = Math.hypot(dx, dy), d = l * cell / R;
                if (d >= 1) continue;
                let clear = true;
                if (!inside || !empty(Math.min(fx, x), Math.min(fy, y), Math.max(fx, x), Math.max(fy, y))) for (let s = 1; clear && s < l; s++) if (solid(cx + dx * s / l, cy + dy * s / l)) clear = false;
                if (!clear) continue;
                const i = (y * n + x) * 4 + 3;
                cover[i] = Math.min(255, cover[i] + 235 * (1 - d) * (1 - d) / (1 + 2.6 * d));
            }
        }
    }
    const sight = n * cell < 1000 ? lampSight(map.lamps, solid, n * cell / 2 - 2, cell, n) : null;
    // Soften the painted edges: a short ramp the shader sharpens again into clean kerbs at any distance.
    soften(cover, n);
    land?.till(cover, n, cell, cell < 2);
    if (mark) encode(cover, mark);
    const depth = canyonDepth(top, n, cell, cell > 3 ? 2 : 1);
    // The surface's mip chain, between the mean and the highest of each 2×2: a shadow ray that takes
    // long steps far out reads a coarse level and still meets every building.
    const relief = [];
    for (let m = n, a = top, b = depth; ; m >>= 1) {
        const half = new Uint16Array(m * m * 2);
        for (let i = 0; i < m * m; i++) { half[2 * i] = toHalf(a[i]); half[2 * i + 1] = toHalf(b[i]); }
        relief.push(half);
        if (m === 1) break;
        const w = m >> 1, a2 = new Float32Array(w * w), b2 = new Float32Array(w * w);
        for (let y = 0; y < w; y++) {
            for (let x = 0; x < w; x++) {
                const o = 2 * y * m + 2 * x, p = a[o], q = a[o + 1], r2 = a[o + m], s = a[o + m + 1];
                a2[y * w + x] = 0.5 * Math.max(p, q, r2, s) + 0.125 * (p + q + r2 + s);
                b2[y * w + x] = 0.25 * (b[o] + b[o + 1] + b[o + m] + b[o + m + 1]);
            }
        }
        a = a2; b = b2;
    }
    const ground = new Uint16Array(2 * GROUND_N * GROUND_N), g = n * cell / GROUND_N;
    for (let y = 0; y < GROUND_N; y++) for (let x = 0; x < GROUND_N; x++) ground[2 * (y * GROUND_N + x)] = toHalf(elev((x + 0.5 - GROUND_N / 2) * g, (y + 0.5 - GROUND_N / 2) * g) - z0);
    return { n, cell, cover, relief, ground, sight, shut: depth[(n >> 1) * n + (n >> 1)] };
}

/** The lamps that can leave a streak on a wet street, nearest first: [x, y, z, how far (m) their light runs toward the viewer before a house stops it]… */
function lampSight(lamps, solid, half, cell, n) {
    const out = [];
    for (let k = 0; k < lamps.length; k += 4) {
        const x = lamps[k], y = lamps[k + 1], l = Math.hypot(x, y);
        if (Math.max(Math.abs(x), Math.abs(y)) > half) continue;
        let t = 1;
        while (t < l && !solid((x - x * t / l) / cell + n / 2, (y - y * t / l) / cell + n / 2)) t++;
        if (t >= l || t > 6) out.push([l, x, y, lamps[k + 2], t >= l ? 1e4 : t]);
    }
    return new Float32Array(out.sort((a, b) => a[0] - b[0]).slice(0, 96).flatMap((q) => q.slice(1)));
}

/** How leafy the air is over the near map, 0…1, softly past the crowns: there the light that comes round the corner is green (scenery.glsl.js thrown). */
function leafyAir({ ground, n, cell }, feet) {
    const g = n * cell / GROUND_N, near = new Float32Array(GROUND_N * GROUND_N);
    for (let t = 0; t < feet.length; t += 5) {
        const X = feet[t] / g + GROUND_N / 2 - 0.5, Y = feet[t + 1] / g + GROUND_N / 2 - 0.5, r = (feet[t + 3] + 3.5) / g;
        for (let y = Math.max(0, Math.ceil(Y - 2 * r)); y <= Math.min(GROUND_N - 1, Y + 2 * r); y++) for (let x = Math.max(0, Math.ceil(X - 2 * r)); x <= Math.min(GROUND_N - 1, X + 2 * r); x++) {
            near[y * GROUND_N + x] += Math.exp(-1.4 * ((x - X) ** 2 + (y - Y) ** 2) / (r * r));
        }
    }
    for (let i = 0; i < near.length; i++) if (near[i] > 0) ground[2 * i + 1] = toHalf(1 - Math.exp(-1.3 * near[i]));
}

/** The soak map, four bytes a texel: what something overhead keeps dry, the tracks wheels have worn into the street, where that has kerbs (`kerbs`: geo/sunk.js), nothing. Texels and metres across (the shader has both). */
export const SOAK_N = 512, SOAK_M = 128;
export function soakMap(dry, roads, kerbs = null) {
    const N = SOAK_N, cell = SOAK_M / N, out = new Uint8Array(4 * N * N), lay = new Float32Array(N * N);
    const keep = (c, blur) => { for (let i = 0; i < blur; i++) boxBlur(lay, N, 1); for (let i = 0; i < N * N; i++) { out[4 * i + c] = 255 * Math.min(1, lay[i]); lay[i] = 0; } };
    for (const r of dry) fillRings([r], N, cell, (i) => { lay[i] = 1; });
    keep(0, 1);
    for (const { line, foot, half, way, raw, cls } of roads) if (line && !foot && (half > 1.4 || raw) && !BARE.test(cls) && Math.hypot(line[0], line[1]) < SOAK_M + line[4]) {
        const [ax, ay, bx, by, l] = line, nx = (ay - by) / l, ny = (bx - ax) / l;
        // (On bare ground everybody drives in the one pair of tracks there is.)
        const lanes = half < 2.6 || (raw && half < 4.5) ? 1 : Math.max(way?.one ? 1 : 2, Math.round(half / 1.75)), g = raw ? 0.3 : 0.2;
        for (let k = 0; k < 2 * lanes; k++) {
            const o = ((k >> 1) + 0.5) * 2 * half / lanes - half + (k & 1 ? 0.78 : -0.78);
            fillRings([[ax + nx * (o - g), ay + ny * (o - g), bx + nx * (o - g), by + ny * (o - g), bx + nx * (o + g), by + ny * (o + g), ax + nx * (o + g), ay + ny * (o + g)]], N, cell, (i) => { lay[i] = 1; });
        }
    }
    keep(1, 1);
    if (kerbs) for (let i = 0; i < N * N; i++) out[4 * i + 2] = kerbs[i];
    return out;
}

/** Texels across the walls' colours over the near map. */
export const WALLS_N = 256;
/** The houses' colours from above, for the light their walls throw back (render/irradiance.js); alpha: 1 a house, 2 one with shops. */
function wallMap(buildings) {
    const out = new Uint8Array(WALLS_N * WALLS_N * 4);
    for (const b of buildings) if (b.near < 370 && !(b.min > 3)) fillRings(b.rings, WALLS_N, 512 / WALLS_N, (i) => { out.set(b.rgb, 4 * i); out[4 * i + 3] = b.shop ? 255 : 128; });
    return out;
}

// ---- where to stand -----------------------------------------------------------------------------

/** How far (m) from the place asked for a street is looked for, and how far down it. */
const STROLL = 110, SIGHT = 300;
/**
 * Where to stand and which way to look first: at the edge of a street that runs straight to open sky, in the shade if one can,
 * clear of junctions, toward the equator's half of the sky but not into the noon Sun. By the water, in a park and without
 * such a street: the nearest open spot, off the walls, on dry land.
 * @returns {number[]} metres east, north; on a street its vanishing point's azimuth (degrees) and the side one stands on (1 left)
 */
export function openSpot({ buildings, water, roads, ways = [], green = [], piers = [] }, lat = 0, st = null) {
    const n = 2 * SIGHT + 40, N = n * n, H = n / 2, here = H * n + H, at = (x, y) => Math.floor(y + H) * n + Math.floor(x + H);
    const d = new Float32Array(N).fill(99), top = new Float32Array(N), foot = new Uint8Array(N), way = new Uint8Array(N);     // (`foot`: 1 paved, 2 wet; `way`: how the street runs, 200 where two cross)
    for (const b of buildings) if (b.min < 3) fillRings(b.rings, n, 1, (i) => { d[i] = 0; top[i] = Math.max(top[i], b.h === NO_HEIGHT ? 9 : b.h); });
    let lake = 0;                                        // (a fountain is no lake)
    for (const r of water) { fillRings(r, n, 1, (i) => { foot[i] = 2; }); fillRings(r, 24, 4, () => { if (++lake > 30) st = null; }); }
    for (const p of piers) for (const r of p.rings ? [p.rings] : p.segs.map((q) => band(...q.line, 1.2))) fillRings(r, n, 1, (i) => { foot[i] = 1; });
    for (const g of green) if (g.kind === KIND.park || g.kind === KIND.wood) fillRings(g, 2, 2, () => { st = null; });
    for (const q of roads) {
        fillRings(q.rings, n, 1, (i) => { foot[i] = 1; });
        const a = st && q.line && q.way?.rank > 1 && q.cls !== 'service' ? 1 + Math.floor(((Math.atan2(q.line[3] - q.line[1], q.line[2] - q.line[0]) / Math.PI + 1) % 1) * 180) : 0;
        if (a) fillRings(q.rings, n, 1, (i) => { const k = Math.abs(way[i] - a); way[i] = way[i] && Math.min(k, 180 - k) > 28 ? 200 : a; });
    }
    // Distance to the nearest building (two-pass chamfer, metres).
    for (let y = 1; y < n; y++) for (let x = 1; x < n - 1; x++) { const i = y * n + x; d[i] = Math.min(d[i], d[i - 1] + 1, d[i - n] + 1, d[i - n - 1] + 1.41, d[i - n + 1] + 1.41); }
    for (let y = n - 2; y >= 0; y--) for (let x = n - 2; x > 0; x--) { const i = y * n + x; d[i] = Math.min(d[i], d[i + 1] + 1, d[i + n] + 1, d[i + n + 1] + 1.41, d[i + n - 1] + 1.41); }
    let best = 0, spot = null;
    /** Is it shady at an equinox, `h` (radians of the Sun's way) after noon? */
    const shaded = (x, y, h) => { for (let t = 1.5, c = Math.cos(h); t < 70; t += 1.5) if (top[at(x - Math.sin(h) * t, y - Math.sin(lat * DEG) * c * t)] > 1.7 + Math.cos(lat * DEG) * c * t) return 1; return 0; };
    /** How far a street goes on, how far one sees, how steeply the highest roof stands in the way. */
    const look = (x, y, u, v) => {
        let run = 0, far = SIGHT, steep = 0;
        for (let t = 4; t < SIGHT; t += 4) { const i = at(x + u * t, y + v * t); if (way[i] && far === SIGHT && t - run < 18) run = t; if (top[i]) { far = Math.min(far, t); steep = Math.max(steep, (top[i] - 1.7) / t); } }
        return [run, far, steep];
    };
    for (const w of st ? ways : []) if (!w.bridge && w.rank > 1 && !/service|trunk|motorway/.test(w.cls)) for (const { from, half: wide, line: [ax, ay, bx, by, l] } of w.segs) for (let s = 7 * Math.ceil(from / 7) - from; s < l; s += 7) {
        const x = ax + (bx - ax) * s / l, y = ay + (by - ay) * s / l, away = Math.hypot(x, y), g = away < STROLL ? d[at(x, y)] : 0, half = Math.min(w.cls === 'minor' ? st.lane : wide, g - 1);
        if (half < 1.2) continue;
        for (const dir of [1, -1]) {
            let far = [0], az = 0, cross = 0, lit = 0;
            for (const k of [0, -2, 2, -4, 4]) { const a = Math.atan2((bx - ax) * dir, (by - ay) * dir) + k * DEG, r = look(x, y, Math.sin(a), Math.cos(a)); if (r[0] > far[0] + (k && 12)) { far = r; az = a; } if (far[0] < 24) break; }
            if (far[0] < 45) continue;
            const u = Math.sin(az), v = Math.cos(az), off = Math.acos(clamp(st.south * v, -1, 1)) / DEG;
            for (let t = -9; t < 16; t += 3) if (way[at(x + u * t, y + v * t)] === 200) cross = 1;
            for (const t of [16, 26, 40, 60]) lit += 1 - shaded(x + u * t, y + v * t, 0);
            const sum = 2.4 * smooth(40, 220, far[0]) + 1.2 * smooth(0.35, 0.06, far[2]) + 0.2 * lit - 1.8 * cross - 0.011 * away - 0.05 * Math.max(0, off - 78) - 0.9 * smooth(28, 6, off) - 1.2 * smooth(9, 26, g) - 0.5 * smooth(5, 3, g) + (isWired(st, w) ? 0.4 : 0);
            if (sum + 1.2 > best) for (const side of [1, -1]) for (const o of [half + 1.5, half + 0.8, half - 0.2]) {
                const X = x - v * side * o, Y = y + u * side * o, i = at(X, Y);
                if (d[i] < 2.2 || foot[i] > 1 || way[i] === 200 || look(X, Y, u, v)[1] < 50) continue;
                const total = sum + 0.4 * (shaded(X, Y, -0.5) + shaded(X, Y, 0) + shaded(X, Y, 0.5)) - (way[i] ? 0.4 : 0) - 0.7 * smooth(3.4, 1.8, d[i]);
                if (total > best) { best = total; spot = [X, Y, (az / DEG + 360) % 360, side]; }
                break;
            }
        }
    }
    if (spot) return spot;
    if (d[here] >= 8 && foot[here] < 2) return [0, 0];
    // (In a house nobody stands while there is anything else.)
    const score = (i, dist) => (d[i] ? 0 : -30) + Math.min(d[i], 12) * (d[i] < 3 ? 0.2 : 1) + [0, 3, -14][foot[i]] - 0.09 * dist;
    best = score(here, 0);
    for (let y = -110; y < 110; y++) for (let x = -110; x < 110; x++) { const s = score(at(x, y), Math.hypot(x, y)); if (s > best) { best = s; spot = [x + 0.5, y + 0.5]; } }
    return spot ?? [0, 0];
}

/**
 * Where somebody stands whom an address leads to a very spot: there, unless he would be shut in, in a house or out on the water (the map has changed since, or somebody has typed it). Then it is the
 * nearest way, or, where none is near, the nearest ground outside. (No yard: from there one could not walk on.)
 * @returns {number[]} metres east, north
 */
export function outside({ buildings, water, roads, piers = [] }) {
    const n = 240, H = n / 2, what = new Uint8Array(n * n), mark = (rings, k) => fillRings(rings, n, 1, (i) => { what[i] = k; }), free = (i) => what[i] < 2;
    for (const r of water) mark(r, 2);
    for (const p of piers) for (const r of p.rings ? [p.rings] : p.segs.map((q) => band(...q.line, 1.2))) mark(r, 1);
    for (const q of roads) mark(q.rings, 1);
    for (const b of buildings) if (b.min < 3) mark(b.rings, 3);
    let best = Infinity, spot = [0, 0];
    if ([0, -1, -n, -n - 1].some((k) => free(H * n + H + k))) return spot;
    for (let y = 1; y < n - 1; y++) for (let x = 1; x < n - 1; x++) {
        const i = y * n + x, d = Math.hypot(x + 0.5 - H, y + 0.5 - H) + (what[i] ? 0 : 60);
        if (d < best && free(i) && free(i - 1) && free(i + 1) && free(i - n) && free(i + n)) { best = d; spot = [x + 0.5 - H, y + 0.5 - H]; }
    }
    return spot;
}

/** Whether something tall at (x, y), r metres wide, leaves the view down the street (azimuth `az`, if there is one) open. */
export function sightOf(az) {
    const u = Math.sin(az * DEG), v = Math.cos(az * DEG);
    return (x, y, r = 0) => { const a = x * u + y * v; return !(a > 0 && a < 75 && Math.abs(x * v - y * u) - 0.8 * r < Math.min(4.5, 1.2 + 0.1 * a)); };
}

// ---- meshes -------------------------------------------------------------------------------------

const cross = (ax, ay, bx, by, cx, cy) => (bx - ax) * (cy - ay) - (by - ay) * (cx - ax);

/**
 * Triangulates a polygon (outer ring counter-clockwise, holes clockwise; flat xy rings) by ear
 * clipping, holes joined to the outer ring first. Indices count vertices across the rings in order.
 * @param {number[][]} rings
 * @returns {number[]} 3 per triangle, counter-clockwise
 */
export function triangulate(rings) {
    const P = rings.length > 1 ? rings.flat() : rings[0];
    const X = (i) => P[2 * i], Y = (i) => P[2 * i + 1];
    let loop = Array.from({ length: rings[0].length / 2 }, (_, i) => i);
    // Courtyards as vertex lists from their easternmost corner, the easternmost first: what lies east of
    // each is joined already, so it always has a corner in sight.
    let base = loop.length;
    const holes = rings.slice(1).map((r) => {
        const v = Array.from({ length: r.length / 2 }, (_, i) => base + i);
        base += v.length;
        let from = 0;
        for (let i = 1; i < v.length; i++) if (X(v[i]) > X(v[from])) from = i;
        return [...v.slice(from), ...v.slice(0, from)];
    }).sort((a, b) => X(b[0]) - X(a[0]));
    for (let h = 0; h < holes.length; h++) {
        const hole = holes[h];
        if (loop.length + hole.length > 600) continue;       // a very detailed courtyard: roofed over
        const hx = X(hole[0]), hy = Y(hole[0]);
        // The nearest corner of the loop in plain sight of the hole's easternmost corner: no wall of the
        // loop, of this hole or of one still to join may cross the line between them.
        const order = loop.map((v, i) => [Math.hypot(X(v) - hx, Y(v) - hy), i]).sort((a, b) => a[0] - b[0]);
        const walls = [loop, ...holes.slice(h)];
        const at0 = (a, x, y) => X(a) === x && Y(a) === y;
        const clear = (v) => walls.every((ring) => ring.every((a, i) => {
            const b = ring[(i + 1) % ring.length], x = X(v), y = Y(v);
            if (at0(a, x, y) || at0(b, x, y) || at0(a, hx, hy) || at0(b, hx, hy)) return true;
            return cross(hx, hy, x, y, X(a), Y(a)) > 0 === cross(hx, hy, x, y, X(b), Y(b)) > 0
                || cross(X(a), Y(a), X(b), Y(b), hx, hy) > 0 === cross(X(a), Y(a), X(b), Y(b), x, y) > 0;
        }));
        // A corner already used by another courtyard is in the loop twice: leave from the side facing this one.
        const faces = (i) => {
            const p = loop[(i + loop.length - 1) % loop.length], v = loop[i], q = loop[(i + 1) % loop.length];
            const l = cross(X(p), Y(p), X(v), Y(v), hx, hy) > 0, r = cross(X(v), Y(v), X(q), Y(q), hx, hy) > 0;
            return cross(X(p), Y(p), X(v), Y(v), X(q), Y(q)) > 0 ? l && r : l || r;
        };
        const at = (order.find(([, i]) => faces(i) && clear(loop[i])) ?? order[0])[1];
        loop = [...loop.slice(0, at + 1), ...hole, hole[0], ...loop.slice(at)];
    }
    const out = [];
    const turn = (a, b, c) => cross(X(a), Y(a), X(b), Y(b), X(c), Y(c));
    const same = (v, w) => X(v) === X(w) && Y(v) === Y(w);
    let stuck = 0;
    for (let i = 0; loop.length > 3 && stuck <= 2 * loop.length;) {
        const n = loop.length, a = loop[(i + n - 1) % n], b = loop[i % n], c = loop[(i + 1) % n];
        const area = turn(a, b, c), flat = Math.abs(area) <= 1e-9;
        let ear = area > 1e-9;
        // An ear holds no other corner. One that doubles a corner of the ear (a courtyard's join) counts
        // only if its walls lead inside. After a full round without an ear (a self-touching outline)
        // any convex corner is cut, so the roof still closes.
        for (let j = 0; ear && stuck <= n && j < n; j++) {
            const v = loop[j], p = loop[(j + n - 1) % n], q = loop[(j + 1) % n];
            if (v === a || v === b || v === c) { if (j === i % n || j === (i + n - 1) % n || j === (i + 1) % n) continue; }
            const o = same(v, a) ? [a, b, c] : same(v, b) ? [b, c, a] : same(v, c) ? [c, a, b] : null;
            if (o) {
                for (const w of [p, q]) if (turn(o[0], o[1], w) > 1e-9 && turn(o[0], o[2], w) < -1e-9) ear = false;
            } else if (turn(p, v, q) <= 0 && turn(a, b, v) >= 0 && turn(b, c, v) >= 0 && turn(c, a, v) >= 0) ear = false;
        }
        if (ear || flat) {
            if (ear) out.push(a, b, c);
            loop.splice(i % n, 1);
            i %= n - 1;
            stuck = 0;
        } else { i = (i + 1) % n; stuck++; }
    }
    if (loop.length === 3) out.push(...loop);
    return out;
}

/** Up to this height of the eye (m) only what can be seen from the street is drawn (render/scenery.js). */
export const STREET_EYE = 4;
/**
 * Marks the buildings a viewer up to STREET_EYE high can see any part of (`b.street`): the others stand wholly behind
 * nearer ones, all round. Errs on the side of seeing: a house hides only what its lowest eave, at its farthest
 * corner, covers. In a dense city nine of ten are hidden.
 */
export function markStreet(buildings) {
    const C = 4096, horizon = new Float32Array(C), k = C / TAU, n = buildings.length;
    const from = new Float32Array(n), to = new Float32Array(n), least = new Float32Array(n), most = new Float32Array(n);
    buildings.forEach((b, i) => {
        const r = b.rings[0], mid = Math.atan2(b.cx, b.cy);
        let a0 = Infinity, a1 = -Infinity, d0 = Infinity, d1 = 0;
        for (let m = r.length, j = 0, p = m - 2; j < m; p = j, j += 2) {
            const x = r[j], y = r[j + 1], dx = r[p] - x, dy = r[p + 1] - y, l = dx * dx + dy * dy, t = l > 0 ? clamp(-(x * dx + y * dy) / l, 0, 1) : 0, u = x + dx * t, v = y + dy * t;
            let a = Math.atan2(x, y) - mid;
            if (a > Math.PI) a -= TAU; else if (a < -Math.PI) a += TAU;
            if (a < a0) a0 = a;
            if (a > a1) a1 = a;
            d0 = Math.min(d0, u * u + v * v);
            d1 = Math.max(d1, x * x + y * y);
        }
        from[i] = (mid + a0) * k; to[i] = (mid + a1) * k;
        least[i] = Math.sqrt(d0); most[i] = Math.sqrt(d1);
        // One that reaches round the viewer hides nothing reliably and is seen for certain.
        if (a1 - a0 > 2.6 || d0 < 9) { least[i] = 0; most[i] = Infinity; }
    });
    const order = (key) => Uint32Array.from({ length: n }, (_, i) => i).sort((p, q) => key[p] - key[q]), seen = order(least), hides = order(most), wrap = (c) => ((c % C) + C) % C;
    let h = 0;
    for (const i of seen) {
        for (; h < n && most[hides[h]] <= least[i]; h++) {
            const j = hides[h], b = buildings[j], t = (Math.min(b.eaves, b.deck) - STREET_EYE) / most[j];
            if (b.min > 0 || t <= 0) continue;
            for (let c = Math.ceil(from[j]), e = Math.floor(to[j]) - 1; c <= e; c++) { const w = wrap(c); if (horizon[w] < t) horizon[w] = t; }
        }
        const b = buildings[i], t = least[i] > 0 ? (b.top - STREET_EYE) / least[i] : Infinity;
        b.street = false;
        for (let c = Math.floor(from[i]), e = Math.floor(to[i]); c <= e; c++) if (t > horizon[wrap(c)]) { b.street = true; break; }
        // (Lower than the eye it can still be seen over nearer, lower ones: only a horizon above the eye hides it.)
        if (!b.street && t <= 0) for (let c = Math.floor(from[i]), e = Math.floor(to[i]); c <= e; c++) if (horizon[wrap(c)] <= 0) { b.street = true; break; }
    }
}

/**
 * Extrudes the buildings into one indexed mesh: `pos` (e, n, z), `wall` (decimetres: along the wall,
 * above its foot, the wall's height and its length; the height is −1 on roofs), `tone` (rgb, seed), `face` (the façade,
 * geo/town.js wallOf). `groups`: [first index, count] per azimuth sector and, last, of the buildings around the
 * viewer; nearest first within each: those that can be seen from the street (markStreet). `rest`: the others, by sector. Roofs are flat; what stands on them, and pitched ones, are geo/town.js's.
 * `edges` keeps every wall's plan and top for the horizon profile.
 */
function buildingMesh(buildings, plan, st, reach) {
    const list = buildings.slice().sort((a, b) => a.dist - b.dist);
    markStreet(list);
    let nv = 0, ni = 0, ne = 0;
    for (const b of list) {
        if (b.ghost) { ne += b.rings[0].length / 2; b.group = 0; continue; }
        b.tris = b.roof === 'flat' ? triangulate(b.rings) : [];
        ni += b.tris.length;
        // (What hangs over a street has an underside.)
        if (b.under && b.near < UNDER_M) { b.sole = b.roof === 'flat' ? b.tris : triangulate(b.rings); ni += b.sole.length; for (const r of b.rings) nv += r.length / 2; }
        for (const r of b.rings) { const m = r.length / 2; nv += (b.roof === 'flat' ? 5 : 4) * m; ni += 6 * m; ne += m; }
        b.group = b.street && b.near < NEAR_GROUP_M ? SECTORS : Math.floor((((Math.atan2(b.cx, b.cy) / TAU) % 1 + 1) % 1) * SECTORS) % SECTORS;
    }
    const pos = new Float32Array(nv * 3), wall = new Int16Array(nv * 4), tone = new Uint8Array(nv * 4), face = new Uint8Array(nv * 4);
    const index = new Uint32Array(ni), edges = new Float32Array(ne * 5), groups = [];
    let v = 0, k = 0, q = 0;
    const dm = (m) => Math.min(32767, Math.round(m * 10));
    const vert = (x, y, z, along, up, high, long, t) => {
        pos[3 * v] = x; pos[3 * v + 1] = y; pos[3 * v + 2] = z;
        wall[4 * v] = dm(along); wall[4 * v + 1] = dm(up); wall[4 * v + 2] = high < 0 ? -1 : dm(high); wall[4 * v + 3] = dm(long);
        for (let i = 0; i < 4; i++) { tone[4 * v + i] = t[i]; face[4 * v + i] = F[i]; }
        return v++;
    };
    const t = new Uint8Array(4), F = [0, 0, 0, 0], lean = new Float32Array(SECTORS);
    const byGroup = Array.from({ length: 2 * SECTORS + 1 }, () => []), rest = [];
    for (const b of list) byGroup[b.street ? b.group : SECTORS + 1 + b.group].push(b);
    for (let slot = 0; slot < byGroup.length; slot++) {
        const start = k, g = slot > SECTORS ? slot - SECTORS - 1 : slot;
        for (const b of byGroup[slot]) {
            // (What stands for a ready-made shape has a skyline, and no walls of its own.)
            if (b.ghost) { const [r] = b.rings; for (let i = 0; i < r.length; i += 2, q += 5) edges.set([r[i], r[i + 1], r[(i + 2) % r.length], r[(i + 3) % r.length], b.top], q); continue; }
            // How far the group's buildings lean out of their sector (degrees), for the culling.
            for (let i = 0; g < SECTORS && i < b.rings[0].length; i += 2) {
                const mid = (g + 0.5) * 360 / SECTORS, a = Math.atan2(b.rings[0][i], b.rings[0][i + 1]) / DEG;
                lean[g] = Math.max(lean[g], Math.abs(((a - mid + 540) % 360) - 180) - 180 / SECTORS);
            }
            t.set(b.rgb);
            t[3] = b.seed * 255;
            // (What rises out of another is drawn from its roof on, or from where that begins to slope: geo/parts.js untangle.)
            const ground = b.min > 0 ? b.top - b.h + b.min : b.low, roofs = b.on ? (b.on.roof === 'flat' ? b.on.deck : b.on.eaves) - ground - 0.1 : 0, sunk = roofs > 0 ? -roofs : b.min > 0 ? 0 : 1.5 + b.low - (b.deepest ?? b.low);
            for (const r of b.rings) {
                const m = r.length / 2, top = b.roof === 'flat' ? b.top : b.eaves, high = top - ground;
                for (let i = 0; i < m; i++) {
                    const j = (i + 1) % m, x = r[2 * i], y = r[2 * i + 1], x2 = r[2 * j], y2 = r[2 * j + 1], long = Math.hypot(x2 - x, y2 - y);
                    wallOf(b, x, y, x2, y2, Math.max(long, 1e-3), plan, st, reach, F);
                    const lo = vert(x, y, ground - sunk, 0, -sunk, high, long, t);
                    vert(x2, y2, ground - sunk, long, -sunk, high, long, t);
                    vert(x2, y2, top, long, high, high, long, t);
                    vert(x, y, top, 0, high, high, long, t);
                    index.set([lo, lo + 1, lo + 2, lo, lo + 2, lo + 3], k);
                    k += 6;
                    edges.set([x, y, x2, y2, b.top], q);
                    q += 5;
                }
            }
            if (b.sole) {
                // (A plain wall that lies on its back: far from any foot or top.)
                const sole = v, [x0, y0] = b.rings[0];
                F[0] = 0; F[1] = 1; F[2] = FACE.blank; F[3] = (b.skin & 7) | ((b.skin & 24) << 1) | ((b.wear ?? 1) << 6);
                for (const r of b.rings) for (let i = 0; i < r.length; i += 2) vert(r[i], r[i + 1], ground, 1500 + r[i] - x0, 1500 + r[i + 1] - y0, 3000, 3000, t);
                for (let i = 0; i < b.sole.length; i += 3) { index[k++] = sole + b.sole[i]; index[k++] = sole + b.sole[i + 2]; index[k++] = sole + b.sole[i + 1]; }
            }
            if (b.roof !== 'flat') continue;
            const roof = v;
            F[0] = F[1] = 0; F[2] = b.flat ?? 0; F[3] = b.wear ?? 1;
            for (const r of b.rings) for (let i = 0; i < r.length; i += 2) vert(r[i], r[i + 1], b.deck, 0, 0, -1, 0, t);
            for (const i of b.tris) index[k++] = roof + i;
        }
        (slot > SECTORS ? rest : groups).push([start, k - start]);
    }
    return { pos, wall, tone, face, index, groups, rest, reach: lean, edges };
}

/** Ring radii of the terrain mesh: dense underfoot (`shore`: also where the sea meets it), `grow` in the middle distance, coarse far out. */
function terrainRings({ grow, fine = 0 }, shore) {
    const out = [0, 1];
    // (`fine`: as finely as streets and quays are laid in it, geo/lay.js.)
    for (let r = 1; r < 105000;) out.push(r = fine && r < 300 ? r + Math.max(0.3, r * ((shore ? Math.min(fine, r < 40 ? 1.08 : 1.05) : fine) - 1) * (r < 60 ? 1 : 0.66)) : r * (r < 40 ? (shore ? 1.08 : 1.25) : r < 300 ? (shore ? 1.05 : 1.1) : r < 32000 ? grow : 1 + (grow - 1) * 2.2));
    return out;
}

/**
 * The terrain as a polar mesh around the viewer, curved with the Earth: `pos`, `normal` (Int8 xyz),
 * `tone` (satellite rgb; 255: open water, else 0…100: how much of a town it is), `groups` per azimuth sector with the nearest rings first, `street` the same of the coarser mesh for an eye at street level (geo/ground-lod.js; its triangles come first in `index`). `shore`: geo/surf.js coastOf, or null.
 */
function terrainMesh(elev, colour, z0, detail, soil, shore, water = null) {
    const A = detail.az, radii = terrainRings(detail, shore), K = radii.length;
    const pos = new Float32Array(A * K * 3), normal = new Int8Array(A * K * 4), tone = new Uint8Array(A * K * 4), hidden = water ? new Uint8Array(A * K) : null;
    const c = [0, 0, 0];
    for (let k = 0; k < K; k++) {
        const r = radii[k], s = Math.max(4, r * 0.007), drop = r * r * DROP;
        // (Where the water is drawn by itself, the ground over it goes on as high as its shore until past the mesh's next corner: a quay's edge would sag between two of them.)
        const step = 1.1 * Math.max((radii[k + 1] ?? r) - r, r - (radii[k - 1] ?? r), r * TAU / A), high = water && r > 60 && r < water.far && step > 3 ? (x, y) => elev(x, y) + water.lid(x, y, step) * (1 - smooth(water.far - 40, water.far, r)) : elev;
        for (let a = 0; a < A; a++) {
            const az = (a / A) * TAU, e = Math.sin(az) * r, n = Math.cos(az) * r, i = k * A + a;
            const h = high(e, n), hE = high(e + s, n), hW = high(e - s, n), hN = high(e, n + s), hS = high(e, n - s);
            const dx = (hE - hW) / (2 * s), dy = (hN - hS) / (2 * s), l = 127 / Math.hypot(dx, dy, 1);
            pos[3 * i] = e; pos[3 * i + 1] = n; pos[3 * i + 2] = h - z0 - drop;
            normal[4 * i] = -dx * l; normal[4 * i + 1] = -dy * l; normal[4 * i + 2] = l;
            // (Two cells in, or as far as the mesh's corners lie apart: what is nearer the shore may still draw it.)
            if (hidden && r < water.far - 40 && water.out(e, n) > 4 + 1.5 * step) hidden[i] = 1;
            colour(e, n, c);
            tone[4 * i] = c[0]; tone[4 * i + 1] = c[1]; tone[4 * i + 2] = c[2];
            // (The ground a sea has been given is not flat, and water all the same.)
            const flat = Math.max(Math.abs(hE - h), Math.abs(hW - h), Math.abs(hN - h), Math.abs(hS - h)) < 0.05 || (!!shore && Math.max(Math.abs(e), Math.abs(n)) < 2390 && shore.at(e, n) > 30);
            tone[4 * i + 3] = flat && c[2] > c[0] * 1.15 && c[0] + c[1] + c[2] < 230 ? 255 : r < 2400 ? 100 * soil.town(e, n) : 0;
        }
    }
    const { index: few, groups: street } = streetMesh({ pos, normal, tone, A, K }, SECTORS, hidden), index = new Uint32Array(few.length + (K - 1) * A * 6), groups = [];
    index.set(few);
    let o = few.length;
    for (let g = 0; g < SECTORS; g++) {
        const start = o;
        for (let k = 0; k < K - 1; k++) {
            for (let a = (g * A) / SECTORS; a < ((g + 1) * A) / SECTORS; a++) {
                const b = (a + 1) % A, p = k * A + a, q = k * A + b;
                index.set([p, q, q + A, p, q + A, p + A], o);
                o += 6;
            }
        }
        groups.push([start, o - start]);
    }
    let peak = 0;
    for (let i = 2; i < pos.length; i += 3) if (pos[i] > peak) peak = pos[i];
    return { pos, normal, tone, index, groups, street, A, K, peak, hills: hillMap({ pos, normal, A, K }, radii) };
}

/** Past where quays have walls (`from` m) the ground comes down to the water by itself: what of it stands higher than that is shore, not water that climbs. */
function shoresPastIt({ cover, n, cell }, depth, from, to = 500) {
    const R = Math.min(n / 2, Math.ceil(to / cell));
    for (let j = n / 2 - R; j < n / 2 + R; j++) for (let i = n / 2 - R; i < n / 2 + R; i++) {
        const o = 4 * (j * n + i) + 2, x = (i + 0.5 - n / 2) * cell, y = (j + 0.5 - n / 2) * cell, r = Math.hypot(x, y);
        if (!cover[o] || r < from || r > to) continue;
        const d = depth(x, y);
        if (d > 0.4) cover[o] *= 1 - smooth(0.4, 0.9, d) * (1 - smooth(to - 60, to, r));
    }
}

/** The hill map's size: azimuths, distances (hillV), directions looked in. */
export const HILLS = Object.freeze({ az: 128, r: 64, dir: 16, near: 40, far: 105000, mostDeg: 60 });
/** Distance (m) → the hill map's second coordinate, 0…1: finer close by (the shader has the same). */
export const hillV = (r) => Math.log2(1 + r / HILLS.near) / Math.log2(1 + HILLS.far / HILLS.near);

/**
 * How high the hills stand from every spot of the terrain toward 16 directions: a 3D map (azimuth of
 * the spot, its distance, direction), bytes √(altitude / 60°). One read tells the shader whether the Sun
 * is behind a mountain there, softly, so valleys go into shade while the peaks still glow.
 * Also writes the share of the sky each vertex sees into the normals' fourth byte.
 */
export function hillMap({ pos, normal, A, K }, radii) {
    const { az: NA, r: NR, dir: ND } = HILLS, out = new Uint8Array(NA * NR * ND), sky = new Float32Array(NA * NR);
    // Square height grids about the viewer, each twice as wide as the last, holding the highest vertex of every
    // cell: a look far away reads a cell as wide as its step, so no ridge slips between two steps.
    const M = 96, H = M / 2, Q = M / 4, R0 = 1200, LV = 8, grids = [], inv = [];
    for (let l = 0; l < LV; l++) {
        const g = new Float32Array(M * M).fill(-1e9), R = R0 * 2 ** l, c = H / R, fine = grids[l - 1];
        inv.push(c);
        // The middle comes from the finer grid; only the rings past it are read again.
        if (fine) for (let y = 0; y < H; y++) for (let x = 0; x < H; x++) { const o = 2 * y * M + 2 * x; g[(y + Q) * M + x + Q] = Math.max(fine[o], fine[o + 1], fine[o + M], fine[o + M + 1]); }
        for (let k = 0; k < K && radii[k] <= R * 1.42; k++) {
            if (l && radii[k + 1] < R * 0.5) continue;
            for (let a = 0, i = 3 * k * A; a < A; a++, i += 3) {
                const x = pos[i] * c + H | 0, y = pos[i + 1] * c + H | 0;
                if (x >= 0 && y >= 0 && x < M && y < M && pos[i + 2] > g[y * M + x]) g[y * M + x] = pos[i + 2];
            }
        }
        grids.push(g);
    }
    const high = (e, n, wide) => {
        const need = Math.max(Math.abs(e), Math.abs(n), wide * H);
        let l = 0;
        while (l < LV - 1 && need * inv[l] >= H - 0.5) l++;
        const x = e * inv[l] + H | 0, y = n * inv[l] + H | 0;
        return x >= 0 && y >= 0 && x < M && y < M ? grids[l][y * M + x] : -1e9;
    };
    const span = Math.log2(1 + HILLS.far / HILLS.near);
    for (let j = 0; j < NR; j++) {
        const r = HILLS.near * (2 ** (((j + 0.5) / NR) * span) - 1), first = Math.max(90, r * 0.04);
        let k = 1;
        while (k < K - 2 && radii[k + 1] < r) k++;
        for (let i = 0; i < NA; i++) {
            const az = ((i + 0.5) / NA) * TAU, e = Math.sin(az) * r, n = Math.cos(az) * r, h = pos[3 * (k * A + Math.floor((i + 0.5) / NA * A)) + 2];
            let seen = 0;
            for (let d = 0; d < ND; d++) {
                const b = ((d + 0.5) / ND) * TAU, x = Math.sin(b), y = Math.cos(b);
                let t = 0;
                for (let s = first, q = 0; q < 20 && s < 70000; q++, s *= 1.38) {
                    const u = (high(e + x * s, n + y * s, s * 0.32) - h) / s;
                    if (u > t) t = u;
                }
                out[(d * NR + j) * NA + i] = Math.round(255 * Math.sqrt(Math.min(1, Math.atan(t) / DEG / HILLS.mostDeg)));
                seen += 1 / (1 + t * t);
            }
            sky[j * NA + i] = seen / ND;
        }
    }
    for (let k = 0; k < K; k++) {
        const j = clamp(hillV(radii[k]) * NR - 0.5, 0, NR - 1.001), v = j | 0, f = j - v;
        for (let a = 0; a < A; a++) {
            const u = (a / A) * NA - 0.5, i = Math.floor(u), g = u - i, p = (i + NA) % NA, q = (i + 1) % NA;
            normal[4 * (k * A + a) + 3] = 127 * ((sky[v * NA + p] * (1 - g) + sky[v * NA + q] * g) * (1 - f) + (sky[(v + 1) * NA + p] * (1 - g) + sky[(v + 1) * NA + q] * g) * f);
        }
    }
    return out;
}

// ---- the site -----------------------------------------------------------------------------------

/** The ground the vector tiles cover, [west, south, east, north] in metres: past it only elevation and colour are known. */
function mapRect(frame, vec) {
    const r = [Infinity, Infinity, -Infinity, -Infinity];
    for (const t of vec) {
        if (!t.layers && !t.none) continue;
        const [q] = projectRings(frame, t, [[0, 1, 1, 0]]);
        r[0] = Math.min(r[0], q[0]); r[1] = Math.min(r[1], q[1]); r[2] = Math.max(r[2], q[2]); r[3] = Math.max(r[3], q[3]);
    }
    return r[2] > r[0] ? r : [0, 0, 0, 0];
}

/** How far round its name a place usually reaches (m); the last three are parts of one. */
const PLACE_M = { city: 5000, town: 1600, village: 800, hamlet: 350, isolated_dwelling: 150, farm: 150, suburb: 1100, quarter: 600, neighbourhood: 400 }, PART = /^(suburb|quarter|neighbourhood)$/, TINY = /^(isolated_dwelling|farm)$/;
/** So far (tiles) names are looked for: wherever one stands, the four nearest tiles know them all, and those are the first to come and all that the lower tiers have. */
const NAMES = 1.4;
/** Streets (m) within ROUND_M that hardly a village has: those looked at have 3 to 12 km, the wards of Surabaya or Denpasar, villages by name, 13 to 18. And so few hardly a town has: Monsanto and Marvão go by the name of one. */
const TOWN_STREETS_M = 12500, VILLAGE_STREETS_M = 5500, ROUND_M = 500, STREET = /^(trunk|primary|secondary|tertiary|minor)$/;
/** As many measured buildings of such a size (m, m²) make a town, streets or no streets: in Apatity the blocks of flats stand on service roads. */
const BLOCKS = 8, BLOCK = [13, 300];
/**
 * What the map calls the place about (x, y): 'city', 'town', 'village' or 'hamlet'; '' where nothing near has a name. A village in the middle of a town, or with a town's streets, is town,
 * and a town with a village's streets and houses is a village. A part with a name of its own is what the place it belongs to is; where none is near enough for that, and where towns stand
 * side by side, as in Istanbul, it is a city. `within`: names farther off (m) are not looked at.
 */
export function placeAbout({ places, roads, buildings = [] }, x, y, within = Infinity) {
    let near = Infinity, whole = '', least = 2.5, town = '', far = 0.6, streets = 0, blocks = 0;
    const towns = [];
    for (const { x: px, y: py, cls } of places) {
        const d = Math.hypot(px - x, py - y), k = d / PLACE_M[cls];
        if (d > within) continue;
        near = Math.min(near, k);
        if (PART.test(cls)) continue;
        if (k < least) { least = k; whole = TINY.test(cls) ? 'hamlet' : cls; }
        if (k < far && (cls === 'city' || cls === 'town')) { far = k; town = cls; }
        // (Two tiles may have the same name.)
        if (cls === 'town' && !towns.some((t) => Math.hypot(t.x - px, t.y - py) < 150)) towns.push({ x: px, y: py });
    }
    if (near >= 1.5) return '';
    if (town === 'city' || whole === 'city' || !whole) return 'city';
    for (const { line, cls } of roads) if (line && STREET.test(cls) && Math.hypot((line[0] + line[2]) / 2 - x, (line[1] + line[3]) / 2 - y) < ROUND_M) streets += line[4];
    if (town || whole === 'town') {
        if (towns.length > 1 && streets > TOWN_STREETS_M) return 'city';
        if (streets >= VILLAGE_STREETS_M) return 'town';
        for (const b of buildings) if (b.h >= BLOCK[0] && !b.seen && Math.hypot(b.ax - x, b.ay - y) < ROUND_M && areaOf(b.whole ?? b.rings[0]) > BLOCK[1]) blocks++;
        return blocks < BLOCKS ? 'village' : 'town';
    }
    return streets > TOWN_STREETS_M ? 'town' : whole;
}

/** A line of the map as a way: its segments, each with how far along it begins and the band of ground it takes. */
function lineWay(pts, o, w) {
    const way = { ...o, pts, lot: w.at(pts[0], pts[1]), segs: [] }, { cls, half, foot, bridge } = o;
    for (let i = 0, from = 0; i + 3 < pts.length; i += 2) {
        const [ax, ay, bx, by] = [pts[i], pts[i + 1], pts[i + 2], pts[i + 3]], l = Math.hypot(bx - ax, by - ay);
        from += l;
        if (l > 0.05) way.segs.push({ from: from - l, half, cls, foot, bridge, way, line: [ax, ay, bx, by, l], rings: band(ax, ay, bx, by, l, half) });
    }
    return way;
}
const nearby = (way, limit) => limit === Infinity || way.segs.some(({ line: [ax, ay, bx, by, l] }) => Math.hypot(ax + bx, ay + by) / 2 - l / 2 < limit);
/** Does a line end only where its tile does, at its beginning, at its end? */
function endsCut(tile, frame, pts) {
    const k = 2 ** tile.z, on = (v) => Math.abs(v) < 1e-6 || Math.abs(v - 1) < 1e-6, at = (i) => on((frame.cx + pts[i] / frame.mpp) * k - tile.x) || on((frame.cy - pts[i + 1] / frame.mpp) * k - tile.y);
    return [at(0), at(pts.length - 2)];
}

/** Reads the wanted features of every vector tile into the local frame, and the buildings those lack from `feet`, `found` metres round. `w`: its anchor, once the viewer's spot is chosen; `sea`: the shorelines are wanted, and all of the water, near or not. */
function readMap(frame, vec, limit = Infinity, feet = [], found = Infinity, w = null, sea = false, marks = null, st = regionOf(0, 0)) {
    const w0 = w ?? NOWHERE;
    const map = { places: [], buildings: [], outlines: [], water: [], shore: [], sand: [], rock: [], green: [], pitches: [], roads: [], ways: [], pois: [], parks: [], uses: [], rails: [], piers: [], ropes: [], strips: [], mown: [] }, lows = [];
    for (const tile of vec) {
        const L = tile.layers;
        if (!L) continue;
        // Features all of whose box lies farther than `limit` are not even projected.
        const k = 2 ** tile.z, ox = frame.cx * k - tile.x, oy = frame.cy * k - tile.y, away = limit * k / frame.mpp;
        const near = (f) => {
            if (limit === Infinity) return true;
            let x0 = Infinity, x1 = -Infinity, y0 = Infinity, y1 = -Infinity;
            for (const r of f.rings) for (let i = 0; i < r.length; i += 2) { x0 = Math.min(x0, r[i]); x1 = Math.max(x1, r[i]); y0 = Math.min(y0, r[i + 1]); y1 = Math.max(y1, r[i + 1]); }
            return x0 - ox < away && ox - x1 < away && y0 - oy < away && oy - y1 < away;
        };
        for (const f of L.building ?? []) {
            if (f.type !== 3 || !near(f)) continue;
            // (A terrace is a metre high.)
            const h = clamp(Number(f.tags.render_height) || 5, 0.4, 900), min = clamp(Number(f.tags.render_min_height) || 0, 0, h - 0.3);
            for (const p of polygonsOf(f.rings)) {
                const cut = p.map(clipToTile), rings = projectRings(frame, tile, cut.filter((r) => r.length >= 6));
                if (!rings.length) continue;
                const whole = cut[0] === p[0] ? undefined : projectRings(frame, tile, [p[0]])[0];
                // Colour and height come from the whole outline, so the halves a tile border makes agree.
                const [cu, cv] = middle(p[0]), [[ax, ay]] = projectRings(frame, tile, [[cu, cv]]);
                const seed = hash(Math.round((column(tile) + cu) * 700), Math.round((tile.y + cv) * 700));
                if (ringArea2(rings[0]) < 0) for (const r of rings) reverseRing(r);
                (f.tags.hide_3d ? map.outlines : map.buildings).push({ rings, whole, h, min, ax, ay, seed, colour: f.tags.colour });
            }
        }
        for (const f of L.water ?? []) if (f.type === 3 && f.tags.brunnel !== 'tunnel' && (sea || near(f))) {
            map.water.push(Object.assign(projectRings(frame, tile, f.rings), { cls: f.tags.class }));
            if (sea) map.shore.push(...projectRings(frame, tile, f.rings.flatMap((r) => clipLine([...r, r[0], r[1]]))));
        }
        // Streams and canals too narrow for a shape of their own are lines: as wide as such usually are.
        for (const f of L.waterway ?? []) {
            const half = STREAM_HALF[f.tags.class];
            if (f.type !== 2 || !half || f.tags.brunnel === 'tunnel' || f.tags.brunnel === 'culvert' || f.tags.intermittent || !near(f)) continue;
            for (const r of projectRings(frame, tile, f.rings.flatMap(clipLine))) for (let i = 0; i + 3 < r.length; i += 2) {
                const l = Math.hypot(r[i + 2] - r[i], r[i + 3] - r[i + 1]);
                if (l > 0.05) map.water.push(Object.assign(band(r[i], r[i + 1], r[i + 2], r[i + 3], l, half), { cls: f.tags.class }));
            }
        }
        // (Those a tile has of its neighbours too: a city's name may stand well outside of the few tiles there are.)
        for (const f of L.place ?? []) if (f.type === 1 && PLACE_M[f.tags.class]) for (const [x, y] of projectRings(frame, tile, f.rings)) map.places.push({ x, y, cls: f.tags.class });
        for (const f of [...(L.poi ?? []), ...(L.mountain_peak ?? [])]) {
            const kind = f.type === 1 ? poiKind(f.tags) : '', cars = f.type === 1 && !kind && /^(motorcycle_)?parking$/.exec(f.tags.subclass);
            if (!(kind || cars) || !near(f)) continue;
            for (const r of f.rings) if (r[0] >= 0 && r[0] < 1 && r[1] >= 0 && r[1] < 1) { const [[x, y]] = projectRings(frame, tile, [r]); if (kind) map.pois.push({ x, y, kind, sort: f.tags.subclass }); else map.parks.push({ x, y, two: !!cars[1] }); }
        }
        // Green areas, each with its kind. (The park layer holds reserves the size of a county, towns and all: left out.)
        for (const f of [...(L.landcover ?? []), ...(L.landuse ?? [])]) {
            const kind = f.type === 3 && near(f) ? kindOf(f.tags) : 0;
            if (kind) map.green.push(Object.assign(projectRings(frame, tile, f.rings), { kind }, (kind === KIND.field || kind === KIND.orchard || kind === KIND.graves) && { way: wayOf(f.rings), sub: f.tags.subclass, cut: cutsOf(f.rings[0]), sort: kind === KIND.graves ? 'graves' : '' }));
            if (f.type === 3 && /^(pitch|playground)$/.test(f.tags.class) && near(f)) map.pitches.push(Object.assign(projectRings(frame, tile, f.rings), { sort: f.tags.class, whole: !f.rings[0].some((v) => v < 0 || v > 1) }));
            else if (f.type === 3 && /^(sand|rock)$/.test(f.tags.class) && near(f)) (f.tags.class === 'sand' ? map.sand : map.rock).push(projectRings(frame, tile, f.rings));
        }
        for (const f of L.landuse ?? []) { const use = f.type === 3 ? quarterUse(f.tags) : 0; if (use && near(f)) map.uses.push(Object.assign(projectRings(frame, tile, f.rings), { use })); }
        // Runways and what leads to them: the ground they are of is as wide as the map has it, or as such usually are.
        for (const f of L.aeroway ?? []) {
            const cls = f.tags.class, strip = /^(runway|taxiway)$/.test(cls), said = madeOf(f.tags.surface);
            if (f.type === 3 && (strip || cls === 'apron' || cls === 'helipad')) { const rings = f.rings.map(clipToTile).filter((r) => r.length >= 6); if (rings.length && near(f)) map.roads.push({ rings: projectRings(frame, tile, rings), half: 6, line: null, cls, foot: false, soil: SOIL.concrete, said: said === undefined ? (cls === 'runway' ? 0 : SOIL.concrete) : said }); }
            else if (f.type === 3 && cls === 'aerodrome' && near(f)) map.mown.push(projectRings(frame, tile, f.rings));
            // (A runway is one thing from end to end, however far off its ends are.)
            else if (f.type === 2 && strip) for (const pts of projectRings(frame, tile, f.rings.flatMap(clipLine))) { const w = lineWay(pts, { cls, half: HALF[cls], said, cut: endsCut(tile, frame, pts), ref: f.tags.ref ?? '', foot: false }, w0); if (w.segs.length) map.strips.push(w); }
        }
        const below = tunnelled(L.transportation ?? [], frame, tile);
        for (const f of L.transportation ?? []) {
            const line = lineOf(f.tags), under = f.tags.brunnel === 'tunnel';
            if (line && line.to !== 'bus') {
                if (f.type === 3) { if (line.to === 'pier' && !under && near(f)) for (const p of polygonsOf(f.rings)) { const rings = projectRings(frame, tile, p.map(clipToTile).filter((r) => r.length >= 6)); if (rings.length) { const [x, y] = middle(rings[0]); map.piers.push({ rings, kind: line.kind, made: f.tags.surface, x, y }); } } continue; }
                if (f.type !== 2) continue;
                const lines = f.rings.flatMap(clipLine);
                // (Rails are read as far as there are tiles: whether they climb to a viaduct is decided at their ends.)
                if (line.to === 'rail') for (const pts of projectRings(frame, tile, lines)) {
                    const bridge = f.tags.brunnel === 'bridge';
                    if (under || !bridge) { for (let i = 0; i < pts.length; i += 2) lows.push(pts[i], pts[i + 1]); if (under) continue; }
                    const way = lineWay(pts, { cls: line.kind === 'tram' ? 'tram' : 'rail', half: line.kind === 'tram' ? HALF.tram : HALF.rail, kind: line.kind, bridge, layer: Number(f.tags.layer) || 0, yard: /yard|siding|spur|crossover/.test(f.tags.service ?? ''), foot: false, one: 0, aisle: false, rank: 0, cut: endsCut(tile, frame, pts) }, w0);
                    if (way.segs.length) map.rails.push(way);
                }
                else if (!under) for (const pts of projectRings(frame, tile, lines)) { const way = lineWay(pts, { cls: line.to, kind: line.kind, half: 0, made: f.tags.surface, cut: endsCut(tile, frame, pts) }, w0); if (way.segs.length) (line.to === 'pier' ? map.piers : map.ropes).push(way); }
                continue;
            }
            if (under || !near(f) || below(f)) continue;
            const cls = f.tags.class === 'path' && f.tags.subclass === 'pedestrian' ? 'pedestrian' : f.tags.class;
            const foot = cls === 'path' || cls === 'pedestrian', said = madeOf(f.tags.surface);
            if (f.type === 3) { map.roads.push({ rings: projectRings(frame, tile, f.rings), half: 6, line: null, cls, foot, said, bridge: f.tags.brunnel === 'bridge' }); continue; }
            const half = ROAD_HALF[cls];
            if (f.type !== 2 || !half) continue;
            for (const r of projectRings(frame, tile, f.rings.flatMap(clipLine))) {
                const way = lineWay(r, { cls: cls === 'busway' ? 'service' : cls, half, foot, said, bridge: f.tags.brunnel === 'bridge', layer: Number(f.tags.layer) || 0, ramp: !!f.tags.ramp, one: Number(f.tags.oneway) || 0, aisle: f.tags.service === 'parking_aisle', rank: foot || cls === 'track' ? 1 : LAMP_ROADS.has(cls) && cls !== 'minor' ? 3 : 2 }, w0);
                if (!way.segs.length) continue;
                map.ways.push(way);
                map.roads.push(...way.segs);
            }
        }
    }
    map.pitches = onceEach(map.pitches);
    // Rails that run up in the air are no way on the ground; all others are. What leads over a pier lies on its deck.
    const relaid = (pts, { segs: _s, pts: _p, lot, ...o }) => Object.assign(lineWay(pts, o, w0), { lot });
    map.ropes = joined(map.ropes, relaid);
    map.rails = curved(met(map.rails, relaid), relaid).filter((r) => r.segs.length);
    raise(map.rails, lows, st);
    for (const r of map.rails) if (!r.up && nearby(r, limit)) { map.ways.push(r); map.roads.push(...r.segs); }
    map.strips = stripsOf(map.strips, map.roads);
    for (const r of map.strips) map.roads.push(...r.segs);
    if (map.piers.length) {
        const areas = map.piers.filter((p) => p.rings).map(({ rings }) => { const r = rings[0], b = [Infinity, Infinity, -Infinity, -Infinity]; for (let i = 0; i < r.length; i += 2) { b[0] = Math.min(b[0], r[i]); b[1] = Math.min(b[1], r[i + 1]); b[2] = Math.max(b[2], r[i]); b[3] = Math.max(b[3], r[i + 1]); } return { rings, b }; });
        const on = ({ foot, line }) => { if (!foot || !line) return false; const x = (line[0] + line[2]) / 2, y = (line[1] + line[3]) / 2; return areas.some(({ rings, b }) => x > b[0] && y > b[1] && x < b[2] && y < b[3] && inside(rings, x, y)); };
        map.piers = map.piers.filter((p) => p.rings || !on({ foot: true, line: p.segs[p.segs.length >> 1].line }));
        map.roads = map.roads.filter((q) => !on(q));
        for (const way of map.ways) if (way.foot) way.segs = way.segs.filter((q) => !on(q));
        map.ways = map.ways.filter((way) => way.segs.length);
    }
    // (What everybody knows is not the map's: geo/landmarks.js.)
    const own = marks?.layMarks?.(map, marks.list, frame, mercator) ?? [];
    map.buildings = [...pylonsOf(standParts(map.buildings, map.outlines, map.roads, NO_HEIGHT), map.ways, map.water), ...own];
    map.found = addFound(map, feet, vec, {
        project: (tile, rings) => projectRings(frame, tile, rings), clip: clipToTile, fill: fillRings, middle, limit: Math.min(limit, found), noHeight: NO_HEIGHT, home: w,
        half: (t) => (t.brunnel === 'tunnel' || t.class === 'path' || t.class === 'pedestrian' || t.class === 'rail' ? 0 : ROAD_HALF[t.class] ?? 0),
    });
    return map;
}

/** Is there water on the map wide enough for waves (geo/surf.js)? */
export const openWater = (vec) => vec.some((t) => t.layers?.water?.some((f) => f.tags.class === 'ocean' || (f.tags.class === 'lake' && Math.abs(f.rings.reduce((s, r) => s + ringArea2(r), 0)) > 0.06)));

/**
 * What the map calls sand is sand, however the satellite, whose pixels are wider than many a beach, sees it: no lawn, no paving, and mostly of
 * one colour, that of its paler half here (white coral, gold, black lava). `at` (x, y): is it sand there, 0 … 1, softly at its edge?
 */
function sandOf(map, colour, w) {
    if (!map.sand.length) return null;
    const n = 800, { cell, u: U, v: V, I, J } = gridOf(w, n, 6), on = new Float32Array(n * n), seen = [];
    const at = (x, y) => {
        const u = x / cell + U - 0.5, v = y / cell + V - 0.5;
        if (!(u >= 0 && v >= 0 && u < n - 1 && v < n - 1)) return 0;
        const i = u | 0, j = v | 0, s = u - i, t = v - j, o = j * n + i;
        return smooth(0.3, 0.7, (on[o] * (1 - s) + on[o + 1] * s) * (1 - t) + (on[o + n] * (1 - s) + on[o + n + 1] * s) * t);
    };
    for (const r of map.sand) fillRings(r, n, cell, (i) => { on[i] = 1; }, U, V);
    for (let j = 0; j < n; j++) for (let i = ((-I - J - j) % 3 + 3) % 3; i < n; i += 3) if (on[j * n + i]) { const c = [0, 0, 0]; if (colour((i + 0.5 - U) * cell, (j + 0.5 - V) * cell, c) !== false) seen.push(c); }
    boxBlur(on, n, 1);
    const dry = seen.sort((a, b) => a[0] + a[1] + a[2] - b[0] - b[1] - b[2])[Math.floor(seen.length * 0.75)] ?? [196, 180, 148], grey = (dry[0] + dry[1] + dry[2]) / 3;
    // (The mosaic is lit up: no sand is brighter than some 0.4.)
    const rgb = dry.map((v) => (v + (grey - v) * 0.3) * Math.min(1, 156 / Math.max(...dry)));
    rgb[1] = Math.min(rgb[1], 0.935 * rgb[0]);
    return {
        at, rgb,
        colour(e, y, out) {
            colour(e, y, out);
            const is = at(e, y);
            if (is > 0) for (let k = 0; k < 3; k++) out[k] += (rgb[k] - out[k]) * 0.75 * is;
            if (out[0] > 165 && out[0] > 1.05 * out[2] && e * e + y * y < 6e6) { const k = 165 / out[0]; out[0] *= k; out[1] *= k; out[2] *= k; }      // (nor what blows off it)
        },
    };
}

/** The parts of a line inside its tile's square: neighbouring tiles repeat what crosses their border. */
function clipLine(r) {
    const out = [];
    let part = null;
    for (let i = 0; i + 3 < r.length; i += 2) {
        const x = r[i], y = r[i + 1], dx = r[i + 2] - x, dy = r[i + 3] - y;
        let a = 0, b = 1;
        for (const [p, d] of [[x, dx], [y, dy]]) {
            if (d === 0) { if (p < 0 || p > 1) b = -1; continue; }
            a = Math.max(a, Math.min(-p / d, (1 - p) / d));
            b = Math.min(b, Math.max(-p / d, (1 - p) / d));
        }
        if (b <= a) { part = null; continue; }
        if (!part || a > 0) out.push(part = [x + dx * a, y + dy * a]);
        part.push(x + dx * b, y + dy * b);
        if (b < 1) part = null;
    }
    return out;
}

/** The middle of a ring's bounding box. */
function middle(r) {
    let x0 = Infinity, x1 = -Infinity, y0 = Infinity, y1 = -Infinity;
    for (let i = 0; i < r.length; i += 2) { x0 = Math.min(x0, r[i]); x1 = Math.max(x1, r[i]); y0 = Math.min(y0, r[i + 1]); y1 = Math.max(y1, r[i + 1]); }
    return [(x0 + x1) / 2, (y0 + y1) / 2];
}

/**
 * A ring cut to its tile's square (Sutherland–Hodgman): neighbouring tiles repeat what crosses
 * their border in a narrow buffer, which would draw those walls twice.
 */
function clipToTile(ring) {
    let r = ring;
    for (let side = 0; side < 4; side++) {
        const c = side >> 1, lim = side & 1, inside = (v) => (lim ? v <= 1 : v >= 0);
        let all = true;
        for (let i = c; i < r.length; i += 2) if (!inside(r[i])) { all = false; break; }
        if (all) continue;
        const out = [];
        for (let i = 0, n = r.length; i < n; i += 2) {
            const j = (i + 2) % n, a = r[i + c], b = r[j + c];
            if (inside(a)) out.push(r[i], r[i + 1]);
            if (inside(a) !== inside(b)) {
                const t = (lim - a) / (b - a), o = r[i + 1 - c] + (r[j + 1 - c] - r[i + 1 - c]) * t;
                if (c) out.push(o, lim); else out.push(lim, o);
            }
        }
        r = out;
    }
    return r;
}

function reverseRing(r) {
    for (let i = 0, j = r.length - 2; i < j; i += 2, j -= 2) {
        const x = r[i], y = r[i + 1];
        r[i] = r[j]; r[i + 1] = r[j + 1]; r[j] = x; r[j + 1] = y;
    }
}

/** How far off one still sees what hangs from below (m). */
const UNDER_M = 1500;
/** Street lamps every 34 m along built-up streets, on alternate sides, off the walls: [e, n, z, turn]… (decoration). */
function streetLamps(map, plan, st, elev, z0, radius, clear, beach, w) {
    const near = new Set(), block = cellKey(w, 60), corner = cellKey(w, 18);
    for (const b of map.buildings) near.add(block(b.cx, b.cy));
    const builtUp = (x, y) => {
        const c = block(x, y);
        for (let a = -65536; a <= 65536; a += 65536) for (let b = -1; b <= 1; b++) if (near.has(c + a + b)) return true;
        return false;
    };
    // In a tight lane the post stands on its very edge; none stands in the face of who arrives.
    // (The plan's cells are wider than a post: `well`, half a cell to every side of it is asked for as well, or it may stand in the wall.)
    const free = (x, y, well = false) => !(plan.height(x, y) || (well && (plan.height(x - 0.75, y) || plan.height(x + 0.75, y) || plan.height(x, y - 0.75) || plan.height(x, y + 0.75)))) && !plan.rail(x, y) && w.off(x, y) > 8 && clear(x, y);
    const out = [], taken = new Set();
    map.lampOf = [];
    for (const q of map.roads) {
        if (!q.line || !LAMP_ROADS.has(q.cls)) continue;
        const [ax, ay, bx, by, l] = q.line;
        // Counted along the whole street, so the short segments of a curve keep the spacing.
        // Where wires run overhead the lamps hang on their poles, all down one side.
        const wired = isWired(st, q), arm = armOf(st);
        for (let s = (((q.way.lot * LAMP_M - q.from) % LAMP_M) + LAMP_M) % LAMP_M; s < l; s += LAMP_M) {
            const s1 = wired ? sideOf(q.way) : lots(Math.round((q.from + s) / LAMP_M), q.way.lot * 2 ** 31) < 0.5 ? 1 : -1, t = s / l;
            let x = 0, y = 0, ok = false, side = s1;
            // (Not on its own side: a wide street of several lanes has room only along its outer edges.)
            for (const well of [true, false]) for (side of ok ? [] : wired ? [s1] : [s1, -s1]) {
                for (const off of well ? [q.half + 0.4, q.half + 0.1, q.half - 0.25, q.half * 0.8] : [q.half - 0.25, q.half + 0.1, q.half + 0.4, q.half * 0.8]) {
                    const at = (o) => { const w = o * side / l; return [ax + (bx - ax) * t - (by - ay) * w, ay + (by - ay) * t + (bx - ax) * w]; };
                    [x, y] = at(off - arm);
                    if ((ok = free(x, y, well) && free(...at(off), well) && !between(plan, ...at(off), -(by - ay) * side / l, (bx - ax) * side / l))) break;
                }
                if (ok) break;
            }
            if (!ok) continue;
            const k = corner(x, y);
            if (Math.hypot(x, y) > radius || taken.has(k) || !builtUp(x, y)) continue;
            taken.add(k);
            map.lampOf.push(wired ? { way: q.way, k: Math.round((q.from + s) / LAMP_M - q.way.lot), at: q.from + s } : null);
            // The fourth number: which way the street lies (turns), for the arm; also when the lamp comes on.
            const turn = Math.atan2(-(bx - ax) * side, (by - ay) * side) / TAU;
            // (Under a viaduct they are lower, or there is none.)
            const high = Math.min(st.lamp === 'lantern' ? 4.2 : q.half > 5 ? (st.lamp === 'cobra' ? 8.6 : 7.2) : 5.3, plan.room(x, y) - 0.7);
            if (high < 3.2) { map.lampOf.pop(); taken.delete(k); continue; }
            out.push(x, y, elev(x, y) - z0 + high, turn - Math.floor(turn));
        }
    }
    // Nobody arrives in the dark: in a town one lamp always lights the surroundings of the spot. (Not on a beach, where the waves would run round its foot.)
    const reach = armOf(st), { hx, hy } = w, dark = w.off(0, 0) < radius - 40 && !out.some((v, i) => i % 4 === 0 && w.off(v, out[i + 1]) < 21) && !beach(hx, hy) && !map.mown.some((r) => inside(r, hx, hy)) && map.buildings.some(({ rings: [r] }) => r.some((v, i) => i % 2 && w.off(r[i - 1], v) < 260));
    for (let k = 0; k < 90 && dark; k++) {
        const a = k * 2.39996, d = 9.5 + k * 0.1, x = hx + Math.cos(a) * d, y = hy + Math.sin(a) * d, u = -Math.cos(a), v = -Math.sin(a), X = x - u * reach, Y = y - v * reach;
        if (!free(x, y) || beach(x, y) || plan.height(X, Y) || plan.way(X, Y) > 1 || plan.wet(X, Y)) continue;
        map.lampOf.push(null);
        out.push(x, y, elev(x, y) - z0 + (st.lamp === 'lantern' ? 4.2 : 5.3), ((a / TAU + 0.5) % 1 + 1) % 1);
        break;
    }
    return out;
}

/**
 * Builds a site. Tiles come from tilePlan with their contents: vec `layers` (mvt.js decodeTile),
 * dem `data` (decodeTerrarium), sat `data` (RGBA) with `size` and feet `features` (found buildings); a tile
 * without contents counts as missing. `tall`: the heights satellites saw (geo/scenery-source.js), one window of them or several, or null. Returns null when neither elevation nor map data arrived.
 * @param {{lat:number, lon:number, tier:keyof typeof DETAIL, vec:object[], dem:object[], sat:object[], first?:boolean,
 *   stand?:number[], was?:boolean, exact?:boolean, home?:object}} input `first`: only the neighbourhood (FIRST), in a fraction of the time; `stand`, `was`: the
 *   viewer's spot it chose and whether waves come to its shore (site.shore), for the whole site after it; `as`: and how large the place is and how high built (site.home), so that no house grows when the rest is here; `surf`: the module geo/surf.js where there is openWater, or null;
 *   `exact`: one stands at lat, lon itself; `home`: the `home` of the site one steps from (what was made for him who arrived there stays where it is), or as much of it as an address keeps
 *   ({lat, lon, az, side}), or null; `marks`: the famous buildings one sees from here (geo/landmarks.js, with its functions), or null
 */
export function buildSite({ lat, lon, tier, vec, dem, sat, feet = [], tall = null, first = false, stand = null, was, as = null, surf = null, exact = false, home = null, marks = null }) {
    if (!vec.some((t) => t.layers) && !dem.some((t) => t.data)) return null;
    const full = DETAIL[tier] ?? DETAIL.medium, detail = first ? { ...full, ...FIRST } : full;
    const asked = createFrame(lat, lon);
    // Stand in the open: find the spot in a first pass, then read everything again around it. (Who takes a step has chosen it himself.)
    const st = regionOf(home?.lat ?? lat, home?.lon ?? lon), limit = first ? detail.radius + ASIDE : Infinity;
    // (An address says it for him who opens it, though: what is there now is looked at first.)
    if (!stand) { const map = exact && home?.judged ? null : readMap(asked, vec, 330, feet, Infinity, null, false, marks, st); stand = !map ? [0, 0] : exact ? outside(map) : openSpot(map, lat, st); if (map && marks?.besideOf) stand = marks.besideOf(map, stand); }
    const [se, sn] = stand;
    const [atLat, atLon] = se || sn ? placeAt(asked, se, sn) : [lat, lon];
    home ??= { lat: atLat, lon: atLon, az: stand[2] ?? null, side: stand[3] ?? null };
    // (Over the date line home is a world away on the map. The anchor goes on counting from its side; the tiles lie about the viewer.)
    const frame = createFrame(atLat, atLon, home.lat), from = createFrame(home.lat, home.lon), cx = frame.cx + Math.round(from.cx - frame.cx), w = anchorOf({ ...frame, cx }, home.lat, (from.cx - cx) * frame.mpp, (frame.cy - from.cy) * frame.mpp), { hx, hy } = w, az = home.az ?? undefined, side = home.side ?? undefined;
    const map = readMap(frame, vec, limit, feet, full.found, w, !!surf, marks, st), reach = REACH[tier] ?? REACH.medium, rect = mapRect(frame, vec);
    const found = elevationOf(frame, dem, home.blown ?? as?.blown), bare = tier === 'low' ? found : unbridged([...map.ways, ...map.rails.filter((q) => !map.ways.includes(q))], found), seen = colourOf(frame, lat, sat, bare, vec.some((t) => t.layers?.water?.some((f) => f.tags.class === 'ocean'))), sand = sandOf(map, seen, w), dry = sand?.colour ?? seen;
    // Where there are waves, the shore has a shape they can run up and break on.
    // (Whether they are worth the name is asked where one arrives, and again only a good way off: a sea does not come and go from step to step.)
    const e0 = (0 - hx) * w.s, n0 = (0 - hy) * w.s, sure = home.judged && Math.hypot(e0 - home.judged[0], n0 - home.judged[1]) < JUDGE_M;
    const coast = sure && !home.shore ? null : surf?.coastOf({ map, elev: bare, colour: seen, rect, fill: fillRings, blur: boxBlur, lat, lon, first, was: was ?? home.shore, sure, w }) ?? null;
    // Roads that run high over the land are no ways on it (geo/highroads.js).
    const base = coast ? coast.shape : bare, high = liftRoads({ map, elev: base, st, sea: coast ? coast.level : undefined });
    map.high = high.ways;
    // (Streets level across, and the ground as high as it is up to the water: geo/lay.js. Where there are waves the shore has its shape already.)
    const { elev, depth } = tier === 'low' ? { elev: base, depth: null } : layOf({ map, elev: base, raw: bare.raw, runs: high.runs, fill: fillRings, blur: boxBlur, w, water: !coast, surveyed: bare.surveyed, first });
    // (Afloat one stands on the water, not on the ground under it; on a pier, on its deck.)
    const pier = deckOf(map, elev, coast, fillRings, w, depth), span = spanDeck(high.ways, elev, map.water), deck = span ? { list: pier?.list ?? [], at: (x, y) => { const a = pier?.at(x, y) ?? null, b = span(x, y); return a === null ? b : b === null ? a : Math.max(a, b); } } : pier, z0 = deck?.at(0, 0) ?? (coast?.at(0, 0) > 0 ? coast.level : elev(0, 0));
    const colour = coast ? (e, n, out) => { dry(e, n, out); const k = coast.spray(e, n); if (k > 0) out[1] += (Math.min(out[1], 0.49 * (out[0] + out[2])) - out[1]) * k; } : dry;

    const theirs = marks ? map.buildings.filter((b) => !b.look) : map.buildings, nests = nestsOf(theirs);
    tellHeights(nests, NO_HEIGHT);
    const measured = measure(map.buildings, tall, (e, n) => placeAt(frame, e, n), (b) => b.h === NO_HEIGHT && !b.known && !(b.min > 0));
    // (How large the place is and how high it is built, those say who have measured something there: once for a whole walk.)
    const size = home.size ?? as?.size ?? placeAbout(map, hx, hy, NAMES * frame.mpp / 2 ** Z_VEC), scale = guessHeights(map.buildings, w, { size, people: peopleOf(home.lat, home.lon, st.name), scale: home.scale ?? as?.scale, x: hx, y: hy });
    // (Of what the ways are that nobody has said anything about: once for a whole walk, too.)
    const silence = home.silence ?? as?.silence ?? silenceOf(map, home.lat, home.lon, size, w.off);
    settle(map, st, silence);
    map.buildings = [...untangle(theirs, nests, inset), ...(marks ? map.buildings.filter((b) => b.look) : [])];
    giveQuarters(map, st, home.lat, home.lon, fillRings, boxOf, w, detail.radius + 250, size);
    const levels = new Map();
    let tallest = 0;
    map.buildings = map.buildings.filter((b) => {
        const r = b.rings[0], m = r.length / 2;
        let near = Infinity, x = 0, y = 0, low = Infinity;
        for (let i = 0; i < r.length; i += 2) {
            x += r[i] / m; y += r[i + 1] / m;
            near = Math.min(near, r[i] * r[i] + r[i + 1] * r[i + 1]);
        }
        near = Math.sqrt(near);
        if (!(near < detail.radius) && !b.look) return false;
        const on = deck?.at(b.ax, b.ay);                       // (a house on a pier)
        for (let i = 0; i < r.length; i += 2) low = Math.min(low, (on ?? elev(r[i], r[i + 1])) - z0);
        b.cx = x; b.cy = y; b.near = near; b.dist = near; b.low = low; b.pier = on !== undefined && on !== null;
        b.top = (b.foot ? (levels.get(b.foot) ?? levels.set(b.foot, marks.levelOf(b, bare)).get(b.foot)) : on ?? Math.max(elev(b.ax, b.ay), bare(b.ax, b.ay))) - z0 + b.h;      // (the shore's shape is for the ground, no roof comes down with it)
        if (near < (b.foot ? 900 : 500)) tallest = Math.max(tallest, b.top);
        return true;
    });
    const plan = groundPlan(map, fillRings, w);
    fitStreets(map, plan, st, w);
    plan.lay();
    inStreets(map.rails, plan.way);
    chooseSides(map, plan, w);
    setSills(map.buildings, plan, (x, y) => elev(x, y) - z0);
    giveShops(map, fillRings, w, size);
    for (const b of map.buildings) if (b.look) marks.dressMark(b); else dress(b, st, reach);
    const open = sightOf(az), clear = (x, y, r) => open(x - hx, y - hy, r);
    const beach = (x, y) => (sand?.at(x, y) ?? 0) > 0.3 || (!!coast && coast.at(x, y) > -40 && coast.sandAt(x, y) > 0.4);
    map.lamps = new Float64Array(streetLamps(map, plan, st, elev, z0, detail.radius, clear, beach, w));

    const n = detail.raster, soil = soilOf(map, colour, undefined, w);
    if (silence.share > 0.35) { const { town } = soil, k = pavedBetween(silence.share); soil.town = (x, y) => town(x, y) * k; }
    if (sand) {
        const { town, green, lawn } = soil;
        Object.assign(soil, { town: (x, y) => town(x, y) * (1 - sand.at(x, y)), green: (x, y) => green(x, y) * (1 - sand.at(x, y)), lawn: (x, y) => sand.at(x, y) < 0.5 && lawn(x, y) });
    }
    // (What the fields grow.)
    const land = landOf({ fields: map.green.filter((g) => g.kind === KIND.field), use: useOf(home.lat, home.lon, st.name, climateOf(home.lat, home.lon, home.z ?? z0, home.dry ?? barren(colour, hx, hy)).zone), elev, fill: fillRings, w });
    // (As far as the water is drawn lower than the ground.)
    const deepTo = tier === 'low' || !depth ? 0 : first ? QUAY_M : WATER_M, lies = deepTo ? (x, y) => depth(x, y) * (x * x + y * y < deepTo * deepTo ? 1 : 0) : null, m = first ? 256 : n;
    const terrain = terrainMesh(elev, colour, z0, detail, soil, coast, deepTo ? { far: deepTo, lid: depth.lid, out: depth.out } : null), near = groundMap(map, elev, z0, n, 512 / n, soil, w, land, lies), far = groundMap(map, elev, z0, m, 4800 / m, soil, w, land, lies);
    if (deepTo) shoresPastIt(far, depth, deepTo);
    // Carriageways between their kerbs and calm water lie lower than the ground (geo/sunk.js).
    const sunk = tier === 'low' ? null : sunkOf({ map, near, far, reach: deepTo, plan, st, soil, coast, fill: fillRings, blur: boxBlur, soak: { n: SOAK_N, m: SOAK_M }, w, depth, level: depth && ((x, y) => depth.level(x, y) - z0 - (x * x + y * y) * DROP) });
    if (sunk) sunk.build = (sheet, ground, more) => buildEdges(sheet, sunk, ground, { map, soil, fill: fillRings, w, ...more });
    for (const t of [...map.masts ?? [], ...map.bodies ?? []]) t.level = (levels.get(t.foot) ?? marks.levelOf(t, bare)) - z0;
    const buildings = map.buildings.length ? buildingMesh(map.buildings, plan, st, reach) : null;
    const town = buildTown({ map, plan, st, reach, size, terrain, fill: fillRings, tri: triangulate, soil, clear, az, side, w, sunk, used: land, marks, who: waysOf(home.lat, home.lon), works: { deck, high: high.ways, drop: DROP, sea: coast ? coast.level - z0 : undefined, coast, z0, lat: home.lat, lon: home.lon, elev: (x, y) => elev(x, y) - z0 - (x * x + y * y) * DROP } });
    // (What is judged by the country round about is judged once for a whole walk.)
    home = { ...home, size, scale, silence, woods: home.woods ?? as?.woods, blown: found.blown, ...(marks?.said && { marks: marks.said }), z: home.z ?? (w.off(0, 0) ? elev(hx, hy) : z0), dry: home.dry ?? barren(colour, hx, hy), ...(sure && home.shore === !!coast ? {} : { shore: !!coast, judged: [e0, n0] }) };
    const site = {
        lat, lon, at: { lat: atLat, lon: atLon, mpp: frame.mpp }, home, over: [w.x0 % 1e4, w.y0 % 1e4, w.s], tier, groundM: z0, stand, shore: !!coast, tallest,
        maxEyeM: Math.round(clamp(tallest * 1.15 + 30, 90, 320)),
        terrain, buildings,
        town,
        lamps: Float32Array.from(map.lamps),
        near,
        far,
        rect, pave: st.pave, script: scriptOf(home.lat, home.lon, peopleOf(home.lat, home.lon, st.name)),
        flora: lat < -60 ? null : buildFlora({ map, elev, z0, home, tier, colour, fill: fillRings, rect, within: first ? detail.radius : Infinity, soil, town, clear, az, side, w, sunk, land, over: plan.room }),
        counts: { buildings: map.buildings.length, found: map.buildings.filter((b) => b.found).length, measured, lamps: map.lamps.length / 4 },
    };
    site.waterM = nearestWater(site.near);
    waterBeyond(site.far, rect, bare, seen);
    if (coast?.fetch && tier !== 'low') {
        const { level, fetch, swell, waves, free, from, near, water } = coast;
        site.coast = { level: level - z0, m: Math.abs(coast.at(0, 0)), afloat: coast.at(0, 0) > 0, fetch, swell, waves, free, from, near, water, sand: sand?.rgb ?? [150, 139, 118], shore: surf.shoreTexels(coast, toHalf), lace: surf.laceTile(), mesh: surf.waterMesh(coast, terrain, z0, tier, SECTORS, surfaceOf) };
    }
    // (What the sound of the place goes by, too: app/sound.js.)
    Object.assign(site.counts, { trees: site.flora?.counts.trees ?? 0, waterM: Number.isFinite(site.waterM) ? Math.round(site.waterM) : null });
    if (site.flora) { home.woods = site.flora.woods; leafyAir(site.near, site.flora.feet); }
    site.walls = tier === 'low' ? null : wallMap(map.buildings);
    site.soak = soakMap(plan.dry, map.roads, sunk?.mask());
    site.sunk = sunk && { ...sunkSheet(terrain, sunk), high: sunk.high, far: sunk.far };
    site.open = openGround({ map, coast, z0, town, stems: site.flora?.stems, lamps: map.lamps, arm: armOf(st), ground: surfaceOf(terrain), fill: fillRings, w, sunk, deck: deck && ((x, y) => { const z = deck.at(x, y); return z === null ? null : z - z0; }), over: town?.over });
    // (The ground is left out over the nearest stairs that go down from it: TERRAIN_FRAG.)
    site.wells = Float32Array.from((town?.wells ?? []).sort((a, b) => Math.hypot(a[0], a[1]) - Math.hypot(b[0], b[1])).slice(0, WELLS).flat());
    site.low = sunk?.far || site.wells.length ? lowOver(terrain, sunk, Array.from({ length: site.wells.length / 4 }, (_, i) => site.wells.subarray(4 * i, 4 * i + 4))) : null;
    for (const part of [town, site.flora]) if (part) { delete part.walls; delete part.wells; delete part.stems; delete part.hung; delete part.parked; delete part.over; }
    return site;
}

/**
 * Marks water also where the far map reaches past the tiles of the street map, by elevation and colour, 75 m at a time: how much water lies round
 * a place says how rough it is (shaders/scenery.glsl.js SEA_CHUNK), and at the last tile's edge half of an ocean would be missing.
 */
function waterBeyond({ cover, n, cell }, rect, elev, colour) {
    const B = Math.max(1, Math.round(75 / cell)), c = [0, 0, 0];
    for (let j = 0; j < n; j += B) for (let i = 0; i < n; i += B) {
        const x = (i + B / 2 - n / 2) * cell, y = (j + B / 2 - n / 2) * cell;
        if (x > rect[0] && y > rect[1] && x < rect[2] && y < rect[3]) continue;
        colour(x, y, c);
        if (!(c[2] > 1.15 * c[0] && c[0] + c[1] + c[2] < 230) || Math.abs(elev(x + 40, y) - elev(x - 40, y)) + Math.abs(elev(x, y + 40) - elev(x, y - 40)) > 1) continue;
        for (let v = j; v < Math.min(n, j + B); v++) for (let u = i; u < Math.min(n, i + B); u++) {
            const X = (u + 0.5 - n / 2) * cell, Y = (v + 0.5 - n / 2) * cell;
            if (X < rect[0] || Y < rect[1] || X > rect[2] || Y > rect[3]) cover[4 * (v * n + u) + 2] = 255;
        }
    }
}

/** How far the nearest open water is (m), Infinity past the near map: whether ripples are worth a frame. */
function nearestWater({ cover, n, cell }) {
    let best = Infinity;
    for (let y = 0; y < n; y += 6) for (let x = 0; x < n; x += 6) if (isWet(cover, 4 * (y * n + x), 200)) best = Math.min(best, Math.hypot(x - n / 2, y - n / 2) * cell);
    return best;
}

/**
 * The skyline seen from `eyeM` above the ground: the highest terrain or roof per azimuth, degrees,
 * never under the sea's edge (negative from a height; 0 without groundM). Sample i lies at azimuth i·360°/n, as in geo/horizon.js.
 * @param {{terrain:{pos:Float32Array, A:number, K:number}, edges:Float32Array|null, groundM?:number}} site
 * @param {number} eyeM
 * @param {Float32Array} out n samples
 * @param {{e:number, n:number, z:number}|null} [at] seen from another spot than the middle (m; z: its ground): somebody has taken a step, and the place about him is not there
 * @returns {Float32Array} out
 */
export function skyline(site, eyeM, out, at = null) {
    const n = out.length, { pos, A, K } = site.terrain, X = at?.e ?? 0, Y = at?.n ?? 0;
    eyeM += at?.z ?? 0;
    const col = new Float32Array(A).fill(site.groundM === undefined ? 0 : -Math.tan(dipDeg(site.groundM + eyeM) * DEG));      // tangent of the highest terrain
    for (let k = 2; k < K; k++) {
        const r = Math.hypot(pos[3 * k * A], pos[3 * k * A + 1]);
        if (!at) { for (let a = 0; a < A; a++) { const s = (pos[3 * (k * A + a) + 2] - eyeM) / r; if (s > col[a]) col[a] = s; } continue; }
        // (Nearer than that the ground is underfoot, and its corners stand too far apart round him.)
        if (r < 2.5 * Math.hypot(X, Y)) continue;
        for (let a = 0, i = 3 * k * A; a < A; a++, i += 3) {
            const x = pos[i] - X, y = pos[i + 1] - Y, s = (pos[i + 2] - eyeM) / Math.hypot(x, y), c = (Math.atan2(x, y) / TAU + 1) * A, lo = Math.floor(c) % A, hi = (lo + 1) % A;
            if (s > col[lo]) col[lo] = s;
            if (s > col[hi]) col[hi] = s;
        }
    }
    for (let i = 0; i < n; i++) {
        const x = (i * A) / n, a = Math.floor(x), f = x - a;
        out[i] = col[a] * (1 - f) + col[(a + 1) % A] * f;
    }
    const E = site.edges;
    for (let q = 0; E && q < E.length; q += 5) {
        const top = E[q + 4] - eyeM;
        if (top <= 0) continue;
        const ax = E[q] - X, ay = E[q + 1] - Y, bx = E[q + 2] - X, by = E[q + 3] - Y;
        let a0 = Math.atan2(ax, ay), da = Math.atan2(bx, by) - a0;
        if (da > Math.PI) da -= TAU; else if (da < -Math.PI) da += TAU;
        if (da < 0) { a0 += da; da = -da; }
        const nx = by - ay, ny = ax - bx, c = nx * ax + ny * ay;           // the wall's line: nx·x + ny·y = c
        for (let i = Math.ceil(a0 / TAU * n), e = (a0 + da) / TAU * n; i <= e; i++) {
            const az = (i / n) * TAU, r = c / (nx * Math.sin(az) + ny * Math.cos(az));
            if (!(r > 0.3)) continue;
            const j = ((i % n) + n) % n, s = top / r;
            if (s > out[j]) out[j] = s;
        }
    }
    for (let i = 0; i < n; i++) out[i] = Math.atan(out[i]) / DEG;
    return out;
}

/** How open the sky is at street level, 0 (a narrow lane) … 1 (an open plain): for the mist's depth. */
export function openness(profile) {
    let s = 0;
    for (const a of profile) s += a;
    return 1 - smooth(4, 45, s / profile.length);
}
