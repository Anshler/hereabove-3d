/**
 * What the weather does to the look of the hour (render/scenery.js HOURS) in the sky view's real surroundings. The weather
 * itself is the measured one (geo/weather.js); how it feels is ours: fog is dark and close, rain deep and rich, snow a blue,
 * empty cold, an overcast day soft and heavy. Each weather is one row of LOOKS; how much of each there is, `weigh` says.
 * Pure.
 * @module render/moods
 */
import { ramp } from '../core/weather-taste.js';

/**
 * By day and by night (blended round sunset): `expo` the whole picture's light, `bite` its contrast about middle grey, `sat` its
 * colour, all as factors of the hour's; `shade`, `light` the tints of the darks and the lights, `lift` what is added to the blacks;
 * `sky` the colour of the light from above, `sun` what is left of the Sun's; `glow` how far bright things bleed (at least); `rim` how
 * dark the edges of the picture grow; `mist` how much thicker the air is than measured.
 */
const row = (o) => ({ expo: 1, bite: 1, sat: 1, shade: [1, 1, 1], light: [1, 1, 1], lift: [0, 0, 0], sky: [1, 1, 1], sun: 1, glow: 0, rim: 0, mist: 1, ...o });
export const LOOKS = Object.freeze({
    /**
     * As a camera sees it that was waiting for this light: heavy and soft, all of it from above; damp stone, true greys, warm where they
     * look to the light and cold where not, greens gone quiet. (shade and light undo the violet and the cream the day is graded with.)
     */
    overcast: {
        day: row({ expo: 0.88, bite: 1.20, sat: 0.76, shade: [1.06, 1.09, 0.90], light: [0.94, 1.0, 1.07], sky: [1.08, 1.08, 1.04], sun: 0.35, lift: [0, -0.0004, -0.0050], glow: 0.6, rim: 0.10, mist: 1.5 }),
        night: row({ expo: 0.95 }),
    },
    /** Wet leaves and wet stone under a bright grey sky: rich and deep, green in the shade, light lying on everything; every lamp a warm hole in it. */
    rain: {
        day: row({ expo: 0.94, bite: 1.10, sat: 1.18, shade: [0.90, 1.07, 0.98], light: [0.96, 1.02, 0.99], sky: [1.14, 1.32, 1.20], glow: 0.9, rim: 0.06 }),
        night: row({ expo: 1.0, bite: 1.10, sat: 1.08, shade: [0.86, 1.0, 1.08], light: [1.03, 1.0, 0.96], glow: 1, rim: 0.08 }),
    },
    /** A dead calm, blue as the inside of ice; what little sun there is gives light and no warmth. */
    winter: {
        day: row({ expo: 0.92, bite: 1.24, sat: 0.84, shade: [0.64, 1.05, 1.16], light: [0.79, 1.00, 1.22], sky: [0.88, 1.16, 1.32], sun: 0.68, glow: 0.7, rim: 0.12, mist: 1.4 }),
        night: row({ expo: 0.95, bite: 1.08, sat: 0.90, shade: [0.62, 1.02, 1.24], light: [0.94, 1.0, 1.08], sky: [0.66, 1.0, 1.24], glow: 1 }),
    },
    /** Something is out there. Dark, colourless, the houses only shapes, the lamps on by day. */
    fog: {
        day: row({ expo: 0.55, bite: 1.15, sat: 0.85, shade: [0.90, 1.0, 1.03], light: [0.98, 1.0, 0.99], sky: [0.44, 0.48, 0.50], sun: 0.04, glow: 1, rim: 0.26, mist: 1.9 }),
        night: row({ expo: 0.74, bite: 1.18, sat: 0.90, shade: [0.82, 1.0, 1.06], light: [1.0, 1.0, 0.98], glow: 1, rim: 0.30, mist: 1.9 }),
    },
    /** The desert in the air: everything the colour of it, close and warm, the Sun a pale coin. */
    dust: {
        day: row({ expo: 0.86, sat: 0.95, shade: [1.24, 0.98, 0.62], light: [1.12, 1.0, 0.76], sky: [1.30, 1.0, 0.60], sun: 0.14, glow: 0.7, rim: 0.12 }),
        night: row({ expo: 0.9, shade: [1.10, 0.98, 0.80], sky: [1.2, 1.0, 0.7], glow: 1, rim: 0.12 }),
    },
});

/**
 * How much of each weather there is, 0…1. One hides the other: under fog nobody sees the clouds.
 * @param {{visM:number|null, humidity:number, low:number, mid:number, rainMmH:number, snowCmH:number, snowDepthM:number, tempC:number, wet:number}|null} w
 * @param {{overcast:number, rain:number, winter:number, fog:number, dust:number}} out
 */
export function weigh(w, out) {
    out.overcast = out.rain = out.winter = out.fog = out.dust = 0;
    if (!w) return out;
    const snowing = ramp(0, 0.4, w.snowCmH || 0), deck = w.low + 0.75 * w.mid * (1 - w.low);
    // (0 m is the densest fog, not a missing number. In dry air it is no water that hides the distance.)
    const thick = w.visM == null ? 0 : ramp(1800, 420, w.visM) * (1 - 0.75 * snowing), damp = ramp(0.42, 0.58, w.humidity ?? 1);
    out.fog = thick * damp;
    out.dust = thick * (1 - damp);
    out.winter = Math.max(ramp(0.004, 0.05, w.snowDepthM || 0) * (1 - ramp(3, 7, w.tempC)), snowing) * (0.55 + 0.45 * ramp(2, -5, w.tempC)) * (1 - 0.6 * out.fog);
    out.rain = (0.35 * ramp(0.3, 1, w.wet || 0) * deck + (1 - 0.35 * ramp(0.3, 1, w.wet || 0) * deck) * ramp(0, 1.2, w.rainMmH || 0)) * (1 - out.winter) * (1 - 0.7 * out.fog);
    out.overcast = ramp(0.55, 0.95, deck) * (1 - out.rain) * (1 - out.winter) * (1 - thick);
    return out;
}

/**
 * Deep winter (shaders/winter.glsl.js): `deep` 0…1, snow so thick and cold that it lies on the streets too, nobody has driven in it
 * and the walls are rimed; `fresh`, `sea`: how far still water and the sea are ice, by the days of frost (geo/weather.js), or for
 * weather made up by the cold alone; `hoar`: white frost after a clear, still, damp night; `blow`: how much snow the wind drives along the
 * ground; `dust`: ice crystals glittering in clear air; `ice`: how plainly a low Sun shows its ring. No weather, no winter.
 */
export function frostOf(w, out) {
    const T = w ? w.tempC : 9, still = w ? ramp(0.55, 0.15, w.low + 0.7 * w.mid) : 0;
    out.deep = w ? ramp(0.05, 0.16, w.snowDepthM || 0) * ramp(-1, -5, T) : 0;
    out.fresh = w?.ice ?? ramp(-4, -8, T);
    out.sea = w?.seaIce ?? ramp(-14, -20, T);
    out.hoar = w ? w.rime ?? ramp(0.5, -2, T) * ramp(0.8, 0.92, w.humidity) * ramp(4, 1.5, w.windMs || 0) * ramp(0.7, 0.2, w.low + 0.6 * w.mid) : 0;
    out.blow = w ? out.deep * ramp(w.snowCmH > 0.1 ? 2.5 : 4, 11, w.windMs || 0) : 0;
    out.dust = ramp(-9, -15, T) * still * ramp(8, 3, w ? w.windMs || 0 : 9);
    out.ice = ramp(-4, -12, T) * still * Math.max(out.dust, 0.35 + 0.65 * ramp(0.05, 0.35, w ? w.high || 0 : 0));
    return out;
}

const SCALARS = ['expo', 'bite', 'sat', 'sun', 'rim', 'mist'], COLOURS = ['shade', 'light', 'sky'];
/** A look to write into. */
export const createLook = () => ({ expo: 1, bite: 1, sat: 1, sun: 1, glow: 0, rim: 0, mist: 1, shade: [1, 1, 1], light: [1, 1, 1], sky: [1, 1, 1], lift: [0, 0, 0] });

/**
 * The look of a weather, `k` its weights (weigh), with the Sun at `alt` degrees.
 * @returns {ReturnType<createLook>} out
 */
export function lookAt(k, alt, out) {
    const day = ramp(-5, 6, alt);
    for (const s of SCALARS) out[s] = s === 'rim' ? 0 : 1;
    for (const c of COLOURS) out[c].fill(1);
    out.lift.fill(0);
    out.glow = 0;
    for (const name in LOOKS) {
        const w = k[name];
        if (!(w > 0)) continue;
        const { day: a, night: b } = LOOKS[name], at = (x, y) => y + (x - y) * day;
        for (const s of SCALARS) out[s] = s === 'rim' ? out[s] + w * at(a[s], b[s]) : out[s] * (1 + w * (at(a[s], b[s]) - 1));
        for (const c of COLOURS) for (let i = 0; i < 3; i++) out[c][i] *= 1 + w * (at(a[c][i], b[c][i]) - 1);
        for (let i = 0; i < 3; i++) out.lift[i] += w * at(a.lift[i], b.lift[i]);
        out.glow = Math.max(out.glow, w * at(a.glow, b.glow));
    }
    return out;
}

/**
 * The low Sun in fair weather, by its altitude (degrees), blended between rows; the evening's, then the morning's, which is no evening
 * run backward: cleaner, cooler and rosier. The light the burning half of the sky throws on what faces it; factors on the light from
 * overhead and on the Sun's; then the picture's light, contrast and colour, how strong the beams are, how thick the dust and mist.
 */
const GOLD = [[
    [-9, 0, 0, 0, 1, 1, 1, 1, 1, 1, 1, 1, 1, 1, 1],
    [-6, 0.04, 0.014, 0.030, 0.98, 0.94, 1.04, 1, 1, 1, 1, 1.03, 1.02, 1, 1],
    [-3.5, 0.38, 0.125, 0.170, 0.84, 0.78, 1.02, 1, 0.7, 0.5, 1.02, 1.10, 1.04, 1, 1],
    [0, 1.50, 0.480, 0.260, 0.62, 0.66, 0.98, 1.45, 0.58, 0.34, 1.05, 1.18, 1.05, 1.3, 1.05],
    [4, 1.70, 0.700, 0.360, 0.58, 0.70, 1.02, 1.40, 0.74, 0.44, 1.04, 1.20, 1.04, 1.2, 1.05],
    [9, 1.10, 0.560, 0.360, 0.66, 0.79, 1.05, 1.24, 0.86, 0.58, 1.02, 1.14, 1.03, 1.15, 1.05],
    [16, 0.95, 0.640, 0.420, 0.68, 0.80, 1.05, 1.18, 0.94, 0.76, 1.02, 1.15, 1.03, 1.15, 1.05],
    [30, 0.80, 0.690, 0.520, 0.72, 0.82, 1.06, 1.12, 0.99, 0.88, 1.03, 1.16, 1.04, 1.15, 1.05],
    [60, 0.74, 0.680, 0.560, 0.74, 0.84, 1.06, 1.10, 1, 0.91, 1.04, 1.16, 1.04, 1.15, 1.05],
], [
    [-9, 0, 0, 0, 1, 1, 1, 1, 1, 1, 1, 1, 1, 1, 1],
    [-6, 0.035, 0.016, 0.030, 0.94, 0.98, 1.06, 1, 1, 1, 1, 1.02, 1, 1, 1.15],
    [-3.5, 0.33, 0.140, 0.175, 0.82, 0.84, 1.06, 1, 0.75, 0.6, 1.02, 1.08, 1, 1, 1.15],
    [0, 1.25, 0.560, 0.400, 0.64, 0.74, 1.04, 1.25, 0.74, 0.58, 1.05, 1.16, 1, 1.2, 1.15],
    [4, 1.45, 0.840, 0.480, 0.62, 0.77, 1.06, 1.20, 0.88, 0.68, 1.03, 1.18, 1, 1.1, 1.1],
    [9, 0.90, 0.620, 0.380, 0.70, 0.84, 1.08, 1.10, 0.97, 0.84, 1.01, 1.13, 1, 1.1, 1.1],
    [16, 0.85, 0.660, 0.450, 0.70, 0.83, 1.07, 1.10, 0.98, 0.86, 1.02, 1.15, 1.02, 1.1, 1.05],
    [30, 0.80, 0.690, 0.520, 0.72, 0.82, 1.06, 1.12, 0.99, 0.88, 1.03, 1.16, 1.04, 1.15, 1.05],
    [60, 0.74, 0.680, 0.560, 0.74, 0.84, 1.06, 1.10, 1, 0.91, 1.04, 1.16, 1.04, 1.15, 1.05],
]];
/** … where the day has no share in it (Medium and Low): over at sixteen degrees. */
const LOW_ONLY = GOLD.map((rows) => [...rows.slice(0, -3), [16, 0, 0, 0, 1, 1, 1, 1, 1, 1, 1, 1, 1, 1, 1]]);
/** A low Sun's light to write into. */
export const createGold = () => ({ k: 0, glow: [0, 0, 0], sky: [1, 1, 1], key: [1, 1, 1], expo: 1, bite: 1, sat: 1, beam: 1, mist: 1 });
const eve = new Float64Array(14), morn = new Float64Array(14);
function goldRow(rows, alt, out) {
    let i = 0;
    while (i < rows.length - 2 && alt > rows[i + 1][0]) i++;
    const a = rows[i], b = rows[i + 1], u = ramp(a[0], b[0], alt);
    for (let j = 1; j < a.length; j++) out[j - 1] = a[j] + (b[j] - a[j]) * u;
}
/**
 * The low Sun's own light: nothing in rain, fog or under a deck, little over snow, which has its own.
 * @param {{overcast:number, rain:number, winter:number, fog:number}} w the weather's weights (weigh)
 * @param {number} alt of the Sun, degrees @param {number} dawn 0 evening … 1 morning
 * @param {ReturnType<createGold>} out k: how much of it there is, 0…1; all else counts it in already
 * @param {boolean} [noon] the day has its share too (High and Max): what makes a low Sun beautiful is not its orange but that light comes from one side, the shade is deep and the
 *   distance dissolves; above 16 degrees that goes on, in cream and azure. Else it ends there, and the day is lit evenly.
 */
export function goldAt(w, alt, dawn, out, noon = false) {
    const day = noon ? 1 : ramp(16, 9, alt), fair = (1 - w.overcast) * (1 - w.rain) * (1 - w.fog) * (1 - (w.dust ?? 0)) * (1 - 0.6 * w.winter) * day;
    out.k = fair * ramp(-9, -5, alt) * (noon ? 1 - 0.6 * ramp(9, 30, alt) : 1);
    const [evening, morning] = noon ? GOLD : LOW_ONLY;
    goldRow(evening, alt, eve);
    goldRow(morning, alt, morn);
    const at = (j) => eve[j] + (morn[j] - eve[j]) * dawn, one = (j) => 1 + (at(j) - 1) * fair;
    for (let i = 0; i < 3; i++) { out.glow[i] = at(i) * fair; out.sky[i] = one(3 + i); out.key[i] = one(6 + i); }
    out.expo = one(9); out.bite = one(10); out.sat = one(11); out.beam = one(12); out.mist = one(13);
    return out;
}
