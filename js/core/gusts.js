/**
 * One wind for the eye and the ear. Gusts come now and then, as hard and as often as the wind of the hour has them; whoever hears one
 * (audio/soundscape.js) sees it run through the trees and the grass (render/flora.js). Before something far off is heard the wind holds
 * its breath, and the trees stand still with it.
 *
 * Times are seconds of one clock, the page's (performance.now() / 1000). Pure.
 * @module core/gusts
 */
const clamp = (x, a = 0, b = 1) => Math.min(b, Math.max(a, x));
const smooth = (a, b, x) => { const t = clamp((x - a) / (b - a)); return t * t * (3 - 2 * t); };

/** How gusty a wind of `ms` (m/s) is, 0…1. */
export const gustiness = (ms) => clamp(0.05 + 0.03 * ms + 0.0035 * ms * ms);
/** How many are remembered for the eye: one has left its last trees when it is forgotten. */
export const GUSTS_KEPT = 3;

/** @param {{random?:() => number}} [o] */
export function createGusts({ random = Math.random } = {}) {
    /** @type {{id:number, at:number, up:number, v:number}[]} at: when it is here; up: how long it rises (s); v: how hard it is, 0.4…1 */
    let list = [], id = 0, from = -1e9, till = -1e9;
    const add = (at) => list.push({ id: ++id, at, up: 1.4 + 1.8 * random(), v: 0.4 + 0.6 * random() });
    const gap = (ms) => (7 + 20 * random()) / (0.55 + gustiness(ms));
    return {
        /** Lets them come, up to the time `until`: there is always one more on its way. @param {number} until @param {number} ms */
        plan(until, ms) {
            const last = list[list.length - 1];
            if (!last || Math.abs(until - last.at) > 90) { list = []; add(until + random() * gap(ms)); }
            while (list[list.length - 1].at < until) add(list[list.length - 1].at + gap(ms));
            while (list.length > GUSTS_KEPT + 1 && list[GUSTS_KEPT].at < until - 4) list.shift();
        },
        /** Those that come before `until`, later than number `seen`. */
        after: (seen, until) => list.filter((g) => g.id > seen && g.at < until),
        /** The air stands still for `s` seconds from t on, and some time passes before the next. */
        hold(t, s) {
            from = t; till = t + s;
            let least = till + 5;
            for (const g of list) if (g.at > t - 0.3) { g.at = Math.max(g.at, least); least = g.at + 3; }
        },
        /** How much of the wind there is at t: 1, less while it holds its breath. */
        breath: (t) => 1 - 0.75 * (smooth(from, from + 2.2, t) - smooth(till, till + 4, t)),
        /**
         * The last ones as the shaders want them: how far each has come, counted in its own rise (0: it is here now, 1: at its height), and how hard it is.
         * @param {number} t @param {{x:number, y:number, z:number}} age @param {{x:number, y:number, z:number}} force
         */
        read(t, age, force) {
            // (One that is still on its way is felt by the trees upwind of here.)
            let n = list.length;
            while (n && list[n - 1].at > t + 6) n--;
            for (const k of ['x', 'y', 'z']) { const g = list[--n]; age[k] = g ? (t - g.at) / g.up : -9; force[k] = g ? g.v : 0; }
        },
    };
}

/** How hard it blows on top of the steady wind where the gusts of `read` have come so far, 0…1.6 (shaders/flora.glsl.js has the same). */
export const blown = (age, force) => ['x', 'y', 'z'].reduce((s, k) => s + smooth(0, 1, age[k]) * Math.exp(-0.75 * Math.max(age[k] - 1, 0)) * force[k], 0);

/** The page's own wind. */
export const GUSTS = createGusts();
