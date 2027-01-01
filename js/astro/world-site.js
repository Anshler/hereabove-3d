/**
 * Where to stand on another world so that the Earth is in its sky (pure). The sky turns there as
 * here: at any one place the Earth is down half the time, and drowned in daylight for much of the
 * rest. So the place is chosen for the moment: the Earth some way up, and the Sun where that world
 * looks its best with it (below the horizon where there is air, low and raking where there is none).
 *
 * @module astro/world-site
 */
import { AE } from './ae.js';
import { BODIES, BODY_INDEX } from './bodies.js';
import { DEG2RAD, RAD2DEG, iauBodyMatrix } from './frames.js';
import { MARS_SITES } from './mars-clock.js';

/**
 * How high the Earth should stand, and the Sun, in degrees: in dusk where there is air, by day where there is none or where no dusk is ever seen. Where the Earth is never far
 * from the Sun the two share what there is between them: it stands over the horizon with the larger part (UP) of its angle from the Sun, which has just set.
 */
const WANT = Object.freeze({ moon: [22, 14], mercury: [20, 9], venus: [40, 35], mars: [16, -8], jupiter: [6.5, -3], saturn: [4, -2], uranus: [2.2, -1], neptune: [1.5, -0.8] });
const UP = 0.62;
/** Saturn's rings are a thread from its equator and fill the sky from here (degrees from it, on the side the Sun shines on). */
const RINGS_LAT = { saturn: 27 };
/** Farther from the equator than this, the sky turns too flat. */
const LAT_MAX = 60;
const M = new Float64Array(9);
/** From one look round to the next, finer one (degrees): from Neptune the two are never two degrees apart. */
const STEPS = [3, 0.6, 0.12, 0.03];

/** Unit vector (EQJ) from the body to the Earth or the Sun, as light shows it. */
function seenFrom(ae, target, time) {
    const v = AE.BackdatePosition(time, ae, target, true), l = Math.hypot(v.x, v.y, v.z);
    return [v.x / l, v.y / l, v.z / l];
}

/**
 * A good place on a world to see the Earth from at this moment: on Mars a landing site if one will do.
 * @param {string} id 'moon', 'mercury', … (not 'sun')
 * @param {number} tMs
 * @returns {{latDeg:number, lonDeg:number, name:string, earthAltDeg:number, sunAltDeg:number}} planetocentric, °N and °E
 */
export function siteForEarth(id, tMs) {
    const ae = BODIES[BODY_INDEX[id]].ae, time = AE.MakeTime(new Date(tMs)), ax = AE.RotationAxis(ae, time);
    iauBodyMatrix(ax.ra, ax.dec, ax.spin, M);
    // Into the body's own axes: the matrix' columns are they (row-major: Mᵀ·v).
    const own = (v) => [0, 1, 2].map((k) => M[k] * v[0] + M[3 + k] * v[1] + M[6 + k] * v[2]);
    const e = own(seenFrom(ae, 'Earth', time)), s = own(seenFrom(ae, 'Sun', time));
    // (They cannot be farther apart in height than they are in the sky.)
    const apart = Math.acos(Math.max(-1, Math.min(1, e[0] * s[0] + e[1] * s[1] + e[2] * s[2]))) * RAD2DEG, dusk = WANT[id][1] < 0;
    const wantE = dusk ? Math.min(WANT[id][0], UP * apart) : WANT[id][0], wantS = dusk ? Math.max(WANT[id][1], (UP - 1) * apart) : WANT[id][1];
    const at = (latDeg, lonDeg, name = '') => {
        const c = Math.cos(latDeg * DEG2RAD), z = [c * Math.cos(lonDeg * DEG2RAD), c * Math.sin(lonDeg * DEG2RAD), Math.sin(latDeg * DEG2RAD)];
        const alt = (v) => Math.asin(Math.max(-1, Math.min(1, z[0] * v[0] + z[1] * v[1] + z[2] * v[2]))) * RAD2DEG;
        const earthAltDeg = alt(e), sunAltDeg = alt(s);
        return { latDeg, lonDeg, name, earthAltDeg, sunAltDeg, off: Math.hypot(2 * (earthAltDeg - wantE), sunAltDeg - wantS) + (RINGS_LAT[id] ? 0.12 * Math.abs(latDeg - Math.sign(s[2]) * RINGS_LAT[id]) : 0.05 * Math.abs(latDeg)) };
    };
    // (Once where the Sun rises and once where it sets: only on one of the two does the Earth stand over it, and close together as they are the first look cannot tell which.)
    const noon = Math.atan2(s[1], s[0]) * RAD2DEG;
    let best = null;
    for (const side of [0, 180]) {
        let here = null;
        for (const step of STEPS) {
            const n = here ? 6 : 0, la = here?.latDeg ?? 0, lo = here?.lonDeg ?? noon + side;
            for (let i = n ? -n : -LAT_MAX / step; i <= (n || LAT_MAX / step); i++) {
                const lat = la + i * step;
                if (Math.abs(lat) > LAT_MAX) continue;
                for (let k = n ? -n : 0; k < (n ? n + 1 : 180 / step); k++) {
                    const p = at(lat, ((((lo + k * step + 180) % 360) + 360) % 360) - 180);
                    if (!here || p.off < here.off) here = p;
                }
            }
        }
        if (!best || here.off < best.off) best = here;
    }
    if (id === 'mars') {
        // Where somebody has been, if the Earth is well up there and the Sun is down.
        for (const site of MARS_SITES) {
            const p = at(site.latDeg, site.lonDeg, site.name);
            if (p.earthAltDeg > 6 && p.earthAltDeg < 50 && p.sunAltDeg < -3 && p.sunAltDeg > -11 && (!best.name || p.off < best.off)) best = p;
        }
    }
    const { off, ...place } = best, round = (x) => Math.round(x * 1000) / 1000;
    return { ...place, latDeg: round(place.latDeg), lonDeg: round(place.lonDeg) };
}
