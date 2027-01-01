/**
 * The sky view's ruler (A; render/ruler.js draws the arc) and 'Point the phone at the sky' (phones
 * with orientation sensors, https only), started from Tools (ui/view-switch.js) and shown as mode
 * chips (ui/modes.js) with Done, or Align and Stop. State: `ui.ruler`, `ui.aim`. And 'See a dark
 * sky' under city lights: a passive chip until dismissed (prefs `skyHint`), and in Tools.
 *
 * @module ui/sky-tools
 */

import { isAway } from '../astro/bodies.js';
import { t } from '../core/i18n.js';
import { load as loadPref, save as savePref } from '../core/prefs.js';

/** True where 'Point at the sky' can work: orientation events, a secure page, a touch screen. */
export function canPointAtSky(win, coarse) {
    try {
        return !!coarse && !!win && 'DeviceOrientationEvent' in win && win.isSecureContext !== false;
    } catch {
        return false;
    }
}

/** The dark-sky remark waits this long after an arrival (ms). */
const SETTLE_MS = 4000;
/** The Sky darkness settings of a dark site. */
const DARK_SITE = ['pristine', '1', '2', '3'];

/**
 * At night: 'city' where town lights hide most stars (estimated Bortle 7+), 'dark' as from a dark
 * site (the setting), else ''.
 */
export function skyDarkState(st, snap) {
    if (isAway(st.host) || !(snap?.observer?.sunAltDeg <= -12)) return '';
    if (isDarkSite(st)) return 'dark';
    return st.display?.skyDark === 'auto' && snap.skyglow?.bortle >= 7 ? 'city' : '';
}

export const isDarkSite = (st) => DARK_SITE.includes(st.display?.skyDark);

/** 'See a dark sky' and back to the sky here (by its estimated light pollution). */
export function toggleDarkSky({ store, ui }) {
    ui.act('setSkyDark', isDarkSite(store.get()) ? 'auto' : '2');
}

/**
 * Keeps the ruler's and the pointing's chips in step with the store.
 * @param {any} ctx UiCtx (with ui.modes)
 * @returns {{destroy():void}}
 */
export function mountSkyTools(ctx) {
    const { store, ui } = ctx;
    function sync() {
        const st = store.get();
        const sky = st.view?.mode === 'sky';
        const r = sky ? st.ui?.ruler : null;
        const a = sky ? st.ui?.aim : null;
        if (r) {
            ui.modes.set('ruler', {
                icon: 'ruler', title: t('Angle ruler'), live: true,
                detail: r.ends >= 2 && r.text ? t('{from} → {to}: {text} at arm’s length', { from: cap(t(r.from)), to: t(r.to), text: r.text })
                    : r.ends === 1 ? t('From {from}: now tap a second point', { from: t(r.from) }) : t('Tap a body, a star or any point of the sky'),
                exit: { label: t('Done'), done: t('Ruler off'), run: () => ui.act('setRuler', false) },
            });
        } else ui.modes.clear('ruler');
        if (a) {
            const starting = a.source === 'starting';
            ui.modes.set('aim', {
                icon: 'phone', title: t('Pointing with your phone'), live: true,
                detail: starting ? t('Waiting for the compass…')
                    : a.aligned ? t('Aligned on {body}, still approximate', { body: t(a.aligned) })
                        : a.source === 'relative' ? t('No compass here: centre a bright body and choose Align')
                            : t('Approximate: centre a bright body, then choose Align'),
                actions: [{ label: t('Align'), disabled: starting, run: () => ui.act('alignAim') }],
                exit: { label: t('Stop'), done: t('Stopped following the phone'), run: () => ui.act('pointAtSky', false) },
            });
        } else ui.modes.clear('aim');
    }
    const pointable = canPointAtSky(typeof window !== 'undefined' ? window : null, !!(ctx.env?.coarse ?? store.get().status?.coarse));
    const hint = { off: false, aim: false, ...loadPref('skyHint', null) };
    const keep = (patch) => { savePref('skyHint', Object.assign(hint, patch)); syncDark(); };
    let shown = '', since = performance.now();
    /** Not in the first moments on a street: those are the picture's, and a tip's (ui/coach.js). */
    const fresh = () => performance.now() - since < SETTLE_MS;
    function syncDark() {
        const st = store.get(), u = st.ui ?? {};
        const quiet = hint.off || st.view?.mode !== 'sky' || st.status?.webgl === false || u.scope || u.ruler || u.aim || u.expose || u.tour || u.chase || ui.coachOpen?.() || st.status?.introPlaying || fresh();
        const s = quiet ? '' : skyDarkState(st, ui.snap);
        const phone = s === 'city' && pointable && !hint.aim;
        if (s + phone === shown) return;
        shown = s + phone;
        if (!s) { ui.modes.clear('dark'); return; }
        ui.modes.set('dark', {
            passive: true, icon: s === 'city' ? 'city' : 'star', title: s === 'city' ? t('City lights hide most stars here') : t('As from a dark site'),
            actions: [{ label: s === 'city' ? t('See a dark sky') : t('Back to my sky'), run: () => toggleDarkSky(ctx) },
                ...(phone ? [{ label: t('Point the phone'), run: () => ui.act('pointAtSky') }] : [])],
            exit: { label: t('Hide this message'), run: () => keep({ off: true }) },
        });
    }
    const offs = [
        ui.on('snap', syncDark),
        store.subscribe((s) => `${s.view?.mode}|${!!s.ui.scope}|${!!s.ui.ruler}|${!!s.ui.expose}|${!!s.ui.tour}`, syncDark),
        store.subscribe((s) => !!s.ui.aim, (on) => { if (on && !hint.aim) keep({ aim: true }); else syncDark(); }),
        store.subscribe((s) => `${s.view?.mode}|${s.status?.introPlaying}`, () => { since = performance.now(); }),
        store.subscribe((s) => s.view?.mode, sync),
        store.subscribe((s) => s.ui.ruler, sync),
        store.subscribe((s) => s.ui.aim, sync),
    ];
    sync();
    return { destroy() { offs.forEach((off) => off()); ui.modes.clear('ruler'); ui.modes.clear('aim'); ui.modes.clear('dark'); } };
}

function cap(s) {
    const str = String(s ?? '');
    return str ? str.charAt(0).toUpperCase() + str.slice(1) : str;
}
