/**
 * The sky view's horizon (the 'landscape' layer): one profile per place, shared by everything that
 * asks "is it behind the skyline?" — the lens flare, body picking and the labels — so nothing
 * disagrees with what is drawn.
 *
 * With map data the skyline is the real one, from geo/scenery.js (setSkyline: terrain and buildings
 * seen from the eye height). Without it the ground is plain: flat, with open water (`water`, sampled
 * by the caller from the ocean mask the globe already loads) in the sectors that look out over it.
 * Nothing on Earth is invented. Mars has no map data here: its low far ridge comes from periodic
 * noise seeded by the place (horizonSeed), at most FAR_RIDGE_MAX_DEG high.
 * The almanac, the Sky panel and the bodies' `above` flags keep the mathematical horizon (altitude
 * 0); with the layer off the sky view does too.
 *
 * Sample i lies at azimuth i·360°/HORIZON_SAMPLES (from north through east). Between samples the
 * profile is linear, in GLSL (ground.glsl.js horizonAt) exactly as in horizonAltDeg.
 *
 * Pure: no DOM, no three.js. Building allocates (a few small arrays per observer change); the
 * queries do not.
 * @module geo/horizon
 */
import { refractionDeg } from '../astro/photometry.js';

/** Azimuth samples around the horizon (0.18° apart, enough for roof steps; 2048 is WebGL2's minimum texture width). */
export const HORIZON_SAMPLES = 2048;
/** Highest point of Mars's far ridge, degrees. */
export const FAR_RIDGE_MAX_DEG = 0.5;
/** Sea detection: azimuth sectors, and the distances (km) sampled along each. */
export const SEA_SECTORS = 64;
const SEA_DIST_KM = [6, 10, 15, 22, 30];
const KM_PER_DEG = 111.195;
const DEG = Math.PI / 180;

const clamp = (x, a, b) => Math.min(b, Math.max(a, x));
const smooth = (a, b, x) => { const t = clamp((x - a) / (b - a), 0, 1); return t * t * (3 - 2 * t); };

/**
 * @typedef {object} HorizonProfile
 * @property {number} n samples (HORIZON_SAMPLES)
 * @property {Float32Array} far far-ridge altitude per sample (Mars), degrees
 * @property {Float32Array} sea water fraction per sample, 0…1
 * @property {Float32Array} alt the silhouette, degrees (what every test reads): the ridge, or the real skyline
 * @property {boolean} enabled the layer is on: queries return the profile, otherwise 0
 * @property {number} version bumped by every build
 * @property {number} latDeg
 * @property {number} lonDeg
 * @property {number} seaFrac share of the horizon that is sea, 0…1
 */

/**
 * An empty (flat, disabled) profile.
 * @returns {HorizonProfile}
 */
export function createHorizon() {
    const n = HORIZON_SAMPLES;
    return {
        n,
        far: new Float32Array(n),
        sea: new Float32Array(n),
        alt: new Float32Array(n),
        enabled: false,
        version: 0,
        latDeg: NaN,
        lonDeg: NaN,
        seaFrac: 0,
    };
}

/**
 * 32-bit seed of a place rounded to 0.1° (longitude wrapped, so 180° and −180° agree).
 * @param {number} latDeg
 * @param {number} lonDeg
 * @returns {number} uint32
 */
export function horizonSeed(latDeg, lonDeg) {
    const a = Math.round(clamp(Number(latDeg) || 0, -90, 90) * 10);
    const b = Math.round(((((Number(lonDeg) || 0) + 180) % 360 + 360) % 360) * 10) % 3600;
    let h = Math.imul(a + 0x9e3779b9, 0x85ebca6b) ^ Math.imul(b + 0x632be5ab, 0xc2b2ae35);
    h ^= h >>> 16; h = Math.imul(h, 0x7feb352d);
    h ^= h >>> 15; h = Math.imul(h, 0x846ca68b);
    h ^= h >>> 16;
    return h >>> 0;
}

/** mulberry32: a small, fast, well-mixed PRNG; returns [0, 1). */
function prng(seed) {
    let s = seed >>> 0;
    return () => {
        s = (s + 0x6d2b79f5) >>> 0;
        let t = s;
        t = Math.imul(t ^ (t >>> 15), t | 1);
        t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
        return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
    };
}

/** Periodic 1-D value-noise fBm around the circle into out (about −1…1). */
function periodicFbm(rand, out, baseCells, octaves) {
    const n = out.length;
    out.fill(0);
    let amp = 1, norm = 0, m = baseCells;
    for (let o = 0; o < octaves; o++) {
        const lat = new Float64Array(m);
        for (let k = 0; k < m; k++) lat[k] = rand() * 2 - 1;
        for (let i = 0; i < n; i++) {
            const x = (i * m) / n;
            const i0 = Math.floor(x);
            const f = x - i0;
            const u = f * f * (3 - 2 * f);
            const a = lat[i0 % m], b = lat[(i0 + 1) % m];
            out[i] += amp * (a + (b - a) * u);
        }
        norm += amp;
        amp *= 0.5;
        m *= 2;
    }
    for (let i = 0; i < n; i++) out[i] /= norm;
}

/**
 * Water fraction per sea sector (SEA_SECTORS, sector s at azimuth s·360°/SEA_SECTORS): the mean of
 * `water` at 6, 10, 15, 22 and 30 km out (the far ground is what meets the sky), through
 * smooth(0.45, 0.8, ·), then a [1 2 1] circular blur.
 * @param {number} latDeg
 * @param {number} lonDeg
 * @param {(latDeg:number, lonDeg:number) => number} water 0 land … 1 water
 * @param {Float64Array} [out]
 * @returns {Float64Array}
 */
export function seaSectors(latDeg, lonDeg, water, out = new Float64Array(SEA_SECTORS)) {
    const S = out.length;
    const raw = new Float64Array(S);
    const cl = Math.max(Math.cos(latDeg * DEG), 0.05);
    for (let s = 0; s < S; s++) {
        const az = (s * 360) / S * DEG;
        let sum = 0;
        for (const d of SEA_DIST_KM) {
            const la = clamp(latDeg + (d / KM_PER_DEG) * Math.cos(az), -90, 90);
            const lo = lonDeg + ((d / KM_PER_DEG) * Math.sin(az)) / cl;
            let w = 0;
            try { w = Number(water(la, lo)); } catch { w = 0; }
            sum += Number.isFinite(w) ? clamp(w, 0, 1) : 0;
        }
        raw[s] = smooth(0.45, 0.8, sum / SEA_DIST_KM.length);
    }
    for (let s = 0; s < S; s++) out[s] = 0.25 * raw[(s + S - 1) % S] + 0.5 * raw[s] + 0.25 * raw[(s + 1) % S];
    return out;
}

/**
 * Builds the plain ground's profile for a place into `out` (see the module notes).
 * @param {HorizonProfile} out
 * @param {number} latDeg
 * @param {number} lonDeg
 * @param {{water?:((latDeg:number, lonDeg:number) => number)|null, ridge?:boolean}} [ctx] `ridge`: Mars
 * @returns {HorizonProfile} out
 */
export function buildHorizon(out, latDeg, lonDeg, ctx = {}) {
    const n = out.n;
    if (ctx.ridge) {
        const rand = prng(horizonSeed(latDeg, lonDeg)), fbm = new Float64Array(n);
        periodicFbm(rand, fbm, 5, 6);
        const relief = 0.16 + 0.30 * rand();
        for (let i = 0; i < n; i++) out.far[i] = clamp(relief * (0.55 + 0.75 * fbm[i]), 0.02, FAR_RIDGE_MAX_DEG);
    } else {
        out.far.fill(0);
    }
    out.sea.fill(0);
    let seaSum = 0;
    if (typeof ctx.water === 'function') {
        const sec = seaSectors(latDeg, lonDeg, ctx.water);
        const S = sec.length;
        for (let i = 0; i < n; i++) {
            const x = (i * S) / n;
            const s0 = Math.floor(x);
            const v = sec[s0 % S] + (sec[(s0 + 1) % S] - sec[s0 % S]) * (x - s0);
            out.sea[i] = v;
            seaSum += v;
        }
    }
    out.alt.set(out.far);
    out.latDeg = latDeg;
    out.lonDeg = lonDeg;
    out.seaFrac = seaSum / n;
    out.version++;
    return out;
}

/**
 * Replaces the silhouette with the real skyline (geo/scenery.js skyline), or puts the plain one
 * back for null.
 * @param {HorizonProfile} h
 * @param {Float32Array|null} altDeg HORIZON_SAMPLES values
 */
export function setSkyline(h, altDeg) {
    h.alt.set(altDeg ?? h.far);
    h.version++;
}

/**
 * The silhouette's altitude at an azimuth, linear between samples; 0 (the mathematical horizon)
 * when the profile is disabled or missing.
 * @param {HorizonProfile|null|undefined} h
 * @param {number} azDeg from north through east
 * @returns {number} degrees
 */
export function horizonAltDeg(h, azDeg) {
    if (!h || !h.enabled || !Number.isFinite(azDeg)) return 0;
    const n = h.n;
    let x = (azDeg / 360) * n;
    x -= Math.floor(x / n) * n;
    const i0 = Math.floor(x);
    const f = x - i0;
    const a = h.alt[i0 % n], b = h.alt[(i0 + 1) % n];
    return a + (b - a) * f;
}

/** A skyline this high on average (degrees) across the view is a wall in the face. */
const WALL_DEG = 26;

/**
 * Where to look from a street: `azDeg` when the view that way is open, else the nearest direction
 * along which the skyline is low (down the street, across the square).
 * @param {HorizonProfile|null|undefined} h
 * @param {number} azDeg
 * @returns {number} degrees, 0…360
 */
export function openAzimuth(h, azDeg) {
    if (!h || !h.enabled) return azDeg;
    const mean = (az) => { let s = 0; for (let d = -24; d <= 24; d += 3) s += horizonAltDeg(h, az + d); return s / 17; };
    if (mean(azDeg) <= WALL_DEG) return azDeg;
    let best = azDeg, low = Infinity;
    for (let d = 0; d <= 180; d += 5) {
        for (const az of [azDeg + d, azDeg - d]) {
            const s = mean(az) + 0.12 * d;
            if (s < low) { low = s; best = az; }
        }
    }
    return ((best % 360) + 360) % 360;
}

/**
 * Where to look first when the Sun is low: into the fire of the sky where a street or a square opens toward it, best between
 * houses; else away from it, at façades it reaches over the roofs behind one; else down the street.
 * @param {HorizonProfile|null|undefined} h
 * @param {number} sunAz degrees @param {number} sunAlt degrees @param {number|null} [streetAz] the street one stands in runs there
 * @returns {number} degrees, 0…360
 */
export function goldenAzimuth(h, sunAz, sunAlt, streetAz = null) {
    const ramp = (a, b, x) => { const t = Math.min(1, Math.max(0, (x - a) / (b - a))); return t * t * (3 - 2 * t); };
    const off = (a, b) => Math.abs((((a - b) % 360) + 540) % 360 - 180);
    const mean = (az, from, to) => { let s = 0, n = 0; for (let d = from; d <= to; d += 3) { s += horizonAltDeg(h, az + d) + horizonAltDeg(h, az - d); n += 2; } return s / n; };
    const over = ramp(12, 0, mean(sunAz, 0, 9) - sunAlt) * ramp(0, 3, sunAlt);       // does it get in here at all?
    let best = sunAz, most = -Infinity;
    for (let az = 0; az < 360; az += 4) {
        const d = off(az, sunAz), mid = mean(az, 0, 12), open = ramp(24, 7, mid), sides = ramp(5, 22, mean(az, 18, 36));
        const s = 1.6 * open * Math.exp(-d * d / 1700) * (0.8 + 0.4 * sides) + 0.4 * open * sides + 0.8 * over * ramp(95, 140, d) * ramp(6, 20, mean(az, 0, 24)) - 0.9 * ramp(16, 45, mid)
            + (streetAz === null ? 0 : 0.5 * Math.exp(-(off(az, streetAz) ** 2) / 250) * (0.4 + 0.6 * open));
        if (s > most) { most = s; best = az; }
    }
    return ((best % 360) + 360) % 360;
}

/**
 * Azimuth of a direction (degrees from north through east, 0…360); 0 at the zenith and nadir.
 * @param {ArrayLike<number>} d
 * @param {ArrayLike<number>} north
 * @param {ArrayLike<number>} east
 * @returns {number}
 */
export function azimuthDeg(d, north, east) {
    const y = d[0] * east[0] + d[1] * east[1] + d[2] * east[2];
    const x = d[0] * north[0] + d[1] * north[1] + d[2] * north[2];
    if (x === 0 && y === 0) return 0;
    const a = Math.atan2(y, x) / DEG;
    return a < 0 ? a + 360 : a;
}

/**
 * How far below eye level the sea's edge lies from `m` metres above it, in degrees: 1.8 from 3700 m. (The Earth's curvature
 * less the standard refraction, as the terrain mesh is curved: geo/scenery.js DROP.)
 */
export const dipDeg = (m) => (m > 0 ? 2 * Math.sqrt(m / (2 * (7 / 6) * 6371008)) / DEG : 0);

/**
 * How far a direction clears the silhouette as the sky view draws it: its altitude lifted by
 * k·refraction (liftByRefraction) minus the profile's altitude at its azimuth. Negative means
 * hidden by the ground or the landscape.
 * @param {HorizonProfile|null|undefined} h
 * @param {ArrayLike<number>} d unit direction
 * @param {ArrayLike<number>} up
 * @param {ArrayLike<number>} north
 * @param {ArrayLike<number>} east
 * @param {number} [k=1] refraction strength (the view blend)
 * @returns {number} degrees
 */
export function clearanceDeg(h, d, up, north, east, k = 1) {
    const s = clamp(d[0] * up[0] + d[1] * up[1] + d[2] * up[2], -1, 1);
    const alt = Math.asin(s) / DEG;
    const app = alt + (k > 0 ? k * refractionDeg(alt) : 0);
    return app - (h && h.enabled ? horizonAltDeg(h, azimuthDeg(d, north, east)) : 0);
}
