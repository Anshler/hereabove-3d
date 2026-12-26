/**
 * The sky view's real surroundings: turns open map tiles (elevation, OpenStreetMap vector tiles,
 * satellite colour) into the meshes, ground maps and horizon profile render/scenery.js draws.
 *
 * Local frame: metres east (x), north (y) and up (z) of the ground where the viewer stands. The
 * viewer only ever moves up and down, so meshes are sorted near to far once and split into azimuth
 * sectors for culling.
 *
 * Shapes and places are measured. A building without a mapped height gets an estimate; façades,
 * roof shapes, street lamps and all small things (geo/town.js) are decoration on the mapped outlines and
 * streets. Nothing is drawn where there is no data.
 *
 * Pure: runs in the scenery worker (geo/scenery-worker.js) and in Node.
 * @module geo/scenery
 */
import { polygonsOf, ringArea2 } from './mvt.js';
import { hash, armOf, sideOf, isWired, REACH, regionOf, groundPlan, band, fitStreets, dress, wallOf, areaOf, buildTown } from './town.js';
import { buildFlora, kindOf } from './flora.js';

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
export const LAYERS = new Set(['building', 'water', 'landcover', 'landuse', 'park', 'transportation']);
/** The same in the backup service's Shortbread schema (fromShortbread). */
export const SHORTBREAD = new Set(['buildings', 'water_polygons', 'land', 'streets', 'street_polygons']);
const SB_GREEN = new Set(['forest', 'grass', 'meadow', 'park', 'garden', 'recreation_ground', 'village_green', 'cemetery', 'golf_course', 'scrub', 'heath', 'orchard', 'allotments', 'farmland']);
const SB_ROAD = { motorway: 'motorway', trunk: 'trunk', primary: 'primary', secondary: 'secondary', tertiary: 'tertiary', residential: 'minor', unclassified: 'minor', living_street: 'minor', service: 'service', pedestrian: 'pedestrian', footway: 'path', path: 'path', cycleway: 'path', steps: 'path', track: 'track', rail: 'rail', tram: 'rail', light_rail: 'rail' };

/**
 * How much is loaded and built per quality tier. `vec`, `dem`: 2 = the 2×2 tiles nearest the place,
 * 3 = 3×3; `radius` buildings (m); `az` terrain columns; `grow` ring growth in the middle distance;
 * `raster` ground map size (texels).
 */
export const DETAIL = Object.freeze({
    low: Object.freeze({ vec: 2, dem: 2, radius: 900, az: 384, grow: 1.04, raster: 512 }),
    medium: Object.freeze({ vec: 2, dem: 3, radius: 1300, az: 576, grow: 1.024, raster: 1024 }),
    high: Object.freeze({ vec: 3, dem: 3, radius: 2200, az: 864, grow: 1.016, raster: 1024 }),
    max: Object.freeze({ vec: 3, dem: 3, radius: 2400, az: 1152, grow: 1.012, raster: 2048 }),
});
/** What stands in for a tier's numbers while only the neighbourhood is built (buildSite `first`). */
const FIRST = Object.freeze({ radius: 430, az: 384, grow: 1.045, raster: 512 });

/** The tiles that neighbourhood needs, out of a plan: the four of each kind nearest the place, and the far elevation. */
export function firstTiles(plan, latDeg, lonDeg) {
    const [mx, my] = mercator(latDeg, lonDeg), near = (list, n) => {
        const z = Math.max(...list.map((t) => t.z)), d = (t) => Math.hypot((t.x + 0.5) / 2 ** t.z - mx, (t.y + 0.5) / 2 ** t.z - my);
        return list.filter((t) => t.z === z).sort((a, b) => d(a) - d(b)).slice(0, n);
    };
    return new Set([...near(plan.vec, 4), ...near(plan.dem, 4), ...plan.dem.filter((t) => t.z === Z_DEM_FAR), ...near(plan.sat, 4)]);
}
const Z_VEC = 14, Z_DEM = 11, Z_DEM_FAR = 8, Z_SAT = 11, Z_SAT_FAR = 8;
/** The colour of the nearest few kilometres at its own 10 m: what is green between the houses (geo/flora.js). About 60 KB, 100 KB on high. */
const Z_SAT_NEAR = 14;

const clamp = (x, a, b) => Math.min(b, Math.max(a, x));
const smooth = (a, b, x) => { const t = clamp((x - a) / (b - a), 0, 1); return t * t * (3 - 2 * t); };

/** Web Mercator position (0…1, y down) of a place. */
function mercator(latDeg, lonDeg) {
    const s = Math.sin(clamp(latDeg, -MAX_LAT, MAX_LAT) * DEG);
    return [(lonDeg + 180) / 360, 0.5 - Math.log((1 + s) / (1 - s)) / (2 * TAU)];
}

/** An east/north frame (metres) about a place; `mpp`: metres per unit of Mercator there. */
function createFrame(latDeg, lonDeg) {
    const [cx, cy] = mercator(latDeg, lonDeg);
    return { cx, cy, mpp: Math.cos(latDeg * DEG) * TAU * MERC_R };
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
 * @returns {{vec:object[], dem:object[], sat:object[]}|null} {z, x, y} lists; null beyond ±85°
 */
export function tilePlan(latDeg, lonDeg, tier) {
    if (!(Math.abs(latDeg) <= MAX_LAT) || !Number.isFinite(lonDeg)) return null;
    const d = DETAIL[tier] ?? DETAIL.medium;
    // Mercator tiles shrink toward the poles: as many as reach most of the drawn radius.
    const size = TAU * MERC_R * Math.cos(latDeg * DEG) / 2 ** Z_VEC, n = clamp(Math.ceil(1.5 * d.radius / size) + 1, d.vec, 7);
    return {
        vec: around(latDeg, lonDeg, Z_VEC, n),
        dem: [...around(latDeg, lonDeg, Z_DEM, d.dem), ...around(latDeg, lonDeg, Z_DEM_FAR, 2)],
        sat: [...around(latDeg, lonDeg, Z_SAT_NEAR, d.vec), ...around(latDeg, lonDeg, Z_SAT, 3), ...around(latDeg, lonDeg, Z_SAT_FAR, 2)],
    };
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

/** Shortbread layers in the shape of the OpenMapTiles ones (no building heights there). */
export function fromShortbread(t) {
    const tunnel = (f) => (f.tags.tunnel ? { brunnel: 'tunnel' } : null);
    return {
        building: t.buildings.map((f) => ({ ...f, tags: { render_height: NO_HEIGHT } })),
        water: t.water_polygons,
        landcover: t.land.filter((f) => SB_GREEN.has(f.tags.kind)).map((f) => ({ ...f, tags: { class: 'grass', subclass: f.tags.kind } })),
        landuse: [],
        park: [],
        transportation: [...t.streets, ...t.street_polygons].filter((f) => SB_ROAD[f.tags.kind]).map((f) => ({ ...f, tags: { class: SB_ROAD[f.tags.kind], ...tunnel(f) } })),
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

/** Elevation sampler (m above sea level) over the DEM grids: the finer one, blended out at its edge; the far one where a fine tile is missing; sea level where there is neither. */
function elevationOf(frame, tiles) {
    const grids = mosaics(tiles, 1);
    const at = (g, e, n) => {
        const x = clamp((frame.cx + e / frame.mpp) * g.k - g.x0 - 0.5, 0, g.w - 1.001);
        const y = clamp((frame.cy - n / frame.mpp) * g.k - g.y0 - 0.5, 0, g.h - 1.001);
        const i = x | 0, j = y | 0, u = x - i, v = y - j, o = j * g.w + i, d = g.data;
        return (d[o] * (1 - u) + d[o + 1] * u) * (1 - v) + (d[o + g.w] * (1 - u) + d[o + g.w + 1] * u) * v;
    };
    const orElse = (h, other) => (h === h ? h : other);
    const [fine, far] = grids;
    if (!fine) return () => 0;
    // Close by, the samples' own noise (and buildings left in the surface) would make streets heave:
    // the ground there is their mean over about 130 m, easing into the measured surface by 2.6 km.
    const calm = { ...fine, data: fine.data.slice() };
    if (fine.w === fine.h) for (let k = 0; k < 2; k++) boxBlur(calm.data, fine.w, 2);
    const near = (e, n) => {
        const k = smooth(1200, 2600, Math.hypot(e, n)), h = k < 1 ? at(calm, e, n) : NaN, raw = k > 0 || h !== h ? at(fine, e, n) : h;
        return h === h ? h * (1 - k) + raw * k : raw;
    };
    if (!far) return (e, n) => orElse(near(e, n), 0);
    return (e, n) => {
        const x = (frame.cx + e / frame.mpp) * fine.k - fine.x0, y = (frame.cy - n / frame.mpp) * fine.k - fine.y0;
        const w = clamp(Math.min(x, y, fine.w - x, fine.h - y) / (0.05 * fine.w), 0, 1);
        const a = w > 0 ? near(e, n) : NaN;
        if (w >= 1 && a === a) return a;
        const b = orElse(at(far, e, n), orElse(a, 0));
        return a === a ? a * w + b * (1 - w) : b;
    };
}

/** Writes the satellite colour (0…255) at (e, n) into out; grey-green without data. */
function colourOf(frame, tiles) {
    const grids = mosaics(tiles, 4);
    return (e, n, out) => {
        for (const g of grids) {
            const x = (frame.cx + e / frame.mpp) * g.k - g.x0 - 0.5, y = (frame.cy - n / frame.mpp) * g.k - g.y0 - 0.5;
            if (x < 0 || y < 0 || x >= g.w - 1 || y >= g.h - 1) continue;
            const i = x | 0, j = y | 0, u = x - i, v = y - j, o = (j * g.w + i) * 4, d = o + g.w * 4;
            if (!g.data[o + 3] || !g.data[o + 7] || !g.data[d + 3] || !g.data[d + 7]) continue;
            for (let c = 0; c < 3; c++) {
                out[c] = (g.data[o + c] * (1 - u) + g.data[o + 4 + c] * u) * (1 - v) + (g.data[d + c] * (1 - u) + g.data[d + 4 + c] * u) * v;
            }
            return;
        }
        out[0] = 92; out[1] = 96; out[2] = 84;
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

/** Even-odd scanline fill of rings (metres) on an n×n grid of `cell` m centred on the viewer: visit(index). */
function fillRings(rings, n, cell, visit) {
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
    const half = n * cell / 2;
    if (x1 < -half || x0 > half || y1 < -half || y0 > half) return;
    const g = (v) => v / cell + n / 2;
    y0 = g(y0); y1 = g(y1);
    const xs = [];
    for (let y = Math.max(0, Math.floor(y0)), end = Math.min(n - 1, Math.ceil(y1)); y <= end; y++) {
        xs.length = 0;
        for (const r of rings) {
            for (let i = 0, m = r.length; i < m; i += 2) {
                const j = (i + 2) % m, a = g(r[i + 1]) - y - 0.5, b = g(r[j + 1]) - y - 0.5;
                if (a > 0 !== b > 0) { const xa = g(r[i]), xb = g(r[j]); xs.push(xa + (xb - xa) * a / (a - b)); }
            }
        }
        xs.sort((a, b) => a - b);
        for (let i = 0; i + 1 < xs.length; i += 2) {
            for (let x = Math.max(0, Math.round(xs[i])), e = Math.min(n, Math.round(xs[i + 1])); x < e; x++) visit(y * n + x);
        }
    }
}

/** Separable box blur (radius r cells) of a square Float32Array or one channel of it, in place. */
function boxBlur(a, n, r, tmp = new Float32Array(n)) {
    const pass = (start, step) => {
        let sum = 0;
        for (let i = -r; i <= r; i++) sum += a[start + clamp(i, 0, n - 1) * step];
        for (let i = 0; i < n; i++) {
            tmp[i] = sum / (2 * r + 1);
            sum += a[start + Math.min(n - 1, i + r + 1) * step] - a[start + Math.max(0, i - r) * step];
        }
        for (let i = 0; i < n; i++) a[start + i * step] = tmp[i];
    };
    for (let y = 0; y < n; y++) pass(y * n, 1);
    for (let x = 0; x < n; x++) pass(x, n);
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
 * read it too and open up with height. Worked out at half resolution.
 */
function canyonDepth(top, n, cell) {
    const m = n >> 1, vis = new Float32Array(m * m), out = new Float32Array(n * n);
    const D = [1.2, 2.6, 5, 10, 20, 38, 70].map((d) => Math.max(d, cell * 1.5)).filter((d, i, a) => i === 0 || d > a[i - 1]);
    const K = D.length, dx = new Int32Array(12 * K), dy = new Int32Array(12 * K), inv = new Float32Array(K);
    D.forEach((d, q) => {
        inv[q] = 1 / d;
        for (let k = 0; k < 12; k++) {
            dx[k * K + q] = Math.round(Math.cos(k * TAU / 12) * d / cell);
            dy[k * K + q] = Math.round(Math.sin(k * TAU / 12) * d / cell);
        }
    });
    for (let y = 0; y < m; y++) {
        for (let x = 0; x < m; x++) {
            const X = 2 * x, Y = 2 * y, o = Y * n + X, z = Math.min(top[o], top[o + 1], top[o + n], top[o + n + 1]) + 0.1;
            let sum = 0;
            for (let k = 0; k < 12; k++) {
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
    for (let y = 0; y < n; y++) for (let x = 0; x < n; x++) out[y * n + x] = (1 / Math.max(vis[(y >> 1) * m + (x >> 1)], 0.04) - 1) / CANYON;
    return out;
}

/** Half widths (m) of drawn streets by OpenMapTiles class. */
const ROAD_HALF = { motorway: 11, trunk: 9, primary: 8, secondary: 6.5, tertiary: 5.5, minor: 4, service: 2.2, pedestrian: 3, path: 1.1, track: 1.4, rail: 1.8 };
const LAMP_ROADS = new Set(['primary', 'secondary', 'tertiary', 'minor', 'pedestrian']);

/** Texels of a ground map's bare-ground grid. */
export const GROUND_N = 128;

/** Metres of pavement along a street in a town. */
const WALK_M = 2.3;
/**
 * What the ground is where the map says nothing: `town` (x, y): 0 out in the country … 1 where houses stand close and
 * everything is paved; `green` (x, y): the satellite sees grass there, not paving (0…1). Both on coarse grids, read smoothly.
 */
export function soilOf(map, colour, far = 2400) {
    const C = 48, N = 2 * Math.ceil(far / C) + 2, town = new Float32Array(N * N), c = [0, 0, 0], g = 12, M = 2 * Math.ceil(far / g) + 2, green = new Float32Array(M * M);
    const clip = (v) => clamp(v, 0, N - 1), spot = (v) => clip(Math.floor(v / C + N / 2));
    for (const b of map.buildings) town[spot(b.cy) * N + spot(b.cx)] += Math.min(b.area, 4 * C * C) / (C * C);
    boxBlur(town, N, 1);
    for (let i = 0; i < N * N; i++) town[i] = smooth(0.05, 0.19, town[i]);
    for (let j = 0; j < M; j++) for (let i = 0; i < M; i++) {
        colour((i - M / 2) * g, (j - M / 2) * g, c);
        const s = c[0] + c[1] + c[2] + 1;
        green[j * M + i] = c[1] - c[2] < -0.07 * s ? 0 : smooth(0.035, 0.105, (2 * c[1] - c[0] - c[2]) / s);
    }
    const read = (a, n, cell, x, y) => {
        const u = clamp(x / cell + n / 2, 0, n - 1.001), v = clamp(y / cell + n / 2, 0, n - 1.001), i = u | 0, j = v | 0, s = u - i, t = v - j, o = j * n + i;
        return (a[o] * (1 - s) + a[o + 1] * s) * (1 - t) + (a[o + n] * (1 - s) + a[o + n + 1] * s) * t;
    };
    const town01 = (x, y) => read(town, N, C, x - C / 2, y - C / 2), green01 = (x, y) => read(green, M, g, x, y);
    return { town: town01, green: green01, lawn: (x, y) => green01(x, y) > 0.42 + 0.16 * town01(x, y) + 0.10 * Math.sin(x * 0.43 + 1.7 * Math.sin(y * 0.31)) * Math.sin(y * 0.37) };
}

/** fillRings with soft edges: visit(index, share of the cell inside), so a shore or kerb runs true between the cells. */
function coverRings(rings, n, cell, visit) {
    let y0 = Infinity, y1 = -Infinity, x0 = Infinity, x1 = -Infinity;
    for (const r of rings) for (let i = 0; i < r.length; i += 2) { x0 = Math.min(x0, r[i]); x1 = Math.max(x1, r[i]); y0 = Math.min(y0, r[i + 1]); y1 = Math.max(y1, r[i + 1]); }
    const half = n * cell / 2, g = (v) => v / cell + n / 2, SUB = 4;
    if (!(x1 > -half && x0 < half && y1 > -half && y0 < half)) return;
    const from = Math.max(0, Math.floor(g(y0))), to = Math.min(n - 1, Math.floor(g(y1))), row = new Float32Array(n + 1), cuts = Array.from({ length: (to - from + 1) * SUB }, () => []);
    // Every edge leaves its crossings with the lines it passes, SUB to a row.
    for (const r of rings) for (let i = 0, m = r.length; i < m; i += 2) {
        const j = (i + 2) % m, ya = (g(r[i + 1]) - from) * SUB - 0.5, yb = (g(r[j + 1]) - from) * SUB - 0.5, xa = g(r[i]), xb = g(r[j]);
        for (let k = Math.max(0, Math.ceil(Math.min(ya, yb))), e = Math.min(cuts.length, Math.ceil(Math.max(ya, yb))); k < e; k++) cuts[k].push(xa + (xb - xa) * (k - ya) / (yb - ya));
    }
    for (let y = from; y <= to; y++) {
        let lo = n, hi = 0;
        for (let s = 0; s < SUB; s++) {
            const xs = cuts[(y - from) * SUB + s].sort((a, b) => a - b);
            for (let i = 0; i + 1 < xs.length; i += 2) {
                const a = clamp(xs[i], 0, n), b = clamp(xs[i + 1], 0, n), p = Math.floor(a), q = Math.min(n - 1, Math.floor(b));
                if (b <= a) continue;
                if (p === q) row[p] += b - a; else { row[p] += p + 1 - a; for (let x = p + 1; x < q; x++) row[x] += 1; row[q] += b - q; }
                lo = Math.min(lo, p); hi = Math.max(hi, q);
            }
        }
        for (let x = lo; x <= hi; x++) { if (row[x] > 0) visit(y * n + x, Math.min(1, row[x] / SUB)); row[x] = 0; }
    }
}

/**
 * One ground map: `cover` (R paved, G green, B water, A lamplight on the ground) and `relief`, a mip
 * chain of half floats (the highest surface, m, and canyonDepth). `ground`: the bare ground under it,
 * GROUND_N² half floats. `shut`: the canyon the viewer stands in (m). Row 0 = south.
 */
function groundMap(map, elev, z0, n, cell, soil) {
    const N = n * n;
    const cover = new Uint8Array(N * 4), built = new Float32Array(N), top = new Float32Array(N);
    // (The fuller coat counts, not their sum: neighbouring tiles both draw what lies near their border.)
    const put = (rings, c) => coverRings(rings, n, cell, (i, a) => { for (let k = 0; k < 3; k++) cover[4 * i + k] = k === c ? Math.max(cover[4 * i + k], 255 * a) : Math.min(cover[4 * i + k], 255 * (1 - a)); });
    // Where the map is silent the satellite decides: grass, but for the pavements of a town's streets.
    const S0 = Math.max(1, Math.round(2 / cell)), walk = new Uint8Array(N);
    for (const q of map.roads) if (q.line && !q.foot && soil.town(q.line[0], q.line[1]) > 0.25) fillRings(band(...q.line, q.half + WALK_M), n, cell, (i) => { walk[i] = 1; });
    for (let y = 0; y < n; y += S0) for (let x = 0; x < n; x += S0) {
        if (!soil.lawn((x + S0 / 2 - n / 2) * cell, (y + S0 / 2 - n / 2) * cell)) continue;
        for (let v = y; v < Math.min(n, y + S0); v++) for (let u = x; u < Math.min(n, x + S0); u++) if (!walk[v * n + u]) cover[4 * (v * n + u) + 1] = 255;
    }
    for (const r of map.green) put(r, 1);
    for (const r of map.water) put(r, 2);
    // Ground for walking is paved like the squares; the carriageways lie on top of it.
    for (const foot of [true, false]) for (const q of map.roads) if (!!q.foot === foot && q.half * 2 > cell * 0.5) put(q.rings, foot ? -1 : 0);
    // The elevation data is no finer than about 25 m: sampled every few metres, linear between.
    const S = Math.max(1, 2 ** Math.floor(Math.log2(10 / cell))), m = n / S + 1, coarse = new Float32Array(m * m);
    for (let y = 0; y < m; y++) for (let x = 0; x < m; x++) coarse[y * m + x] = elev((x * S - n / 2) * cell, (y * S - n / 2) * cell) - z0;
    for (let y = 0; y < n; y++) {
        const j = Math.floor(y / S), v = (y + 0.5) / S - j;
        for (let x = 0; x < n; x++) {
            const i = Math.floor(x / S), u = (x + 0.5) / S - i, o = j * m + i;
            top[y * n + x] = (coarse[o] * (1 - u) + coarse[o + 1] * u) * (1 - v) + (coarse[o + m] * (1 - u) + coarse[o + m + 1] * u) * v;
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
    const R = 19, rc = Math.ceil(R / cell);
    const solid = (x, y) => built[Math.floor(y) * n + Math.floor(x)] > 2.5;
    for (let k = 0; k < map.lamps.length; k += 4) {
        const cx = map.lamps[k] / cell + n / 2, cy = map.lamps[k + 1] / cell + n / 2;
        for (let y = Math.max(0, Math.floor(cy - rc)); y <= Math.min(n - 1, cy + rc); y++) {
            for (let x = Math.max(0, Math.floor(cx - rc)); x <= Math.min(n - 1, cx + rc); x++) {
                const dx = x + 0.5 - cx, dy = y + 0.5 - cy, l = Math.hypot(dx, dy), d = l * cell / R;
                if (d >= 1) continue;
                let clear = true;
                for (let s = 1; clear && s < l; s++) if (solid(cx + dx * s / l, cy + dy * s / l)) clear = false;
                if (!clear) continue;
                const i = (y * n + x) * 4 + 3;
                cover[i] = Math.min(255, cover[i] + 235 * (1 - d) * (1 - d) / (1 + 2.6 * d));
            }
        }
    }
    // Soften the painted edges: a short ramp the shader sharpens again into clean kerbs at any distance.
    const ch = new Float32Array(N);
    for (let c = 0; c < 3; c++) {
        for (let i = 0; i < N; i++) ch[i] = cover[4 * i + c];
        boxBlur(ch, n, 1);
        boxBlur(ch, n, 1);
        for (let i = 0; i < N; i++) cover[4 * i + c] = ch[i];
    }
    const depth = canyonDepth(top, n, cell);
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
    const ground = new Uint16Array(GROUND_N * GROUND_N), g = n * cell / GROUND_N;
    for (let y = 0; y < GROUND_N; y++) for (let x = 0; x < GROUND_N; x++) ground[y * GROUND_N + x] = toHalf(elev((x + 0.5 - GROUND_N / 2) * g, (y + 0.5 - GROUND_N / 2) * g) - z0);
    return { n, cell, cover, relief, ground, shut: depth[(n >> 1) * n + (n >> 1)] };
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

/**
 * The nearest open spot to a place: outside every building, clear of walls, on dry land, on a
 * street or square if one is close. Searches 110 m around; [0, 0] when the place itself is fine.
 * @returns {[number, number]} metres east, north
 */
export function openSpot({ buildings, water, roads }) {
    const n = 256, N = n * n, H = n / 2;
    const d = new Float32Array(N).fill(99), wet = new Uint8Array(N), paved = new Uint8Array(N);
    for (const b of buildings) if (b.min < 3) fillRings(b.rings, n, 1, (i) => { d[i] = 0; });
    for (const r of water) fillRings(r, n, 1, (i) => { wet[i] = 1; });
    for (const q of roads) fillRings(q.rings, n, 1, (i) => { paved[i] = 1; wet[i] = 0; });
    // Distance to the nearest building (two-pass chamfer, metres).
    for (let y = 1; y < n; y++) for (let x = 1; x < n - 1; x++) { const i = y * n + x; d[i] = Math.min(d[i], d[i - 1] + 1, d[i - n] + 1, d[i - n - 1] + 1.41, d[i - n + 1] + 1.41); }
    for (let y = n - 2; y >= 0; y--) for (let x = n - 2; x > 0; x--) { const i = y * n + x; d[i] = Math.min(d[i], d[i + 1] + 1, d[i + n] + 1, d[i + n + 1] + 1.41, d[i + n - 1] + 1.41); }
    const score = (i, dist) => Math.min(d[i], 12) * (d[i] < 3 ? 0.2 : 1) + (paved[i] ? 3 : 0) - (wet[i] ? 14 : 0) - 0.09 * dist;
    const here = H * n + H;
    if (d[here] >= 8 && !wet[here]) return [0, 0];
    let best = score(here, 0), at = here;
    for (let y = 18; y < n - 18; y++) {
        for (let x = 18; x < n - 18; x++) {
            const i = y * n + x, s = score(i, Math.hypot(x - H, y - H));
            if (s > best) { best = s; at = i; }
        }
    }
    return at === here ? [0, 0] : [at % n - H + 0.5, Math.floor(at / n) - H + 0.5];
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

/**
 * Extrudes the buildings into one indexed mesh: `pos` (e, n, z), `wall` (decimetres: along the wall,
 * above its foot, the wall's height and its length; the height is −1 on roofs), `tone` (rgb, seed), `face` (the façade,
 * geo/town.js wallOf). `groups`: [first index, count] per azimuth sector and, last, of the buildings around the
 * viewer; nearest first within each. Roofs are flat; what stands on them, and pitched ones, are geo/town.js's.
 * `edges` keeps every wall's plan and top for the horizon profile.
 */
function buildingMesh(buildings, plan, st, reach) {
    const list = buildings.slice().sort((a, b) => a.dist - b.dist);
    let nv = 0, ni = 0, ne = 0;
    for (const b of list) {
        b.tris = b.roof === 'flat' ? triangulate(b.rings) : [];
        ni += b.tris.length;
        for (const r of b.rings) { const m = r.length / 2; nv += (b.roof === 'flat' ? 5 : 4) * m; ni += 6 * m; ne += m; }
        b.group = b.near < NEAR_GROUP_M ? SECTORS : Math.floor((((Math.atan2(b.cx, b.cy) / TAU) % 1 + 1) % 1) * SECTORS) % SECTORS;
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
    for (let g = 0; g <= SECTORS; g++) {
        const start = k;
        for (const b of list) {
            if (b.group !== g) continue;
            // How far the group's buildings lean out of their sector (degrees), for the culling.
            for (let i = 0; g < SECTORS && i < b.rings[0].length; i += 2) {
                const mid = (g + 0.5) * 360 / SECTORS, a = Math.atan2(b.rings[0][i], b.rings[0][i + 1]) / DEG;
                lean[g] = Math.max(lean[g], Math.abs(((a - mid + 540) % 360) - 180) - 180 / SECTORS);
            }
            t.set(b.rgb);
            t[3] = b.seed * 255;
            const ground = b.min > 0 ? b.top - b.h + b.min : b.low, sunk = b.min > 0 ? 0 : 1.5;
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
            if (b.roof !== 'flat') continue;
            const roof = v;
            for (const r of b.rings) for (let i = 0; i < r.length; i += 2) vert(r[i], r[i + 1], b.deck, 0, 0, -1, 0, t);
            for (const i of b.tris) index[k++] = roof + i;
        }
        groups.push([start, k - start]);
    }
    return { pos, wall, tone, face, index, groups, reach: lean, edges };
}

/** Ring radii of the terrain mesh: dense underfoot, `grow` in the middle distance, coarse far out. */
function terrainRings(grow) {
    const out = [0, 1];
    for (let r = 1; r < 105000;) out.push(r *= r < 40 ? 1.25 : r < 300 ? 1.1 : r < 32000 ? grow : 1 + (grow - 1) * 2.2);
    return out;
}

/**
 * The terrain as a polar mesh around the viewer, curved with the Earth: `pos`, `normal` (Int8 xyz),
 * `tone` (satellite rgb; 255: open water, else 0…100: how much of a town it is), `groups` per azimuth sector with the nearest rings first.
 */
function terrainMesh(elev, colour, z0, detail, soil) {
    const A = detail.az, radii = terrainRings(detail.grow), K = radii.length;
    const pos = new Float32Array(A * K * 3), normal = new Int8Array(A * K * 4), tone = new Uint8Array(A * K * 4);
    const c = [0, 0, 0];
    for (let k = 0; k < K; k++) {
        const r = radii[k], s = Math.max(14, r * 0.007), drop = r * r * DROP;
        for (let a = 0; a < A; a++) {
            const az = (a / A) * TAU, e = Math.sin(az) * r, n = Math.cos(az) * r, i = k * A + a;
            const h = elev(e, n), hE = elev(e + s, n), hW = elev(e - s, n), hN = elev(e, n + s), hS = elev(e, n - s);
            const dx = (hE - hW) / (2 * s), dy = (hN - hS) / (2 * s), l = 127 / Math.hypot(dx, dy, 1);
            pos[3 * i] = e; pos[3 * i + 1] = n; pos[3 * i + 2] = h - z0 - drop;
            normal[4 * i] = -dx * l; normal[4 * i + 1] = -dy * l; normal[4 * i + 2] = l;
            colour(e, n, c);
            tone[4 * i] = c[0]; tone[4 * i + 1] = c[1]; tone[4 * i + 2] = c[2];
            const flat = Math.max(Math.abs(hE - h), Math.abs(hW - h), Math.abs(hN - h), Math.abs(hS - h)) < 0.05;
            tone[4 * i + 3] = flat && c[2] > c[0] * 1.15 && c[0] + c[1] + c[2] < 230 ? 255 : r < 2400 ? 100 * soil.town(e, n) : 0;
        }
    }
    const index = new Uint32Array((K - 1) * A * 6), groups = [];
    let o = 0;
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
    return { pos, normal, tone, index, groups, A, K, peak, hills: hillMap({ pos, normal, A, K }, radii) };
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

/** Reads the wanted features of every vector tile into the local frame. */
function readMap(frame, vec, limit = Infinity) {
    const map = { buildings: [], water: [], green: [], roads: [], ways: [] };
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
            if (f.type !== 3 || f.tags.hide_3d || !near(f)) continue;
            const h = clamp(Number(f.tags.render_height) || 5, 2.5, 900), min = clamp(Number(f.tags.render_min_height) || 0, 0, h - 0.5);
            for (const p of polygonsOf(f.rings)) {
                const rings = projectRings(frame, tile, p.map(clipToTile).filter((r) => r.length >= 6));
                if (!rings.length) continue;
                // Colour and height come from the whole outline, so the halves a tile border makes agree.
                const [cu, cv] = middle(p[0]), [[ax, ay]] = projectRings(frame, tile, [[cu, cv]]);
                const seed = hash(Math.round((tile.x + cu) * 700), Math.round((tile.y + cv) * 700));
                if (ringArea2(rings[0]) < 0) for (const r of rings) reverseRing(r);
                map.buildings.push({ rings, h, min, ax, ay, seed, colour: f.tags.colour });
            }
        }
        for (const f of L.water ?? []) if (f.type === 3 && f.tags.brunnel !== 'tunnel' && near(f)) map.water.push(projectRings(frame, tile, f.rings));
        // Green areas, each with its kind. (The park layer holds reserves the size of a county, towns and all: left out.)
        for (const f of [...(L.landcover ?? []), ...(L.landuse ?? [])]) {
            const kind = f.type === 3 && near(f) ? kindOf(f.tags) : 0;
            if (kind) map.green.push(Object.assign(projectRings(frame, tile, f.rings), { kind }));
        }
        for (const f of L.transportation ?? []) {
            if (f.tags.brunnel === 'tunnel' || !near(f)) continue;
            const cls = f.tags.class === 'path' && f.tags.subclass === 'pedestrian' ? 'pedestrian' : f.tags.class;
            const foot = cls === 'path' || cls === 'pedestrian';
            if (f.type === 3) { map.roads.push({ rings: projectRings(frame, tile, f.rings), half: 6, line: null, cls, foot }); continue; }
            const half = ROAD_HALF[cls];
            if (f.type !== 2 || !half) continue;
            for (const r of projectRings(frame, tile, f.rings.flatMap(clipLine))) {
                const bridge = f.tags.brunnel === 'bridge', way = { cls, half, pts: r, segs: [], bridge, one: Number(f.tags.oneway) || 0, rank: foot || cls === 'track' ? 1 : LAMP_ROADS.has(cls) && cls !== 'minor' ? 3 : cls === 'rail' ? 0 : 2 };
                for (let i = 0, from = 0; i + 3 < r.length; i += 2) {
                    const [ax, ay, bx, by] = [r[i], r[i + 1], r[i + 2], r[i + 3]], l = Math.hypot(bx - ax, by - ay);
                    from += l;
                    if (l > 0.05) way.segs.push({ from: from - l, half, cls, foot, bridge, way, line: [ax, ay, bx, by, l], rings: band(ax, ay, bx, by, l, half) });
                }
                if (!way.segs.length) continue;
                map.ways.push(way);
                map.roads.push(...way.segs);
            }
        }
    }
    return map;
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

/** The tiles' height for a building nobody has measured. */
const NO_HEIGHT = 5;
/**
 * Buildings without a mapped height (the tiles say 5 m for all of them) get an estimate instead: storeys by
 * how much of the ground around is built on, and by the footprint: a shed stays a shed, a tight old quarter
 * rises to four or five floors. A mapped height is never touched.
 */
function guessHeights(buildings) {
    const cell = 70, built = new Map(), key = (i, j) => i * 100003 + j;
    for (const b of buildings) {
        const r = b.rings[0];
        let x = 0, y = 0;
        for (let i = 0; i < r.length; i += 2) { x += r[i]; y += r[i + 1]; }
        b.i = Math.floor(2 * x / r.length / cell);
        b.j = Math.floor(2 * y / r.length / cell);
        b.area = areaOf(r);
        built.set(key(b.i, b.j), (built.get(key(b.i, b.j)) ?? 0) + b.area);
    }
    for (const b of buildings) {
        if (b.h !== NO_HEIGHT || b.min > 0) continue;
        let near = 0;
        for (let i = -1; i <= 1; i++) for (let j = -1; j <= 1; j++) near += built.get(key(b.i + i, b.j + j)) ?? 0;
        const share = near / (9 * cell * cell), size = smooth(18, 70, b.area) * (1 - 0.45 * smooth(900, 4000, b.area));
        const storeys = 1 + (0.7 + 4.3 * smooth(0.10, 0.52, share)) * size * (0.55 + 0.75 * hash(b.seed, 5.5));
        b.storeys = Math.max(1, Math.round(storeys));     // kept: a pitched roof comes on top of them
        b.h = 0.9 + 3.2 * b.storeys;
    }
}

/** Street lamps every 34 m along built-up streets, on alternate sides, off the walls: [e, n, z, turn]… (decoration). */
function streetLamps(map, plan, st, elev, z0, radius) {
    const cell = 60, near = new Set();
    for (const b of map.buildings) near.add(`${Math.round(b.cx / cell)},${Math.round(b.cy / cell)}`);
    const builtUp = (x, y) => {
        const i = Math.round(x / cell), j = Math.round(y / cell);
        for (let a = -1; a <= 1; a++) for (let b = -1; b <= 1; b++) if (near.has(`${i + a},${j + b}`)) return true;
        return false;
    };
    // In a tight lane the post stands on its very edge; none stands in the viewer's face.
    const free = (x, y) => !plan.height(x, y) && Math.hypot(x, y) > 8;
    const out = [], taken = new Set();
    map.lampOf = [];
    for (const q of map.roads) {
        if (!q.line || !LAMP_ROADS.has(q.cls)) continue;
        const [ax, ay, bx, by, l] = q.line;
        // Counted along the whole street, so the short segments of a curve keep the spacing.
        // Where wires run overhead the lamps hang on their poles, all down one side.
        const wired = isWired(st, q), arm = armOf(st);
        for (let s = (((hash(q.way.pts[0], q.way.pts[1]) * 34 - q.from) % 34) + 34) % 34; s < l; s += 34) {
            const s1 = wired ? sideOf(q.way) : hash(Math.round((q.from + s) / 34), ax) < 0.5 ? 1 : -1, t = s / l;
            let x = 0, y = 0, ok = false, side = s1;
            // (Not on its own side: a wide street of several lanes has room only along its outer edges.)
            for (side of wired ? [s1] : [s1, -s1]) {
                for (const off of [q.half + 0.4, q.half + 0.1, q.half - 0.25, q.half * 0.8]) {
                    const at = (o) => { const w = o * side / l; return [ax + (bx - ax) * t - (by - ay) * w, ay + (by - ay) * t + (bx - ax) * w]; };
                    [x, y] = at(off - arm);
                    if ((ok = free(x, y) && free(...at(off)) && plan.way(...at(off + 1.4)) < 2)) break;   // (behind it no other street)
                }
                if (ok) break;
            }
            if (!ok) continue;
            const key = `${Math.round(x / 18)},${Math.round(y / 18)}`;
            if (Math.hypot(x, y) > radius || taken.has(key) || !builtUp(x, y)) continue;
            taken.add(key);
            map.lampOf.push(wired ? q.way : null);
            // The fourth number: which way the street lies (turns), for the arm; also when the lamp comes on.
            const turn = Math.atan2(-(bx - ax) * side, (by - ay) * side) / TAU;
            const high = st.lamp === 'lantern' ? 4.2 : q.half > 5 ? (st.lamp === 'cobra' ? 8.6 : 7.2) : 5.3;
            out.push(x, y, elev(x, y) - z0 + high, turn - Math.floor(turn));
        }
    }
    // Nobody stands in the dark: in a town one lamp always lights the viewer's own surroundings.
    const reach = armOf(st), lit = out.some((v, i) => i % 4 === 0 && Math.hypot(v, out[i + 1]) < 21);
    for (let k = 0; k < 90 && !lit && map.buildings.some((b) => b.near < 260); k++) {
        const a = k * 2.39996, d = 9.5 + k * 0.1, x = Math.cos(a) * d, y = Math.sin(a) * d, u = -Math.cos(a), v = -Math.sin(a), X = x - u * reach, Y = y - v * reach;
        if (!free(x, y) || plan.height(X, Y) || plan.way(X, Y) > 1 || plan.wet(X, Y)) continue;
        map.lampOf.push(null);
        out.push(x, y, elev(x, y) - z0 + (st.lamp === 'lantern' ? 4.2 : 5.3), ((a / TAU + 0.5) % 1 + 1) % 1);
        break;
    }
    return out;
}

/**
 * Builds a site. Tiles come from tilePlan with their contents: vec `layers` (mvt.js decodeTile),
 * dem `data` (decodeTerrarium) and sat `data` (RGBA) with `size`; a tile without contents counts as
 * missing. Returns null when neither elevation nor map data arrived.
 * @param {{lat:number, lon:number, tier:keyof typeof DETAIL, vec:object[], dem:object[], sat:object[], first?:boolean,
 *   stand?:[number, number]}} input `first`: only the neighbourhood (FIRST), in a fraction of the time; `stand`: the
 *   viewer's spot it chose, for the whole site after it
 */
export function buildSite({ lat, lon, tier, vec, dem, sat, first = false, stand = null }) {
    if (!vec.some((t) => t.layers) && !dem.some((t) => t.data)) return null;
    const full = DETAIL[tier] ?? DETAIL.medium, detail = first ? { ...full, ...FIRST } : full;
    const frame = createFrame(lat, lon);
    // Stand in the open: find the spot in a first pass, then read everything again around it.
    const limit = first ? detail.radius + 160 : Infinity, [se, sn] = stand ?? openSpot(readMap(frame, vec, 330));
    frame.cx += se / frame.mpp;
    frame.cy -= sn / frame.mpp;
    const map = readMap(frame, vec, limit), st = regionOf(lat, lon), reach = REACH[tier] ?? REACH.medium;
    const elev = elevationOf(frame, dem), z0 = elev(0, 0);

    guessHeights(map.buildings);
    let tallest = 0;
    map.buildings = map.buildings.filter((b) => {
        const r = b.rings[0], m = r.length / 2;
        let near = Infinity, x = 0, y = 0, low = Infinity;
        for (let i = 0; i < r.length; i += 2) {
            x += r[i] / m; y += r[i + 1] / m;
            near = Math.min(near, Math.hypot(r[i], r[i + 1]));
            low = Math.min(low, elev(r[i], r[i + 1]) - z0);
        }
        b.cx = x; b.cy = y; b.near = near; b.dist = near; b.low = low;
        b.top = elev(b.ax, b.ay) - z0 + b.h;
        if (near < 500) tallest = Math.max(tallest, b.top);
        return near < detail.radius;
    });
    const plan = groundPlan(map, fillRings);
    fitStreets(map, plan, st);
    plan.lay();
    for (const b of map.buildings) dress(b, st, reach);
    map.lamps = new Float32Array(streetLamps(map, plan, st, elev, z0, detail.radius));

    const n = detail.raster, colour = colourOf(frame, sat), rect = mapRect(frame, vec), soil = soilOf(map, colour), terrain = terrainMesh(elev, colour, z0, detail, soil);
    const buildings = map.buildings.length ? buildingMesh(map.buildings, plan, st, reach) : null;
    const town = buildTown({ map, plan, st, reach, terrain, fill: fillRings, tri: triangulate, soil });
    const site = {
        lat, lon, tier, groundM: z0, stand: [se, sn], tallest,
        maxEyeM: Math.round(clamp(tallest * 1.15 + 30, 90, 320)),
        terrain, buildings,
        town,
        lamps: map.lamps,
        near: groundMap(map, elev, z0, n, 512 / n, soil),
        far: groundMap(map, elev, z0, first ? 256 : n, 4800 / (first ? 256 : n), soil),
        rect, pave: st.pave,
        flora: buildFlora({ map, elev, z0, lat, lon, tier, frame, colour, fill: fillRings, rect, within: first ? detail.radius : Infinity, soil, town }),
        counts: { buildings: map.buildings.length, lamps: map.lamps.length / 4 },
    };
    site.waterM = nearestWater(site.near);
    // (What the sound of the place goes by, too: app/sound.js.)
    Object.assign(site.counts, { trees: site.flora?.counts.trees ?? 0, waterM: Number.isFinite(site.waterM) ? Math.round(site.waterM) : null });
    site.walls = tier === 'low' ? null : wallMap(map.buildings);
    return site;
}

/** How far the nearest open water is (m), Infinity past the near map: whether ripples are worth a frame. */
function nearestWater({ cover, n, cell }) {
    let best = Infinity;
    for (let y = 0; y < n; y += 6) for (let x = 0; x < n; x += 6) if (cover[4 * (y * n + x) + 2] > 200) best = Math.min(best, Math.hypot(x - n / 2, y - n / 2) * cell);
    return best;
}

/**
 * The skyline seen from `eyeM` above the ground: the highest terrain or roof per azimuth, degrees,
 * never under the flat horizon (0). Sample i lies at azimuth i·360°/n, as in geo/horizon.js.
 * @param {{terrain:{pos:Float32Array, A:number, K:number}, edges:Float32Array|null}} site
 * @param {number} eyeM
 * @param {Float32Array} out n samples
 * @returns {Float32Array} out
 */
export function skyline(site, eyeM, out) {
    const n = out.length, { pos, A, K } = site.terrain;
    const col = new Float32Array(A);                         // tangent of the highest terrain
    for (let k = 2; k < K; k++) {
        const r = Math.hypot(pos[3 * k * A], pos[3 * k * A + 1]);
        for (let a = 0; a < A; a++) { const s = (pos[3 * (k * A + a) + 2] - eyeM) / r; if (s > col[a]) col[a] = s; }
    }
    for (let i = 0; i < n; i++) {
        const x = (i * A) / n, a = Math.floor(x), f = x - a;
        out[i] = col[a] * (1 - f) + col[(a + 1) % A] * f;
    }
    const E = site.edges;
    for (let q = 0; E && q < E.length; q += 5) {
        const top = E[q + 4] - eyeM;
        if (top <= 0) continue;
        const ax = E[q], ay = E[q + 1], bx = E[q + 2], by = E[q + 3];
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
