/**
 * "See the Earth from…": one list for every place to look at the Earth from, the same in Tools, in a
 * world's own card and in Explore. The Sun's side is the view from L1, the Moon's is Earthrise; the
 * planets are the host worlds (astro/host-worlds.js, host-mars.js): over the planet's edge, and then
 * down to its ground or clouds. Away from home a chip says where one is, how far the Earth is, and the
 * way back.
 *
 * @module ui/worlds
 */
import { AU_KM, BODY_INDEX, hasGround, hostAt, worldTraits } from '../astro/bodies.js';
import { fmtDistKm, fmtLightTime } from '../core/format.js';
import { t, N_ } from '../core/i18n.js';

/** [id, name in the list, what one sees, the view's own name]. In the order of the distance from the Sun, the Moon first. */
const LIST = [
    ['sun', N_('The Sun’s side'), N_('The whole daylit Earth from 1.5 million km, as NASA’s DSCOVR sees it'), N_('The Earth from the Sun’s side')],
    ['moon', N_('The Moon'), N_('Earthrise: it climbs over the Moon’s edge'), N_('The Earth from the Moon')],
    ['mercury', N_('Mercury'), N_('Over a scorched, airless rock'), N_('The Earth from Mercury')],
    ['venus', N_('Venus'), N_('Over clouds that never part'), N_('The Earth from Venus')],
    ['mars', N_('Mars'), N_('A blue star over the red planet'), N_('The Earth from Mars')],
    ['jupiter', N_('Jupiter'), N_('Beside the giant that hides the Sun'), N_('The Earth from Jupiter')],
    ['saturn', N_('Saturn'), N_('Through the light of the rings, as Cassini saw it'), N_('The Earth from Saturn')],
    ['uranus', N_('Uranus'), N_('Almost lost beside a faraway Sun'), N_('The Earth from Uranus')],
    ['neptune', N_('Neptune'), N_('From the edge, where the Sun is a star'), N_('The Earth from Neptune')],
];
/** What is under one's feet there: rock, or clouds where there is no ground. */
const CLOUDS = new Set(['jupiter', 'saturn', 'uranus', 'neptune']);

/** The world one looks from now: 'sun' and 'moon' for the viewpoints near the Earth, a host's id, or ''. */
export function worldOf(s) {
    if (s.host?.id && s.host.id !== 'earth') return s.host.id;
    return s.view?.vantage === 'l1' ? 'sun' : s.view?.vantage === 'moon' ? 'moon' : '';
}
const row = (id) => LIST.find((w) => w[0] === id);
/** 'The Earth from Saturn'. */
export const worldTitle = (id) => (row(id) ? t(row(id)[3]) : '');
/** Every world as {id, name, detail}, in words. */
export const worldList = () => LIST.map(([id, name, detail]) => ({ id, name: t(name), detail: t(detail) }));

/** The worlds as menu items (ui/dom.js menu). */
export function worldItems(ctx) {
    const { store, ui } = ctx, now = worldOf(store.get());
    return worldList().map(({ id, name, detail }) => ({
        kind: 'radio', group: t('See the Earth from'), icon: id === 'sun' ? 'sun' : id === 'moon' ? 'moon' : 'planet', name, detail,
        checked: () => now === id, run: () => ui.act('seeEarthFrom', id),
    }));
}

/** The other way to look from a world: [{label, run}] down from orbit, or up again; none where there is no ground (yet). */
export function otherSide(ctx, id, ground) {
    if (!hasGround({ id, at: 'ground' })) return [];
    const go = (at) => () => ctx.ui.act('seeEarthFrom', id, { at });
    return [ground ? { label: t('Up into orbit'), run: go('orbit') } : { label: CLOUDS.has(id) ? t('Down to the clouds') : t('Down to the ground'), run: go('ground') }];
}

/**
 * The chip of the world one looks from (the planets'; L1 and the Moon's orbit keep the viewpoint's own
 * chip, ui/view-switch.js), or null on the Earth.
 */
export function worldChip(ctx) {
    const { store, ui } = ctx, s = store.get(), id = s.host?.id;
    if (!id || id === 'earth') return null;
    const b = ui.snap?.host === id ? ui.snap.bodies[BODY_INDEX[id]] : null, near = ui.snap?.host === id ? ui.snap.near : null;
    const ground = hostAt(s.host) === 'ground', veiled = ground && worldTraits(s.host)?.veiled;
    const words = [];
    if (b && Number.isFinite(b.distAU)) words.push(t('{dist} away · its light takes {time}', { dist: fmtDistKm(b.distAU * AU_KM), time: fmtLightTime(b.lightTimeS) }));
    if (veiled) words.push(t('never seen from the ground: 60 km of cloud lie over it'));
    else if (near?.earthHidden) words.push(t('hidden just now'));
    else if (ground && b && !b.above) words.push(t('below the horizon now'));
    return {
        icon: id === 'moon' ? 'moon' : 'planet', title: worldTitle(id), detail: words.join(' · '),
        actions: otherSide(ctx, id, ground),
        exit: { label: t('Back to the Earth'), done: t('Back to the Earth'), run: () => ui.act('leaveWorld') },
    };
}
