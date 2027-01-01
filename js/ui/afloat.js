/**
 * The words beside a planet (snap.near, astro/host-worlds.js), where nothing rises or sets and nobody stands on anything: how high one
 * floats, what hides what, how the Earth stands. Whole phrases, shared by Up now, the Details card, the top bar and the postcard.
 *
 * @module ui/afloat
 */
import { BODIES, BODY_INDEX } from '../astro/bodies.js';
import { t, dec, N_ } from '../core/i18n.js';

/** Where one stands on a world, as the top bar, the caption and Up now say it: on rock, or at the cloud tops of what has none. */
const STANDING = { moon: N_('On the Moon'), mercury: N_('On Mercury'), venus: N_('On Venus'), mars: N_('On Mars'), jupiter: N_('In Jupiter’s clouds'), saturn: N_('In Saturn’s clouds'),
    uranus: N_('In Uranus’ clouds'), neptune: N_('In Neptune’s clouds') };
export const standingText = (id) => (STANDING[id] ? t(STANDING[id]) : worldName(id));

/** Where one is away from home: a named site on Mars, else the world ('On the Moon', 'Above Saturn'). @param {{id:string, at?:string, name?:string}} host @param {boolean} [orbit] */
export const hostPlace = (host, orbit = false) => (orbit ? t('Above {body}', { body: worldName(host.id) }) : host.id === 'mars' && host.name ? t('{site}, Mars', { site: t(host.name) }) : standingText(host.id));

/** The worlds whose ground can be seen from above; of the others it is the clouds. */
const WITH_GROUND = ['mercury', 'mars'];

/** A world's own name ('Saturn'), whatever its slot holds now. */
export const worldName = (id) => (id in BODY_INDEX ? t(BODIES[BODY_INDEX[id]].name) : String(id));

/** Kilometres to three figures: 482,144 → 482,000. */
export function roundKm(km) {
    const p = 10 ** Math.max(0, Math.floor(Math.log10(Math.max(km, 1))) - 2);
    return Math.round(km / p) * p;
}

/** 'Floating 482,000 km above Saturn’s clouds'. @param {any} near @param {any} ui */
export function floatingText(near, ui) {
    const v = { km: ui.fmt('fmtInt', roundKm(near.heightKm)), body: worldName(near.id) };
    return WITH_GROUND.includes(near.id) ? t('Floating {km} km above the ground of {body}', v) : t('Floating {km} km above {body}’s clouds', v);
}

/** How the Earth stands now, one sentence. @param {any} near */
export function earthText(near) {
    const v = { body: worldName(near.id), deg: dec(near.earthSunDeg, near.earthSunDeg < 10 ? 1 : 0) };
    if (near.earthHidden) return near.gapDeg > 0 ? t('{body}’s rings stand before the Earth just now.', v) : t('{body} hides the Earth just now.', v);
    if (near.earthLost) return t('The Earth stands almost in line with the Sun just now, lost in its glare.');
    if (near.sunHidden > 0.9) return t('{body} hides the Sun, so the Earth can be seen {deg}° beside it.', v);
    return t('The Earth stands {deg}° from the Sun.', v);
}

/**
 * Where a body is, one sentence: behind the planet, off its edge, or as far from the Sun.
 * @param {any} near @param {{dirS:ArrayLike<number>, above:boolean, elongDeg?:number, id:string}} b @param {string} name its name as a subject @param {string} con constellation or ''
 */
export function placeText(near, b, name, con) {
    const gap = near.gapOf(b.dirS) * 180 / Math.PI, v = { body: name, planet: worldName(near.id), con };
    if (gap < 0) return b.id === 'sun' ? t('{body} is behind {planet}, {deg}° under its edge.', { ...v, deg: dec(-gap, 1) }) : t('{body} is behind {planet} now.', v);
    if (!b.above) return t('{body} is behind {planet}’s rings now.', v);
    const deg = dec(gap, gap < 10 ? 1 : 0);
    return con ? t('{body} is {deg}° off {planet}’s edge, in {con}.', { ...v, deg }) : t('{body} is {deg}° off {planet}’s edge.', { ...v, deg });
}

/** What the ⓘ of the summary adds: why the Earth is where it is, and what is true of the picture. @param {any} near @returns {string[]} */
export function whyTexts(near) {
    const drawn = t('Places, phases, sizes, rings and shadows are computed for this moment. The air is drawn about four times too tall, or it would be half a pixel, and the night side a little too bright.');
    return ['mercury', 'venus'].includes(near.id) ? [drawn] : [t('From Mars outward the Earth never strays far from the Sun: at most 47° from Mars, 12° from Jupiter, 6° from Saturn, 3° from Uranus and 2° from Neptune. From the giants it shows only while the planet hides the Sun, as Cassini saw it from behind Saturn in July 2013.'), drawn];
}
