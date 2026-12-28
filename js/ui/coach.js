/**
 * Tips without a veil: one small card at a time in the corner, at the moment it helps, and nothing dimmed or blocked.
 * Each is gone for good once its thing was done or the card dismissed (prefs `tipsDone`), and the next one waits a
 * while. On the street: is this your place, look around, go somewhere, rise, see another light, listen, and that the interface
 * steps back. On the globe: meet a world, go down to the street. `ui.showTips()` starts them over; Esc closes one.
 *
 * Whoever knew the old tabs (introSeen, `uiVersion` < 2) gets one 'what moved' message when ready.
 *
 * @module ui/coach
 */

import { h, on, setText } from './dom.js';
import { icon } from './icons.js';
import { load as loadPref, save as savePref } from '../core/prefs.js';
import { t, N_ } from '../core/i18n.js';
import { seeNow } from '../astro/visibility.js';
import { lightNow } from '../astro/light.js';
import { isGuessedPlace, canLift, canWalk } from '../core/store.js';

/** Between two tips, and from the moment one could help until it shows (ms). */
const GAP_MS = 9000, SETTLE_MS = 1400;
/** The interface stays up this long for a new card. */
const READ_MS = 14000;
/** What someone who has been here before the cards already knows. */
const KNOWN = ['place', 'look', 'rise', 'world', 'street'];

const sky = (s) => s.view?.mode === 'sky' && s.host?.id === 'earth';
const globe = (s) => s.view?.mode === 'orbit' && (s.view.vantage ?? 'none') === 'none' && !s.view.system;
const GUESS = N_('This is {city}, a guess from your clock. Your own street is a search away.');
const LISTEN = N_('Wind, rain, birds or crickets, as the hour and the weather have it.');
const DOWN = N_('Go down through the air and see this sky from the ground.');
/** The tips in order: [id, when it can help, title, text with a mouse, text on touch] (English; t() where shown). */
export const TIPS = Object.freeze([
    ['place', (s) => isGuessedPlace(s.observer) && (sky(s) || globe(s)), N_('Is this your place?'), GUESS, GUESS],
    ['look', sky, N_('Look around'), N_('Drag the picture to turn. Scroll to come closer.'), N_('Drag the picture to turn. Pinch to come closer.')],
    ['walk', (s) => sky(s) && canWalk(s), N_('Go for a walk'), N_('Click the ground to go there, up to 100 m at a time.'),
        N_('Tap the ground to go there, up to 100 m at a time.')],
    ['rise', (s) => sky(s) && canLift(s) && s.status.scenery === 'ready', N_('Rise above the rooftops'),
        N_('Hold Space to rise, Shift to come back down.'), N_('Hold ↑ to rise, ↓ to come back down.')],
    ['light', sky, N_('See it in another light'), N_('One press, and the day runs on to that hour while you watch.'), N_('One tap, and the day runs on to that hour while you watch.')],
    ['sound', (s) => sky(s) && !!(globalThis.AudioContext ?? globalThis.webkitAudioContext), N_('Listen to the place'), LISTEN, LISTEN],
    ['still', (s, seen) => sky(s) && !!seen.woke, N_('Sit back'), N_('Leave the mouse alone for a moment and the interface steps back. Any movement brings it back.'),
        N_('Leave the screen alone for a moment and the interface steps back. A touch brings it back.')],
    ['world', globe, N_('Meet a world'), N_('Click {world}, at the end of its beam or in Up now, to see where it is and when it rises.'),
        N_('Tap {world}, at the end of its beam or in Up now, to see where it is and when it rises.')],
    ['street', globe, N_('Stand on the street'), DOWN, DOWN],
].map(Object.freeze));

/** The next tip that helps now and is not done, or null. Pure. */
export function nextTip(state, done, seen = {}) {
    // (While the street is on its way, only what helps without it: with it comes the ground to go to, which nobody would guess.)
    const early = sky(state) && state.status.scenery === 'loading';
    return TIPS.find(([id, when]) => !done.includes(id) && (!early || id === 'place' || id === 'look') && when(state, seen)) ?? null;
}

/**
 * The world to point at: the highest above the horizon that is easy to see (astro/visibility.js),
 * else Venus by day, else the Sun, else one that cannot be seen by eye now, else the Moon. Pure.
 * @param {any} snap Snapshot
 * @param {(b:any) => {alt:number}} altAz
 * @returns {string[]} body ids, best first, each group by altitude
 */
export function featuredWorld(snap, altAz) {
    const up = [];
    for (const b of snap?.bodies || []) {
        const a = altAz(b)?.alt;
        if (!(a > 0)) continue;
        const see = b.id === 'sun' ? 'sun' : seeNow(b, snap);
        up.push([b.id, a + (see === 'eye' ? 3000 : see === 'day' ? 2000 : see === 'sun' ? 1000 : 0)]);
    }
    up.sort((p, q) => q[1] - p[1]);
    const ids = up.map((p) => p[0]);
    if (!ids.includes('moon')) ids.push('moon');
    return ids;
}

/**
 * Mounts the tips (nothing is drawn until one helps).
 * @param {HTMLElement} root the overlay container inside #ui-root
 * @param {any} ctx UiCtx (store, bus, clock, ui, env)
 * @returns {{destroy(): void}}
 */
export function mountCoach(root, ctx) {
    const { store, bus, ui, clock } = ctx;
    const title = h('h2', { class: 'tip__title', id: 'tip-title' }), text = h('p', { class: 'tip__text' }), acts = h('div', { class: 'tip__acts' });
    const shut = h('button', { class: 'icon-btn icon-btn--sm tip__x', type: 'button', 'aria-label': t('Got it') }, icon('close', { size: 16 }));
    const card = h('section', { class: 'tip glass', 'aria-labelledby': 'tip-title', hidden: true }, title, shut, text, acts);
    root.appendChild(card);

    let done = loadPref('tipsDone', null);
    if (!Array.isArray(done)) savePref('tipsDone', done = loadPref('coachSeen', false) || loadPref('introSeen', false) ? KNOWN.slice() : []);
    let cur = null, timer = 0, from = performance.now();
    const seen = { woke: false, asked: false, drag: null };
    const quiet = ctx.env?.tips === false;

    const btn = (label, run, cls = 'btn--soft') => h('button', { class: `btn ${cls} btn--sm`, type: 'button', onClick: run }, label);
    /** A card's buttons. */
    const buttons = {
        place: () => [btn(t('Use my location'), () => ui.act('locateMe')), btn(t('Choose a place'), () => ui.openPalette()), btn(t('Yes, it is'), () => finish('place'), 'btn--ghost')],
        light: () => {
            const id = lightNow(clock.tMs, store.get().observer) === 'golden' ? 'dusk' : 'golden';
            return [btn(id === 'golden' ? t('Golden hour') : t('Blue hour'), () => { ui.act('goToLight', id); finish('light'); }, 'btn--primary')];
        },
        sound: () => [btn(t('Turn the sound on'), () => { ui.act('setSound', true); finish('sound'); }, 'btn--primary')],
        street: () => [btn(t('Take me there'), () => { ui.act('setViewMode', 'sky'); finish('street'); }, 'btn--primary')],
    };

    const free = () => {
        const s = store.get(), u = s.ui;
        return s.status.phase === 'ready' && !s.status.introPlaying && s.status.webgl !== false && ui.layout !== 'text'
            && !(u.trip || u.tour || u.cinema || u.palette || u.help || u.scope || u.ruler || u.aim || u.expose || u.eclipse) && !(ui.layout === 'mobile' && u.sheet !== 'peek');
    };
    /** The rest of the interface makes room for the card (css --tip-h). */
    const room = () => ui.root.style.setProperty('--tip-h', card.hidden ? '0px' : `${card.offsetHeight + 8}px`);

    function put(tip) {
        cur = tip;
        const [id, , head, fine, touch] = tip;
        setText(title, t(head));
        setText(text, t(store.get().status.coarse ? touch : fine, { city: ui.placeShort(store.get().observer), world: ui.bodySubject(featuredWorld(ui.snap, ui.altAz)[0], false) }));
        acts.replaceChildren(...(buttons[id]?.() ?? []));
        acts.hidden = !acts.children.length;
        card.dataset.tip = id;
        card.hidden = false;
        room();
        ui.stayUp?.(READ_MS);
        bus.emit('announce', `${title.textContent}. ${text.textContent}`);
    }
    function hide() {
        cur = null;
        if (card.contains(document.activeElement)) /** @type {HTMLElement} */ (document.activeElement).blur();
        card.hidden = true;
        room();
        ui.stayUp?.(0);
    }
    /** Done, or dismissed: gone for good. */
    function finish(id) {
        if (!done.includes(id)) { done = [...done, id]; savePref('tipsDone', done); }
        if (cur?.[0] === id) { hide(); from = performance.now() + GAP_MS - SETTLE_MS; ui.emit('coach', id); }
        check();
    }
    function check() {
        clearTimeout(timer);
        if (quiet && !seen.asked) return;
        const s = store.get();
        if (cur && !(free() && cur[1](s, seen))) hide();
        if (cur) return;
        const tip = free() ? nextTip(s, done, seen) : null;
        if (!tip) return;
        const wait = from + SETTLE_MS - performance.now();
        if (wait > 0 || s.ui.still) timer = setTimeout(check, Math.max(wait, 500));
        else put(tip);
    }

    const scene = document.getElementById('scene');
    const offs = [
        on(shut, 'click', () => cur && finish(cur[0])),
        // What they are about, done: no card for it any more.
        store.subscribe((s) => s.observer, (o) => { if (!isGuessedPlace(o)) finish('place'); }),
        store.subscribe((s) => s.view.mode, (m) => { if (m === 'sky') finish('street'); }),
        store.subscribe((s) => s.selection, (id) => { if (id) finish('world'); }),
        store.subscribe((s) => !!s.display.sound, (v) => { if (v) finish('sound'); }),
        store.subscribe((s) => s.ui.still, (v, was) => { if (was && !v) { seen.woke = true; check(); } }),
        bus.on('eye', (e) => { if (e.moving) finish('rise'); }),
        bus.on('walk', () => finish('walk')),
        ui.on('light', () => finish('light')),
        on(window, 'pointermove', (e) => {
            if (!e.buttons) { seen.drag = null; return; }
            if (e.target !== scene || store.get().view.mode !== 'sky' || store.get().status.introPlaying) return;
            seen.drag ??= [e.clientX, e.clientY];
            if (Math.hypot(e.clientX - seen.drag[0], e.clientY - seen.drag[1]) > 60) { seen.drag = null; finish('look'); }
        }, { passive: true }),
        store.subscribe((s) => s.status.introPlaying, (v) => { if (!v) from = performance.now(); }),
        // A new place first has the picture to itself.
        store.subscribe((s) => s.ui.trip, (v) => { if (!v) from = performance.now() + GAP_MS; }),
        ...[(s) => s.view, (s) => s.status, (s) => s.ui, (s) => s.host].map((sel) => store.subscribe(sel, check)),
        on(window, 'resize', room),
    ];

    // What moved in the redesign, said once to those who knew the old tabs.
    const moved = (p) => {
        const back = loadPref('introSeen', false);
        if (loadPref('uiVersion', 0) >= 2 || (back && p !== 'ready')) return;
        savePref('uiVersion', 2);
        if (back) bus.emit('toast', { message: t('Settings are now in Display, and tours and history are in Explore.'), actionLabel: t('Show me'),
            onAction: () => ui.openPanel('display'), timeoutMs: 10000 });
    };
    offs.push(store.subscribe((s) => s.status?.phase, moved, { immediate: true }));

    ui.showTips = () => { done = []; seen.asked = seen.woke = true; from = 0; savePref('tipsDone', done); check(); };
    ui.coachOpen = () => !card.hidden;
    /** Esc. @returns {boolean} there was one to close */
    ui.closeTip = () => { if (!cur) return false; finish(cur[0]); return true; };
    room();
    check();
    return { destroy() { offs.forEach((off) => off()); clearTimeout(timer); card.remove(); } };
}
