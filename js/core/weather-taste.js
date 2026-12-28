/**
 * Weather to taste: a made-up sample for the sky view when somebody would rather see this street in rain or under
 * snow. The real weather stays the default; anything else is marked on screen as imagined and stays out of links
 * unless it is shared on purpose (`wx=`). The temperature, humidity and wind keep to the real ones where they fit.
 *
 * And what is usual: a place's temperature by season, the winter behind a few days of real weather.
 *
 * Pure.
 * @module core/weather-taste
 */
import { N_ } from './i18n.js';

/** [id, name] in menu order (English; t() where shown). */
export const TASTES = Object.freeze([
    ['real', N_('Real weather')], ['clear', N_('Clear sky')], ['broken', N_('Broken clouds')], ['overcast', N_('Overcast')],
    ['rain', N_('Rain')], ['storm', N_('Thunderstorm')], ['snow', N_('Snow')], ['fog', N_('Fog')],
].map((x) => Object.freeze(x)));

/** The real weather's first day (the archive's, UTC days since 1970), and how many days ahead a forecast goes (geo/weather.js). */
export const FIRST_DAY = Date.UTC(1940, 0, 1) / 864e5, DAYS_AHEAD = 15;
/** '' where there is real weather for an instant, else 'before' the first record or 'ahead' of the last forecast. */
export function weatherReach(tMs, nowMs) {
    const day = Math.floor(tMs / 864e5);
    return day < FIRST_DAY ? 'before' : day > Math.floor(nowMs / 864e5) + DAYS_AHEAD ? 'ahead' : '';
}

/** WMO codes 95 to 99, and nothing else, are a thunderstorm. */
export const isStorm = (code) => code >= 95 && code <= 99;
/** @param {unknown} id @returns {boolean} */
export const isTaste = (id) => TASTES.some(([k]) => k === id);

const clamp = (x, a, b) => Math.min(b, Math.max(a, x));
export const clamp01 = (x) => clamp(x, 0, 1);
/** 0 at a … 1 at b, either way round. */
export const ramp = (a, b, x) => { const t = clamp01((x - a) / (b - a)); return t * t * (3 - 2 * t); };

/** A place's usual temperature (°C) by latitude and season, for when the real one is not known. */
export function usualTemp(latDeg, tMs) {
    const a = Math.abs(latDeg), day = (tMs / 86400000 + 10) % 365.25;     // days since the December solstice
    const season = -Math.cos(day / 365.25 * 2 * Math.PI) * (latDeg < 0 ? -1 : 1);
    return 27 - 0.0075 * a * a + season * Math.min(a, 60) * 0.22;
}

/** The largest snowflakes, across (m): single crystals in the cold, clusters round freezing; how many there are at a rate (cm/h), 0…1. */
export const flakeOf = (tempC) => 0.006 + 0.014 * ramp(-7, -0.5, tempC);
export const flakesOf = (rate, tempC) => Math.min(1, (rate / 2) ** 0.4) * (1 - 0.5 * ramp(-7, -0.5, tempC));
/** Days of frost (°C days): under 0 the water is still cooling, over it the ice is some 2.5 √ of them cm thick (Stefan); warmth takes 0.4 cm a degree and day. */
const WARM = -12;
export const frosts = (sum, T, days) => (T < 0 ? Math.min(sum - T * days, 3000) : Math.max(sum - T * days * (1 + 0.3 * Math.sqrt(Math.max(sum, 0))), WARM));
/** Seas (west, east, south, north) that freeze soon, or that the ice drifts to: the Baltic, the Gulf of St Lawrence, Hokkaido's Okhotsk coast, Vladivostok's bays, the shallow north of the Caspian, Liaodong Bay, Taganrog Bay. */
const SOON = [[14, 45, 53, 66.5], [-70, -59.6, 45.6, 52], [142.3, 145.6, 43.85, 46], [130.5, 133.2, 42.5, 43.5], [46.5, 53.5, 44.3, 47.3], [120.4, 122.4, 39.8, 41.1], [37.3, 39.5, 46.6, 47.4]];
/** How far the sea is frozen (0…1) after as many: those soon, the ocean late, where the Gulf Stream goes never. */
export const seaIce = (sum, lat, lon) => (SOON.some((b) => inBox(lat, lon, ...b)) ? ramp(90, 220, sum) : lat > 57 && lon > -30 && lon < 50 ? 0 : ramp(350, 700, sum));
/** WMO codes: snow as the rain it thaws to, and back. */
export const THAWED = { 71: 61, 73: 63, 75: 65, 77: 51, 85: 80, 86: 81 }, FROZEN = { 51: 71, 53: 71, 55: 73, 61: 71, 63: 73, 65: 75, 80: 85, 81: 86, 82: 86 };
/**
 * White frost on the ground (0…1) an hour on: damp air (hum) freezes on to ground that a clear, still night has made colder than itself;
 * the Sun takes it, and warmth, and what falls (mm). h: days since 1970; clear: 1 a cloudless calm.
 */
export function rimeAfter(rime, latDeg, lonDeg, h, T, hum, clear, fell) {
    const a = latDeg * Math.PI / 180, decl = -0.409 * Math.cos((h + 10) / 58.13), sun = Math.sin(a) * Math.sin(decl) - Math.cos(a) * Math.cos(decl) * Math.cos((h + lonDeg / 360) * 2 * Math.PI);
    const night = clear * ramp(0.05, -0.05, sun), skin = T - 3 * night;
    return clamp01(rime + 0.25 * night * ramp(0.76, 0.92, hum) * ramp(0.5, -1, skin) - 0.35 * Math.max(sun, 0) - 0.4 * Math.max(skin, 0) - fell) || 0;
}
/** Lying snow that a degree melts in a day (m): 4.5 mm of water, at 250 kg/m³. */
export const MELTS = 0.018;
/**
 * The winter before t0 where nobody has counted it, in steps of ten days, `up` metres above a place where it was `mean` °C in the days about `now` (the latitude
 * says how the year swings); 1.5 mm fall a day, and by day some of it melts a degree below freezing.
 * @returns {{snow:number, ice:number}} m of snow lying, days of frost
 */
export function winterOf(latDeg, t0, mean, now, up = 0) {
    let snow = 0, ice = WARM;
    for (let k = 24; k > 0; k--) {
        const T = mean - 0.0065 * up + (usualTemp(latDeg, t0 - (10 * k - 5) * 864e5) - usualTemp(latDeg, now) || 0);
        snow = Math.max(0, snow + (T < 1 ? 0.06 : 0) - 10 * MELTS * Math.max(T + 1, 0));
        ice = frosts(ice, T, 10);
    }
    return { snow, ice };
}
/** From how far above the place (m) snow lies, where `snowAt(up)` metres of it do. */
export function snowLine(snowAt) {
    let low = 0, high = 6000;
    for (let i = 0; i < 9; i++) { const up = (low + high) / 2; if (snowAt(up) > 0.06) high = up; else low = up; }
    return high;
}

export const inBox = (lat, lon, w, e, s, n) => lon >= w && lon <= e && lat >= s && lat <= n;
/**
 * How parched the grass is where no month is cold (0…1), on day d of the (northern) year. The rains end in October and come back in May
 * near the equator, in late June in Delhi; till then it withers, most where the monsoon rules: India, the Sahel and southern Africa,
 * Indochina, Central America, Arnhem Land.
 */
export function parched(lat, lon, d) {
    const at = (...b) => inBox(lat, lon, ...b), a = Math.abs(lat), rains = 107 + 2.3 * a, e = d > 300 ? d - 365.25 : d;
    return ramp(6, 13, a) * (at(66, 104, 5, 33) || at(-18, 52, -21, 18) || at(96, 109, 8, 16) || at(-106, -83, 8, 21) || at(113, 146, -20, -9) ? 1 : 0.35)
        * ramp(-55, 6 * Math.max(a - 13, 0), e) * ramp(rains + 33, rains, e);
}

/** What each taste is made of; `t`: the temperature it needs at most or at least. */
const RECIPES = {
    clear: { cloud: 0.04, low: 0.02, mid: 0, high: 0.04, visM: 45000, humidity: 0.5, code: 0 },
    broken: { cloud: 0.55, low: 0.42, mid: 0.12, high: 0.25, visM: 32000, humidity: 0.62, code: 2 },
    overcast: { cloud: 1, low: 0.9, mid: 0.5, high: 0.3, visM: 16000, humidity: 0.8, code: 3 },
    rain: { cloud: 1, low: 0.92, mid: 0.6, high: 0.3, visM: 8000, humidity: 0.94, rainMmH: 3.2, wet: 1, pool: 0.75, min: 4, code: 63 },
    storm: { cloud: 1, low: 0.85, mid: 0.7, high: 0.6, visM: 14000, humidity: 0.9, rainMmH: 4, wet: 1, pool: 0.8, windMs: 6, min: 14, code: 95 },
    snow: { cloud: 1, low: 1, mid: 0.6, high: 0.3, visM: 2000, humidity: 0.92, snowCmH: 1.4, snowDepthM: 0.3, windMs: 6, max: -9, code: 73 },
    fog: { cloud: 1, low: 1, mid: 0, high: 0, visM: 320, humidity: 0.99, wet: 0.35, windMs: 0.8, min: 1, max: 14, code: 45 },
};

/**
 * Fills `out` with the imagined weather, in the shape of a geo/weather.js sample.
 * @param {string} id one of TASTES but 'real'
 * @param {any} real the real sample of the moment, or null
 * @param {{latDeg:number}} at @param {number} tMs @param {any} out
 */
export function imagine(id, real, at, tMs, out) {
    const r = RECIPES[id] ?? RECIPES.clear;
    Object.assign(out, { ok: true, kind: 'imagined', rainMmH: 0, snowCmH: 0, snowDepthM: 0, wet: 0, pool: 0, windDeg: 240, windMs: 3 });
    if (real) { out.windDeg = real.windDeg; out.windMs = clamp(real.windMs, 1, 8); }
    out.tempC = clamp(real ? real.tempC : usualTemp(at.latDeg, tMs), r.min ?? -60, r.max ?? 60);
    for (const k in r) if (k !== 'min' && k !== 'max') out[k] = r[k];
    // (What the real days have left behind stays, unless it had to be made colder or warmer.)
    for (const k of ['ice', 'seaIce', 'rime']) out[k] = real && out.tempC === real.tempC ? real[k] : undefined;
    out.snowLineM = real?.snowLineM;
    return out;
}
