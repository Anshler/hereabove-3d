/**
 * The moments of the day on the time bar (sky view): Dawn, Morning, Noon, Golden hour, Blue hour, Night (astro/light.js),
 * each a small painted sky with its name, over the very time it comes at this place. A press runs the clock there, ahead
 * or back (actions.goToLight), and the light travels over the land on the way; the nearest is marked.
 * The bar shows twelve hours to either side, so each stands on it once (one that does not come there that day, a night under
 * the midnight sun, not at all). Where two would touch, the less wanted one goes
 * without its name, and all of them stand aside while the bar shows days, weeks or a loop.
 *
 * Also the mode chip while one goes after a sunset (actions.chaseLight): the city, another one, the way home.
 *
 * @module ui/day-lights
 */
import { h, on, setAttr } from './dom.js';
import { skyCss } from './sky-picture.js';
import { LIGHTS, lightComes, lightSpan, nextLight, sunAlt } from '../astro/light.js';
import { basePlace } from '../core/store.js';
import { t } from '../core/i18n.js';

const HOUR = 3600e3, EDGE = 10 * 60e3;
/** The altitude each swatch is painted for (Noon and Night have none of their own). */
const PAINT = { noon: 55, night: -16 };
/** Who keeps the name where two would touch, after the nearest one. */
const WANTED = ['golden', 'noon', 'dawn', 'night', 'dusk', 'morning'];
/** A swatch without a name, and the air between two (px). */
const DOT = 24, AIR = 4;

/**
 * When a light comes within the day that begins at `from` (ms). Pure. (The top and the bottom of a day are asked for with room on both sides: right at an
 * edge the day before or after has as good a claim.)
 */
export function lightWithin(id, at, from) {
    if (LIGHTS.find((l) => l.id === id).dir) return nextLight(id, at, from);
    const early = nextLight(id, at, from - 6 * HOUR);
    return early >= from ? early : nextLight(id, at, from + 6 * HOUR);
}

/**
 * Where each stands and whose name fits. Pure.
 * @param {{id:string, x:number, w:number}[]} items at x (px), as wide as w with the name
 * @param {number} width of the bar @param {string} now the nearest light
 * @returns {Map<string, {x:number, named:boolean}>} x: the middle of what is shown; a name may stand aside, but never off its own hour
 */
export function arrangeLights(items, width, now) {
    const row = items.slice().sort((a, b) => a.x - b.x), n = row.length;
    /** Pushes neighbours apart until all have room, the wider one farther: it still stands over its hour. Null where one would not. */
    const lay = (named) => {
        const wide = row.map((i) => (named.has(i.id) ? i.w : DOT)), c = row.map((i) => i.x), room = wide.map((w) => Math.max(w / 2 - 6, 14));
        for (let k = 0; k < 24; k++) {
            for (let i = 0; i < n; i++) c[i] = Math.min(Math.max(c[i], wide[i] / 2), width - wide[i] / 2);
            let moved = false;
            for (let i = 1; i < n; i++) { const over = (wide[i] + wide[i - 1]) / 2 + AIR - (c[i] - c[i - 1]); if (over > 0.5) { const share = room[i] / (room[i] + room[i - 1]); c[i - 1] -= over * (1 - share); c[i] += over * share; moved = true; } }
            if (!moved) return !named.size || c.every((x, i) => Math.abs(x - row[i].x) <= room[i]) ? c : null;
        }
        return named.size ? null : c;
    };
    const named = new Set();
    let c = lay(named);
    for (const id of [now, ...WANTED.filter((w) => w !== now)]) {
        if (!row.some((i) => i.id === id)) continue;
        named.add(id);
        const next = lay(named);
        if (next) c = next; else named.delete(id);
    }
    return new Map(row.map((i, k) => [i.id, { x: c[k], named: named.has(i.id) }]));
}

/**
 * @param {any} ctx UiCtx
 * @param {() => void} redraw asks the time bar for a frame
 */
export function createDayLights(ctx, redraw) {
    const { store, ui, clock } = ctx;
    const marks = LIGHTS.map((l) => {
        const el = h('button', { class: 'tb-light', type: 'button', 'data-light': l.id, 'data-kbd': 'D' },
            h('span', { class: 'tb-light__pic', 'aria-hidden': 'true' }), h('span', { class: 'tb-light__name' }, t(l.name)));
        el.firstChild.style.background = skyCss(PAINT[l.id] ?? l.altDeg);
        return { id: l.id, name: t(l.name), el, at: NaN, comes: true, x: 0, w: 0, left: NaN, named: null, stem: NaN };
    });
    const root = h('div', { class: 'tb-lights', role: 'group', 'aria-label': t('The light of the day'), hidden: true }, ...marks.map((m) => m.el));
    let place = '', width = 0, now = '', measured = false, clear = false;

    const offs = [on(root, 'click', (e) => {
        const b = /** @type {HTMLElement} */ (e.target).closest('button'), m = marks.find((x) => x.el === b);
        if (!m) return;
        ui.act('goToLight', m.id, m.at);
        ui.emit('light');
    })];

    /** How wide each is with its name: asked once for a language and a size, never while the bar moves. */
    function measure() {
        root.classList.add('is-measuring');
        for (const m of marks) if (m.comes) m.w = Math.ceil(m.el.getBoundingClientRect().width);
        root.classList.remove('is-measuring');
        measured = marks.every((m) => m.w > 0 || !m.comes);
    }

    /**
     * With every frame of the bar.
     * @param {{start:number, span:number, range:boolean}} win what it shows (ms) @param {number} w its width (px) @param {number} tMs the clock
     */
    function draw(win, w, tMs) {
        if (root.hidden) return;
        const off = win.range || win.span > 25 * HOUR;
        if (off !== clear) { clear = off; root.classList.toggle('is-off', off); for (const m of marks) m.el.tabIndex = off ? -1 : 0; }
        if (off) return;
        const o = basePlace(store.get().observer), key = `${o.latDeg}|${o.lonDeg}`, end = win.start + win.span;
        const fresh = key !== place;
        place = key;
        width = w;
        for (const m of marks) {
            // (At the very edge it may be a minute outside.)
            if (fresh || !(m.at >= win.start - EDGE && m.at <= end + EDGE)) {
                m.at = lightWithin(m.id, o, win.start);
                m.comes = lightComes(m.id, o, m.at);
                if (m.el.hidden === m.comes) { m.el.hidden = !m.comes; measured = false; }
                const span = lightSpan(m.id, o, m.at);
                setAttr(m.el, 'data-tip', `${m.name} · ${span ? `${ui.fmtClock(span[0])}–${ui.fmtClock(span[1])}` : ui.fmtClock(m.at)}`);
            }
            m.x = Math.min(Math.max(((m.at - win.start) / win.span) * w, 0), w);
        }
        if (!measured) measure();
        const here = marks.filter((m) => m.comes), is = here.reduce((m, x) => (Math.abs(x.at - tMs) < Math.abs(m.at - tMs) ? x : m)).id;
        if (is !== now) { now = is; for (const m of marks) { m.el.classList.toggle('is-on', m.id === is); setAttr(m.el, 'aria-current', m.id === is ? 'true' : null); } }
        const spots = arrangeLights(here, width, now);
        for (const m of here) {
            const s = spots.get(m.id), left = Math.round((s.x - (s.named ? m.w : DOT) / 2) * 2) / 2, stem = Math.round(m.x - left);
            if (s.named !== m.named) { m.named = s.named; m.el.classList.toggle('is-bare', !s.named); }
            if (left !== m.left) { m.left = left; m.el.style.transform = `translate3d(${left}px, 0, 0)`; }
            if (stem !== m.stem) { m.stem = stem; m.el.style.setProperty('--stem', `${stem}px`); }
        }
    }

    /** (The bar is not there yet when it is made: it draws of itself.) */
    function sync(first = false) {
        const s = store.get(), sky = s.view.mode === 'sky' && s.host.id === 'earth' && s.status.webgl !== false;
        if (root.hidden === sky) { root.hidden = !sky; if (first !== true) redraw(); }
    }
    let sun = NaN;
    /** The Sun over the place, in whole degrees; none on the way there, while the clock is still on its way to now. */
    const sunNow = (s) => (s.ui.trip ? NaN : Math.round(sunAlt(clock.tMs, s.observer.latDeg, s.observer.lonDeg)));
    function chip() {
        const s = store.get(), c = s.ui.chase;
        if (!c || s.view.mode !== 'sky') { ui.modes.clear('chase'); return; }
        const alt = sun = sunNow(s);
        ui.modes.set('chase', {
            icon: c.rising ? 'rise' : 'set', title: c.rising ? t('The Sun is rising over {place}', { place: ui.placeShort(s.observer) }) : t('The Sun is setting over {place}', { place: ui.placeShort(s.observer) }),
            detail: alt > 0 ? t('Right now, {alt}° above the horizon', { alt }) : alt >= -1 ? t('Right now, on the horizon') : alt < -1 ? t('The Sun is below the horizon') : t('On the way'),
            actions: [{ label: t('Another one'), run: () => ui.act('chaseLight', { rising: c.rising }) }],
            exit: { label: t('Go home'), done: t('Back home'), run: () => ui.act('endChase') },
        });
    }
    offs.push(...['view', 'host', 'status'].map((k) => store.subscribe((s) => s[k], () => sync())),
        // (Another zone or clock: other words in the tips.)
        store.subscribe((s) => s.display, () => { place = ''; redraw(); }), store.subscribe((s) => s.observer, () => { place = ''; }),
        ui.on('layout', () => { measured = false; redraw(); }),
        store.subscribe((s) => s.ui.chase, chip), store.subscribe((s) => !!s.ui.trip, chip), ui.on('snap', () => { const s = store.get(); if (s.ui.chase && !Object.is(sunNow(s), sun)) chip(); }), store.subscribe((s) => s.view.mode, chip), store.subscribe((s) => s.observer, chip));
    document.fonts?.ready?.then(() => { measured = false; redraw(); });
    sync(true);
    chip();
    return { el: root, draw, destroy() { offs.forEach((off) => off()); ui.modes.clear('chase'); } };
}
