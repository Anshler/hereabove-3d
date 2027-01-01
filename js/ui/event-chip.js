/**
 * The chip of the event on show (store `ui.event`, app/event-jump.js): its name, and where to look.
 * From the ground that is a direction and a height, kept right as time runs ("Look south-east, 24°
 * up"); from space, what one sees there. Beside it the event's other picture, a place that sees it
 * when one's own does not, and a clear sky when clouds are in the way. Loaded with the first event.
 *
 * @module ui/event-chip
 */
import { hidesSky } from './weather.js';
import { t, N_ } from '../core/i18n.js';

/** Overhead enough to say so (degrees). */
const OVERHEAD_DEG = 75;
/** Where to look is told when the clock has landed, after so long (ms) at the latest. */
const TELL_MS = 2600;
const SPACE = {
    new: N_('The Moon stands between the Earth and the Sun: its dark side faces us'),
    full: N_('The Earth stands between the Sun and the Moon: its lit side faces us'),
    quarter: N_('The Moon stands a quarter turn from the Sun: half of its lit side faces us'),
    moon: N_('The Moon, beyond the Earth'),
    opposition: N_('The Earth stands between the Sun and {body}'),
    inferior: N_('{body} passes between the Earth and the Sun'),
    superior: N_('{body} stands behind the Sun'),
    elongation: N_('{body}, as far from the Sun as it gets for us: {deg}°'),
    brilliancy: N_('{body}, near the Earth and still well lit'),
    rings: N_('The Earth crosses the plane of Saturn’s rings'),
    pair: N_('Two planets in one direction from the Earth, far apart in space'),
    shadow: N_('The Moon’s shadow on the Earth'),
    side: N_('This side of the Earth sees it'),
    equinox: N_('Day and night meet from pole to pole'),
    jun: N_('The north pole leans toward the Sun'),
    dec: N_('The south pole leans toward the Sun'),
};

/** What the picture from space shows (pure; a whole phrase, English key and its variables). */
export function spaceWords(e) {
    const pick = e.kind === 'moon-phase' ? ['new', 'quarter', 'full', 'quarter'][e.quarter ?? 1]
        : e.kind === 'conjunction' ? e.conj ?? (e.space === 'moon' ? 'moon' : 'pair')
            : { opposition: 'opposition', 'max-elongation': 'elongation', brilliancy: 'brilliancy', 'ring-plane': 'rings', transit: 'inferior',
                'solar-eclipse': 'shadow', 'local-solar-eclipse': 'shadow', 'lunar-eclipse': 'side', equinox: 'equinox', solstice: e.season }[e.kind] ?? 'moon';
    return SPACE[pick];
}

/**
 * @param {any} ctx UiCtx (with ui.modes)
 * @returns {{destroy(): void}}
 */
export function mountEventChip(ctx) {
    const { store, ui, bus } = ctx;
    const offs = [];

    /** Where to look now, from the ground. */
    function skyWords(e) {
        if (!e.select) {
            return e.look && e.here ? t('Face {dir}: they can appear anywhere in the sky', { dir: ui.compassWords(e.look.azDeg) }) : '';
        }
        const b = ui.bodyOf(ui.snap, e.select);
        const { alt, az } = b ? ui.altAz(b) : { alt: NaN, az: NaN };
        if (!Number.isFinite(alt)) return '';
        if (alt < 0) return t('Below the horizon now');
        const v = { dir: ui.compassWords(az), deg: Math.round(alt) };
        const gear = e.how === 'binoculars' || e.how === 'telescope';
        if (alt >= OVERHEAD_DEG) return gear ? t('Look almost straight up, with binoculars or a telescope') : t('Look almost straight up');
        return gear ? t('Look {dir}, {deg}° up, with binoculars or a telescope', v) : t('Look {dir}, {deg}° up', v);
    }

    function words(e, clouds) {
        const parts = [];
        if (e.hidden === 'sun') parts.push(t('Not visible from anywhere: too close to the Sun'));
        else if (e.hidden && e.hidden !== 'new') parts.push(t('Not visible from {place}', { place: ui.placeShort(store.get().observer) }));
        // (Without the 3D view an event that is not in the sky here is told as from space: where it stands is beside the Sun, or below.)
        if (e.side === 'space' || (!e.here && e.space)) parts.push(t(spaceWords(e), { body: e.body ? ui.bodyName(e.body) : '', deg: Math.round(e.elongDeg ?? 0) }));
        else parts.push(skyWords(e));
        if (clouds) parts.push(t('behind clouds'));
        return parts.filter(Boolean).join(' · ');
    }

    function sync() {
        const e = store.get().ui.event;
        if (!e) { ui.modes?.clear('event'); return ''; }
        const clouds = e.side === 'sky' && e.here && hidesSky(ui.weather);
        const detail = words(e, clouds);
        ui.modes?.set('event', {
            icon: 'calendar', title: e.title, detail,
            actions: [
                ...(clouds ? [{ label: t('Clear sky'), run: () => ui.act('setWeatherTaste', 'clear') }] : []),
                ...(e.other ? [{ label: e.side === 'sky' ? t('From space') : t('From the ground'), run: () => ui.act('otherView') }] : []),
                ...(e.go ? [{ label: t('Go where it can be seen'), run: () => ui.act('goWhereSeen') }] : []),
            ],
            exit: { label: t('Done'), run: () => ui.act('endEvent') },
        });
        return detail;
    }

    /** Told once the clock is there: on the way the sky still is the old one. */
    let untold = null, timer = 0;
    function tell() {
        const e = untold;
        clearTimeout(timer);
        untold = null;
        if (!e || store.get().ui.event !== e) return;
        const detail = sync();
        bus?.emit?.('announce', detail ? `${e.title}: ${detail}` : e.title);
    }
    offs.push(store.subscribe((s) => s.ui.event, (e) => {
        sync();
        untold = e;
        clearTimeout(timer);
        if (e) timer = setTimeout(tell, TELL_MS);
    }, { immediate: true }));
    offs.push(ui.on('snap', () => {
        if (!store.get().ui.event) return;
        sync();
        if (untold && Math.abs((ui.snap?.tMs ?? NaN) - untold.atMs) < 2 * 60e3) tell();
    }));
    offs.push(ui.on('weather', () => { if (store.get().ui.event) sync(); }));
    return { destroy() { offs.forEach((off) => off()); clearTimeout(timer); ui.modes?.clear('event'); } };
}
