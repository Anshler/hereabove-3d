/**
 * Body registry and physical constants shared by every group.
 *
 * The order of BODIES is a contract: Snapshot.bodies, beam instances, glyph
 * vertices and the 1–9 keyboard shortcuts all index into it. Names are English, marked for the
 * string table (core/i18n.js): show them with t(name).
 *
 * @module astro/bodies
 */

import { N_ } from '../core/i18n.js';

/** Kilometres per astronomical unit (IAU 2012). */
export const AU_KM = 149597870.7;
/** Earth equatorial radius in km (WGS84). One scene unit equals this length. */
export const EARTH_RADIUS_KM = 6378.137;
/** Earth radii per astronomical unit (≈ 23454.8). */
export const AU_ER = AU_KM / EARTH_RADIUS_KM;
/** Light travel time across one astronomical unit, in seconds. */
export const LIGHT_S_PER_AU = 499.004784;
/** Mean lunar radius in Earth radii (1737.4 km / 6378.137 km ≈ 0.27240). */
export const MOON_RADIUS_ER = 1737.4 / 6378.137;
/** Solar radius in km (IAU 2015 nominal; astronomy-engine's SUN_RADIUS_KM for its eclipse contacts). */
export const SUN_RADIUS_KM = 695700;
/**
 * Angular radius of the Sun's disc seen from exactly 1 AU, in radians: asin(R☉ / 1 AU) ≈ 959.2″.
 * The true radius varies ±1.7 % over the year; use {@link sunAngularRadius} for it.
 */
export const SUN_ANG_RADIUS_1AU_RAD = Math.asin(SUN_RADIUS_KM / AU_KM);

/**
 * True angular radius of the Sun's disc at a distance, in radians: asin(R☉ / d). The one rule
 * shared by the snapshot's obscuration, the globe's umbra and the drawn disc, so all three agree
 * with astronomy-engine's contact times. Non-positive or non-finite input gives the 1 AU value.
 * @param {number} distAU Distance to the Sun in AU (a snapshot's `bodies[0].distAU`).
 * @returns {number} Radians (≈ 0.004585 at aphelion, 0.004742 at perihelion).
 */
export function sunAngularRadius(distAU) {
    return distAU > 0 && distAU < Infinity ? Math.asin(Math.min(1, SUN_RADIUS_KM / (distAU * AU_KM))) : SUN_ANG_RADIUS_1AU_RAD;
}

/**
 * @typedef {'sun'|'moon'|'mercury'|'venus'|'mars'|'jupiter'|'saturn'|'uranus'|'neptune'} BodyId
 * @typedef {{id:BodyId, ae:string, name:string, kind:'star'|'moon'|'planet', color:string, light?:string, radiusKm:number, key:string}} BodyInfo
 */

/**
 * The nine tracked bodies, in contract order. `ae` is the astronomy-engine body
 * name; `color` is the sRGB hex used by beams, glyphs, labels and CSS
 * (`--body-<id>`); `light` is the colour of its light in the sky where that is paler than its label
 * (Jupiter's B−V is 0.83, Saturn's 1.04; Betelgeuse's 1.85); `key` is the keyboard shortcut that selects the body.
 * The array is frozen so an accidental in-place sort cannot silently break the
 * order contract for every consumer; the entries themselves stay extensible.
 * @type {ReadonlyArray<BodyInfo>}
 */
export const BODIES = Object.freeze([
    { id: 'sun', ae: 'Sun', name: N_('Sun'), kind: 'star', color: '#ffd36b', radiusKm: SUN_RADIUS_KM, key: '1' },
    { id: 'moon', ae: 'Moon', name: N_('Moon'), kind: 'moon', color: '#d8dde6', radiusKm: 1737.4, key: '2' },
    { id: 'mercury', ae: 'Mercury', name: N_('Mercury'), kind: 'planet', color: '#b9b2aa', radiusKm: 2439.7, key: '3' },
    { id: 'venus', ae: 'Venus', name: N_('Venus'), kind: 'planet', color: '#fff4d6', radiusKm: 6051.8, key: '4' },
    { id: 'mars', ae: 'Mars', name: N_('Mars'), kind: 'planet', color: '#ff6a3d', light: '#ffc497', radiusKm: 3389.5, key: '5' },
    { id: 'jupiter', ae: 'Jupiter', name: N_('Jupiter'), kind: 'planet', color: '#e9c08f', light: '#fff1dc', radiusKm: 69911, key: '6' },
    { id: 'saturn', ae: 'Saturn', name: N_('Saturn'), kind: 'planet', color: '#e8c872', light: '#ffe9c2', radiusKm: 58232, key: '7' },
    { id: 'uranus', ae: 'Uranus', name: N_('Uranus'), kind: 'planet', color: '#9fe3e6', radiusKm: 25362, key: '8' },
    { id: 'neptune', ae: 'Neptune', name: N_('Neptune'), kind: 'planet', color: '#7f97ff', radiusKm: 24622, key: '9' },
]);

/**
 * The Earth as a target for an observer on another world: it takes that world's own slot (whose body
 * is under the observer's feet, or beside him), with that slot's id and key, so every consumer that
 * indexes BODIES (glyphs, labels, the 1–9 keys, URL ids) stays valid; only what is shown (name,
 * colour, astronomy-engine body) changes. `target` names the body it really is.
 * @param {BodyInfo} b
 * @returns {Readonly<BodyInfo & {target:string}>}
 */
const earthInSlot = (b) => Object.freeze({
    id: b.id, target: 'earth', ae: 'Earth', name: N_('Earth'), kind: 'planet', color: '#6fb6ff', radiusKm: 6371.0, key: b.key,
});

/**
 * The worlds the Earth can be looked at from, in contract order ('earth' first: the home sky).
 * 'moon' is reserved: its orbit is the globe view's vantage 'moon' (Earthrise), its ground not built yet.
 */
export const HOST_IDS = Object.freeze(['earth', 'moon', 'mercury', 'venus', 'mars', 'jupiter', 'saturn', 'uranus', 'neptune']);

/**
 * The nine slots as seen from each host world: the Earth's sky (BODIES), and the others', where the
 * world's own slot holds the Earth (ROADMAP stand-on-mars).
 * @type {Readonly<Record<string, ReadonlyArray<BodyInfo>>>}
 */
export const HOST_BODIES = Object.freeze(Object.fromEntries(HOST_IDS.map((h) => [h,
    h === 'earth' ? BODIES : Object.freeze(BODIES.map((b) => (b.id === h ? earthInSlot(b) : b)))])));

/** The Earth as Mars's slot shows it (index 4, key 5, id 'mars'). */
export const EARTH_TARGET = HOST_BODIES.mars[4];

/** A host's id: of a store host `{id, at, …}`, or the id itself (a snapshot's `host`); 'earth' when unknown. */
const hostId = (h) => { const id = typeof h === 'string' ? h : h?.id; return Object.hasOwn(HOST_BODIES, id ?? '') ? id : 'earth'; };

/**
 * The slot table for a host world ('earth' when unknown).
 * @param {string|{id:string}|null|undefined} host a snapshot's `host`, or the store's
 * @returns {ReadonlyArray<BodyInfo>}
 */
export function hostBodies(host) { return HOST_BODIES[hostId(host)]; }

/**
 * The slot that holds the Earth in a host's sky: its index in BODIES, or −1 on the Earth itself.
 * @param {string|{id:string}|null|undefined} host
 * @returns {number}
 */
export function earthSlot(host) { return HOST_BODIES[hostId(host)].findIndex((b) => b.target === 'earth'); }

/** Where one is on a world when nothing says otherwise: on Mars and the Moon on the ground, at the others beside them. */
export const HOST_AT_DEFAULT = Object.freeze({
    earth: 'ground', moon: 'ground', mercury: 'orbit', venus: 'orbit', mars: 'ground', jupiter: 'orbit', saturn: 'orbit', uranus: 'orbit', neptune: 'orbit',
});

/**
 * What a place on a world has: the one table the renderers, the labels and the panels ask, so that none of them names a world.
 *  - `ground`: what one stands on ('earth': the real place, its sea and horizon; 'mars': the red desert; null: nothing, one floats)
 *  - `dome`: the module that draws the air overhead ('earth', 'mars', null: black sky)
 *  - `refracts`: the Earth's air lifts what stands low (astro/photometry.js); elsewhere nothing bends the light by as much as a pixel
 *  - `ext`: how the air dims and reddens, magnitudes per airmass for red, green and blue (null: not at all). Mars's dust is nearly grey
 *    (illustrative: much of what it takes out it scatters forward into the glow round the Sun, so a low Sun stays a disc in rover pictures)
 *  - `sunGlow`: the colour of the glow round the Sun (null: the Earth's rules; Mars's dust scatters a blue one)
 *  - `horizon`: whether anything rises and sets: compass letters, altitudes, "above the horizon"
 * A new ground is a line here, and `hasGround` lets one stand on it.
 */
const SPACE = Object.freeze({ ground: null, dome: null, refracts: false, ext: null, sunGlow: null, horizon: false });
const GROUND_TRAITS = Object.freeze({
    earth: Object.freeze({ ground: 'earth', dome: 'earth', refracts: true, ext: Object.freeze([0.10, 0.17, 0.30]), sunGlow: null, horizon: true }),
    // (render/world-place.js draws the rest. `veiled`: sixty kilometres of cloud; neither the Sun nor a star nor the Earth is ever seen from there.)
    moon: Object.freeze({ ground: 'land', dome: null, refracts: false, ext: null, sunGlow: Object.freeze([0.14, 0.14, 0.14]), horizon: true }),
    mercury: Object.freeze({ ground: 'land', dome: null, refracts: false, ext: null, sunGlow: Object.freeze([0.14, 0.137, 0.13]), horizon: true }),
    venus: Object.freeze({ ground: 'land', dome: 'own', refracts: false, ext: Object.freeze([30, 30, 30]), sunGlow: null, horizon: true, veiled: true }),
    mars: Object.freeze({ ground: 'land', dome: 'mars', refracts: false, ext: Object.freeze([0.20, 0.21, 0.23]), sunGlow: Object.freeze([0.55, 0.72, 1.0]), horizon: true }),
    // (From astro/world-air.js extinctionOf, which its test holds these to.)
    jupiter: Object.freeze({ ground: 'clouds', dome: 'own', refracts: false, ext: Object.freeze([0.17, 0.23, 0.39]), sunGlow: Object.freeze([1, 0.90, 0.74]), horizon: true }),
    saturn: Object.freeze({ ground: 'clouds', dome: 'own', refracts: false, ext: Object.freeze([0.42, 0.61, 1.08]), sunGlow: Object.freeze([1, 0.86, 0.62]), horizon: true }),
    uranus: Object.freeze({ ground: 'clouds', dome: 'own', refracts: false, ext: Object.freeze([0.54, 0.50, 0.71]), sunGlow: Object.freeze([0.86, 1, 0.98]), horizon: true }),
    neptune: Object.freeze({ ground: 'clouds', dome: 'own', refracts: false, ext: Object.freeze([0.59, 0.41, 0.47]), sunGlow: Object.freeze([0.78, 0.94, 1]), horizon: true }),
});

/** Can one stand there (yet)? @param {string|{id:string}|null|undefined} host */
export const hasGround = (host) => Object.hasOwn(GROUND_TRAITS, hostId(host));
/** Is there a view of the Earth from beside it? Of every planet but the Earth; the Moon's is the globe view's Earthrise. */
export const hasOrbit = (host) => { const id = hostId(host); return id !== 'earth' && id !== 'moon'; };

/**
 * 'ground' or 'orbit': where a host is looked from, a place that is not built yet counting as the other kind.
 * @param {string|{id:string, at?:string}|null|undefined} host
 * @returns {'ground'|'orbit'}
 */
export function hostAt(host) {
    const id = hostId(host), at = typeof host === 'object' ? host?.at : undefined;
    const want = at === 'orbit' || at === 'ground' ? at : HOST_AT_DEFAULT[id];
    if (want === 'ground') return hasGround(id) || !hasOrbit(id) ? 'ground' : 'orbit';
    return hasOrbit(id) ? 'orbit' : 'ground';
}

/** Away from the Earth, on or beside another world. @param {string|{id:string}|null|undefined} host */
export const isAway = (host) => hostId(host) !== 'earth';
/** Floating beside another world. @param {string|{id:string, at?:string}|null|undefined} host */
export const isOrbit = (host) => isAway(host) && hostAt(host) === 'orbit';
/** Standing on the ground of `id` (not floating beside it). @param {string|{id:string, at?:string}|null|undefined} host @param {string} id */
export const standsOn = (host, id) => hostId(host) === id && hostAt(host) === 'ground';
/** Is this host a place the app can show? (The Moon is not, until it has a ground.) @param {string|{id:string}|null|undefined} host */
export const isHostBuilt = (host) => hasGround(host) || hasOrbit(host);

/**
 * What the place has (see the table above).
 * @param {string|{id:string, at?:string}|null|undefined} host @param {'ground'|'orbit'} [at] with an id alone
 * @returns {typeof SPACE}
 */
export function worldTraits(host, at) {
    const h = typeof host === 'string' && at ? { id: host, at } : host;
    return hostAt(h) === 'ground' ? GROUND_TRAITS[hostId(h)] ?? SPACE : SPACE;
}

/**
 * How strongly refraction lifts what is drawn (astro/photometry.js liftByRefraction, REFRACT_CHUNK): `k` in the Earth's air, 0 elsewhere.
 * @param {{refracts:boolean}|null|undefined} world what worldTraits says (render modules read it from `rc.world`; none: the Earth)
 * @param {number} k the view blend
 */
export const airBend = (world, k) => (world?.refracts === false || !(k > 0) ? 0 : Math.min(1, k));

/**
 * Index of each body in BODIES, e.g. `BODY_INDEX.mars === 4`.
 * @type {Readonly<Record<BodyId, number>>}
 */
export const BODY_INDEX = Object.freeze(Object.fromEntries(BODIES.map((b, i) => [b.id, i])));

/**
 * Body ids in contract order.
 * @type {ReadonlyArray<BodyId>}
 */
export const BODY_IDS = Object.freeze(BODIES.map((b) => b.id));

/**
 * True when `id` names one of the nine tracked bodies.
 * @param {unknown} id
 * @returns {id is BodyId}
 */
export function isBodyId(id) {
    // hasOwnProperty guards against prototype keys such as 'constructor'.
    return typeof id === 'string' && Object.prototype.hasOwnProperty.call(BODY_INDEX, id);
}

/**
 * Looks up a body by id.
 * @param {string} id
 * @returns {BodyInfo|null} The registry entry, or null for an unknown id.
 */
export function bodyById(id) {
    return isBodyId(id) ? BODIES[BODY_INDEX[id]] : null;
}
