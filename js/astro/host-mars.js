/**
 * Standing on Mars (ROADMAP stand-on-mars, phase 1: the sky view; pure, no three.js or DOM).
 *
 * `computeMarsSnapshot(tMs, site, out, opts)` fills the same preallocated Snapshot the frame loop
 * draws, for an observer at an areographic site, so the renderers, labels and panels work unchanged:
 *
 *  - Directions, the local frame, magnitudes and sizes: `computeGroundSnapshot` (astro/host-common.js), the same for every world
 *    one can stand on. Slot 4 ('mars', key 5) holds the Earth. The Sun is two thirds of its size from Earth; no refraction (Mars's
 *    air bends a horizon ray by ~0.01°).
 *  - Phobos and Deimos (`snap.mars.moons`) from JPL's mean elements in their Laplace planes
 *    (Brozović, Jacobson & Park 2025, MAR099; mean longitude rates of Jacobson 2010, Phobos's
 *    secular acceleration) — good to a degree or so over decades: an illustrative badge. Phobos
 *    rises in the west twice a sol and crosses the Sun as a dark fleck (Perseverance, sol 397).
 *  - `snap.mars`: the Mars clock (astro/mars-clock.js), the site, the light time from the Earth.
 *
 * No typed arrays are allocated per call (`snap.mars` is created once per snapshot).
 *
 * @module astro/host-mars
 */
import { BODY_INDEX, AU_KM } from './bodies.js';
import { DEG2RAD, RAD2DEG, dirToAltAz } from './frames.js';
import { computeGroundSnapshot, setSceneUnit } from './host-common.js';
import { MARS_RADIUS_KM, DEFAULT_MARS_SITE, createMarsTime, marsTimeTT, marsSiteNear } from './mars-clock.js';
import { t, N_, dec } from '../core/i18n.js';
import { fmtInt } from '../core/format.js';

/** The BODIES slot that holds the Earth when the observer stands on Mars. */
export const EARTH_SLOT = BODY_INDEX.mars;
const RAD2ARCSEC = RAD2DEG * 3600;
const KM_PER_AU = AU_KM;

/**
 * Phobos and Deimos: JPL SSD mean elements (epoch 2000-01-01.5 TDB, Laplace frame; MAR099,
 * Brozović, Jacobson & Park 2025) with the mean-longitude rates and Phobos's apsidal and nodal
 * periods of Jacobson (2010) — the table rounds those to 1.1 and 2.3 yr, which over two decades
 * swings Phobos's track 1.3° off the Sun at Perseverance's sol-397 transit — and its tidal secular
 * acceleration ṅ = 1.270e-3 °/yr² (Jacobson 2010). `lam0` = node + ω + M; `nDeg` the mean-longitude
 * rate (°/day, the sidereal period 360/n); H the absolute magnitude V(1, 0).
 */
export const MARS_MOONS = Object.freeze([
    Object.freeze({
        id: 'phobos', name: 'Phobos', aKm: 9375, e: 0.015, iDeg: 1.1, nodeDeg: 169.2, wDeg: 216.3, lam0: 169.2 + 216.3 + 189.7,
        nDeg: 1128.8445850, wYr: 1.1316, nodeYr: 2.2617, accel: 1.270e-3, poleRa: 317.7, poleDec: 52.9, radiusKm: 11.08, H: 11.8,
    }),
    Object.freeze({
        id: 'deimos', name: 'Deimos', aKm: 23457, e: 0.0002, iDeg: 1.8, nodeDeg: 54.3, wDeg: 0, lam0: 54.3 + 0 + 205.0,
        nDeg: 285.1618970, wYr: 0, nodeYr: 56.2, accel: 0, poleRa: 316.6, poleDec: 53.5, radiusKm: 6.27, H: 12.89,
    }),
]);

// Module scratch (R5).
const ALTAZ = { altDeg: 0, azDeg: 0 };
const MV = new Float64Array(3);
/** The place handed on (host-common.js reads its id): filled per call. */
const PLACE = { id: 'mars', latDeg: 0, lonDeg: 0 };

/**
 * A moon of Mars from its mean elements: the Mars-centred position, km, EQJ (into out).
 * @param {typeof MARS_MOONS[number]} el
 * @param {number} ttDays TT (≈ TDB) days from J2000
 * @param {Float64Array} out
 * @returns {Float64Array} out
 */
export function marsMoonPosition(el, ttDays, out) {
    const d = ttDays;
    const yr = d / 365.25;
    const node = (el.nodeDeg - (el.nodeYr > 0 ? (360 * yr) / el.nodeYr : 0)) * DEG2RAD;
    const w = (el.wDeg + (el.wYr > 0 ? (360 * yr) / el.wYr : 0)) * DEG2RAD;
    // Mean longitude (node + ω + M) at the sidereal rate, plus the tidal acceleration ½·ṅ·T².
    const lam = (el.lam0 + el.nDeg * d + 0.5 * el.accel * yr * yr) * DEG2RAD;
    const M = lam - node - w;
    let E = M;
    for (let k = 0; k < 4; k++) E -= (E - el.e * Math.sin(E) - M) / (1 - el.e * Math.cos(E));
    const xo = el.aKm * (Math.cos(E) - el.e);
    const yo = el.aKm * Math.sqrt(1 - el.e * el.e) * Math.sin(E);
    // Orbit plane → Laplace frame: Rz(node)·Rx(i)·Rz(ω).
    const cw = Math.cos(w), sw = Math.sin(w), ci = Math.cos(el.iDeg * DEG2RAD), si = Math.sin(el.iDeg * DEG2RAD);
    const cn = Math.cos(node), sn = Math.sin(node);
    const x1 = cw * xo - sw * yo, y1 = sw * xo + cw * yo;
    const y2 = ci * y1, z2 = si * y1;
    const xl = cn * x1 - sn * y2, yl = sn * x1 + cn * y2, zl = z2;
    // Laplace frame → EQJ: x toward the plane's ascending node on the ICRF equator (RA + 90°), z its pole.
    const a = el.poleRa * DEG2RAD, de = el.poleDec * DEG2RAD;
    const zx = Math.cos(de) * Math.cos(a), zy = Math.cos(de) * Math.sin(a), zz = Math.sin(de);
    const xx = -Math.sin(a), xy = Math.cos(a);
    const yx = zy * 0 - zz * xy, yy = zz * xx - zx * 0, yz = zx * xy - zy * xx;
    out[0] = xx * xl + yx * yl + zx * zl;
    out[1] = xy * xl + yy * yl + zy * zl;
    out[2] = yz * yl + zz * zl;
    return out;
}

/**
 * @typedef {{ id:string, name:string, dirS:Float64Array, distKm:number, altDeg:number, azDeg:number, above:boolean,
 *   angDiamArcsec:number, phaseFrac:number, phaseAngleDeg:number, mag:number, eclipsed:boolean, lightS:Float64Array }} MarsMoonState
 * @typedef {{ site:{latDeg:number, lonDeg:number, name:string, id:string|null}, time:import('./mars-clock.js').MarsTime,
 *   moons:MarsMoonState[], earthLightS:number, sunDistAU:number }} MarsInfo
 */

/** @returns {MarsInfo} */
export function createMarsInfo() {
    return {
        site: { latDeg: DEFAULT_MARS_SITE.latDeg, lonDeg: DEFAULT_MARS_SITE.lonDeg, name: DEFAULT_MARS_SITE.name, id: DEFAULT_MARS_SITE.id },
        time: createMarsTime(),
        moons: MARS_MOONS.map((m) => ({
            id: m.id, name: m.name, dirS: new Float64Array([1, 0, 0]), distKm: m.aKm, altDeg: 0, azDeg: 0, above: false,
            angDiamArcsec: 0, phaseFrac: 1, phaseAngleDeg: 0, mag: 0, eclipsed: false, lightS: new Float64Array([1, 0, 0]),
        })),
        earthLightS: 0,
        sunDistAU: 1.52,
    };
}

/**
 * Computes the sky from a site on Mars into `out` (in place).
 * @param {number} tMs UTC milliseconds
 * @param {{latDeg:number, lonDeg:number, name?:string}|null} site planetocentric °N, °E
 * @param {import('../core/types.js').Snapshot} out a snapshot from createSnapshot()
 * @param {{detail?:'frame'|'full'}} [opts]
 * @returns {import('../core/types.js').Snapshot} out
 */
export function computeMarsSnapshot(tMs, site, out, opts) {
    PLACE.latDeg = Number.isFinite(Number(site?.latDeg)) ? Number(site.latDeg) : DEFAULT_MARS_SITE.latDeg;
    PLACE.lonDeg = Number.isFinite(Number(site?.lonDeg)) ? Number(site.lonDeg) : DEFAULT_MARS_SITE.lonDeg;
    const time = computeGroundSnapshot(tMs, PLACE, out, opts);
    if (!time) return out;
    const o = out.observer, sun = out.bodies[BODY_INDEX.sun], lat = o.latDeg, lon = o.lonDeg;

    // Mars time, the moons of Mars, the light from home.
    const info = out.mars ?? (out.mars = createMarsInfo());
    const near = marsSiteNear(lat, lon, 0.5);
    info.site.latDeg = lat;
    info.site.lonDeg = lon;
    info.site.id = near ? near.id : null;
    info.site.name = site?.name || (near ? near.name : 'Mars');
    marsTimeTT(time.tt, lon, info.time);
    info.earthLightS = out.bodies[EARTH_SLOT].lightTimeS;
    info.sunDistAU = sun.distAU;
    for (let k = 0; k < MARS_MOONS.length; k++) fillMoon(MARS_MOONS[k], info.moons[k], time.tt, o, sun);
    return out;
}

function fillMoon(el, m, ttDays, o, sun) {
    marsMoonPosition(el, ttDays, MV);
    const rKm = MARS_RADIUS_KM;
    // Topocentric: less the site, on the zenith (scene (x, y, z) = EQJ (x, z, −y)).
    const u = o.upS, x = MV[0] - u[0] * rKm, y = MV[1] + u[2] * rKm, z = MV[2] - u[1] * rKm;
    const d = Math.hypot(x, y, z);
    setSceneUnit(m.dirS, x, y, z);
    m.distKm = d;
    dirToAltAz(m.dirS, o.upS, o.northS, o.eastS, ALTAZ);
    m.altDeg = ALTAZ.altDeg;
    m.azDeg = ALTAZ.azDeg;
    m.above = m.altDeg > 0;
    m.angDiamArcsec = 2 * Math.asin(Math.min(1, el.radiusKm / d)) * RAD2ARCSEC;
    // Sunlight: toward the Sun from the moon (the Sun is at infinity for this purpose).
    const s = sun.dirS;
    m.lightS[0] = s[0]; m.lightS[1] = s[1]; m.lightS[2] = s[2];
    // Phase angle: between the Sun and the observer, seen from the moon.
    const cosA = -(s[0] * m.dirS[0] + s[1] * m.dirS[1] + s[2] * m.dirS[2]);
    const a = Math.acos(Math.max(-1, Math.min(1, cosA)));
    m.phaseAngleDeg = a * RAD2DEG;
    m.phaseFrac = (1 + Math.cos(a)) / 2;
    // In Mars's shadow: behind Mars from the Sun and within its (cylindrical) shadow.
    const sx = s[0], sy = -s[2], sz = s[1];   // scene → EQJ
    const along = MV[0] * sx + MV[1] * sy + MV[2] * sz;
    const perp2 = MV[0] * MV[0] + MV[1] * MV[1] + MV[2] * MV[2] - along * along;
    m.eclipsed = along < 0 && perp2 < rKm * rKm;
    const rSun = sun.distAU;
    m.mag = el.H + 5 * Math.log10(rSun * (d / KM_PER_AU)) + 1.49 * a + 0.0431 * a * a * a * a + (m.eclipsed ? 12 : 0);
}

const MOON_FACTS = Object.freeze({
    phobos: { color: '#d9c3a8', size: '27 × 22 × 18 km', h: 7, min: 39,
        note: N_('It orbits faster than Mars turns, so it rises in the west and sets in the east, twice a sol.') },
    deimos: { color: '#cdbfae', size: '15 × 12 × 11 km', h: 30, min: 18,
        note: N_('It orbits just slower than Mars turns: it rises in the east and takes about 2.5 sols to cross the sky.') },
});

/**
 * The moons of Mars as extra objects (`moon:phobos`, `moon:deimos`; astro/extras.js): drawn by
 * render/mars-sky.js (glyph 'disc': picked like a glyph), labelled in sky view, present only in a Mars snapshot.
 * @returns {import('./extras.js').ExtraProvider}
 */
export function createMarsMoonsProvider() {
    const ids = MARS_MOONS.map((m) => `moon:${m.id}`);
    const index = new Map(MARS_MOONS.map((m, k) => [`moon:${m.id}`, k]));
    return {
        kind: 'moon',
        kindLabel: N_('Moon of Mars'),
        host: 'mars',
        ids: () => ids,
        meta(id) {
            const k = index.get(id);
            if (k === undefined) return null;
            const m = MARS_MOONS[k];
            return { name: m.name, color: MOON_FACTS[m.id].color, glyph: 'disc', label: 'always', skyOnly: true, priority: 82 };
        },
        fill(snap, id, st) {
            const k = index.get(id);
            const ms = snap && snap.host === 'mars' && snap.mars ? snap.mars.moons[k] : null;
            if (!ms) { st.present = false; return; }
            st.dirS[0] = ms.dirS[0]; st.dirS[1] = ms.dirS[1]; st.dirS[2] = ms.dirS[2];
            st.distAU = ms.distKm / KM_PER_AU;
            st.mag = ms.mag;
            st.present = true;
            st.approx = true;
        },
        card(id, st, snap) {
            const k = index.get(id);
            const ms = snap && snap.mars && k !== undefined ? snap.mars.moons[k] : null;
            if (!ms) return null;
            const m = MARS_MOONS[k], f = MOON_FACTS[m.id];
            const lines = [t(f.note)];
            if (ms.eclipsed) lines.push(t('It is in Mars’s shadow now: eclipsed.'));
            return {
                kindLabel: t('Moon of Mars'),
                subtitle: t('{km} km away · {pct}% lit', { km: fmtInt(ms.distKm), pct: Math.round(ms.phaseFrac * 100) }),
                lines,
                facts: [
                    [t('Size'), f.size],
                    [t('Orbit'), t('{km} km from Mars’s centre', { km: fmtInt(m.aKm) })],
                    [t('Period'), t('{h} h {m} min', { h: f.h, m: f.min })],
                    [t('Apparent size'), `${dec(ms.angDiamArcsec / 60, 1)}′`],
                    [t('Magnitude'), ms.eclipsed ? t('eclipsed') : dec(ms.mag, 1)],
                ],
                caveat: t('From mean orbital elements (JPL): its place is good to about a degree.'),
                sources: ['Brozović, Jacobson & Park 2025 (JPL MAR099 mean elements)', 'Jacobson 2010, AJ 139, 668'],
            };
        },
    };
}
