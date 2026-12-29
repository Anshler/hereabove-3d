/**
 * The light of the day as places in time: when the next dawn, golden hour, blue hour or deep night comes
 * over a place, and where on Earth that light is falling right now.
 *
 * Works from a low-precision Sun (about 0.02°, Astronomical Almanac), refraction left out: a minute
 * early or late does not show in a mood, and hundreds of cities are asked at once. The almanac's times
 * (astro/almanac.js) stay the ones to quote.
 *
 * Pure.
 * @module astro/light
 */
import { N_ } from '../core/i18n.js';

const DEG = Math.PI / 180, DAY = 86400000;

/** The Sun's altitude (degrees) over a place. */
export function sunAlt(tMs, latDeg, lonDeg) {
    const d = tMs / DAY - 10957.5;                           // days from J2000
    const g = (357.529 + 0.98560028 * d) * DEG, q = 280.459 + 0.98564736 * d;
    const l = (q + 1.915 * Math.sin(g) + 0.020 * Math.sin(2 * g)) * DEG, e = (23.439 - 0.00000036 * d) * DEG;
    const ra = Math.atan2(Math.cos(e) * Math.sin(l), Math.cos(l)), dec = Math.asin(Math.sin(e) * Math.sin(l));
    const ha = ((280.46061837 + 360.98564736629 * d + lonDeg) * DEG) - ra;
    return Math.asin(Math.sin(latDeg * DEG) * Math.sin(dec) + Math.cos(latDeg * DEG) * Math.cos(dec) * Math.cos(ha)) / DEG;
}

/** The lights one can ask for: the Sun's altitude and whether it is climbing (1), sinking (−1), or at its highest or lowest (0). */
export const LIGHTS = Object.freeze([
    { id: 'dawn', name: N_('Dawn'), altDeg: -3.5, dir: 1 },
    { id: 'morning', name: N_('Morning'), altDeg: 11, dir: 1 },
    { id: 'noon', name: N_('Noon'), altDeg: 90, dir: 0 },
    { id: 'golden', name: N_('Golden hour'), altDeg: 5, dir: -1 },
    { id: 'dusk', name: N_('Blue hour'), altDeg: -4.5, dir: -1 },
    { id: 'night', name: N_('Night'), altDeg: -90, dir: 0 },
].map(Object.freeze));

/**
 * The next time a light comes, within a day of `fromMs`. Where the Sun never gets there that day (a polar
 * summer has no night), its closest approach.
 * @param {string} id one of LIGHTS @param {{latDeg:number, lonDeg:number}} at @param {number} fromMs
 * @returns {number} ms, NaN for an unknown light
 */
export function nextLight(id, { latDeg, lonDeg }, fromMs) {
    const L = LIGHTS.find((l) => l.id === id);
    if (!L) return NaN;
    const alt = (t) => sunAlt(t, latDeg, lonDeg), STEP = 6 * 60000, from = fromMs + 60000;
    let best = NaN, miss = Infinity;
    for (let t = from, a = alt(t); t < from + DAY; t += STEP) {
        const b = alt(t + STEP);
        if (L.dir && (b - a) * L.dir > 0 && (a - L.altDeg) * (b - L.altDeg) <= 0) return t + STEP * (L.altDeg - a) / (b - a);
        const m = Math.abs(a - L.altDeg);
        if ((!L.dir || (b - a) * L.dir > 0) && m < miss) { miss = m; best = t; }
        a = b;
    }
    if (L.dir) return best;
    // The very top or bottom of the day: a parabola through the best three.
    const y0 = alt(best - STEP), y1 = alt(best), y2 = alt(best + STEP), k = y0 - 2 * y1 + y2;
    // (At a pole the Sun hardly climbs in a day: no farther than to the next sample.)
    return k ? best + STEP * Math.max(-1, Math.min(1, 0.5 * (y0 - y2) / k)) : best;
}

/** Between which heights of the Sun a light is that light at all: under the midnight sun no night comes, nor a dawn. */
const TRUE_IN = { dawn: [-8, -0.5], morning: [0.5, 11.2], noon: [-90, 90], golden: [-0.5, 6], dusk: [-8, -2], night: [-90, -6] };
/**
 * Whether what nextLight found is that light, or only the Sun's nearest approach to it.
 * @param {string} id one of LIGHTS @param {{latDeg:number, lonDeg:number}} at @param {number} tMs
 */
export function lightComes(id, { latDeg, lonDeg }, tMs) {
    const a = sunAlt(tMs, latDeg, lonDeg), [lo, hi] = TRUE_IN[id] ?? [1, 0];
    return a > lo - 0.05 && a < hi + 0.05;
}

/** From which height of the Sun to which the short ones last: gold until the Sun is down, blue from when the first stars show. */
const SPANS = { dawn: [-6, -0.8], golden: [6, -0.8], dusk: [-4, -8] };
/**
 * From when to when a light lasts, around its moment `tMs` (nextLight's).
 * @param {string} id @param {{latDeg:number, lonDeg:number}} at @param {number} tMs
 * @returns {[number, number]|null} ms; null for one that is a moment, or where the Sun does not go all the way
 */
export function lightSpan(id, { latDeg, lonDeg }, tMs) {
    if (!SPANS[id]) return null;
    const STEP = 5 * 60000;
    const edge = (dir, to) => {
        for (let k = 0, a = sunAlt(tMs, latDeg, lonDeg); k < 60; k++) {
            const t = tMs + dir * k * STEP, b = sunAlt(t + dir * STEP, latDeg, lonDeg);
            if (a !== b && (a - to) * (b - to) <= 0) return t + dir * STEP * (to - a) / (b - a);
            a = b;
        }
        return NaN;
    };
    const from = edge(-1, SPANS[id][0]), to = edge(1, SPANS[id][1]);
    return Number.isFinite(from) && Number.isFinite(to) ? [from, to] : null;
}

/** Which light it is now, for the pressed button and the caption: an id of LIGHTS. */
export function lightNow(tMs, { latDeg, lonDeg }) {
    const a = sunAlt(tMs, latDeg, lonDeg), up = sunAlt(tMs + 60000, latDeg, lonDeg) > a;
    if (a < -9) return 'night';
    if (a < 0.5) return up ? 'dawn' : 'dusk';
    if (a < 9) return up ? 'morning' : 'golden';
    return a < 25 && up ? 'morning' : 'noon';
}

/**
 * A city where the Sun is setting (or rising) at this moment.
 * @param {Iterable<{lat:number, lon:number, pop?:number, name:string}>} cities
 * @param {number} tMs
 * @param {{rising?:boolean, random?:() => number, not?:string[]}} [o] `not`: names just visited
 * @returns {{city:object, altDeg:number}|null}
 */
export function chaseLight(cities, tMs, { rising = false, random = Math.random, not = [] } = {}) {
    let pool = [], sum = 0;
    for (const [lo, hi] of [[1.5, 6.5], [-2, 10], [-5, 16]]) {
        for (const c of cities) {
            if (Math.abs(c.lat) > 66 || not.includes(c.name)) continue;
            const a = sunAlt(tMs, c.lat, c.lon);
            if (a < lo || a > hi || (sunAlt(tMs + 60000, c.lat, c.lon) > a) !== rising) continue;
            // Big cities have more to see, but not only megacities.
            const w = Math.sqrt(Math.max(c.pop ?? 1e5, 2e4));
            sum += w;
            pool.push([c, a, sum]);
        }
        if (pool.length >= 3) break;
        if (hi < 16) { pool = []; sum = 0; }
    }
    if (!pool.length) return null;
    const r = random() * sum, hit = pool.find((p) => p[2] >= r) ?? pool[pool.length - 1];
    return { city: hit[0], altDeg: hit[1] };
}
