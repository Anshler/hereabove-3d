/**
 * The shore of a sea or a great lake, for the waves that break on it (geo/waves.js, render/sea.js): which water belongs to it, how far
 * from the shore every spot is and which way that lies, where the shore is sand, and from how far off each wind comes to it over water.
 *
 * Data: shorelines, beaches, rocks, quays and piers (OpenStreetMap), the land beyond the map (elevation, satellite colour). The shape of a beach
 * and of the ground under water near it is made up: maps do not have it, and elevation data ends in noise there.
 * Where no waves worth the name come nothing of this is left, neither in the ground nor on the water: harbours, canals, small lakes, and the quiet
 * basin beside an open beach as well.
 *
 * Pure; built in the scenery worker (geo/scenery.js buildSite).
 * @module geo/surf
 */
import { ringArea2 } from './mvt.js';
import { value, cells } from './detail.js';
import { NOWHERE, gridOf } from './anchor.js';
import { FETCH_N, WINDS, fetchByte, fetchM, windSea, swellAt, depthAt } from './waves.js';

const DEG = Math.PI / 180;
const clamp = (x, a, b) => Math.min(b, Math.max(a, x));
const smooth = (a, b, x) => { const t = clamp((x - a) / (b - a), 0, 1); return t * t * (3 - 2 * t); };
const mix = (a, b, t) => a + (b - a) * t;

/** The shore map: texels across, how far it reaches (m) and how it is stretched: finer than a metre underfoot. */
export const SHORE_N = 384, SHORE_M = 2400, SHORE_WARP = 40;
const STRETCH = Math.log2(1 + SHORE_M / SHORE_WARP);
const warp = (m) => Math.sign(m) * Math.log2(1 + Math.abs(m) / SHORE_WARP) / STRETCH, metres = (u) => Math.sign(u) * SHORE_WARP * (2 ** (Math.abs(u) * STRETCH) - 1);
/** The coarse plan: what lies where. */
const N = 800, WATER = 1, SEA = 2, BUILT = 3;
/** How high (m) the usual waves about the viewer, the swell and what a wind of 7 m/s raises, all its ways taken together, must be for a sea. (Venice, Bergen, Zurich, Hong Kong 0.04 to 0.20; Chicago 0.5, Bondi 1.3.) */
export const WORTH = 0.35;
/** The usual swell's way (toward, as the wind: where it comes from, degrees): with the westerlies, with the trades. */
const usualFrom = (lat) => (Math.abs(lat) > 28 ? (lat > 0 ? 280 : 215) : lat > 0 ? 60 : 135);

/**
 * @param {{map:object, elev:(e:number, n:number) => number, colour:(e:number, n:number, out:number[]) => void, rect:number[], fill:Function,
 *   blur:(a:Float32Array, n:number, r:number) => void, lat:number, lon:number, first?:boolean, was?:boolean}} o `map`: geo/scenery.js readMap, with `water` areas by class (`cls`),
 *   `shore` lines and `sand` areas; `w`: the frame's anchor; `first`: only what shapes the ground is needed; `was`: what the first glimpse of the place found, which knew
 *   less of the land around, or the site one steps from (a shore that is neither one nor the other stays what it was); `sure`: nobody asks how high the waves are
 * @returns {object|null} null where there is no such water, or no waves worth the name come to it
 */
export function coastOf({ map, elev, colour, rect, fill: fillAt, blur, lat, lon, first = false, was, sure = false, w: anchor = NOWHERE }) {
    const area = (w) => Math.abs(w.reduce((s, r) => s + ringArea2(r), 0)) / 2, waters = map.water.filter((w) => w.cls && !/pool|pond/.test(w.cls)), big = waters.filter((w) => w.cls === 'ocean' || (w.cls === 'lake' && area(w) > 2e5));
    if (!big.length) return null;
    // (The plan's cells lie on the map: a step aside changes nothing of the shore.)
    const { cell: CELL, u: U, v: V, I, J } = gridOf(anchor, N, 6), fill = (r, n, cell, visit) => (n === N ? fillAt(r, n, cell, visit, U, V) : fillAt(r, n, cell, visit)), midX = (i) => (i + 0.5 - U) * CELL, midY = (j) => (j + 0.5 - V) * CELL;
    const plan = new Uint8Array(N * N), at = (x, y) => { const i = Math.floor(x / CELL + U), j = Math.floor(y / CELL + V); return i < 0 || j < 0 || i >= N || j >= N ? 0 : plan[j * N + i]; };
    /** The sea's cells, one in k of them. */
    const some = (k, visit) => { for (let j = 0; j < N; j++) for (let i = ((-I - 37 * (J + j)) % k + k) % k; i < N; i += k) if (plan[j * N + i] === SEA) visit(midX(i), midY(j)); };
    // One water: everything the open part runs into, but for what is paved in it: piers, and quays and squares built out over it.
    const paved = map.roads.filter((q) => !q.line && q.cls !== 'bridge' && !q.bridge);
    for (const w of waters) fill(w, N, CELL, (i) => { plan[i] = WATER; });
    for (const q of paved) fill(q.rings, N, CELL, (i) => { if (plan[i] === WATER) plan[i] = BUILT; });
    const todo = [];
    for (const w of big) fill(w, N, CELL, (i) => { if (plan[i] === WATER) { plan[i] = SEA; todo.push(i); } });
    while (todo.length) {
        const i = todo.pop();
        for (const j of [i - 1, i + 1, i - N, i + N]) if (plan[j] === WATER) { plan[j] = SEA; todo.push(j); }
    }
    let level = 0;
    if (!big.some((w) => w.cls === 'ocean')) {
        const h = [];
        some(101, (x, y) => h.push(elev(x, y)));
        level = h.sort((a, b) => a - b)[h.length >> 1] ?? 0;
    }

    // ---- the shoreline, piece by piece: sand, or rock and wall ---
    const land = new Uint8Array(N * N), c = [0, 0, 0], ground = (x, y) => { const i = Math.floor(x / CELL + U), j = Math.floor(y / CELL + V); return i < 0 || j < 0 || i >= N || j >= N ? 0 : land[j * N + i]; };
    for (const b of map.buildings) fill(b.rings, N, CELL, (i) => { land[i] = 2; });
    for (const q of map.roads) if (q.half > 2) fill(q.rings, N, CELL, (i) => { land[i] = 2; });
    for (const s of map.rock) fill(s, N, CELL, (i) => { land[i] = 2; });
    for (const s of map.sand) fill(s, N, CELL, (i) => { land[i] = 1; });
    const line = [];                                     // ax, ay, bx, by, toward the water (xy), sand
    // (A quay's outer edge is the shore; a pier only stands in the water.)
    for (const r of [...map.shore, ...paved.flatMap((q) => (q.cls === 'pier' ? [] : q.rings.map((r) => [...r, r[0], r[1]])))]) for (let i = 0; i + 3 < r.length; i += 2) {
        const l = Math.hypot(r[i + 2] - r[i], r[i + 3] - r[i + 1]), n = Math.ceil(l / 12), dx = (r[i + 2] - r[i]) / n, dy = (r[i + 3] - r[i + 1]) / n;
        for (let k = 0; k < n; k++) {
            const x = r[i] + dx * k, y = r[i + 1] + dy * k, mx = x + dx / 2, my = y + dy / 2;
            if (Math.max(Math.abs(mx), Math.abs(my)) > SHORE_M) continue;
            let u = -dy * n / l, v = dx * n / l, one = false;
            // (Where tiles cut the sea in two there is water on both sides.)
            for (const t of [8, 14]) { const a = at(mx + u * t, my + v * t) === SEA, b = at(mx - u * t, my - v * t) === SEA; if (a !== b) { one = true; if (b) { u = -u; v = -v; } break; } }
            if (!one) continue;
            let sand = -1;
            for (const t of [4, 9, 15]) { const g = ground(mx - u * t, my - v * t); if (g) { sand = g === 1 ? 1 : 0; break; } }
            if (sand < 0) { colour(mx - u * 13, my - v * 13, c); sand = c[0] > 125 && c[0] >= c[1] && c[1] > c[2] * 1.08 && elev(mx - u * 13, my - v * 13) < level + 3 ? 1 : 0; }
            line.push(x, y, x + dx, y + dy, u, v, sand);
        }
    }
    if (!line.length && at(0, 0) !== SEA) return null;   // (out at sea there are waves too, but no shore)
    const S = Float64Array.from(line);

    // ---- how far the wind comes over water ---
    // (On cells that lie on the map, or a mole would be in one's way here and between two a step farther on. What goes out is about the viewer again: `moved`.)
    const F = FETCH_N, F2 = F * F, { cell, u: FU, v: FV } = gridOf(anchor, F, 2 * SHORE_M / F), midE = (i) => (i + 0.5 - FU) * cell, midN = (j) => (j + 0.5 - FV) * cell, sea = new Uint8Array(F2), near = [];
    const open = (x, y) => {
        if (Math.max(Math.abs(x), Math.abs(y)) < SHORE_M - 1 && x > rect[0] && y > rect[1] && x < rect[2] && y < rect[3]) return at(x, y) === SEA;
        const h = elev(x, y) - level;
        if (h > 5) return false;
        colour(x, y, c);
        // (Land below the sea is not blue; off many a coast the data has the water some metres up.)
        return h > 1.5 ? c[2] > 1.15 * c[0] && c[0] + c[1] + c[2] < 230 : c[2] >= 0.9 * c[0] || c[0] + c[1] + c[2] < 150;
    };
    for (let j = 0; j < F; j++) for (let i = 0; i < F; i++) sea[j * F + i] = open(midE(i), midN(j)) ? 1 : 0;
    const walled = (x, y, dx, dy) => { for (let t = 0.1; t < 1; t += 0.1) { const e = x + dx * t, n = y + dy * t; if (Math.max(Math.abs(e), Math.abs(n)) < SHORE_M - 1 && e > rect[0] && n > rect[1] && e < rect[2] && n < rect[3] && at(e, n) !== SEA) return true; } return false; };
    const far = Array.from({ length: WINDS }, (_, k) => {
        const u = Math.sin(k / WINDS * 2 * Math.PI), v = Math.cos(k / WINDS * 2 * Math.PI), m = Math.max(Math.abs(u), Math.abs(v)), sx = u / m, sy = v / m, l = cell * Math.hypot(sx, sy), f = new Float32Array(F2);
        const beyond = (x, y) => { let s = 0; for (let t = cell; t < 130000; t *= 1.2) { if (!open(x + u * t, y + v * t)) return s; s = t; } return 150000; };
        // Row after row from the side it comes from, each cell from what the wind reached before it.
        for (let q = 0; q < F2; q++) {
            const p = Math.floor(q / F), r = q % F, [i, j] = Math.abs(u) > Math.abs(v) ? [u > 0 ? F - 1 - p : p, r] : [r, v > 0 ? F - 1 - p : p], o = j * F + i;
            if (!sea[o]) continue;
            // (A mole is thinner than a cell, and behind it the wind begins anew.)
            if (walled(midE(i), midN(j), sx * cell, sy * cell)) continue;
            const x = i + sx, y = j + sy, a = clamp(Math.floor(x + 1e-6), 0, F - 1), b = clamp(Math.floor(y + 1e-6), 0, F - 1), s = Math.max(x - a, 0), t = Math.max(y - b, 0), a1 = Math.min(a + 1, F - 1), b1 = Math.min(b + 1, F - 1);
            f[o] = x < 0 || y < 0 || x > F - 1 || y > F - 1 ? beyond(midE(i), midN(j)) : Math.min(150000, l + (f[b * F + a] * (1 - s) + f[b * F + a1] * s) * (1 - t) + (f[b1 * F + a] * (1 - s) + f[b1 * F + a1] * s) * t);
        }
        return f;
    });
    // The swell comes from the open side, most from where it usually does, and round every corner, weaker.
    const lake = !big.some((w) => w.cls === 'ocean'), way = (k) => k / WINDS * 360, wide1 = (k, o) => (lake ? 0 : smooth(25000, 90000, far[(k + WINDS) % WINDS][o])), wide = (k, o) => wide1(k, o) * Math.max(wide1(k - 1, o), wide1(k + 1, o));      // (through one narrow gap, up a river's mouth, hardly any comes)
    let ex = 0, ey = 0;
    for (let o = 0; o < F2; o++) if (sea[o] && Math.hypot(midE(o % F), midN(Math.floor(o / F))) < 1600) for (let k = 0; k < WINDS; k++) { const w = wide(k, o) * (1 + 0.6 * Math.cos((way(k) - usualFrom(lat)) * DEG)); ex += w * Math.sin(way(k) * DEG); ey += w * Math.cos(way(k) * DEG); }
    const from = (Math.atan2(ex, ey) / DEG + 360) % 360, fetch = new Uint8Array(WINDS * F2), swell = new Uint8Array(F2), a = new Float32Array(F2), share = Float32Array.from(sea), usual = new Float32Array(F2), H = swellAt(lat, lon, 0)[0];
    for (let k = 0; k < 2; k++) blur(share, F, 1);
    const keep = (put) => {                              // (the shore's own cells: as the water beside them)
        for (let k = 0; k < 2; k++) blur(a, F, 1);
        for (let o = 0; o < F2; o++) put(o, share[o] > 0.02 ? a[o] / share[o] : 0);
    };
    for (let k = 0; k < WINDS; k++) {                    // (waves run up to 45 degrees off the wind: the fetch that counts is a mean)
        for (let o = 0; o < F2; o++) { a[o] = 0; for (let q = -2; q <= 2; q++) a[o] += far[(k + q + WINDS) % WINDS][o] * [1, 0.854, 0.5][Math.abs(q)] / 3.708; }
        for (let o = 0; o < F2; o++) if (sea[o]) usual[o] += windSea(7, a[o])[0] / WINDS;
        keep((o, v) => { fetch[k * F2 + o] = fetchByte(v); });
    }
    for (let o = 0; o < F2; o++) { let s = 0, t = 0; for (let k = 0; k < WINDS; k++) { const w = Math.max(Math.cos((way(k) - from) * DEG), 0) ** 2; s += w * wide(k, o); t += w; } a[o] = Math.sqrt(s / t); if (sea[o]) usual[o] = Math.hypot(usual[o], H * a[o]); }
    keep((o, v) => { swell[o] = 255 * v; });
    a.set(usual);
    keep((o, v) => { if (!sea[o]) usual[o] = v; });      // (but a basin keeps its own calm, however near the open sea)
    // The cells off the nearest shores: they say how high the sea is, and its period. (A sea that is there does not go before one is well away from it.)
    const M1 = 2 * SHORE_M / F;
    let reach = Infinity, own = 0;
    for (let s = 0; s < S.length; s += 7) reach = Math.min(reach, Math.hypot(S[s], S[s + 1]));
    for (let s = 0; s < S.length; s += 7) {
        const x = S[s] + 60 * S[s + 4], y = S[s + 1] + 60 * S[s + 5], o = Math.floor(y / cell + FV) * F + Math.floor(x / cell + FU), r = Math.hypot(S[s], S[s + 1]);
        if (!sea[o] || r > Math.max(1100, reach + 400)) continue;
        const i = Math.floor(x / M1 + F / 2), j = Math.floor(y / M1 + F / 2), q = j * F + i;
        if (i >= 0 && j >= 0 && i < F && j < F && !near.includes(q)) near.push(q);
        if (r < (was ? Math.max(900, reach + 500) : Math.max(400, reach + 200))) own = Math.max(own, usual[o]);
    }
    if (!S.length) { near.push(F * F / 2 + F / 2); own = usual[Math.floor(FV) * F + Math.floor(FU)]; }
    // Is it a sea to whoever stands here? The first glimpse and the whole place must say the same, and so must a step.
    if (!sure && own < WORTH * (was === undefined ? 1 : was ? 0.8 : 1.25)) return null;
    /** 1 well inside the shore map … 0 where it ends, or the map does. */
    const inside = (e, n) => smooth(2350, 1900, Math.max(Math.abs(e), Math.abs(n))) * smooth(20, 260, Math.min(e - rect[0], n - rect[1], rect[2] - e, rect[3] - n));
    const mid = (i) => (i + 0.5 - F / 2) * M1, moved = (a) => {
        const out = new Uint8Array(F2), at = (i, k) => clamp(mid(i) / cell + k - 0.5, 0, F - 1.001);
        for (let j = 0, o = 0; j < F; j++) { const v = at(j, FV), q = v | 0, t = v - q; for (let i = 0; i < F; i++, o++) { const u = at(i, FU), p = u | 0, s = u - p, k = q * F + p; out[o] = Math.round((a[k] * (1 - s) + a[k + 1] * s) * (1 - t) + (a[k + F] * (1 - s) + a[k + F + 1] * s) * t); } }
        return out;
    };
    const waves = moved(usual.map((h) => 255 * smooth(0.15, 0.27, h))).map((v, o) => v * inside(mid(o % F), mid(Math.floor(o / F))));
    /** How much of the water there is this sea, 0 (a quiet basin, which the ground draws as ever) … 0.3 (the ground is down where the sea wants it: from here on its own water shows) … 1. */
    const open1 = (e, n) => {
        const u = clamp(e / M1 + F / 2 - 0.5, 0, F - 1.001), v = clamp(n / M1 + F / 2 - 0.5, 0, F - 1.001), i = u | 0, j = v | 0, s = u - i, t = v - j, o = j * F + i;
        return ((waves[o] * (1 - s) + waves[o + 1] * s) * (1 - t) + (waves[o + F] * (1 - s) + waves[o + F + 1] * s) * t) / 255;
    };

    // ---- how far it is, and which way ---
    const M = SHORE_N, M2 = M * M, X = Float32Array.from({ length: M }, (_, i) => metres((i + 0.5) / M * 2 - 1)), whose = new Int32Array(M2).fill(-1), D = new Float32Array(M2).fill(1e9);
    const REACH2 = 600 * 600, beside = [-1, -M, -M - 1, 1 - M], try1 = (o, x, y, s) => {       // (farther out nobody asks)
        const ax = S[s], ay = S[s + 1], ux = S[s + 2] - ax, uy = S[s + 3] - ay, t = clamp(((x - ax) * ux + (y - ay) * uy) / (ux * ux + uy * uy + 1e-9), 0, 1), ex = ax + ux * t - x, ey = ay + uy * t - y, d = ex * ex + ey * ey;
        if (d < D[o]) { D[o] = d; whose[o] = s; }
    };
    for (let s = 0; s < S.length; s += 7) {
        const i = clamp(Math.floor((warp((S[s] + S[s + 2]) / 2) + 1) * M / 2), 1, M - 2), j = clamp(Math.floor((warp((S[s + 1] + S[s + 3]) / 2) + 1) * M / 2), 1, M - 2);
        for (let b = j - 1; b <= j + 1; b++) for (let a = i - 1; a <= i + 1; a++) try1(b * M + a, X[a], X[b], s);
    }
    // (Each asks the four beside it that have been asked already: forth, back, and once more.)
    for (let k = 0; k < 4; k++) for (let y = 1; y < M - 1; y++) for (let x = 1; x < M - 1; x++) {
        const back = k & 1, i = back ? M - 1 - x : x, j = back ? M - 1 - y : y, o = j * M + i;
        for (let b = 0; b < 4; b++) { const q = back ? o - beside[b] : o + beside[b]; if (whose[q] !== whose[o] && D[q] < REACH2) try1(o, X[i], X[j], whose[q]); }
    }
    const wet = new Uint8Array(M2), bend = (r) => {      // (onto the stretched map, where a straight line is none: in short steps)
        const out = [];
        for (let i = 0, n = r.length; i < n; i += 2) {
            const j = (i + 2) % n, k = Math.min(400, Math.ceil(Math.hypot(r[j] - r[i], r[j + 1] - r[i + 1]) / 10));
            for (let t = 0; t < k; t++) out.push(warp(r[i] + (r[j] - r[i]) * t / k), warp(r[i + 1] + (r[j + 1] - r[i + 1]) * t / k));
        }
        return out;
    };
    for (const w of waters) { let mine = false; fill(w, N, CELL, (i) => { mine ||= plan[i] === SEA; }); if (mine) fill(w.map(bend), M, 2 / M, (i) => { wet[i] = 1; }); }
    for (const q of paved) fill(q.rings.map(bend), M, 2 / M, (i) => { wet[i] = 0; });
    const d = new Float32Array(M2), gx = new Float32Array(M2), gy = new Float32Array(M2), sand = new Float32Array(M2);
    for (let y = 0, o = 0; y < M; y++) for (let x = 0; x < M; x++, o++) {
        const s = whose[o], w = wet[o] ? 1 : -1;
        if (s < 0) { d[o] = w * 999; continue; }
        const ax = S[s], ay = S[s + 1], ux = S[s + 2] - ax, uy = S[s + 3] - ay, px = X[x], py = X[y], t = clamp(((px - ax) * ux + (py - ay) * uy) / (ux * ux + uy * uy + 1e-9), 0, 1), l = Math.sqrt(D[o]);
        d[o] = w * l;
        gx[o] = l > 0.4 ? w * (px - ax - ux * t) / l : S[s + 4];
        gy[o] = l > 0.4 ? w * (py - ay - uy * t) / l : S[s + 5];
        sand[o] = S[s + 6];
    }
    // Farther out the waves no longer feel every corner of it.
    const calm = d.slice();
    for (let k = 0; k < 3; k++) blur(calm, M, 3);
    for (let o = 0; o < M2; o++) d[o] = mix(d[o], calm[o], smooth(12, 80, Math.abs(d[o])));
    // (Nor where on it a wall begins.)
    const soft = sand.slice();
    for (let k = 0; k < 3; k++) blur(soft, M, 9);
    for (let o = 0; o < M2; o++) sand[o] = mix(sand[o], soft[o], smooth(6, 40, Math.abs(d[o])));
    for (const a of [gx, gy, sand]) for (let k = 0; k < 2; k++) blur(a, M, 3);
    const read = (a, e, n) => {
        const u = clamp((warp(e) + 1) * M / 2 - 0.5, 0, M - 1.001), v = clamp((warp(n) + 1) * M / 2 - 0.5, 0, M - 1.001), i = u | 0, j = v | 0, s = u - i, t = v - j, o = j * M + i;
        return (a[o] * (1 - s) + a[o + 1] * s) * (1 - t) + (a[o + M] * (1 - s) + a[o + M + 1] * s) * t;
    };
    // Where the shore is near at all: most of a town never asks for it.
    const by = new Uint8Array(64 * 64);
    for (let o = 0; o < M2; o++) if (d[o] > -90) by[(((X[Math.floor(o / M)] + SHORE_M) / 75.01) | 0) * 64 + ((X[o % M] + SHORE_M) / 75.01 | 0)] = 1;
    const there = (e, n) => Math.max(Math.abs(e), Math.abs(n)) < 2350 && by[((n + SHORE_M) / 75.01 | 0) * 64 + ((e + SHORE_M) / 75.01 | 0)];
    const coast = {
        level, d, sand, at: (e, n) => read(d, e, n), sandAt: (e, n) => read(sand, e, n), open: open1,
        /** How near the spray of a beach is, 0 … 1: nothing green grows there but what the map says. (Behind a wall the lawn goes on.) */
        spray: (e, n) => (there(e, n) ? smooth(-22, -10, read(d, e, n)) * smooth(0.2, 0.6, read(sand, e, n)) * smooth(0, 0.3, open1(e, n)) : 0),
        /** The ground, down a beach or a bank and on under water: what the elevation data says of it only a little way inland. */
        shape(e, n) {
            const h = elev(e, n);
            if (!there(e, n)) return h;
            const x = read(d, e, n);
            if (x < -70) return h;
            const k = smooth(0, 0.3, open1(e, n)), s = read(sand, e, n);
            if (k <= 0) return h;
            // A wall or a bank: evenly down to the water and into it over a few metres, more of them where the mesh is coarser, or its cells would show as
            // steps along the shore. A cliff stands to the line, and needs some room to come down in, or the mesh would hang in folds.
            const r = Math.hypot(e, n), wide = clamp(0.12 * r, 1.4, 1.5 + 0.08 * r), up = Math.max(h - level, 1.1 * smooth(60, 20, -x)), cliff = smooth(3, 7, h - level), low = Math.min(2, mix(0.8 + 0.1 * Math.max(x, 0), depthAt(Math.max(x, 0)), s));
            if (x >= 0) return mix(h, level - mix(Math.min(low, 1.18 * up * x / wide), low, s) + (1 - smooth(0.2, 0.6, s)) * cliff * up * smooth(4 + 0.05 * r, 0, x), k);
            const lo = level - 0.045 * x, hi = level - 0.085 * x + 0.02 * x * x * smooth(18, 60, -x), beach = Math.min(Math.max(h, mix(lo, h, smooth(20, 60, -x))), hi), bank = level + up * mix(1 - (1 - Math.min(-x / (1.7 * wide), 1)) ** 2, 1, cliff);
            return mix(h, mix(bank, beach, s), k);
        },
    };
    if (first) return coast;

    const blown = new Uint8Array(WINDS * F2);
    for (let k = 0; k < WINDS; k++) blown.set(moved(fetch.subarray(k * F2, (k + 1) * F2)), k * F2);

    // ---- what colour the water has out there ---
    const seen = [[], [], []];
    some(53, (x, y) => { const q = read(d, x, y); if (q > 90 && q < 700) { colour(x, y, c); c.forEach((v, k) => seen[k].push(v)); } });
    // (Where no house stands out in the water, what is far enough from the shore lies in nobody's shadow: shaders/sea.glsl.js.)
    const free = !map.buildings.some((b) => at(b.rings[0][0], b.rings[0][1]) >= SEA);
    return Object.assign(coast, { fetch: blown, swell: moved(swell), waves, free, from, near, gx, gy, water: seen.map((l) => l.sort((p, q) => p - q)[l.length >> 1] ?? 40) });
}

/** The shore map's texels as half floats: metres from the shore (out to sea above 0), the way out (xy), how sandy the shore there is. */
export function shoreTexels({ d, gx, gy, sand }, toHalf) {
    const out = new Uint16Array(4 * d.length);
    for (let i = 0; i < d.length; i++) { out[4 * i] = toHalf(d[i]); out[4 * i + 1] = toHalf(gx[i]); out[4 * i + 2] = toHalf(gy[i]); out[4 * i + 3] = toHalf(sand[i]); }
    return out;
}

/** The net foam thins to, one tile of LACE_N² texels to repeat: how far from its threads, in wide meshes (first byte) and in fine ones (second). */
const LACE_N = 256;
let lace = null;
export function laceTile() {
    if (lace) return lace.slice();
    const n = LACE_N, w1 = value(n, 8, 31), w2 = value(n, 8, 32), w3 = value(n, 24, 33), a = cells(n, 13, 34, w1, w2, 1.6), b = cells(n, 31, 35, w3, w1, 1.1);
    lace = new Uint8Array(2 * n * n);
    for (let i = 0; i < n * n; i++) { lace[2 * i] = 255 * Math.min(1, a.edge[i] * 1.5 + 0.12 * w3[i]); lace[2 * i + 1] = 255 * Math.min(1, b.edge[i] * 1.5); }
    return lace.slice();
}

/** Rays and rings of the water's mesh per tier: azimuths, growth from ring to ring in the surf. */
const MESH = { medium: [480, 0.019], high: [720, 0.0125], max: [960, 0.0095] };
/**
 * The water as a polar mesh about the viewer, in the middle of his site: fine enough close by for a crest to stand up. `pos`: east, north and the height of the
 * ground there (m), as the terrain's own mesh has it; `groups`: the water by azimuth sector, near to far; then, laid over
 * the ground and so far to near, the sand the waves run up, and the rest of the shoreline.
 */
export function waterMesh(coast, terrain, z0, tier, sectors, surfaceOf) {
    const [A, grow] = MESH[tier] ?? MESH.medium, radii = [], ground = surfaceOf(terrain), sin = Float64Array.from({ length: A + 1 }, (_, a) => Math.sin(a % A / A * 2 * Math.PI)), cos = Float64Array.from({ length: A + 1 }, (_, a) => Math.cos(a % A / A * 2 * Math.PI));
    for (let r = 0.01; r < 2340; r += Math.max(0.32, r * grow * (r < 200 ? 1 : r < 700 ? 1.8 : 4))) radii.push(r);
    const R = radii.length, on = new Int32Array(R * A).fill(-1), dist = new Float32Array(R * A), pos = new Float32Array(3 * R * A), index = new Uint32Array(6 * R * A), groups = [];
    let n = 0, o = 0;
    for (let k = 0; k < R; k++) for (let a = 0; a < A; a++) dist[k * A + a] = coast.at(sin[a] * radii[k], cos[a] * radii[k]);
    const vertex = (k, a) => {
        const i = k * A + a % A;
        if (on[i] < 0) { const x = sin[a] * radii[k], y = cos[a] * radii[k]; on[i] = n; pos[3 * n] = x; pos[3 * n + 1] = y; pos[3 * n + 2] = ground(x, y); n++; }
        return on[i];
    };
    const sand = [], edge = [], wash = new Uint8Array(R * A), lay = (v) => { index[o] = index[o + 3] = v[0]; index[o + 1] = v[1]; index[o + 2] = index[o + 4] = v[2]; index[o + 5] = v[3]; o += 6; };
    for (let g = 0; g < sectors; g++) {
        const from = o;
        for (let k = 0; k < R - 1; k++) for (let a = g * A / sectors; a < (g + 1) * A / sectors; a++) {
            const p = k * A + a, q = k * A + (a + 1) % A, most = Math.max(dist[p], dist[q], dist[p + A], dist[q + A]);
            if (most < -32) continue;
            const x = sin[a] * radii[k], y = cos[a] * radii[k];
            const open = coast.open(x, y), beach1 = coast.sandAt(x, y);
            if ((most < -1 && beach1 < 0.3) || open < 0.3) continue;
            if (most < -1.7) { wash[p] = 1; continue; }
            const v = [vertex(k, a), vertex(k, a + 1), vertex(k + 1, a + 1), vertex(k + 1, a)], least = Math.min(dist[p], dist[q], dist[p + A], dist[q + A]), low = coast.level - z0 - (x * x + y * y) * 6.7e-8;
            // (A beach's very brink is always under some water, and hides the ground as well.)
            const beach = beach1 > 0.97;
            if (open > 0.99 && least > (beach ? -0.7 : 0.5) && v.every((i) => pos[3 * i + 2] < low + (beach ? 0.1 : 0))) lay(v); else edge.push(v);
        }
        groups.push([from, o - from]);
    }
    // The sand is even: there eight cells make one, where they can.
    for (let k = 0; k < R - 1; k += 4) for (let a = 0; a < A; a += 2) {
        const all = [0, 1, 2, 3].flatMap((i) => [[k + i, a], [k + i, a + 1]]).filter(([i, j]) => i < R - 1 && wash[i * A + j]);
        if (all.length === 8) sand.push([vertex(k, a), vertex(k, a + 2), vertex(k + 4, a + 2), vertex(k + 4, a)]);
        else for (const [i, j] of all) sand.push([vertex(i, j), vertex(i, j + 1), vertex(i + 1, j + 1), vertex(i + 1, j)]);
    }
    const r2 = (v) => pos[3 * v[0]] ** 2 + pos[3 * v[0] + 1] ** 2;
    for (const some of [sand, edge]) { groups.push([o, 6 * some.length]); some.map((v) => [r2(v), v]).sort((a, b) => b[0] - a[0]).forEach((c) => lay(c[1])); }
    return { pos: pos.slice(0, 3 * n), index: index.slice(0, o), groups, grow };
}
