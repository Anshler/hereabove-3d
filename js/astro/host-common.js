/**
 * The sky of another world (pure, no three.js or DOM): what standing on one and floating beside one have in common.
 *
 * `computeGroundSnapshot(tMs, {id, latDeg, lonDeg}, out, opts)` fills the same preallocated Snapshot the frame loop draws, for an
 * observer on the ground of any body with an IAU rotation (AE.RotationAxis), so the renderers, labels and panels work unchanged.
 * Mars adds its clock, its moons and the names of its sites (astro/host-mars.js); beside a planet the same bodies are filled from
 * the camera's place (astro/host-worlds.js, {@link fillBodies}).
 *
 *  - Directions. Every body comes from `AE.BackdatePosition(t, host, target, true)`: the vector from the host's centre corrected for
 *    light time and aberration (the Moon included), less the observer's own offset from that centre (on Mars 13″ of parallax for
 *    the Earth at its closest). The BODIES contract keeps its nine slots: the host's own slot holds the Earth (astro/bodies.js
 *    hostBodies), so beams, glyphs, the 1–9 keys and URL ids stay valid.
 *  - The local frame on the ground. Up, north and east come from the IAU rotation model (frames.iauBodyMatrix, planetocentric
 *    latitude and longitude on a sphere); alt/az from frames.dirToAltAz. No refraction.
 *  - Magnitudes, phases and angular sizes from the observer's geometry, with astronomy-engine's own phase laws (Mallama & Hilton
 *    2018 for the Earth).
 *  - The scene is still the Earth's: the camera stands on the unit sphere at the point whose normal is the local zenith
 *    (observer.posS = upS), so the hidden globe lies under the ground. The Earth's rotation (earthMatrix) is left as it is for the
 *    modules that read it.
 *
 * No typed arrays are allocated per call.
 *
 * @module astro/host-common
 */
import { AE } from './ae.js';
import { BODIES, BODY_INDEX, AU_KM, AU_ER, LIGHT_S_PER_AU, hostBodies, earthSlot, HOST_IDS } from './bodies.js';
import {
    DEG2RAD, RAD2DEG, wrap360, earthRotationM3, m3ToSceneM4, m4ToQuat, dirToAltAz, sceneToRaDec, iauBodyMatrix,
} from './frames.js';
import { twilightClass } from './photometry.js';
import { computeGalilean } from './moons.js';
import { NO_GAP } from './totality.js';

const N = BODIES.length;
const SUN = BODY_INDEX.sun, MOON = BODY_INDEX.moon, JUPITER = BODY_INDEX.jupiter, SATURN = BODY_INDEX.saturn;
const RAD2ARCSEC = RAD2DEG * 3600;
const SUN_MAG_1AU = -26.74;
const MOON_MEAN_AU = 385000.6 / AU_KM;
/** J2000 mean obliquity. */
export const COS_OBL = 0.9174820621, SIN_OBL = 0.3977771559;
/** Per host: its slot, what each slot really holds (astronomy-engine's name, the radius in km). */
const HOSTS = Object.fromEntries(HOST_IDS.filter((id) => id !== 'earth').map((id) => [id, Object.freeze({
    slot: earthSlot(id), ae: BODIES[BODY_INDEX[id]].ae, radiusKm: BODIES[BODY_INDEX[id]].radiusKm,
    target: Object.freeze(hostBodies(id).map((b) => b.ae)), sizeKm: Object.freeze(hostBodies(id).map((b) => b.radiusKm)),
})]));

// Module scratch (R5).
const E3 = new Float64Array(9);
const M3 = new Float64Array(9);
const B3 = new Float64Array(9);
const UP = new Float64Array(3), NORTH = new Float64Array(3), EAST = new Float64Array(3);   // EQJ
const SITE = new Float64Array(3);    // the observer's place from the host's centre, AU, EQJ
const HELIO = new Float64Array(3 * N);
const HOST_H = new Float64Array(3);
const ALTAZ = { altDeg: 0, azDeg: 0 };
const RADEC = { raDeg: 0, decDeg: 0 };

/** EQJ (x, y, z) → normalised scene vector (x, z, −y). */
export function setSceneUnit(out, x, y, z) {
    const len = Math.hypot(x, y, z);
    const k = len > 0 ? 1 / len : 0;
    out[0] = x * k;
    out[1] = z * k;
    out[2] = -y * k;
}

/** Row-major 3×3 times (x, y, z) into out. */
function m3apply(m, x, y, z, out) {
    out[0] = m[0] * x + m[1] * y + m[2] * z;
    out[1] = m[3] * x + m[4] * y + m[5] * z;
    out[2] = m[6] * x + m[7] * y + m[8] * z;
}

/** A scene direction's J2000 ecliptic longitude, degrees. */
export function eclipticLon(d) {
    // Scene (x, y, z) = EQJ (x, z, −y): ecliptic longitude atan2(y·cosε + z·sinε, x) in EQJ.
    return Math.atan2(-d[2] * COS_OBL + d[1] * SIN_OBL, d[0]) * RAD2DEG;
}

/** astronomy-engine's planet phase laws (VisualMagnitude, MIT), without the distance term. */
function phaseLaw(i, alphaDeg) {
    const x = alphaDeg / 100;
    switch (BODIES[i].id) {
        case 'mercury': return -0.60 + x * (4.98 + x * (-4.88 + x * 3.02));
        case 'venus': return alphaDeg < 163.6 ? -4.47 + x * (1.03 + x * (0.57 + x * 0.13)) : 0.98 - 1.02 * x;
        case 'mars': return -1.52 + 1.60 * x;
        case 'jupiter': return -9.40 + 0.50 * x;
        case 'uranus': return -7.19 + 0.25 * x;
        case 'neptune': return -6.87;
        default: return 0;
    }
}

/** The Earth's V(1, α) (Mallama & Hilton 2018): −3.99 − 1.060e-3·α + 2.054e-4·α². */
function earthLaw(alphaDeg) { return -3.99 - 1.060e-3 * alphaDeg + 2.054e-4 * alphaDeg * alphaDeg; }

/** Saturn with its rings (astronomy-engine's SaturnMagnitude, Schlyter), for a viewing vector. */
function saturnMag(alphaDeg, r, d, vx, vy, vz, ttDays, out) {
    // The viewing vector's J2000 ecliptic latitude and longitude.
    const ey = vy * COS_OBL + vz * SIN_OBL, ez = -vy * SIN_OBL + vz * COS_OBL;
    const lat = Math.atan2(ez, Math.hypot(vx, ey)), lon = Math.atan2(ey, vx);
    const ir = 28.06 * DEG2RAD, Nr = (169.51 + 3.82e-5 * ttDays) * DEG2RAD;
    const tilt = Math.asin(Math.sin(lat) * Math.cos(ir) - Math.cos(lat) * Math.sin(ir) * Math.sin(lon - Nr));
    const st = Math.sin(Math.abs(tilt));
    out.ringTiltDeg = tilt * RAD2DEG;
    return -9.0 + 0.044 * alphaDeg + st * (-2.6 + 1.2 * st) + 5 * Math.log10(r * d);
}

/** What every snapshot says first: the instant, the world, and the Earth turning under the hidden globe (modules that read it stay consistent). */
export function beginSky(time, tMs, id, at, full, out) {
    out.tMs = tMs;
    out.jdUT = tMs / 86400000 + 2440587.5;
    out.detail = full ? 'full' : 'frame';
    out.host = id;
    out.hostAt = at;
    out.gastDeg = earthRotationM3(time, E3);
    m4ToQuat(m3ToSceneM4(E3, out.earthMatrix), out.earthQuat);
}

/**
 * The nine slots as seen from `off` (AU, EQJ, from the centre of `id`), in the local frame already in out.observer; then what
 * hangs on them: the Sun's direction and altitude, the heliocentric places, the Moon's mesh, Jupiter's moons.
 * @param {any} time astronomy-engine AstroTime
 * @param {string} id the host
 * @param {ArrayLike<number>} off
 * @param {import('../core/types.js').Snapshot} out
 * @param {boolean} full
 */
export function fillBodies(time, id, off, out, full) {
    const H = HOSTS[id], o = out.observer, home = H.slot;
    const mh = AE.HelioVector(H.ae, time);
    HOST_H[0] = mh.x; HOST_H[1] = mh.y; HOST_H[2] = mh.z;
    for (let i = 0; i < N; i++) {
        const st = out.bodies[i];
        const v = AE.BackdatePosition(time, H.ae, H.target[i], true);
        const gx = v.x, gy = v.y, gz = v.z;
        const x = gx - off[0], y = gy - off[1], z = gz - off[2];
        const dist = Math.hypot(x, y, z);
        setSceneUnit(st.dirS, x, y, z);
        setSceneUnit(st.geoDirS, gx, gy, gz);
        st.distAU = dist;
        st.distER = dist * AU_ER;
        st.lightTimeS = dist * LIGHT_S_PER_AU;
        dirToAltAz(st.dirS, o.upS, o.northS, o.eastS, ALTAZ);
        st.altGeomDeg = st.altDeg = ALTAZ.altDeg;
        st.azGeomDeg = st.azDeg = ALTAZ.azDeg;
        sceneToRaDec(st.dirS, RADEC);
        st.raJ2000H = st.raDateH = RADEC.raDeg / 15;
        st.decJ2000Deg = st.decDateDeg = RADEC.decDeg;
        // Heliocentric target (AU, EQJ): the host + the vector from its centre.
        const hx = i === SUN ? 0 : HOST_H[0] + gx, hy = i === SUN ? 0 : HOST_H[1] + gy, hz = i === SUN ? 0 : HOST_H[2] + gz;
        HELIO[i * 3] = hx; HELIO[i * 3 + 1] = hy; HELIO[i * 3 + 2] = hz;
        const r = Math.hypot(hx, hy, hz);
        st.angDiamArcsec = 2 * Math.asin(Math.min(1, H.sizeKm[i] / (dist * AU_KM))) * RAD2ARCSEC;
        st.ringTiltDeg = 0;
        if (i === SUN) {
            st.mag = SUN_MAG_1AU + 5 * Math.log10(dist);
            st.phaseAngleDeg = 0;
            st.phaseFrac = 1;
            st.lightS[0] = -st.dirS[0]; st.lightS[1] = -st.dirS[1]; st.lightS[2] = -st.dirS[2];
            st.elongDeg = 0;
            st.elongSide = null;
        } else {
            // Phase angle: at the target, between the Sun (−h) and the observer (−v).
            const c = (hx * x + hy * y + hz * z) / (r * dist);
            const alpha = Math.acos(Math.max(-1, Math.min(1, c))) * RAD2DEG;
            st.phaseAngleDeg = alpha;
            st.phaseFrac = (1 + Math.cos(alpha * DEG2RAD)) / 2;
            setSceneUnit(st.lightS, -hx, -hy, -hz);
            if (i === home) {
                st.mag = earthLaw(alpha) + 5 * Math.log10(r * dist);
            } else if (i === MOON) {
                const a = alpha * DEG2RAD;
                st.mag = -12.717 + 1.49 * Math.abs(a) + 0.0431 * a * a * a * a + 5 * Math.log10(r * (dist / MOON_MEAN_AU));
            } else if (i === SATURN) {
                st.mag = saturnMag(alpha, r, dist, x, y, z, time.tt, st);
            } else {
                st.mag = phaseLaw(i, alpha) + 5 * Math.log10(r * dist);
            }
            const s0 = out.bodies[SUN].dirS;
            const ce = s0[0] * st.dirS[0] + s0[1] * st.dirS[1] + s0[2] * st.dirS[2];
            st.elongDeg = Math.acos(Math.max(-1, Math.min(1, ce))) * RAD2DEG;
            // East of the Sun (evening) when the body is ahead of it in ecliptic longitude.
            st.elongSide = wrap360(eclipticLon(st.dirS) - eclipticLon(s0)) > 180 ? 'morning' : 'evening';
        }
        // A planet's (and the Earth's) IAU pole and prime meridian when its light left.
        if (BODIES[i].kind === 'planet' || i === home) {
            try {
                const ra = AE.RotationAxis(H.target[i], time.AddDays(-st.lightTimeS / 86400));
                iauBodyMatrix(ra.ra, ra.dec, ra.spin, B3);
                setSceneUnit(st.poleS, B3[2], B3[5], B3[8]);
                setSceneUnit(st.primeS, B3[0], B3[3], B3[6]);
                st.spinDeg = wrap360(ra.spin);
            } catch { /* keep the last */ }
        }
        st.subLatDeg = NaN;
        st.subLonDeg = NaN;
        if (full) {
            try {
                const cst = AE.Constellation(st.raJ2000H, st.decJ2000Deg);
                st.constellation.symbol = cst.symbol;
                st.constellation.name = cst.name;
            } catch { /* keep */ }
        }
        const semi = i === SUN ? st.angDiamArcsec / 7200 : 0;
        st.above = st.altDeg + semi > 0;
    }

    const sun = out.bodies[SUN];
    out.sunDirS[0] = sun.dirS[0]; out.sunDirS[1] = sun.dirS[1]; out.sunDirS[2] = sun.dirS[2];
    o.sunAltDeg = sun.altGeomDeg;
    o.twilight = twilightClass(o.sunAltDeg);

    // The Moon mesh (hidden away from the Earth) stays where the Earth's Moon is, at its own orientation.
    const g = AE.GeoMoon(time);
    const mp = out.moonPosS;
    mp[0] = g.x * AU_ER; mp[1] = g.z * AU_ER; mp[2] = -g.y * AU_ER;
    const mx = AE.RotationAxis('Moon', time);
    iauBodyMatrix(mx.ra, mx.dec, mx.spin, B3);
    m3ToSceneM4(B3, out.moonMatrix, mp[0], mp[1], mp[2]);
    out.moonPhaseDeg = wrap360(eclipticLon(out.bodies[MOON].dirS) - eclipticLon(sun.dirS));

    // Heliocentric positions (scene axes): the host stands in for the observer's planet.
    const hl = out.helio;
    hl.earthS[0] = HOST_H[0]; hl.earthS[1] = HOST_H[2]; hl.earthS[2] = -HOST_H[1];
    for (let i = 0; i < N; i++) {
        hl.posS[i * 3] = HELIO[i * 3];
        hl.posS[i * 3 + 1] = HELIO[i * 3 + 2];
        hl.posS[i * 3 + 2] = -HELIO[i * 3 + 1];
    }

    if (home !== JUPITER) computeGalilean(time, out.bodies[JUPITER], out.galilean);
    const ecl = out.eclipse;
    ecl.solar = false;
    ecl.lunar = false;
    ecl.obscurationAtObserver = 0;
    ecl.moonLitFraction = 1;
    ecl.beads.count = 0;
    ecl.beads.total = 0;
    ecl.beads.gapArcsec = NO_GAP;
}

/**
 * Computes the sky from a place on the ground of another world into `out` (in place).
 * @param {number} tMs UTC milliseconds
 * @param {{id:string, latDeg:number, lonDeg:number}} place planetocentric °N, °E
 * @param {import('../core/types.js').Snapshot} out a snapshot from createSnapshot()
 * @param {{detail?:'frame'|'full'}} [opts]
 * @returns {any} the AstroTime it was worked out for, or null when `tMs` is none (then `out` is left alone)
 */
export function computeGroundSnapshot(tMs, place, out, opts) {
    if (!out || !out.bodies || out.bodies.length !== N) throw new TypeError('computeGroundSnapshot: `out` must come from createSnapshot()');
    const H = HOSTS[place?.id];
    if (!Number.isFinite(tMs) || !H) return null;
    const full = opts != null && opts.detail === 'full';
    const time = AE.MakeTime(new Date(tMs));
    let lat = Number(place.latDeg), lon = Number(place.lonDeg);
    lat = Number.isFinite(lat) ? Math.min(90, Math.max(-90, lat)) : 0;
    lon = Number.isFinite(lon) ? ((((lon + 180) % 360) + 360) % 360) - 180 : 0;
    beginSky(time, tMs, place.id, 'ground', full, out);
    out.near = null;

    // The local frame: body-fixed → EQJ from the IAU rotation model.
    const ax = AE.RotationAxis(H.ae, time);
    iauBodyMatrix(ax.ra, ax.dec, ax.spin, M3);
    const cp = Math.cos(lat * DEG2RAD), sp = Math.sin(lat * DEG2RAD), cl = Math.cos(lon * DEG2RAD), sl = Math.sin(lon * DEG2RAD);
    m3apply(M3, cp * cl, cp * sl, sp, UP);
    m3apply(M3, -sp * cl, -sp * sl, cp, NORTH);
    m3apply(M3, -sl, cl, 0, EAST);
    const rAU = H.radiusKm / AU_KM;
    SITE[0] = UP[0] * rAU; SITE[1] = UP[1] * rAU; SITE[2] = UP[2] * rAU;
    const o = out.observer;
    o.latDeg = lat;
    o.lonDeg = lon;
    o.elevM = 0;
    setSceneUnit(o.upS, UP[0], UP[1], UP[2]);
    setSceneUnit(o.northS, NORTH[0], NORTH[1], NORTH[2]);
    setSceneUnit(o.eastS, EAST[0], EAST[1], EAST[2]);
    o.posS[0] = o.upS[0]; o.posS[1] = o.upS[1]; o.posS[2] = o.upS[2];
    fillBodies(time, place.id, SITE, out, full);
    return time;
}
