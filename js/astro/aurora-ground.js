/**
 * The aurora as one stands under it (docs/ASTRONOMY.md "Aurora from the ground"): how bright it is against the night, which way
 * its rays point, how it lives while the clock stands or runs fast, how much light it throws on the land. Pure; loaded with the
 * module that draws it (render/aurora-sky.js).
 *
 * Brightness is counted in natural night skies (22.0 mag/arcsec², some 170 µcd/m²). A kilorayleigh of the green line is
 * 190 µcd/m², nearly the same: 1 kR is the Milky Way and a class I aurora, 10 kR class II, 100 kR class III.
 * @module astro/aurora-ground
 */
import { AURORA_KR, AURORA_PERIOD_S, magCoords, ovalAt } from './geomag.js';

const DEG = Math.PI / 180;
const clamp = (x, a, b) => Math.min(b, Math.max(a, x));
const smooth = (a, b, x) => { const t = clamp((x - a) / (b - a), 0, 1); return t * t * (3 - 2 * t); };

/**
 * Per activity (beside AURORA_KR, the brightness of an arc the globe draws as 1): wild, how folded and rayed the curtains are; run, how
 * fast the rays go along them (km/s).
 */
export const GROUND = Object.freeze({
    quiet: Object.freeze({ kr: AURORA_KR.quiet, wild: 0.22, run: 0.7, storm: 0 }),
    typical: Object.freeze({ kr: AURORA_KR.typical, wild: 0.6, run: 2.2, storm: 0.15 }),
    storm: Object.freeze({ kr: AURORA_KR.storm, wild: 1, run: 5.5, storm: 1 }),
});
/** Display light of the sum (natural skies)^0.6: eyes and film both squeeze (as shaders/skyglow.glsl.js sgDisplay). */
export const SHOW = 0.023;

/** The twilight's own brightness in natural skies: nothing at −18°, 9 at −12°, 150 at −8.5°, 1000 at −6.5°. */
export function twilightR(sunAltDeg) {
    const d = clamp(-sunAltDeg, 0, 18);
    return d >= 18 ? 0 : Math.pow(10, 0.052 * Math.pow(18 - d, 1.66)) - 1;
}
/** How far the evening is dark enough for it, 0…1: gone above −8°. */
export const eveningDark = (sunAltDeg) => 1 - smooth(-12, -8, sunAltDeg);
/** What an aurora of A natural skies adds to the picture of a sky of R. */
export const shown = (A, R) => SHOW * (Math.pow(R + A, 0.6) - Math.pow(R, 0.6));

const MC = { magLatDeg: 0, mltH: 0 };
/**
 * Where the place lies in the magnetic frame, and which way a field line leans there.
 * @param {{posS:ArrayLike<number>, northS:ArrayLike<number>, eastS:ArrayLike<number>}} obs
 * @param {import('./geomag.js').Aurora} aur
 * @param {{magLatDeg:number, turn:number, kmPerTurn:number, wideDeg:number, east:number, north:number}} [out] turn: magnetic
 *   local time from midnight, −0.5…0.5; kmPerTurn: once round the parallel; wideDeg: the oval's width there; east, north: how
 *   far the line runs that way for its height (a dipole's dip: tan I = 2 tan λ), away from the pole in both hemispheres
 */
export function stand(obs, aur, out = { magLatDeg: 0, turn: 0, kmPerTurn: 1, wideDeg: 1, east: 0, north: 0 }) {
    magCoords(obs.posS, aur, MC);
    const L = MC.magLatDeg, p = aur.poleS, dot = (v) => v[0] * p[0] + v[1] * p[1] + v[2] * p[2];
    const e = dot(obs.eastS), n = dot(obs.northS), l = Math.hypot(e, n) || 1, lean = 1 / (2 * Math.tan((Math.abs(L) < 20 ? 20 * Math.sign(L || 1) : L) * DEG));
    const oval = ovalAt(aur, MC.mltH);
    out.magLatDeg = L;
    out.turn = MC.mltH / 24 - (MC.mltH > 12 ? 1 : 0);
    out.kmPerTurn = 40030 * Math.max(Math.cos(L * DEG), 0.15);
    out.wideDeg = Math.max(oval.poleDeg - oval.eqDeg, 1);
    out.east = -e / l * lean;
    out.north = -n / l * lean;
    return out;
}

/**
 * The curtains' own clock. With the app's clock at its real pace (or standing, when it goes on at a slower one) they are where
 * the globe has them; run fast, they hurry, but only as far as an eye can follow; another moment, another picture.
 */
export function createLife() {
    let own = 0, last = NaN;
    return {
        /** Seconds within a cycle of AURORA_PERIOD_S. */
        get s() { return own; },
        /** The phase for shaders/aurora.glsl.js (uAur.y). */
        get phase() { return own / AURORA_PERIOD_S; },
        /**
         * @param {number} tMs simulated time
         * @param {number} dt real seconds since the last frame
         * @param {number} rate simulated seconds per second, 0 while the clock stands
         * @returns {number} how many seconds they have lived on, NaN after a jump
         */
        step(tMs, dt, rate) {
            const t = tMs / 1000, gone = t - last, r = Math.abs(rate);
            last = t;
            const wrap = (v) => v - Math.floor(v / AURORA_PERIOD_S) * AURORA_PERIOD_S;
            if (!Number.isFinite(gone) || Math.abs(gone) > 20 + 3 * r * Math.max(dt, 0.1)) { own = wrap(Number.isFinite(t) ? t : 0); return NaN; }
            const by = r > 1.01 ? Math.sign(rate) * dt * (1 + 7 * Math.log10(r)) : gone || dt * 0.7;
            own = wrap(own + by);
            return by;
        },
    };
}

// ---- the globe's arcs once more, for the light they give (shaders/aurora.glsl.js: the same formulas) ----

const fract = (x) => x - Math.floor(x);
export function hash12(x, y) {
    let a = fract(x * 0.1031), b = fract(y * 0.1031), c = a;
    const d = a * (b + 33.33) + b * (c + 33.33) + c * (a + 33.33);
    a += d; b += d; c += d;
    return fract((a + b) * c);
}
export function periodic(x, n, seed) {
    const t = fract(x) * n, i = Math.floor(t), f = t - i, a = hash12(i % n, seed), b = hash12((i + 1) % n, seed);
    return a + (b - a) * f * f * (3 - 2 * f);
}

/**
 * The column's strength over a unit vector of the scene frame, about 1 on a bright arc: aurStrength() without its rays, and with the ground's darker gaps.
 * @param {ArrayLike<number>} n
 * @param {import('./geomag.js').Aurora} aur
 * @param {number} ph the phase
 * @param {number} [glow] how much of the formless glow before and between the arcs counts
 */
export function strengthAt(n, aur, ph, glow = 1) {
    magCoords(n, aur, MC);
    const { eqDeg, poleDeg } = ovalAt(aur, MC.mltH), u = (Math.abs(MC.magLatDeg) - eqDeg) / Math.max(poleDeg - eqDeg, 1);
    if (u < -1 || u > 1.3) return 0;
    const x = MC.mltH / 24, sect = 0.5 + 0.5 * Math.cos((MC.mltH - 23) * Math.PI / 12);
    const fold = periodic(x + 3 * ph, 24, 1) * 0.6 + periodic(x - 5 * ph, 37, 2) * 0.4;
    let arcs = 0;
    for (let k = 0; k < 3; k++) {
        const d = (u - 0.15 - 0.32 * k - 0.4 * (fold - 0.5) - 0.14 * (periodic(x + (11 - 6 * k) * ph, 53 + 31 * k, 20 + k) - 0.5)) / (0.045 + 0.02 * k);
        arcs += smooth(0.3, 0.85, periodic(x + (7 + 4 * k) * ph, 9 + 5 * k, 3 + k)) * Math.exp(-d * d);
    }
    const band = smooth(-0.2, 0.08, u) * (1 - smooth(0.75, 1.15, u)), patch = 0.3 + 0.7 * smooth(0.2, 0.8, periodic(x - 2 * ph, 7, 8));
    return (band * patch * (0.04 * glow + 1.1 * arcs) + 0.1 * glow * smooth(-0.7, 0, u) * (1 - smooth(0, 0.4, u))) * (0.18 + 0.82 * sect * sect);
}

const RINGS = [[14, 8], [32, 8], [54, 6], [78, 3]], AT = new Float64Array(3);
/** The strength (natural skies, before the air has its share) toward an altitude and azimuth (radians). */
function toward(obs, aur, ph, alt, az, glow) {
    const s = Math.sin(alt), c = Math.cos(alt), far = Math.sqrt(s * s + 2 * 0.0173 + 0.0003) - s, e = Math.sin(az) * c * far, no = Math.cos(az) * c * far, up = 1 + s * far;
    for (let k = 0; k < 3; k++) AT[k] = (obs.eastS[k] * e + obs.northS[k] * no + obs.upS[k] * up) / 1.0173;
    return Math.min(1.0173 / Math.max(up * s + Math.hypot(e, no) * c, 0.2), 4) * strengthAt(AT, aur, ph, glow);
}
/**
 * The light it throws on level ground, in the picture's units: the mean of what is seen over the sky, the high parts counting
 * for more, and not all of it, so that the night stays one. Eyes are quicker with its colour than with its form: a storm greens the snow, a quiet arc never.
 * @param {{posS:ArrayLike<number>, upS:ArrayLike<number>, northS:ArrayLike<number>, eastS:ArrayLike<number>, sunAltDeg:number}} obs
 * @param {import('./geomag.js').Aurora} aur
 * @param {number} ph the phase
 * @param {number} zenithR the sky's own brightness overhead (snap.skyglow.zenithR)
 * @param {number[]} out r, g, b
 */
export function landLight(obs, aur, ph, zenithR, out) {
    const G = GROUND[aur.activity] ?? GROUND.typical, R = Math.max(zenithR, 0.3) + twilightR(obs.sunAltDeg), dark = eveningDark(obs.sunAltDeg);
    let sum = 0, all = 0;
    if (dark > 0) for (const [alt, n] of RINGS) {
        const w = Math.sin(alt * DEG) * Math.cos(alt * DEG) / n;
        for (let i = 0; i < n; i++) {
            sum += w * shown(G.kr * toward(obs, aur, ph, alt * DEG, (i + 0.5) / n * 2 * Math.PI, 1), R);
            all += w;
        }
    }
    const l = 0.85 * dark * sum / (all || 1);
    out[0] = (0.08 + 0.06 * G.storm) * l;
    out[1] = l;
    out[2] = 0.20 * l;
    return out;
}

/**
 * How plainly its curtains stand out where one looks, in steps of a screen's 255: what of it can be seen to move. (The glow has no
 * form, and nobody sees it go.) As landLight; `sees`: is a direction (altitude, azimuth, degrees) in the picture and above the houses?
 */
export function curtainsAt(obs, aur, ph, zenithR, sees) {
    const G = GROUND[aur.activity] ?? GROUND.typical, R = Math.max(zenithR, 0.3) + twilightR(obs.sunAltDeg), dark = eveningDark(obs.sunAltDeg), lum = (x) => Math.pow(SHOW * Math.pow(x, 0.6), 1 / 2.2);
    let most = 0;
    if (dark > 0) for (let alt = 2; alt < 90; alt *= 1.2) {
        const z = Math.sin(alt * DEG), air = Math.exp(0.105 - 0.105 / (z + 0.025 * Math.exp(-11 * z)));
        for (let az = 0; az < 360; az += 15) if (sees(alt, az)) most = Math.max(most, air * toward(obs, aur, ph, alt * DEG, az * DEG, 0));
    }
    return 255 * dark * (lum(R + G.kr * most) - lum(R));
}
