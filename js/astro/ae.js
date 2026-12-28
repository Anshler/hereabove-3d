/**
 * Single gateway to the vendored astronomy-engine 2.1.19 (MIT, Don Cross).
 *
 * Every pure module reaches astronomy-engine through this file, and always by a
 * relative path: importmaps do not apply inside Web Workers or Node, so a bare
 * specifier here would break the almanac worker and the test suite.
 *
 * Time convention used across js/astro: astronomy-engine is fed UT only, via
 * `AE.MakeTime(new Date(utcMs))`; it applies its own ΔT internally. Never pass TT.
 *
 * @module astro/ae
 */
import { Observer } from '../../vendor/astronomy-engine/astronomy.js';
export * as AE from '../../vendor/astronomy-engine/astronomy.js';

// Numbers pass through, numeric strings convert; null, booleans and blanks do
// not silently become 0 (Number(null) === 0 would put the observer at 0°N 0°E).
function toNumber(v) {
    if (typeof v === 'number') return v;
    if (typeof v === 'string' && v.trim() !== '') return Number(v);
    return Number.NaN;
}

/**
 * Builds a validated AE.Observer from an app observer. Latitude is clamped to
 * ±90°, elevation to astronomy-engine's atmosphere model range.
 * @param {{latDeg:number, lonDeg:number, elevM?:number}} observer
 * @returns {object} AE.Observer
 * @throws {TypeError} When latitude or longitude is not a finite number.
 */
export function aeObserverOf(observer) {
    const lat = toNumber(observer?.latDeg);
    const lon = toNumber(observer?.lonDeg);
    if (!Number.isFinite(lat) || !Number.isFinite(lon)) {
        throw new TypeError('observer.latDeg and observer.lonDeg must be finite numbers');
    }
    const elev = toNumber(observer.elevM);
    return new Observer(
        Math.min(90, Math.max(-90, lat)),
        lon,
        Number.isFinite(elev) ? Math.min(100000, Math.max(-500, elev)) : 0,
    );
}
