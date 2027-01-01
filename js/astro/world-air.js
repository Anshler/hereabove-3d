/**
 * The air of the other worlds as one stands in it (pure): how thick it is, what floats in it, how it dims and reddens what shines through it,
 * and how bright the sky is for a Sun at some height. The shaders (render/shaders/world-sky.glsl.js) are fed from the same table and use
 * the same formulas, so what is tested here is what is drawn.
 *
 * Each world's air is a few layers that thin out with height as exp(-z/H): the gas, which scatters as Rayleigh found, hazes, which throw
 * light forward and swallow some of it, and absorbers alone (methane's red). `tau` is a layer's vertical optical depth above the eye in red,
 * green and blue (680, 550, 440 nm), `w` how much of what it catches it scatters on, `g`/`back`/`mix` its phase function (two Henyey-Greenstein lobes).
 *
 * Measured, or worked out from what is measured:
 *  - Gas: pressure, temperature, gravity and composition give the column P/(m·g) and the scale height RT/(μg). Jupiter: Galileo probe (Seiff et al. 1998;
 *    von Zahn et al. 1998, 13.6 % helium); Saturn, Uranus, Neptune: Voyager radio occultations (Lindal 1992), temperatures at 1 bar 134, 76 and 72 K. Rayleigh cross
 *    sections: H2 8.14e-45 cm² cm⁴/λ⁴ (Dalgarno & Williams 1962), CO2 about 2.5 times nitrogen's (Sneep & Ubachs 2005).
 *  - Methane: 2.3 % of the gas on Uranus and about 4 % on Neptune below its cloud, much less above it (Lindal 1992; Sromovsky et al. 2011); its
 *    bands at 619 and 727 nm, and the weak ones at 543 and 576, after Karkoschka & Tomasko (2010), here one number for all of the red and one for the green.
 *    On Jupiter there is a tenth of that; on a twilight's long way it still takes some red out, as ozone does on the Earth, and the sky overhead turns blue.
 *  - Mars: 6.1 mbar of CO2; dust of optical depth about 0.5 in clear seasons, which scatters 0.97 of the red and 0.76 of the blue
 *    (Tomasko et al. 1999, Lemmon et al. 2015). Its dome is an older, separate fit (shaders/mars.glsl.js); only the extinction comes from here.
 *  - Venus: 92 bar of CO2 at 735 K. Its gas alone scatters once a kilometre in the green, which is why the Veneras saw the ground fade
 *    within a few kilometres (Moroz 2002); above, clouds of optical depth 25 to 35 (Knollenberg & Hunten 1980).
 *
 * Educated guesses, chosen so that the sky looks as the planet's clouds do from outside: all hazes of the giants about their cloud tops (Cassini
 * and Voyager fits range over an order of magnitude with the latitude: West et al. 2004, 2009; Irwin et al. 2022), and that the air above is free of
 * clouds: nobody has ever taken a picture there.
 *
 * @module astro/world-air
 */

/** @typedef {{H:number, tau:number[], w:number[], g:number, back:number, mix:number, ray:boolean}} AirLayer H in km */
const gas = (H, green, w = [1, 1, 1]) => Object.freeze({ H, tau: Object.freeze([0.428 * green, green, 2.44 * green]), w: Object.freeze(w), g: 0, back: 0, mix: 1, ray: true });
const haze = (H, tau, w, g, back = -0.3, mix = 0.9) => Object.freeze({ H, tau: Object.freeze(tau), w: Object.freeze(w), g, back, mix, ray: false });
const NONE = haze(1, [0, 0, 0], [0, 0, 0], 0);

/**
 * `bar`, `tempK`: where one stands; `R`: the planet's radius there (km); `layers`: always three (the shaders' arrays); `made`: of what, for the docs and cards;
 * `key`: how bright a picture of the day's sky is to come out; `night`: what is left of the light when the Sun is long gone (starlight, the glow of the air; on Saturn the rings, which stand in the Sun all night);
 * `deep`: the colour of what one sees looking down through the gaps.
 */
export const AIR = Object.freeze({
    venus: Object.freeze({ R: 6051.8, bar: 92, tempK: 735, made: 'CO2 96.5 %, N2 3.5 %', layers: Object.freeze([gas(15.9, 15.6), NONE, NONE]), key: 0.3, night: 0 }),
    mars: Object.freeze({ R: 3389.5, bar: 0.0061, tempK: 210, made: 'CO2 95 %, N2 2.8 %, Ar 2 %', layers: Object.freeze([gas(11.1, 0.0022), haze(11, [0.5, 0.5, 0.48], [0.97, 0.93, 0.76], 0.68), NONE]), key: 0.3, night: 0 }),
    jupiter: Object.freeze({
        R: 71492, bar: 1, tempK: 165, made: 'H2 86 %, He 13.6 %, CH4 0.2 %, NH3',
        layers: Object.freeze([gas(24, 0.082), haze(14, [0.11, 0.125, 0.155], [0.995, 0.975, 0.90], 0.72), haze(24, [0.0085, 0.002, 0], [0, 0, 0], 0)]), key: 0.24, night: 6e-6,
    }),
    saturn: Object.freeze({
        R: 60268, bar: 1, tempK: 134, made: 'H2 88 %, He 12 %, CH4 0.45 %, NH3',
        layers: Object.freeze([gas(50, 0.21), haze(38, [0.27, 0.31, 0.42], [0.998, 0.962, 0.80], 0.70), haze(110, [0.03, 0.04, 0.06], [0.99, 0.95, 0.8], 0.6)]), key: 0.42, night: 2.2e-3,
    }),
    uranus: Object.freeze({
        R: 25559, bar: 1, tempK: 76, made: 'H2 83 %, He 15 %, CH4 2.3 %',
        layers: Object.freeze([gas(27, 0.19), haze(22, [0.16, 0.17, 0.18], [0.90, 0.985, 0.97], 0.60), haze(20, [0.26, 0.100, 0.006], [0, 0, 0], 0)]), key: 0.42, night: 4e-6,
    }),
    neptune: Object.freeze({
        R: 24764, bar: 1, tempK: 72, made: 'H2 80 %, He 19 %, CH4 about 4 %',
        layers: Object.freeze([gas(20, 0.15), haze(16, [0.06, 0.06, 0.06], [0.85, 0.96, 0.98], 0.65), haze(17, [0.42, 0.170, 0.008], [0, 0, 0], 0)]), key: 0.26, night: 4e-6,
    }),
});

/** Is there air at all, overhead, that one sees by? */
export const hasAir = (id) => Object.hasOwn(AIR, id);

const DEG = Math.PI / 180;
/** Magnitudes an optical depth of one takes. */
const MAG = 2.5 / Math.LN10;

/** What the air takes, magnitudes per airmass in red, green and blue (astro/bodies.js worldTraits `ext`), or null where there is none. */
export function extinctionOf(id) {
    const a = AIR[id];
    return a ? [0, 1, 2].map((c) => MAG * a.layers.reduce((s, l) => s + l.tau[c], 0)) : null;
}

/** How many times as long as straight up the way out is, for X scale heights of radius: Chapman's function by way of erfcx (Ren & MacKenzie 2007), within 1 %. mu ≥ 0. */
const outward = (X, mu) => { const x = mu * Math.sqrt(Math.PI * X / 2); return Math.sqrt(Math.PI * X / 2) * 2.7889 / (1.7889 * x + Math.sqrt(x * x + 2.7889 ** 2)); };
/**
 * How many times its vertical depth a layer's slant path has, outward from height `z`, downward past the limb too. Huge where the way goes through the planet.
 * @param {number} R planet's radius (km) @param {number} H scale height (km) @param {number} z height (km) @param {number} mu cosine of the angle from the zenith
 */
export function slant(R, H, z, mu) {
    const X = (R + z) / H, here = Math.exp(-z / H);
    if (mu >= 0) return outward(X, mu) * here;
    const low = Math.sqrt(Math.max(1 - mu * mu, 0)) * X;
    return Math.max(2 * outward(low, 0) * Math.exp(Math.min(R / H - low, 60)) - outward(X, -mu) * here, 0);
}

/** What comes through from outside along a direction: red, green, blue, 0…1. */
export function through(id, z, mu, out = [1, 1, 1]) {
    const a = AIR[id];
    out[0] = out[1] = out[2] = 0;
    if (a) for (const l of a.layers) { const s = slant(a.R, l.H, z, mu); for (let c = 0; c < 3; c++) out[c] += l.tau[c] * s; }
    for (let c = 0; c < 3; c++) out[c] = Math.exp(-Math.min(out[c], 700));
    return out;
}

const hg = (g, c) => (1 - g * g) / Math.pow(Math.max(1 + g * g - 2 * g * c, 1e-4), 1.5);
/** A layer's phase function, its mean over all directions 1. */
export const phase = (l, c) => (l.ray ? 0.75 * (1 + c * c) : l.mix * hg(l.g, c) + (1 - l.mix) * hg(l.back, c));

const STEPS = 28;
/**
 * Light scattered more than once, as a fit: it has lost its direction, comes the easier the more air there is (`gain` times 1 − exp(−depth)), and reaches a point
 * from above, where the Sun still shines when it has set below: so its way is the slant one from `up` scale heights higher, and it loses only part (`k`) of what the straight beam does there.
 */
export const AGAIN = Object.freeze({ k: 0.42, gain: 0.62, up: 1.7 });
/** How much of it a world's air gives, by colour. */
export const againOf = (id) => [0, 1, 2].map((c) => AGAIN.gain * (1 - Math.exp(-AIR[id].layers.reduce((s, l) => s + l.tau[c] * l.w[c], 0))));

const ROUND = [[75, 0, 0.9], [35, 60, 1], [35, 140, 1], [10, 15, 0.5], [10, 90, 0.7], [10, 170, 0.5]], lastMean = { id: '', alt: NaN, c: [0, 0, 0] };
/**
 * How bright the sky is on the mean of all directions, clouds below giving back half: the low air, which the Sun no longer reaches, still scatters that, so at dusk the
 * horizon is never black.
 */
export function meanSky(id, sunAltDeg) {
    const m = lastMean;
    if (m.id === id && m.alt === sunAltDeg) return m.c;
    const sum = [0, 0, 0], one = [0, 0, 0], none = [0, 0, 0];
    let all = 0;
    for (const [alt, az, w] of ROUND) { march(id, alt, az, sunAltDeg, none, one); all += w; for (let c = 0; c < 3; c++) sum[c] += w * one[c]; }
    m.id = id;
    m.alt = sunAltDeg;
    m.c = sum.map((v) => 0.75 * v / all);
    return m.c;
}

/**
 * The light scattered into the eye from a direction, sunlight on a white wall being 1.
 * @param {string} id @param {number} altDeg of the look @param {number} azDeg from the Sun @param {number} sunAltDeg @param {number[]} [out]
 */
export function skyAt(id, altDeg, azDeg, sunAltDeg, out = [0, 0, 0]) {
    out[0] = out[1] = out[2] = 0;
    return AIR[id] ? march(id, altDeg, azDeg, sunAltDeg, meanSky(id, sunAltDeg), out) : out;
}
function march(id, altDeg, azDeg, sunAltDeg, mean, out) {
    const a = AIR[id], T = [1, 1, 1], mu = Math.sin(altDeg * DEG), ch = Math.cos(altDeg * DEG), ms = Math.sin(sunAltDeg * DEG), cs = Math.cos(sunAltDeg * DEG);
    out[0] = out[1] = out[2] = 0;
    const Hm = Math.max(...a.layers.filter((l) => l.tau[1] > 0).map((l) => l.H)), cosS = mu * ms + ch * cs * Math.cos(azDeg * DEG), H0 = a.layers[0].H;
    // (As far as eight scale heights reach.)
    const far = -a.R * mu + Math.sqrt(a.R * a.R * mu * mu + 2 * a.R * 8 * Hm + 64 * Hm * Hm), dep = [0, 0, 0], more = againOf(id), up = AGAIN.up * H0, U = [1, 1, 1];
    for (let i = 0, t0 = 0; i < STEPS; i++) {
        const t1 = far * ((i + 1) / STEPS) ** 2, t = (t0 + t1) / 2, dt = t1 - t0;
        t0 = t1;
        const r = Math.sqrt(a.R * a.R + t * t + 2 * a.R * t * mu), z = r - a.R, low = Math.exp(-Math.max(z, 0) / (2 * H0));
        through(id, z, (a.R * ms + t * cosS) / r, T);
        through(id, z + up, (a.R * ms + t * cosS) / r, U);
        for (let c = 0; c < 3; c++) {
            let d = 0, s = 0, all = 0;
            for (const l of a.layers) { const k = l.tau[c] / l.H * Math.exp(-z / l.H); d += k; s += k * l.w[c] * phase(l, cosS); all += k * l.w[c]; }
            out[c] += ((s * T[c] + all * more[c] * Math.pow(U[c], AGAIN.k)) / 4 + all * mean[c] * low) * dt * Math.exp(-dep[c] - d * dt / 2);
            dep[c] += d * dt;
        }
    }
    return out;
}

const LUM = [0.2126, 0.7152, 0.0722], looks = [[4, 0], [4, 90], [25, 0], [25, 120], [60, 60]];
/** How bright the sky is on the whole toward the Sun's side, where one looks at dusk. */
export function skyLight(id, sunAltDeg) {
    let sum = 0;
    const c = [0, 0, 0];
    for (const [alt, az] of looks) { skyAt(id, alt, az, sunAltDeg, c); sum += Math.log(1e-9 + c[0] * LUM[0] + c[1] * LUM[1] + c[2] * LUM[2]); }
    return Math.exp(sum / looks.length);
}

/** The eye gives back this much of what is missing (as a power), down to a full night. */
const ADAPTS = 0.87;
const curves = {};
/** What the sky's light is multiplied with to be looked at, by the Sun's height: worked out degree by degree as it is asked for. */
export function exposureAt(id, sunAltDeg) {
    const a = AIR[id];
    if (!a) return 1;
    const t = curves[id] ??= { at: new Float64Array(112), day: Math.pow(skyLight(id, 45), 1 - ADAPTS) };
    const one = (i) => (t.at[i] ||= a.key / Math.pow(skyLight(id, i - 20) + a.night, ADAPTS) / t.day);
    const x = Math.min(110.999, Math.max(0, sunAltDeg + 20)), i = Math.floor(x);
    return one(i) * Math.pow(one(i + 1) / one(i), x - i);
}
