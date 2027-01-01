/**
 * Captions like a film's, in fine light type straight on the picture. Three moments share one element:
 *
 *  - 'launch': the opening in space, as the beams leave the place (bus 'intro' from app/intro.js): how many worlds
 *    are up, centred under the globe;
 *  - 'land': the arrival on a street (the opening's, a trip's): the place, its local time and one line about the light
 *    or the sky;
 *  - still: while the interface has stepped back (ui/still.js): the place, the time and the weather, small.
 *
 * It sits on <body> outside #ui-root (which the opening hides), takes no input and is hidden from assistive
 * technology: the opening's words are announced politely instead (bus 'announce').
 *
 * @module ui/film-caption
 */
import { standingText, worldName } from './afloat.js';
import { h, setText } from './dom.js';
import { t, tn, N_, intl } from '../core/i18n.js';
import { seeNow } from '../astro/visibility.js';
import { lightNow } from '../astro/light.js';
import { isStorm } from '../core/weather-taste.js';
import { weatherText } from './weather.js';

/** How long the title stays in space, and the arrival's words after a trip (ms). */
const TITLE_MS = 3200, LAND_MS = 6000;

/**
 * How many bodies are above the horizon (refracted altitude > 0). Pure.
 * @param {any[]|null|undefined} bodies Snapshot bodies
 * @param {(b:any) => {alt:number}} altAz the UI's apparent altitude
 */
export function worldsAbove(bodies, altAz) {
    let n = 0;
    for (const b of bodies || []) {
        const a = altAz(b)?.alt;
        if (Number.isFinite(a) && a > 0) n += 1;
    }
    return n;
}

/**
 * How many of them the eye finds easily now (never the Sun). Pure.
 * @param {any} snap Snapshot
 * @param {(b:any) => {alt:number}} altAz
 */
export function easyAbove(snap, altAz) {
    return worldsAbove(snap?.bodies?.filter((b) => seeNow(b, snap) === 'eye'), altAz);
}

/**
 * The words in space ("5 worlds above you, 3 easy to see"), and the spoken form with the place and time. Pure.
 * @param {string} place @param {string} clock
 * @param {number} n worlds above the horizon @param {number} [easy] of them, easy to see now
 */
export function introCaption(place, clock, n, easy = 0) {
    const worlds = !(n > 0) ? t('every world below your horizon')
        : easy > 0 ? tn('{n} world above you, easy to see', '{n} worlds above you, {m} easy to see', n, { m: easy })
            : tn('{n} world above you', '{n} worlds above you, none easy to see now', n);
    const line = `${worlds.charAt(0).toUpperCase()}${worlds.slice(1)}`;
    return { line, spoken: `${place}, ${clock}. ${line}.` };
}

/** One line per light, alone and with the worlds that are easy to see. */
const LINES = {
    dawn: [N_('First light'), N_('First light, with {worlds} still in the sky')],
    morning: [N_('Morning light'), N_('Morning light')],
    noon: [N_('The Sun is high'), N_('The Sun is high')],
    golden: [N_('The last gold of the day'), N_('The last gold of the day')],
    dusk: [N_('The blue hour'), N_('The blue hour, with {worlds} coming out')],
    night: [N_('Deep night'), N_('Deep night, with {worlds} in the sky')],
};
const FALLING = { storm: N_('A thunderstorm is passing'), rain: N_('Rain is falling'), snow: N_('Snow is falling'), fog: N_('Fog has taken the distance') };

/** What falls (or, for fog, stands) in the air, a key of FALLING, or ''. @param {any} w weather */
export const falling = (w) => (!w ? '' : isStorm(w.code) ? 'storm' : w.snowCmH > 0.05 ? 'snow' : w.rainMmH > 0.05 ? 'rain' : (w.visM ?? 1e9) < 900 ? 'fog' : '');

/**
 * The arrival's line about the light or the sky: what falls, else the light with up to two worlds easy to see. Pure.
 * @param {{light:string, sunAltDeg:number, weather:any, worlds:string[]}} s worlds: their names, best first
 */
export function arrivalLine({ light, sunAltDeg, weather, worlds }) {
    const w = weather, falls = falling(w);
    if (falls) return t(FALLING[falls]);
    // (A winter noon in the north is no high Sun.)
    if (light === 'noon' && sunAltDeg < 35) return t('Soft daylight');
    const closed = w && (1 - w.low) * (1 - w.mid) < 0.1, hidden = closed || (w && Math.max(w.low, w.mid) > 0.7), some = hidden ? [] : worlds.slice(0, 2);
    // (Through gaps the last gold comes under the clouds, too; not through a closed sky.)
    if (!some.length) return hidden && (closed || light !== 'golden') ? (light === 'night' ? t('A clouded night') : t('Soft light under the clouds')) : t(LINES[light][0]);
    return t(LINES[light][1], { worlds: intl(Intl.ListFormat, { type: 'conjunction' }).format(some) });
}

/**
 * Mounts the captions.
 * @param {any} ctx UiCtx (store, bus, clock, ui)
 * @returns {{destroy(): void}}
 */
export function mountFilmCaption(ctx) {
    const { bus, ui, store } = ctx;
    const title = h('span', { class: 'film__place' }), when = h('span', { class: 'film__when' }), line = h('span', { class: 'film__line' }), credit = h('span', { class: 'film__credit' });
    const el = h('div', { class: 'film', 'aria-hidden': 'true', hidden: true }, title, when, line, credit);
    document.body.appendChild(el);
    let kind = '', timer = 0;

    /** @param {boolean} [quick] the interface is back where it stood */
    function hide(quick = false) {
        if (!kind) return;
        kind = '';
        clearTimeout(timer);
        el.classList.toggle('is-quick', quick);
        el.classList.remove('is-on');
        timer = setTimeout(() => { el.hidden = true; }, 900);
    }
    function show(k, a, b, c, d = '') {
        clearTimeout(timer);
        setText(title, a); setText(when, b); setText(line, c); setText(credit, d);
        if (kind === k) return;
        kind = k;
        el.hidden = false;
        el.classList.remove('is-on', 'is-quick');
        el.dataset.kind = k;
        void el.offsetWidth;   // start the fade from the hidden state
        el.classList.add('is-on');
    }
    const place = () => (ui.afloat() ? t('Above {body}', { body: worldName(ui.afloat()) }) : ui.away() ? (ui.onMars() && store.get().host.name ? t('{site}, Mars', { site: t(store.get().host.name) }) : standingText(store.get().host.id)) : ui.placeShort(store.get().observer));

    /** The day, unless it is today there; its year when it is another. */
    function day(ms, long) {
        const { y, mo, d } = ui.zoned(ms), n = ui.zoned(Date.now());
        return !long && y === n.y && mo === n.mo && d === n.d ? '' : ui.fmtDate(ms, { weekday: long ? 'long' : 'short', day: 'numeric', month: long ? 'long' : 'short', year: y !== n.y && 'numeric' });
    }

    function launch() {
        const snap = ui.snap;
        if (!snap || ui.layout === 'text') return;
        const c = introCaption(ui.placeShort(store.get().observer), ui.fmtClock(snap.tMs), worldsAbove(snap.bodies, ui.altAz), easyAbove(snap, ui.altAz));
        show('launch', c.line, '', '');
        bus.emit('announce', c.spoken);
        timer = setTimeout(() => hide(), TITLE_MS);
    }
    function land() {
        const snap = ui.snap, o = store.get().observer;
        if (!snap) return;
        const worlds = snap.bodies.filter((b) => b.above && seeNow(b, snap) === 'eye').sort((p, q) => p.mag - q.mag).map((b) => ui.bodySubject(b.id, false));
        const c = store.get().ui.chase;
        const words = c ? c.rising ? t('The Sun is rising here, right now') : t('The Sun is setting here, right now') : arrivalLine({ light: lightNow(snap.tMs, o), sunAltDeg: snap.observer.sunAltDeg, weather: ui.weather, worlds });
        show('land', place(), `${day(snap.tMs, true)} · ${ui.fmtClock(snap.tMs)}`, words,
            // (The interface, with the credit the map asks for, is still away.)
            store.get().status.introPlaying ? (ui.credited ?? String)(t('© OpenStreetMap · Mapterhorn · EOX · Open-Meteo')) : '');
        bus.emit('announce', `${ui.placeLabel(o)}, ${ui.fmtClock(snap.tMs)}. ${words}.`);
    }
    function rest() {
        const s = store.get();
        if (!s.ui?.still || !ui.snap || s.ui.trip) { if (kind === 'still' || (kind === 'land' && !s.status.introPlaying)) hide(!s.ui.trip); return; }
        if (kind === 'land') return;
        const w = s.view.mode === 'sky' ? ui.weather : null;
        show('still', place(), [day(ui.snap.tMs, false), ui.fmtClock(ui.snap.tMs), w && weatherText(w, true)].filter(Boolean).join(' · '), '');
    }

    const offs = [
        bus.on('intro', (p) => {
            if (p === 'launch') launch();
            else if (p === 'land') land();
            else if (p === 'descend' || p === 'skip' || (p === 'done' && kind !== 'still')) hide(p !== 'descend');
        }),
        store.subscribe((s) => s.ui?.still, rest),
        // A trip has landed and nobody has moved: the big caption first.
        store.subscribe((s) => !!s.ui?.trip, (on, was) => {
            if (!on && was && store.get().ui.still) { land(); timer = setTimeout(() => { kind = ''; rest(); }, LAND_MS); } else rest();
        }), ui.on('snap', () => { if (kind === 'still') rest(); }), ui.on('weather', () => { if (kind === 'still') rest(); }),
    ];
    return { destroy() { offs.forEach((off) => off()); clearTimeout(timer); el.remove(); } };
}
