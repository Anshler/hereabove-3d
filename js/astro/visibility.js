/**
 * Can it be seen now, and is it safe to look? The one set of rules behind 'Find it' (ui/body-card.js,
 * sky-guide.js guideRefs), Up now, the intro card, the first tip, the opening Sky look and tonight's
 * verdicts (docs/ASTRONOMY.md §7a). Pure. Safety first: anything beside a Sun that is up or may come
 * up while someone is looking is 'glare', and so is anything whose distance from it is unknown.
 *
 * @module astro/visibility
 */
import { worldTraits } from './bodies.js';
import { angleBetween3 } from './frames.js';
import { SUNRISE_ALT_DEG, extinctionMag, eclipseStarLimitMag } from './photometry.js';

const DEG = Math.PI / 180;

/** Eyes and binoculars stay this far from the Sun (degrees)… */
export const NEAR_SUN_DEG = 15;
/** …from the start of civil dawn until, after sunset, no mountain top can see it. */
const DAWN_ALT_DEG = -6, DUSK_ALT_DEG = -3;
/** In daylight only the Moon and what is as bright as Venus show, this far from the Sun; the Moon easily from 40°. */
export const DAYTIME_MIN_ELONG_DEG = 20;
const DAYTIME_MAG = -3.7, DAYTIME_EASY_MOON_DEG = 40;
/** 'Easy' leaves this much between a body and the faintest thing the eye can see. */
const EASY_MARGIN_MAG = 0.5;
/** The faintest star the eye finds in a clear twilight: [Sun's altitude, magnitude]. */
const TWILIGHT_LIMIT = [[-18, 6.5], [-12, 5], [-9, 3.3], [-6, 1.5], [-3, -1.5], [SUNRISE_ALT_DEG, -3.5]];

/**
 * Closest elongation at which a body can be seen in twilight: the Danjon limit (~7°) for the lunar
 * crescent, a similar figure for brilliant Venus, 12° for everything else (SPEC).
 */
export const glareLimitDeg = (id) => (daytimeCapable(id) ? 7 : 12);
export const daytimeCapable = (id) => id === 'moon' || id === 'venus';

/**
 * What it takes under a dark sky.
 * @returns {'naked-eye'|'binoculars'|'telescope'}
 */
export function equipmentFor(id, mag) {
    if (id === 'neptune' || mag > 9) return 'telescope';
    return id === 'uranus' || mag > 5.5 ? 'binoculars' : 'naked-eye';
}

function sunAltOf(snap) {
    const a = snap?.observer?.sunAltDeg;
    return Number.isFinite(a) ? a : Number(snap?.bodies?.[0]?.altGeomDeg);
}

/** Beside a planet the Sun is out of the way while the planet hides it (snap.near, astro/host-worlds.js). */
const sunGone = (snap) => snap?.near?.sunHidden > 0.9;

/** The Sun is up, or could show itself while someone is looking (unknown counts as up). */
export function sunIsRisk(snap) {
    if (snap?.near) return !sunGone(snap);
    const a = sunAltOf(snap);
    if (a < DAWN_ALT_DEG) return false;
    // West of the meridian it is going down.
    return !(a < DUSK_ALT_DEG && Math.sin(snap?.bodies?.[0]?.azGeomDeg * DEG) <= 0);
}

/** Degrees from the Sun as the observer sees it (without directions, the elongation); NaN when unknown. */
export function sunSepDeg(b, snap) {
    const s = snap?.bodies?.[0]?.dirS;
    if (s && b?.dirS) return angleBetween3(s, b.dirS) / DEG;
    return b?.elongDeg > 0 ? b.elongDeg : NaN;
}

/** The faintest star the eye finds overhead now: twilight, the night sky's own glow, a total eclipse; −∞ by day. */
export function eyeLimitMag(snap) {
    const a = sunAltOf(snap), T = TWILIGHT_LIMIT;
    let lim = a <= T[0][0] ? T[0][1] : -Infinity;
    for (let i = 1; i < T.length; i++) {
        const [a0, m0] = T[i - 1], [a1, m1] = T[i];
        if (a > a0 && a <= a1) lim = m0 + (m1 - m0) * (a - a0) / (a1 - a0);
    }
    lim = Math.max(lim, eclipseStarLimitMag(snap?.eclipse?.obscurationAtObserver));
    const dark = snap?.skyglow?.limitMag;
    return Number.isFinite(dark) ? Math.min(lim, dark) : lim;
}

/**
 * How a body above the horizon can be seen now: 'eye' easily; 'day' by eye, but hard to pick out of
 * the daylight (Venus, a thin Moon); 'binoculars' | 'telescope' needed; 'daylight' hides it; 'glare'
 * lost beside the Sun, where nobody should look; 'hidden' behind the planet one floats beside. Null for the Sun itself (never by eye).
 * @param {any} b BodyState or ExtraState
 * @param {any} snap
 * @returns {'eye'|'day'|'binoculars'|'telescope'|'daylight'|'glare'|'hidden'|null}
 */
export function seeNow(b, snap) {
    if (!b || b.id === 'sun') return null;
    const sep = sunSepDeg(b, snap), sunAlt = sunAltOf(snap);
    // No air and no horizon there: what is not hidden and not in the Sun's glare is as easy as it is bright.
    if (snap?.near) return !b.above ? 'hidden' : !sunGone(snap) && sep < glareLimitDeg(b.id) ? 'glare' : equipmentFor('', b.mag) === 'naked-eye' ? 'eye' : equipmentFor('', b.mag);
    if ((sunIsRisk(snap) && !(sep >= NEAR_SUN_DEG)) || sep < glareLimitDeg(b.id)) return 'glare';
    // (On the Moon and Mercury the sky is black by day: no daylight hides anything, no haze dims it.)
    if ((snap?.host ?? 'earth') !== 'earth' && !worldTraits(snap.host, snap.hostAt).dome) return equipmentFor('', b.mag) === 'naked-eye' ? 'eye' : equipmentFor('', b.mag);
    // From another world the Earth's Moon is a point like any other.
    const moon = b.id === 'moon' && (snap?.host ?? 'earth') === 'earth';
    if (moon && sunAlt < SUNRISE_ALT_DEG) return sep < 12 ? 'binoculars' : 'eye';
    const gear = equipmentFor(b.id, b.mag), alt = b.altDeg ?? b.altGeomDeg;
    const haze = Number.isFinite(alt) ? extinctionMag(alt) - extinctionMag(90) : 0;
    if (!moon && gear === 'naked-eye' && b.mag + haze <= eyeLimitMag(snap) - EASY_MARGIN_MAG) return 'eye';
    if (sunAlt < DAWN_ALT_DEG) return gear === 'naked-eye' ? 'binoculars' : gear;
    if (!moon && !(b.mag <= DAYTIME_MAG)) return 'daylight';
    if (sep < DAYTIME_MIN_ELONG_DEG) return 'glare';
    return moon && sep >= DAYTIME_EASY_MOON_DEG ? 'eye' : 'day';
}
