/**
 * Weather to taste: a made-up sample for the sky view when somebody would rather see this street in rain or under
 * snow. The real weather stays the default; anything else is marked on screen as imagined and stays out of links
 * unless it is shared on purpose (`wx=`). The temperature, humidity and wind keep to the real ones where they fit.
 *
 * Pure.
 * @module core/weather-taste
 */
import { N_ } from './i18n.js';

/** [id, name] in menu order (English; t() where shown). */
export const TASTES = Object.freeze([
    ['real', N_('Real weather')], ['clear', N_('Clear sky')], ['broken', N_('Broken clouds')], ['overcast', N_('Overcast')],
    ['rain', N_('Rain')], ['snow', N_('Snow')], ['fog', N_('Fog')],
].map((x) => Object.freeze(x)));

/** @param {unknown} id @returns {boolean} */
export const isTaste = (id) => TASTES.some(([k]) => k === id);

const clamp = (x, a, b) => Math.min(b, Math.max(a, x));

/** A place's usual temperature (°C) by latitude and season, for when the real one is not known. */
export function usualTemp(latDeg, tMs) {
    const a = Math.abs(latDeg), day = (tMs / 86400000 + 10) % 365.25;     // days since the December solstice
    const season = -Math.cos(day / 365.25 * 2 * Math.PI) * (latDeg < 0 ? -1 : 1);
    return 27 - 0.0075 * a * a + season * Math.min(a, 60) * 0.22;
}

/** What each taste is made of; `t`: the temperature it needs at most or at least. */
const RECIPES = {
    clear: { cloud: 0.04, low: 0.02, mid: 0, high: 0.04, visM: 45000, humidity: 0.5, code: 0 },
    broken: { cloud: 0.55, low: 0.42, mid: 0.12, high: 0.25, visM: 32000, humidity: 0.62, code: 2 },
    overcast: { cloud: 1, low: 0.9, mid: 0.5, high: 0.3, visM: 16000, humidity: 0.8, code: 3 },
    rain: { cloud: 1, low: 0.92, mid: 0.6, high: 0.3, visM: 8000, humidity: 0.94, rainMmH: 3.2, wet: 1, min: 4, code: 63 },
    snow: { cloud: 1, low: 0.85, mid: 0.6, high: 0.3, visM: 3500, humidity: 0.92, snowCmH: 1.4, snowDepthM: 0.14, max: -2, code: 73 },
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
    Object.assign(out, { ok: true, kind: 'imagined', rainMmH: 0, snowCmH: 0, snowDepthM: 0, wet: 0, windDeg: 240, windMs: 3 });
    if (real) { out.windDeg = real.windDeg; out.windMs = clamp(real.windMs, 1, 8); }
    out.tempC = clamp(real ? real.tempC : usualTemp(at.latDeg, tMs), r.min ?? -60, r.max ?? 60);
    for (const k in r) if (k !== 'min' && k !== 'max') out[k] = r[k];
    return out;
}
