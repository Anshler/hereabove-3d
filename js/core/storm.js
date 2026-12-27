/**
 * When and where the lightning of a thunderstorm strikes, and how it flickers. The hour's weather code says that there is a storm
 * (geo/weather.js); its flashes are of the kind and number such storms have, dealt out by the hour and the place: the same moment
 * always has the same storm. Its cells come up with the wind, pass at a kilometre or more and go; the thunder is as late as the
 * sound's way is long.
 *
 * Safety: never more than three flashes a second (WCAG 2.3.1), however many strokes one has. Pure.
 * @module core/storm
 */
export { isStorm } from './weather-taste.js';

/** WMO codes 96 and 99: a thunderstorm with hail. */
export const hasHail = (code) => code === 96 || code === 99;
/** The way of sound (km/s). */
export const SOUND_KMS = 0.34;
/** Seconds between a flash and its thunder. */
export const thunderAfter = (km) => km / SOUND_KMS;

/** A cell takes so long to pass (s) and goes so fast (km/s, some 40 km/h). In every slot of time one flash may come. */
const CELL_S = 1500, CELL_KMS = 0.011;
export const SLOT_S = 9.2, NEAREST_KM = 1, FARTHEST_KM = 12;
/** The most strokes, and how many of them may go dark and light again. */
export const STROKES = 5, PLAIN = 3;

const hash = (a, b, c = 0) => { const v = Math.sin(a * 12.9898 + b * 78.233 + c * 37.719) * 43758.5453; return v - Math.floor(v); };
const clamp = (x, a, b) => Math.min(b, Math.max(a, x));

/** The storm over a place. turn: how far it is turned round (radians), from: how much later it is (s); both only for one that is made up (aim). */
export const createStormPlan = (latDeg, lonDeg, windDeg = 240) => ({
    place: Math.round(latDeg * 50) + Math.round(lonDeg * 50) * 0.37, wind: windDeg * Math.PI / 180, turn: 0, from: 0,
});

/** Where the middle of the storm is at the time s (seconds since 1970): km east and north of the place. */
export function cellAt(plan, s, out) {
    const t = (s + plan.from) / CELL_S, n = Math.floor(t), along = (t - n - 0.5) * CELL_S * CELL_KMS;
    const off = (1.2 + 3.2 * hash(n, plan.place, 1)) * (hash(n, plan.place, 2) < 0.5 ? -1 : 1), a = plan.wind + plan.turn;
    // (With the wind, which is named after where it comes from.)
    out.x = -Math.sin(a) * along + Math.cos(a) * off;
    out.y = -Math.cos(a) * along - Math.sin(a) * off;
    return out;
}

/** A storm that somebody asked to see stands down the street he looks along (azimuth, degrees), and is just coming up. */
export function aim(plan, s, azDeg) {
    const c = { x: 0, y: 0 };
    plan.turn = 0;
    plan.from = (0.36 - (s / CELL_S - Math.floor(s / CELL_S))) * CELL_S;
    cellAt(plan, s, c);
    plan.turn = (azDeg + 9) * Math.PI / 180 - Math.atan2(c.x, c.y);
    return plan;
}

/** A flash to write into. */
export const createFlash = () => ({ at: 0, seed: 0, n: 0, t: new Float64Array(STROKES), a: new Float64Array(STROKES), slow: 1, x: 0, y: 0, km: 9, bolt: false, ends: 0 });
const cell = { x: 0, y: 0 };

/** A stroke's light after t seconds: gone in a blink, but the cloud holds a little of it. */
const fades = (t) => (t < 0 ? 0 : 0.70 * Math.exp(-t / 0.050) + 0.30 * Math.exp(-t / 0.17));
/** How bright the flash f is t seconds after it began, 0…1. */
export function levelAt(f, t) {
    let l = 0;
    for (let i = 0; i < f.n; i++) l = Math.max(l, f.a[i] * fades((t - f.t[i]) / f.slow));
    return l;
}
/** Which of its strokes was the last by then (−1: none). */
export function strokeAt(f, t) {
    let i = f.n - 1;
    while (i >= 0 && t < f.t[i]) i--;
    return i;
}

/**
 * The flash in the k-th slot of time, or null for none in it: once to several times a minute, never evenly.
 * @param {ReturnType<createStormPlan>} plan @param {number} k @param {ReturnType<createFlash>} f filled
 */
export function flashIn(plan, k, f) {
    const r = (i) => hash(k % 99991, plan.place, i + 3);
    // (Some cells are busier than others.)
    if (r(0) > 0.45 + 0.45 * hash(Math.floor((k * SLOT_S + plan.from) / CELL_S), plan.place, 40)) return null;
    f.at = (k + 0.13 + 0.74 * r(1)) * SLOT_S;
    f.seed = Math.floor(r(2) * 1e6);
    f.bolt = r(3) < 0.24;                                    // (most never leave the cloud)
    f.slow = f.bolt ? 1 : 1.35;
    cellAt(plan, f.at, cell);
    const a = 6.2831853 * r(4), away = 2.6 * Math.sqrt(r(5));
    f.x = cell.x + Math.sin(a) * away; f.y = cell.y + Math.cos(a) * away;
    const km = Math.hypot(f.x, f.y) || 1e-3;
    f.km = clamp(km, NEAREST_KM, FARTHEST_KM);
    f.x *= f.km / km; f.y *= f.km / km;
    // Two to five strokes down the same channel within 0.2 to 0.6 s. All but three of them only stir the light that is still there.
    f.n = 2 + Math.floor(r(6) * r(7) * 5.2 % 4);
    const span = Math.max(0.2 + 0.4 * r(8), 0.07 * (f.n - 1));
    let sum = 0, best = 0;
    for (let i = 0; i < f.n; i++) { f.t[i] = sum; sum += 0.6 + r(9 + i); f.a[i] = i ? 0.42 + 0.58 * r(15 + i) : 0.75 + 0.25 * r(15); }
    for (let i = 0; i < f.n; i++) { f.t[i] *= span / f.t[f.n - 1]; best = Math.max(best, f.a[i]); }
    for (let i = 0; i < f.n; i++) f.a[i] /= best;
    const n = f.n;
    for (let i = PLAIN; i < n; i++) { f.n = i; f.a[i] = Math.min(f.a[i], levelAt(f, f.t[i]) + 0.07); }
    f.n = n;
    f.ends = f.t[n - 1] + 0.85 * f.slow;
    return f;
}

/** Hail falls for a few minutes while the storm is nearest. (0…1) */
export function hailAt(plan, s) {
    const u = (s + plan.from) / CELL_S, x = Math.abs(u - Math.floor(u) - 0.5) * CELL_S;
    return clamp((190 - x) / 40, 0, 1);
}
