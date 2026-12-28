/**
 * Land that is used: what the map's fields grow. That a field is there, and its outline, is data; into which plots a large one falls, what stands on each and how
 * its rows run (true with the longest side) is decoration, drawn from region, climate, slope and map metres, so it lies still under one's feet.
 *
 * The ground map carries it to the ground's shader without a texture of its own: paved and green cannot both be full, so where they are, the first byte
 * is the crop and the second the way of its rows (till, TERRAIN_FRAG). What that looks like on a day of the year is cropsOf's.
 *
 * Pure (worker, Node; cropsOf also on the main thread).
 * @module geo/land
 */
import { NOWHERE, gridOf, hash } from './anchor.js';
import { ringArea2 } from './mvt.js';

const { min, max, floor, round, hypot, abs, sin, cos, PI } = Math;
const clamp = (x, a, b) => min(b, max(a, x));
const smooth = (a, b, x) => { const t = clamp((x - a) / (b - a), 0, 1); return t * t * (3 - 2 * t); };

/** Crops: the shader's numbers. Two rices: in a warm country neighbours sow a season apart. */
export const CROP = Object.freeze({ rice: 0, rice2: 1, wheat: 2, maize: 3, sunflower: 4, hay: 5, beds: 6, vine: 7, tea: 8, lavender: 9, fallow: 10, rape: 11 });
/** Metres from row to row (wheat, hay, rape and fallow: between tramlines, swathes, furrows). */
export const ROW = Object.freeze([0.3, 0.3, 18, 0.8, 0.8, 6, 1.5, 2.2, 1.8, 1.7, 0.6, 18]);
/** The ground map's bytes: the crop is CODE + 4 × its number, the way of the rows WAY + 0…99 (of half a turn, from the east), or CONTOUR: along the slope, a row (terrace) to every RISE metres. */
export const CODE = 200, WAY = 150, WAYS = 100, CONTOUR = 252, RISE = Object.freeze({ rice: 0.9, tea: 0.55 });
const TAU500 = 500;

/** Wave vector of rows `gap` m apart that run along way `d`: a whole number of them to the map's 500 m, so that no step moves them (render/scenery.js uMapO). The shader rounds the same way. */
export function rowsOf(d, gap) {
    const a = d / WAYS * PI;
    return [floor(-sin(a) * TAU500 / gap + 0.5) / TAU500, floor(cos(a) * TAU500 / gap + 0.5) / TAU500];
}

/** The way (0…WAYS − 1) most of an outline runs, in tile coordinates (y south); the straight cuts at the tile's edge do not count. */
export function wayOf(rings) {
    const N = 36, len = new Float64Array(N), sum = new Float64Array(N);
    for (const r of rings) for (let i = 0, m = r.length; i < m; i += 2) {
        const j = (i + 2) % m, x = r[i], y = r[i + 1], x2 = r[j], y2 = r[j + 1], cut = (a, b) => abs(a - b) < 1e-6 && (a <= 0 || a >= 1), l = hypot(x2 - x, y2 - y);
        if (!(l > 0) || cut(x, x2) || cut(y, y2)) continue;
        const a = ((Math.atan2(y - y2, x2 - x) / PI) % 1 + 1) % 1, k = min(N - 1, floor(a * N));
        len[k] += l * l; sum[k] += l * l * a;                // (one long side outweighs many short ones)
    }
    let best = 0;
    for (let k = 1; k < N; k++) if (len[k] > len[best]) best = k;
    return len[best] ? round(sum[best] / len[best] * WAYS) % WAYS : 0;
}

/** Which sides of an outline are only the tile's edge (geo/scenery.js clipping): no fence runs there. */
export const cutsOf = (r) => Uint8Array.from({ length: r.length / 2 }, (_, k) => { const i = 2 * k, j = (i + 2) % r.length, cut = (a, b) => abs(a - b) < 1e-6 && (a <= 0 || a >= 1); return Number(cut(r[i], r[j]) || cut(r[i + 1], r[j + 1])); });

/** What is usual: crops as often as they are common, those of steep land, and a plot's length and width (m). */
const USE = {
    japan: ['rice10 beds3 fallow1', 'tea4 beds2 hay1 rice2', 74, 27], korea: ['rice10 beds3', 'beds3 tea2 rice2', 80, 30], paddy: ['rice9 rice28 beds2 fallow1', 'rice4 rice24 tea3 beds1', 92, 34],
    southchina: ['rice6 rice23 rape3 beds3', 'tea5 rice3 beds1', 70, 30], northchina: ['wheat5 maize6 beds3', 'maize3 fallow1', 190, 62], india: ['rice4 rice23 wheat3 rape2 beds2', 'tea3 rice2 beds1', 110, 48],
    france: ['wheat7 maize3 sunflower2 rape3 hay2 beds1 fallow1', 'hay3 vine1', 330, 150], provence: ['lavender5 wheat3 vine4 sunflower2 fallow1', 'lavender3 vine2 fallow1', 190, 80],
    north: ['wheat7 maize3 rape3 hay5 beds2 fallow1', 'hay1', 320, 140], polder: ['hay7 beds4 maize2 wheat2', 'hay1', 420, 74], isles: ['hay7 wheat5 rape2 fallow1', 'hay1', 230, 150], cold: ['hay6 wheat3 fallow1', 'hay1', 210, 120], alps: ['hay8 maize2 wheat1', 'hay1', 160, 90],
    south: ['wheat6 sunflower3 vine3 fallow3 maize1 beds1', 'vine3 fallow1 hay1', 210, 100], prairie: ['maize6 wheat3 hay2 rape1 fallow1', 'hay1', 640, 390], west: ['vine3 beds4 hay2 wheat2 fallow2', 'vine2 hay2', 380, 190], pampa: ['maize5 wheat3 hay3 sunflower2 beds1', 'hay3 beds1', 420, 240],
    dry: ['wheat4 fallow4 beds3 maize1', 'fallow2 hay1', 130, 60], warm: ['maize4 beds3 rice2 hay2 fallow1', 'hay2 tea1 beds1', 150, 70],
};
/** Where vegetables grow under foil. */
const FOIL = new Set(['japan', 'korea', 'southchina', 'northchina', 'south', 'polder', 'north', 'dry']);
const listOf = (s) => s.split(' ').flatMap((w) => { const [, name, n] = /^(rice2(?=\d)|[a-z]+)(\d+)$/.exec(w); return Array(Number(n)).fill(CROP[name]); });
/** How a country uses its land. @param {string} region geo/town.js regionOf @param {string} zone geo/flora.js climateOf @returns {{flat:number[], steep:number[], long:number, wide:number, name:string}} */
export function useOf(lat, lon, region, zone) {
    const box = (w, e, s, n) => lon >= w && lon <= e && lat >= s && lat <= n;
    const name = zone === 'arid' ? 'dry' : region === 'japan' ? (lat > 43.2 ? 'north' : 'japan') : region === 'korea' ? 'korea' : region === 'seasia' ? 'paddy' : region === 'china' ? (box(97, 123, 20, 33) ? 'southchina' : 'northchina') : region === 'southasia' ? 'india'
        : box(4.4, 7.2, 43.2, 44.9) ? 'provence' : region === 'britain' ? 'isles' : region === 'france' ? 'france' : box(3.3, 7.1, 51.2, 53.6) ? 'polder' : region === 'iceland' || zone === 'north' ? 'cold' : region === 'alps' || zone === 'mountain' ? 'alps' : region === 'north' ? 'north'
        : region === 'mediterranean' || region === 'aegean' ? 'south' : region === 'america' ? (lon < -114 && lat < 47 ? 'west' : 'prairie') : region === 'latin' ? (lat < -28 ? 'pampa' : 'warm') : region === 'oceania' || region === 'cape' ? (zone === 'tropic' ? 'warm' : 'pampa') : region === 'maghreb' ? 'dry' : 'warm';
    const [flat, steep, long, wide] = USE[name];
    return { name, desert: zone === 'arid', cactus: zone === 'arid' && box(-117, -101, 22, 36), flat: listOf(flat), steep: listOf(steep), long, wide };
}

/**
 * The plots of a site.
 * @param {{fields:object[], use:object, elev:(e:number, n:number) => number, fill:Function, w:object}} o `fields`: map.green's of kind field: rings with `way` (wayOf) and `sub`, the map's subclass
 */
export function landOf({ fields, use, elev, fill, w = NOWHERE }) {
    const plots = [], ids = new Map();
    let kept = null;
    /** The plot of this key, made when first met: its crop, its way, where its middle is. */
    const plot = (key, make) => { let i = ids.get(key); if (i === undefined) { i = plots.length + 1; ids.set(key, i); plots.push(make()); } return i; };
    const steepAt = (x, y) => hypot(elev(x + 30, y) - elev(x - 30, y), elev(x, y + 30) - elev(x, y - 30)) / 60;
    const made = (x, y, lot, way, sub, whole = true) => {
        const steep = steepAt(x, y), list = steep > 0.09 ? use.steep : use.flat, crop = sub === 'vineyard' ? CROP.vine : list[min(list.length - 1, floor(lot * list.length))];
        return { crop, way: steep > 0.05 && (crop < 2 || crop === CROP.tea) ? CONTOUR : way, steep, lot, mid: whole ? undefined : { x, y }, foil: crop === CROP.beds && !whole && steep < 0.05 && FOIL.has(use.name) && lot * 53 % 1 < 0.42 };
    };
    // (Tiles overlap a little at their edges: whose field lies on top must not hang on which tile came first.)
    const cut = fields.filter((r) => r[0]?.length).sort((p, q) => (p.way ?? 0) - (q.way ?? 0) || w.X(p[0][0]) - w.X(q[0][0]) || p[0].length - q[0].length).map((r) => {
        const way = r.way ?? 0, a = way / WAYS * PI, c = cos(a), s = sin(a), area = abs(ringArea2(r[0])) / 2, { long, wide } = use;
        // (A field the map has drawn by itself is one; only the great shapes that stand for a whole plain are dealt out.)
        const whole = area < 1.7 * long * wide || r.sub === 'vineyard' ? plot(`${round(w.X(r[0][0]))},${round(w.Y(r[0][1]))}`, () => made(r[0][0], r[0][1], w.at(r[0][0], r[0][1], 91, 1), way, r.sub)) : 0;
        return { r, way, c, s, long, wide, whole };
    });
    /** The plot in column I, row J of field q's own grid; every other row is shifted. */
    const idOf = (q, I, J) => plot((I * 1048576 + J) * WAYS + q.way, () => { const u = (I + 0.5 - hash(J, q.way, 92)) * q.long, v = (J + 0.5) * q.wide; return made(w.x(u * q.c - v * q.s), w.y(u * q.s + v * q.c), hash(I, J, 93 + q.way), q.way, '', false); });
    /** Writes each cell's plot (from 1 on) into a new grid. */
    const lay = (n, cell, u, v) => {
        const own = new Uint16Array(n * n);
        for (const q of cut) {
            if (q.whole) { fill(q.r, n, cell, (i) => { own[i] = q.whole; }, u, v); continue; }
            // (Cells come row by row: from one to the next both numbers grow by the same.)
            const k = cell * w.s, dU = k * q.c / q.long, dV = -k * q.s / q.wide;
            let prev = -2, end = 0, U = 0, V = 0, I = NaN, J = NaN, shift = 0, id = 0;
            fill(q.r, n, cell, (i) => {
                if (i === prev + 1 && i < end) { U += dU; V += dV; } else {
                    const row = floor(i / n), X = w.X((i - row * n + 0.5 - u) * cell), Y = w.Y((row + 0.5 - v) * cell);
                    end = (row + 1) * n;
                    U = (X * q.c + Y * q.s) / q.long; V = (Y * q.c - X * q.s) / q.wide;
                }
                prev = i;
                const j = floor(V);
                if (j !== J) { J = j; shift = hash(J, q.way, 92); I = NaN; }
                const c = floor(U + shift);
                if (c !== I) { I = c; id = idOf(q, I, J); }
                own[i] = id;
            }, u, v);
        }
        return own;
    };
    return {
        plots, any: cut.length > 0, use, fields,
        /** The plots in cells of a metre that lie on the map, so many across at least: read by at(x, y) → {crop, way, …} or null. */
        near(least) {
            if (kept?.n >= least) return kept.at;
            const n = least, g = gridOf(w, n, 1), own = lay(n, g.cell, g.u, g.v), at = (x, y) => { const i = floor(x / g.cell + g.u), j = floor(y / g.cell + g.v); return i < 0 || j < 0 || i >= n || j >= n ? null : plots[own[j * n + i] - 1] ?? null; };
            kept = { n, at };
            return at;
        },
        /** Marks the plots in a ground map (geo/scenery.js groundMap: red paved, green, blue water), only where it is all green: a rim of grass stays along ways, water, houses, and (`fine`) from plot to plot. */
        till(cover, n, cell, fine) {
            if (!cut.length) return;
            const own = lay(n, cell, n / 2, n / 2), N = n * n;
            for (let i = 0; i < N; i++) if (own[i] && (cover[4 * i + 1] < 254 || cover[4 * i] || cover[4 * i + 2])) own[i] = 0;
            for (let y = 1; y < n - 1; y++) for (let i = y * n + 1, e = i + n - 2; i < e; i++) {
                const p = own[i];
                if (!p) continue;
                const a = own[i + 1], b = own[i + n];
                if (!a || !b || !own[i - 1] || !own[i - n] || (fine && (a !== p || b !== p))) continue;
                const q = plots[p - 1];
                cover[4 * i] = CODE + 4 * q.crop;
                cover[4 * i + 1] = q.way === CONTOUR ? CONTOUR : WAY + q.way;
            }
        },
    };
}

const mixed = (a, b, t) => a.map((v, i) => v + (b[i] - v) * t);
const YOUNG = [0.120, 0.215, 0.050], GREEN = [0.072, 0.135, 0.036], GOLD = [0.400, 0.275, 0.085], STUBBLE = [0.300, 0.235, 0.130], OLD = [0.175, 0.150, 0.105], BROWN = [0.150, 0.105, 0.060];
/** What a crop is at a time: `c` its colour from afar (linear), `share` of the ground it hides, `wet`: 1 where the field stands under water, `high` 0…1 of its full height, `ripe` 0…1. */
const state = (c, share, high, ripe = 0, wet = 0) => ({ c, share: clamp(share, 0, 1), high: clamp(high, 0, 1), ripe: clamp(ripe, 0, 1), wet });
/** An annual: sown at `sow` (until then what the last year left), closed and high after `grow` days, ripe from `gold` on, cut at `cut`, its stubble fading till `plough`. */
function annual(d, { sow, grow, gold, cut, plough, ripe = GOLD, green = GREEN }) {
    if (d < sow) d += 365.2425;
    if (d >= cut) return d > plough ? state(BROWN, 0, 0, 1) : state(mixed(STUBBLE, OLD, smooth(cut + 20, cut + 120, d)), 0.62, 0.1, 1);
    const k = smooth(sow, sow + grow, d), r = smooth(gold - 16, gold + 6, d);
    return state(mixed(mixed(YOUNG, green, k), ripe, r), 0.10 + 0.95 * k, 0.12 + 0.88 * k, r);
}
/**
 * What every crop looks like at an instant; the order is CROP's.
 * @param {number} tMs
 * @param {number} lat
 * @param {string} zone geo/flora.js climateOf
 * @param {number} [elevM]
 * @returns {{c:number[], share:number, high:number, ripe:number, wet:number}[]}
 */
export function cropsOf(tMs, lat, zone, elevM = 0) {
    const year = 365.2425, a = abs(lat), day = tMs / 864e5 - 10957, d = ((day + (lat < 0 ? year / 2 : 0)) % year + year) % year, hot = zone === 'tropic' || (zone === 'warm' && a < 27), early = clamp((46 - a) * 2.6, -14, 34) - elevM * 0.012, u = d + early;
    // Rice: once a year from May to September; in the tropics three times, and the second kind half a round behind.
    const rice = (late) => {
        const x0 = d + clamp((36 - a) * 2, -8, 14) - 11 * late - 124, x = hot ? ((day + 59 * late) % 118 + 118) % 118 : x0 < -9 ? x0 + year : x0, wet = hot ? x < 84 : x > -9 && x < 104, cut = hot ? 110 : 141;
        if (x > cut) return state(mixed(STUBBLE, OLD, hot ? 0 : smooth(cut + 15, cut + 90, x)), 0.45, 0.14, 1);
        if (x < 0) return state(YOUNG, 0, 0.05, 0, 1);
        const k = smooth(6, hot ? 52 : 72, x), r = smooth(hot ? 78 : 100, hot ? 100 : 128, x);
        return state(mixed(mixed(YOUNG, [0.090, 0.180, 0.034], k), GOLD, r), 0.10 + 0.95 * k, 0.16 + 0.84 * k, r, wet ? 1 : 0);
    };
    const wheat = u > 285 || u < 205 ? (() => { const k = u > 285 ? 0 : smooth(70, 145, u), r = u > 285 ? 0 : smooth(172, 196, u); return state(mixed(mixed(YOUNG, GREEN, 0.4 + 0.5 * k), GOLD, r), 0.42 + 0.6 * k, 0.10 + 0.9 * k, r); })() : annual(u, { sow: 0, grow: 1, gold: 180, cut: 205, plough: 248 });
    const flower = smooth(188, 196, u) * (1 - smooth(214, 226, u)), sun = annual(u, { sow: 118, grow: 62, gold: 232, cut: 262, plough: 330, ripe: [0.120, 0.088, 0.055] }), yellow = smooth(100, 108, u) * (1 - smooth(130, 140, u));
    const rape = u > 245 || u < 186 ? state(mixed(mixed(GREEN, [0.560, 0.450, 0.020], yellow), GOLD, u > 245 ? 0 : smooth(160, 182, u)), u > 245 ? 0.6 : 0.6 + 0.4 * smooth(60, 100, u), u > 245 ? 0.15 : 0.15 + 0.85 * smooth(70, 110, u), u > 245 ? 0 : smooth(160, 182, u)) : state(STUBBLE, 0.62, 0.1, 1);
    const leaf = smooth(100, 135, u) * (1 - smooth(305, 328, u)), turn = smooth(268, 300, u), warm = zone === 'tropic' || zone === 'warm';
    const scent = smooth(166, 178, u) * (1 - smooth(204, 216, u)), mown = smooth(150, 156, u) * (1 - smooth(168, 184, u)) + smooth(212, 218, u) * (1 - smooth(232, 250, u));
    return [
        rice(0), rice(1), wheat, annual(hot ? (day % 150 + 150) % 150 + 110 : u, { sow: 118, grow: 78, gold: hot ? 238 : 262, cut: hot ? 252 : 292, plough: 440 }), { ...sun, bloom: flower, leaf: sun.c, c: mixed(sun.c, [0.470, 0.300, 0.018], 0.7 * flower) },
        state(mixed([0.105, 0.160, 0.052], [0.270, 0.240, 0.110], 0.75 * mown), 1, 0.3 + 0.7 * smooth(80, 140, u) * (1 - mown), mown),
        state(mixed(YOUNG, GREEN, 0.4), warm ? 0.62 : 0.25 + 0.4 * smooth(110, 170, u) * (1 - smooth(290, 330, u)), 0.8), state(mixed(mixed(OLD, GREEN, leaf), [0.300, 0.150, 0.030], turn * leaf), 0.10 + 0.34 * leaf, leaf, turn),
        state(mixed([0.052, 0.104, 0.030], YOUNG, 0.55 * smooth(95, 112, u) * (1 - smooth(140, 165, u))), 0.80, 1), state(mixed([0.115, 0.125, 0.085], [0.130, 0.074, 0.270], scent), 0.62, 0.6 + 0.4 * scent, scent),
        state(BROWN, 0, 0), { ...rape, bloom: yellow, leaf: u < 186 ? mixed(GREEN, GOLD, smooth(160, 182, u)) : rape.c },
    ];
}
