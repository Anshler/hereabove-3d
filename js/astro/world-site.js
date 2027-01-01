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

/** How high the Earth should stand, and the Sun, in degrees: in dusk where there is air, by day where there is none or where no dusk is ever seen. */
const WANT = Object.freeze({ moon: [22, 14], mercury: [20, 9], venus: [40, 35], mars: [16, -8], jupiter: [7, -4], saturn: [5, -2], uranus: [3, -1], neptune: [2, -1] });
/** Farther from the equator than this, the sky turns too flat. */
const LAT_MAX = 60;
const M = new Float64Array(9);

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
    const [wantE, wantS] = WANT[id];
    const at = (latDeg, lonDeg, name = '') => {
        const c = Math.cos(latDeg * DEG2RAD), z = [c * Math.cos(lonDeg * DEG2RAD), c * Math.sin(lonDeg * DEG2RAD), Math.sin(latDeg * DEG2RAD)];
        const alt = (v) => Math.asin(Math.max(-1, Math.min(1, z[0] * v[0] + z[1] * v[1] + z[2] * v[2]))) * RAD2DEG;
        const earthAltDeg = alt(e), sunAltDeg = alt(s);
        return { latDeg, lonDeg, name, earthAltDeg, sunAltDeg, off: Math.hypot(2 * (earthAltDeg - wantE), sunAltDeg - wantS) + 0.05 * Math.abs(latDeg) };
    };
    let best = null;
    for (let lat = -LAT_MAX; lat <= LAT_MAX; lat += 3) {
        for (let lon = -180; lon < 180; lon += 3) {
            const p = at(lat, lon);
            if (!best || p.off < best.off) best = p;
        }
    }
    if (id === 'mars') {
        // Where somebody has been, if the Earth is well up there and the Sun is down.
        for (const site of MARS_SITES) {
            const p = at(site.latDeg, site.lonDeg, site.name);
            if (p.earthAltDeg > 6 && p.earthAltDeg < 50 && p.sunAltDeg < -4 && (!best.name || p.off < best.off)) best = p;
        }
    }
    const { off, ...place } = best;
    return place;
}
