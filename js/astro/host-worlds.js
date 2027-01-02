/**
 * Beside another planet, looking home (pure, no three.js or DOM): the picture Cassini took on 19 July 2013, "The Day the Earth Smiled".
 *
 * There is no ground here. The observer floats a few radii from a planet, which hangs large in the picture, and the Earth stands just
 * off its edge. From the outer planets the Earth never leaves the Sun's neighbourhood (at most 47° from Mars, 12° from Jupiter, 6° from
 * Saturn, 3° from Uranus, 2° from Neptune), so it can be seen only while the planet itself hides the Sun: that is what chooses the place.
 *
 * `computeWorldSnapshot(tMs, hostId, out, opts)` fills the frame loop's Snapshot as the other hosts do (astro/host-common.js
 * fillBodies: every direction from the camera's own place), with `out.hostAt = 'orbit'` and `out.near`, the globe in the picture.
 *
 *  - The place. Seen from the camera the planet's centre stands `gap` beyond its own limb from the Earth, toward the Sun and below. The
 *    gap is a share of the Earth's angle x from the Sun, and so is the depth δ of the Sun behind the limb; where gap + δ ≤ x a place
 *    exists where the Earth is free and the Sun is not, and the position angle A of the planet at the Earth, counted from the Sun,
 *    follows from the triangle Earth–Sun–planet: cos(ρ − δ) = cos(ρ + gap)·cos x + sin(ρ + gap)·sin x·cos A. Nothing jumps when the Earth
 *    passes the Sun: the planet swings from one side to the other, through straight below, and for those few days the Sun stands
 *    free beside the limb and the Earth is lost in its glare (`near.sunHidden`, `near.earthLost`).
 *  - The local frame has the Earth at its origin: north points to it, up is ecliptic north. So altitude and azimuth are small
 *    numbers about the Earth, and the planet stays where it was composed while time runs.
 *  - On the way (app/world-host.js) one is still `back` radii from that place, on the line toward the Earth: so the Earth stands still
 *    in the picture, the Sun and the other planets draw together round it, and the planet comes past from behind.
 *  - Nothing sets. `above` means "not behind the planet or the dense part of its rings"; the Sun's altitude reads −90°, so every
 *    rule of the night holds (stars, exposure, labels).
 *
 * No typed arrays are allocated per call (`out.near` is created once per visit).
 *
 * @module astro/host-worlds
 */
import { AE } from './ae.js';
import { AU_KM, BODIES, BODY_INDEX, hostBodies, earthSlot, hasOrbit, sunAngularRadius } from './bodies.js';
import { DEG2RAD, RAD2DEG, wrap360, iauBodyMatrix, dirToAltAz } from './frames.js';
import { SHAPES } from './disc.js';
import { GALILEAN, MOON_ECLIPSED, computeGalilean } from './moons.js';
import { discVisibleFraction } from './shadow.js';
import { beginSky, fillBodies, setSceneUnit, COS_OBL, SIN_OBL } from './host-common.js';
import { ringDepth, RING_SYSTEMS } from './rings.js';

/**
 * How each world is looked at: `dist`, the camera's distance from its centre in equatorial radii; `gapDeg`, the most sky between the
 * limb and the Earth; `swing`, the Earth's angle from the Sun (°) within which the planet changes sides, `wide` more
 * of it the further off the Sun is (opposite the Earth it changes them too); `byPole`: above or below the Earth,
 * whichever side the pole leans to.
 */
export const WORLDS = Object.freeze({
    mercury: Object.freeze({ dist: 3.6, gapDeg: 2.5, swing: 4, wide: 0.15 }),
    venus: Object.freeze({ dist: 3.6, gapDeg: 2.5, swing: 3, wide: 0.15 }),
    mars: Object.freeze({ dist: 3.4, gapDeg: 2.5, swing: 3, wide: 0.15 }),
    jupiter: Object.freeze({ dist: 4, gapDeg: 1.4, swing: 1 }),
    saturn: Object.freeze({ dist: 9, gapDeg: 1.4, swing: 0.6, byPole: true }),
    uranus: Object.freeze({ dist: 4, gapDeg: 1.4, swing: 0.3 }),
    neptune: Object.freeze({ dist: 4, gapDeg: 1.4, swing: 0.2 }),
});
/** The gap's and the Sun's depth's share of the Earth's angle from the Sun, and the deepest it is put behind the limb. */
const GAP_K = 0.55, DEEP_K = 0.25, DEEP_MAX = 0.8 * DEG2RAD;
/** On the way one comes no nearer to the planet's surface than this (radii from its centre, as if it were a sphere): any lower one would look through its air as if from within. */
const PASS_MIN = 1.08;
/** The planet stands no further toward the Sun than this (the cosine of its position angle at the Earth). */
const LEAN_MAX = 0.8;
/** Nearer the Sun than this (degrees) the Earth cannot be made out while the Sun stands free. */
const LOST_DEG = 1.5;
const N = BODIES.length, SUN = BODY_INDEX.sun;

const clamp = (x, a, b) => Math.min(b, Math.max(a, x));
const dot = (a, b) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];

// Scratch.
const E = new Float64Array(3), S = new Float64Array(3), C = new Float64Array(3);      // EQJ → scene unit vectors: Earth, Sun, planet
const UPV = new Float64Array(3), EASTV = new Float64Array(3), W = new Float64Array(3), T = new Float64Array(3);
const P = new Float64Array(3);      // the planet's centre from the camera, in its radii
const OFF = new Float64Array(3), B3 = new Float64Array(9), ALTAZ = { altDeg: 0, azDeg: 0 };
/** Jupiter as computeGalilean wants it: seen from beside it its light takes no time. */
const JUP = { dirS: S, lightS: S, poleS: S, lightTimeS: 0 };
/** Ecliptic north of J2000 in the scene frame: EQJ (0, −sin ε, cos ε). */
const ECL_N = new Float64Array([0, COS_OBL, SIN_OBL]);

/**
 * @typedef {{ id:string, name:string, dirS:Float64Array, angRadius:number, lightS:Float64Array, distKm:number, hidden:boolean, near:boolean, lit:boolean }} NearMoon
 *   `hidden`: behind the planet; `near`: on our side of it; `lit`: not in its shadow.
 * @typedef {{ id:string, dirS:Float64Array, distR:number, distKm:number, heightKm:number, angRadius:number, flattening:number,
 *   poleS:Float64Array, primeS:Float64Array, lightS:Float64Array, spinDeg:number, litFrac:number,
 *   earthDirS:Float64Array, gapDeg:number, earthSunDeg:number, earthThrough:number, earthHidden:boolean, earthLost:boolean,
 *   sunHidden:number, sunGapDeg:number, gapOf:(dirS:ArrayLike<number>) => number, moons:NearMoon[], look:{azDeg:number, altDeg:number, fovDeg:number} }} NearWorld
 *   `gapOf`: how far outside the globe's limb a direction stands, radians (negative: behind it).
 *   `dirS`: unit, camera → the planet's centre; `distR` in equatorial radii; `heightKm` above the cloud tops (or the ground);
 *   `angRadius`: of the equatorial radius, asin(1/distR); `lightS`: unit, planet → Sun; `litFrac`: how much of the disc is lit;
 *   `gapDeg`: sky between the limb and the Earth; `earthThrough`: the Earth's light left after the rings before it, 0…1;
 *   `sunHidden`: the share of the Sun's disc behind the globe or its rings, 0…1; `sunGapDeg`: its centre's height over the limb (negative: behind).
 */

/** @returns {NearWorld} */
function createNear() {
    const v = () => new Float64Array([1, 0, 0]);
    const near = {
        id: '', dirS: v(), distR: 4, distKm: 0, heightKm: 0, angRadius: 0.25, flattening: 0, poleS: new Float64Array([0, 1, 0]), primeS: v(), lightS: v(),
        spinDeg: 0, litFrac: 0, earthDirS: v(), gapDeg: 1, earthSunDeg: 0, earthThrough: 1, earthHidden: false, earthLost: false, sunHidden: 0, sunGapDeg: 0, moons: [],
        look: { azDeg: 0, altDeg: 0, fovDeg: 40 }, gapOf: (dirS) => limbGap(near, dirS),
    };
    return near;
}

/**
 * The angle from the centre of a spheroid to its limb, seen from `distR` equatorial radii, in the direction `w` on the sky (a unit
 * vector at right angles to `c`). From the tangency of the ray c + t·w with the spheroid, stretched along its pole to a sphere.
 * @param {ArrayLike<number>} c unit, observer → centre
 * @param {ArrayLike<number>} w unit, across
 * @param {ArrayLike<number>} pole unit
 * @param {number} flattening
 * @param {number} distR
 * @returns {number} radians
 */
export function limbAngle(c, w, pole, flattening, distR) {
    const s = 1 / (1 - flattening), k2 = s * s - 1, cp = dot(c, pole), wp = dot(w, pole);
    const a = 1 + k2 * cp * cp, b = k2 * cp * wp, q = 1 + k2 * wp * wp;      // c'·c', c'·w', w'·w'
    const A = distR * distR * b * b - q * (distR * distR * a - 1);
    return Math.atan((-b - Math.sqrt(Math.max(0, b * b - A * a))) / A);
}

/** The unit vector at `c` across the sky toward `d`, into out. */
function across(c, d, out) {
    const k = dot(c, d), x = d[0] - k * c[0], y = d[1] - k * c[1], z = d[2] - k * c[2], l = Math.hypot(x, y, z) || 1;
    out[0] = x / l; out[1] = y / l; out[2] = z / l;
    return out;
}

/** How far outside the limb a direction stands, radians (negative: behind the globe; a great number on the far side of the sky). */
export function limbGap(near, dirS) {
    const sep = Math.acos(clamp(dot(near.dirS, dirS), -1, 1));
    return sep < 1e-9 ? -near.angRadius : sep - limbAngle(near.dirS, across(near.dirS, dirS, T), near.poleS, near.flattening, near.distR);
}

/** The light a direction's ray keeps on its way through the planet's rings, 0…1 (1: it meets none). */
export function throughRings(near, dirS) {
    if (!RING_SYSTEMS[near.id]) return 1;
    // The camera stands at −dirS·distR; the ring plane is x·pole = 0.
    const mu = dot(dirS, near.poleS), h = -near.distR * dot(near.dirS, near.poleS);
    if (Math.abs(mu) < 1e-6) return 1;
    const t = -h / mu;
    if (!(t > 0)) return 1;
    const x = dirS[0] * t - near.dirS[0] * near.distR, y = dirS[1] * t - near.dirS[1] * near.distR, z = dirS[2] * t - near.dirS[2] * near.distR;
    return Math.exp(-ringDepth(near.id, Math.hypot(x, y, z)) / Math.abs(mu));
}

/** A J2000 EQJ vector (AU) → scene unit vector. */
const unit = (v, out) => setSceneUnit(out, v.x, v.y, v.z);

/**
 * Computes the sky beside a planet into `out` (in place).
 * @param {number} tMs UTC milliseconds
 * @param {string} hostId a planet other than the Earth
 * @param {import('../core/types.js').Snapshot} out a snapshot from createSnapshot()
 * @param {{detail?:'frame'|'full'}} [opts]
 * @param {number} [back] so many of the planet's radii nearer to the Earth than the place beside it
 * @returns {import('../core/types.js').Snapshot} out
 */
export function computeWorldSnapshot(tMs, hostId, out, opts, back = 0) {
    if (!out || !out.bodies || out.bodies.length !== N) throw new TypeError('computeWorldSnapshot: `out` must come from createSnapshot()');
    const world = WORLDS[hostId];
    if (!Number.isFinite(tMs) || !world || !hasOrbit(hostId)) return out;
    const full = opts != null && opts.detail === 'full';
    const time = AE.MakeTime(new Date(tMs));
    beginSky(time, tMs, hostId, 'orbit', full, out);
    out.mars = null;
    const near = out.near ?? (out.near = createNear());
    const shape = SHAPES[hostId], ae = BODIES[BODY_INDEX[hostId]].ae, D = world.dist;
    near.id = hostId;
    near.distR = D;
    near.angRadius = Math.asin(1 / D);
    near.flattening = shape.flattening;
    const ax = AE.RotationAxis(ae, time);
    iauBodyMatrix(ax.ra, ax.dec, ax.spin, B3);
    setSceneUnit(near.poleS, B3[2], B3[5], B3[8]);
    setSceneUnit(near.primeS, B3[0], B3[3], B3[6]);
    near.spinDeg = wrap360(ax.spin);

    // The Earth and the Sun as the planet sees them; then again from the camera, whose own place hangs on them.
    const ev = AE.BackdatePosition(time, ae, 'Earth', true), sv = AE.BackdatePosition(time, ae, 'Sun', true);
    const kAU = shape.eqRadiusKm / AU_KM;
    P.fill(0);
    unit(ev, E);
    unit(sv, S);
    for (let pass = 0; pass < 2; pass++) {
        level();
        place(near, world);
        for (let k = 0; k < 3; k++) P[k] = C[k] * D - E[k] * (pass ? back : 0);
        if (pass && back > 0) passBy(near);
        // Camera = centre − P; scene (x, y, z) = EQJ (x, z, −y).
        OFF[0] = -P[0] * kAU; OFF[1] = P[2] * kAU; OFF[2] = -P[1] * kAU;
        setSceneUnit(E, ev.x - OFF[0], ev.y - OFF[1], ev.z - OFF[2]);
        setSceneUnit(S, sv.x - OFF[0], sv.y - OFF[1], sv.z - OFF[2]);
    }
    level();
    near.distR = Math.hypot(P[0], P[1], P[2]);
    near.distKm = near.distR * shape.eqRadiusKm;
    near.angRadius = Math.asin(Math.min(1, 1 / near.distR));
    for (let k = 0; k < 3; k++) near.dirS[k] = P[k] / near.distR;
    setSceneUnit(near.lightS, sv.x, sv.y, sv.z);
    near.litFrac = (1 - dot(near.lightS, near.dirS)) / 2;
    // Height over the clouds along the line of sight to the centre.
    const cp = dot(near.dirS, near.poleS), s = 1 / (1 - shape.flattening);
    near.heightKm = (near.distR - 1 / Math.sqrt(1 + (s * s - 1) * cp * cp)) * shape.eqRadiusKm;

    // The local frame: the Earth ahead on the "horizon", ecliptic north overhead.
    const o = out.observer;
    o.latDeg = 0; o.lonDeg = 0; o.elevM = 0;
    for (let k = 0; k < 3; k++) { o.northS[k] = E[k]; o.upS[k] = o.posS[k] = UPV[k]; o.eastS[k] = EASTV[k]; }
    fillBodies(time, hostId, OFF, out, full);
    o.sunAltDeg = -90;
    o.twilight = 'night';

    // Who stands free, and who is behind the globe or the thick of the rings.
    const bodies = out.bodies, home = earthSlot(hostId);
    for (let i = 0; i < N; i++) {
        const d = bodies[i].dirS;
        bodies[i].above = limbGap(near, d) > 0 && throughRings(near, d) > 0.1;
    }
    const sunDir = bodies[SUN].dirS, earth = bodies[home];
    const sunR = sunAngularRadius(bodies[SUN].distAU);
    near.sunGapDeg = limbGap(near, sunDir) * RAD2DEG;
    near.sunHidden = 1 - sunFree(near, sunDir, sunR) * throughRings(near, sunDir);
    bodies[SUN].above = near.sunHidden < 0.98;
    near.earthDirS.set(earth.dirS);
    near.earthSunDeg = earth.elongDeg;
    near.gapDeg = limbGap(near, earth.dirS) * RAD2DEG;
    near.earthThrough = near.gapDeg > 0 ? throughRings(near, earth.dirS) : 0;
    near.earthHidden = near.earthThrough < 0.1;
    near.earthLost = !near.earthHidden && near.earthSunDeg < LOST_DEG && near.sunHidden < 0.9;
    if (hostId === 'jupiter') fillMoons(near, out, time);
    else near.moons.length = 0;
    worldLook(out, 16 / 9, near.look);
    return out;
}

/** Pushes P out to PASS_MIN. */
function passBy(near) {
    const s = 1 / (1 - near.flattening), k = dot(P, near.poleS), r = Math.sqrt(dot(P, P) + (s * s - 1) * k * k), m = PASS_MIN / r;
    if (m > 1) for (let i = 0; i < 3; i++) P[i] *= m;
}

/** The share of the Sun's disc past the globe's limb (as a circle of the limb's own curvature there). */
function sunFree(near, dirS, sunR) {
    const gap = limbGap(near, dirS), rho = near.angRadius;
    return gap > 1 ? 1 : discVisibleFraction(sunR, rho, Math.max(0, rho + gap));
}

/** UPV and EASTV at the Earth (E): up is ecliptic north; east = north × up, with the Earth for north. */
function level() {
    const k = dot(ECL_N, E);
    const x = ECL_N[0] - k * E[0], y = ECL_N[1] - k * E[1], z = ECL_N[2] - k * E[2], l = Math.hypot(x, y, z) || 1;
    UPV[0] = x / l; UPV[1] = y / l; UPV[2] = z / l;
    EASTV[0] = E[1] * UPV[2] - E[2] * UPV[1];
    EASTV[1] = E[2] * UPV[0] - E[0] * UPV[2];
    EASTV[2] = E[0] * UPV[1] - E[1] * UPV[0];
}

/** C from E and S: where the planet stands in the camera's sky (see the module notes). */
function place(near, world) {
    const sep = Math.acos(clamp(dot(E, S), -1, 1)), side = dot(S, EASTV), swing = Math.tanh(side / (world.swing * DEG2RAD + (world.wide ?? 0) * sep));
    // How far the Sun stands off the Earth's own level (an angle at the Earth; it means nothing while the two pass each other).
    const tilt = Math.atan2(dot(S, UPV), Math.abs(side)) * swing * swing;
    const gap = Math.min(world.gapDeg * DEG2RAD, GAP_K * sep), deep = Math.min(DEEP_MAX, DEEP_K * sep);
    // Saturn's rings open to 27°: on the side their pole leans to, the Earth stands clear of them. Elsewhere the planet is always below.
    const lean = world.byPole ? Math.sign(dot(near.poleS, EASTV)) || 1 : 0;
    let best = -1, share = 1;
    for (let i = 0; i < TRIES.length; i++) {
        const free = stand(near, E, gap * TRIES[i], deep, sep, swing, tilt, lean);
        if (free > best + 0.02) { best = free; share = TRIES[i]; }
        if (free > 0.85) return;
    }
    stand(near, E, gap * share, deep, sep, swing, tilt, lean);
}

/** The gap tried first, and others for when a dense ring stands before the Earth. */
const TRIES = [1, 0.85, 1.15, 0.7, 0.55, 1.3, 0.4];

/** Puts the planet `gap` from the Earth (C) and tells how much of the Earth's light its rings let through. */
function stand(near, earth, gap, deep, sep, swing, tilt, lean) {
    let rho = near.angRadius;
    for (let i = 0; i < 4; i++) {
        // The triangle Earth–Sun–planet: its angle at the Earth, counted from the Sun's side.
        const r = rho + gap, sx = Math.sin(r) * Math.sin(sep);
        const cosA = sx > 1e-9 ? (Math.cos(rho - deep) - Math.cos(r) * Math.cos(sep)) / sx : LEAN_MAX;
        const A = Math.acos(clamp(cosA, 0.25, LEAN_MAX));
        // The planet's position angle with the Sun to the east and to the west of the Earth, and between the two in the days it passes.
        const east = (lean > 0 ? A : -A) + tilt, west = -Math.PI + (lean < 0 ? -A : A) - tilt;
        const th = (east + west) / 2 + ((east - west) / 2) * swing;
        const cr = Math.cos(r), sr = Math.sin(r), c = Math.cos(th), u = Math.sin(th);
        for (let j = 0; j < 3; j++) C[j] = earth[j] * cr + (EASTV[j] * c + UPV[j] * u) * sr;
        rho = limbAngle(C, across(C, earth, W), near.poleS, near.flattening, near.distR);
    }
    near.dirS[0] = C[0]; near.dirS[1] = C[1]; near.dirS[2] = C[2];
    return throughRings(near, earth);
}

/** Jupiter's four moons as discs at their true places: from four radii out they are spread around the observer himself. */
function fillMoons(near, out, time) {
    const g = out.galilean, D = near.distR;
    JUP.dirS = near.dirS; JUP.lightS = near.lightS; JUP.poleS = near.poleS;
    computeGalilean(time, JUP, g);
    while (near.moons.length < 4) {
        const m = GALILEAN[near.moons.length];
        near.moons.push({ id: m.id, name: m.name, dirS: new Float64Array([1, 0, 0]), angRadius: 0, lightS: near.lightS, distKm: 0, hidden: false, near: false, lit: true });
    }
    const R = SHAPES.jupiter.eqRadiusKm;
    for (let k = 0; k < 4; k++) {
        const m = near.moons[k], x = P[0] + g.offS[k * 3], y = P[1] + g.offS[k * 3 + 1], z = P[2] + g.offS[k * 3 + 2];
        const d = Math.hypot(x, y, z);
        m.dirS[0] = x / d; m.dirS[1] = y / d; m.dirS[2] = z / d;
        m.distKm = d * R;
        m.angRadius = Math.asin(Math.min(1, GALILEAN[k].radiusKm / m.distKm));
        m.near = d < D;
        m.hidden = !m.near && limbGap(near, m.dirS) < 0;
        m.lit = !(g.state[k] & MOON_ECLIPSED);
    }
}

/**
 * The composed look for a view of the given aspect (width / height): a field the globe nearly fills, from top to bottom (on a tall screen from
 * side to side, and more), aimed between the Earth and the globe's centre, so that the globe reaches out of the picture on the far side
 * and the Earth stands where the eye goes, a good way off the middle and well clear of the edges.
 * @param {import('../core/types.js').Snapshot} snap
 * @param {number} [aspect]
 * @param {{azDeg:number, altDeg:number, fovDeg:number}} [out]
 * @returns {{azDeg:number, altDeg:number, fovDeg:number}} out
 */
export function worldLook(snap, aspect = 16 / 9, out = { azDeg: 0, altDeg: 0, fovDeg: 40 }) {
    const near = snap?.near, o = snap?.observer;
    if (!near || !o) return out;
    dirToAltAz(near.dirS, o.upS, o.northS, o.eastS, ALTAZ);
    const az = ALTAZ.azDeg > 180 ? ALTAZ.azDeg - 360 : ALTAZ.azDeg, alt = ALTAZ.altDeg;
    const L = LOOKS[near.id] ?? LOOKS.other, asp = clamp(aspect, 0.4, 2.4), k = clamp((asp - 0.55) / 0.75, 0, 1);
    const mix = (i) => L.tall[i] + (L.wide[i] - L.tall[i]) * k;
    const fov = mix(2), halfH = fov / 2, halfW = Math.atan(Math.tan(halfH * DEG2RAD) * asp) * RAD2DEG;
    const within = (x, lim) => clamp(x, -lim, lim);
    out.azDeg = wrap360(within(az * mix(0), (EARTH_ACROSS[0] + (EARTH_ACROSS[1] - EARTH_ACROSS[0]) * k) * halfW));
    out.altDeg = within(alt * mix(1), EARTH_UP * halfH);
    out.fovDeg = fov;
    return out;
}

/** The Earth stands no further from the middle than this share of the way to the edge: across (on a tall screen, whose buttons stand down its side, and a wide one), and up. */
const EARTH_ACROSS = [0.3, 0.52], EARTH_UP = 0.6;
/** Per world: the look's share of the way from the Earth to the globe's centre (across, down) and the field of view (°), wide and tall. */
const LOOKS = Object.freeze({
    saturn: Object.freeze({ wide: Object.freeze([0.85, 0.8, 23]), tall: Object.freeze([0.8, 0.9, 36]) }),
    other: Object.freeze({ wide: Object.freeze([0.55, 0.62, 34]), tall: Object.freeze([0.5, 0.8, 46]) }),
});
