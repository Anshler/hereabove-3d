/**
 * How high the houses are that nobody has measured.
 *
 * The map knows the height of 97 of 100 houses in the middle of New York, of 3 in Oia and of none in Merzouga; of all the others the tiles say 5 m. Google's satellites know those of
 * much of Africa, South and Southeast Asia and Latin America (geo/found.js). What stands in for the rest was learned from the heights there are (December 2026): 139,000 houses in 475
 * places all over the world, by the map (OpenFreeMap's tiles) and, where there are three places or more of a region, by the satellites, which leave none out. It goes by what the map
 * calls the place, by how much of the ground about is built on, by whose country it is, and most of all by the houses of the same place somebody has measured. Tried on places it had not
 * learned from, it was off by 1.0 storeys for a place as a whole, and by 0.6 where one house in twenty was measured; what went by the tightness alone before, by 1.2, and it made
 * villages five storeys high. (Learned from no desert: nobody has measured any.)
 *
 * Pure; runs in the scenery worker.
 * @module geo/heights
 */
import { areaOf, hash } from './town.js';

const clamp = (x, a, b) => Math.min(b, Math.max(a, x));
const smooth = (a, b, x) => { const t = clamp((x - a) / (b - a), 0, 1); return t * t * (3 - 2 * t); };

/** The tiles' height for a building nobody has measured. */
export const NO_HEIGHT = 5;
/** A place no larger than that: what is made up there is made up for a village. */
export const VILLAGE = /^(village|hamlet)$/;

/** Storeys (their logarithm) of the usual house where houses stand far apart, and how much more where they stand wall to wall. */
const CITY = [Math.log(2.3), Math.log(3.6 / 2.3)], TOWN = [Math.log(2), Math.log(3 / 2)];
/** So much higher or lower than elsewhere people build (geo/quarters.js peopleOf); who is not among them builds as most do. */
const PEOPLE = Object.fromEntries('alps 1.31,america .84,anatolia 1.4,antilles .63,balkans 1.37,brazil .85,britain 1.09,canton 1.55,cape .66,china .75,france 1.47,german 1.2,granite 1.2,guinea .52,hindustan 1.1,iberia 1.09,iceland 1.25,japan 1.13,jiangnan 1.35,kerala .79,korea 1.45,latin .57,lowlands 1.12,maghreb .75,malay .61,mediterranean 1.42,nile 1.1,nordic 1.16,oceania .95,pampa .77,persia 1.5,philippines .76,portugal 1.18,pueblo .85,rift .6,sahel .6,seasia 1.1,siam 1.1,sudeten 1.05,world .8,yankee 1.2'
    .split(',').map((s) => { const [k, v] = s.split(' '); return [k, Number(v)]; }));
/** A storey as the map counts them, roofs and all (m). */
const STOREY_M = 3.45;
/** The measured houses that speak for a place stand this near (m) where one arrived, and are of a house's size (m²). */
const ROUND_M = 500, HOUSE = [45, 900];

/** The storeys of the usual house. @param {string} size scenery.js placeAbout @param {number} share of the ground about it that is built on @param {string} [people] geo/quarters.js peopleOf */
export function usualStoreys(size, share, people = '') {
    const [a, b] = size === 'city' ? CITY : TOWN;
    return Math.exp(a + b * smooth(0.10, 0.52, share)) * (PEOPLE[people] ?? 1);
}

/** Whether a building without a height is guessed at. */
const lacks = (b) => !b.seen && !b.known && b.h === NO_HEIGHT && !(b.min > 0);

/**
 * Gives buildings without a mapped height an estimate (`storeys`, `h`); a shed stays a shed. A mapped height is never touched. Everything's `area` is set.
 * @param {object[]} buildings scenery.js's, in local metres @param {object} w the frame's anchor
 * @param {{size?:string, people?:string, scale?:number, x?:number, y?:number}} [o] `scale`: how much higher than usual this place is built, where that has been judged already (once
 *   for a whole walk, or houses would grow a storey from step to step); `x`, `y`: where one arrived
 * @returns {number} that scale
 */
export function guessHeights(buildings, w, { size = '', people = '', scale, x = 0, y = 0 } = {}) {
    const cell = 70;
    let i0 = Infinity, i1 = -Infinity, j0 = Infinity, j1 = -Infinity;
    for (const b of buildings) {
        const r = b.whole ?? b.rings[0];                     // (a tile border cuts a house in two; they stay one)
        let u = 0, v = 0;
        for (let i = 0; i < r.length; i += 2) { u += r[i]; v += r[i + 1]; }
        b.mx = 2 * u / r.length; b.my = 2 * v / r.length;
        b.i = w.X(b.mx) / cell;
        b.j = w.Y(b.my) / cell;
        b.area = areaOf(r);
        i0 = Math.min(i0, b.i); i1 = Math.max(i1, b.i); j0 = Math.min(j0, b.j); j1 = Math.max(j1, b.j);
    }
    // (Two empty cells all round.)
    i0 = Math.floor(i0) - 2; j0 = Math.floor(j0) - 2;
    const n = Math.floor(i1) - i0 + 3, built = new Float64Array(buildings.length ? n * (Math.floor(j1) - j0 + 3) : 0);
    for (const b of buildings) built[(Math.floor(b.j) - j0) * n + Math.floor(b.i) - i0] += b.area;
    /** How much of the three cells round v lies in each of the four it touches; and the first of them. */
    const part = (v, out) => { const i = Math.floor(v - 1.5), f = v - 1.5 - i; out[0] = 1 - f; out[3] = f; return i; }, U = [0, 1, 1, 0], V = [0, 1, 1, 0];
    // (A window about the house itself, not the cells it happens to be in: one more storey should not hang on where their lines are.)
    const usual = (b) => {
        let near = 0;
        for (let i = part(b.i, U) - i0, j = part(b.j, V) - j0, v = 0; v < 4; v++) for (let u = 0, o = (j + v) * n + i; u < 4; u++) near += U[u] * V[v] * built[o + u];
        return usualStoreys(size, near / (9 * cell * cell), people);
    };
    if (scale === undefined) {
        // What the measured ones say. Few of them say less, and less still where they are few among many: people measure first what is out of the ordinary.
        const off = [];
        let all = 0;
        for (const b of buildings) {
            if (b.min > 0 || b.found || b.part || b.area < HOUSE[0] || b.area > HOUSE[1] || Math.hypot(b.mx - x, b.my - y) > ROUND_M) continue;
            all++;
            if (!b.seen && !b.part && b.h !== NO_HEIGHT && b.h < 12 * STOREY_M) off.push(Math.log(b.h / STOREY_M / usual(b)));
        }
        const m = off.length;
        // (Two decimals: as an address keeps it.)
        scale = m < 4 ? 1 : Math.round(100 * Math.exp(clamp(off.sort((p, q) => p - q)[m >> 1] * m / (m + 6) * (m / all) / (m / all + 0.1), -0.6, 0.6))) / 100;
    }
    for (const b of buildings) {
        if (!lacks(b)) continue;
        // Larger houses are higher, halls are not; and no two alike.
        const foot = clamp(0.8 + 0.12 * Math.log2(Math.max(b.area, 1) / 60), 0.75, 1.2), storeys = 1 + (usual(b) * scale * foot * (0.6 + 0.8 * hash(b.seed, 5.5)) - 1) * smooth(18, 50, b.area) * (1 - 0.45 * smooth(900, 4000, b.area));
        b.storeys = Math.max(1, Math.round(storeys));     // kept: a pitched roof comes on top of them
        b.h = 0.9 + 3.2 * b.storeys;
    }
    return scale;
}
