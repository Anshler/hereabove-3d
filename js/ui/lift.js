/**
 * The sky view's height control, shown where the eye can rise (store canLift): an upright pad, hold ▲ to rise and ▼ to
 * sink (actions.lift, app/lift.js), the height between them (bus 'eye'). And, small in the bottom right corner as on any
 * map, the data's credit, which OpenStreetMap and Open-Meteo ask for on the view itself (it opens About's).
 *
 * @module ui/lift
 */

import { h, on, setText } from './dom.js';
import { icon } from './icons.js';
import { EYE_M, canLift } from '../core/store.js';
import { t, dec } from '../core/i18n.js';

/** Metres as shown: tenths near the ground. */
const shown = (m) => (m < 9.95 ? Math.round(m * 10) / 10 : Math.round(m));
/** '1.7 m', '9.9 m', '42 m'. */
export const heightText = (m) => t('{n} m', { n: dec(shown(m), shown(m) < 10 ? 1 : 0) });

/**
 * @param {HTMLElement} root its region
 * @param {any} ctx UiCtx
 * @returns {{destroy(): void}}
 */
export function mountLift(root, ctx) {
    const { store, ui, bus } = ctx;
    const stop = () => ui.act('lift', 0);

    function holdButton(dir, label, kbd) {
        const b = h('button', { class: `icon-btn lift__${dir > 0 ? 'up' : 'down'}`, type: 'button', 'aria-label': label, 'data-tip': label, 'data-kbd': kbd },
            icon('key-up', { size: 27 }));
        const go = () => ui.act('lift', dir);
        on(b, 'pointerdown', (e) => {
            if (e.button) return;
            b.setPointerCapture?.(e.pointerId);
            go();
        });
        for (const type of ['pointerup', 'pointercancel', 'lostpointercapture', 'blur']) on(b, type, stop);
        // A press takes no focus (Space goes on meaning 'rise'), and a long one opens no menu.
        for (const type of ['mousedown', 'contextmenu']) on(b, type, (e) => e.preventDefault());
        const key = (e) => e.code === 'Space' || e.code === 'Enter';
        on(b, 'keydown', (e) => { if (key(e)) { e.preventDefault(); if (!e.repeat) go(); } });
        on(b, 'keyup', (e) => { if (key(e)) { e.preventDefault(); stop(); } });
        // A screen reader's click holds nothing: a nudge.
        on(b, 'click', (e) => { if (!e.detail) { go(); setTimeout(stop, 500); } });
        return b;
    }

    const height = h('span', { class: 'lift__m' });
    const credit = h('button', { class: 'lift__credit', type: 'button', onClick: () => ui.openPanel('display', { reveal: 'credits' }) });
    const up = holdButton(1, t('Hold to rise'), 'Space'), down = holdButton(-1, t('Hold to sink to the ground'), 'Shift');
    const control = h('div', { class: 'lift__ctl glass', role: 'group', 'aria-label': t('Height above the ground') }, up, height, down);
    root.append(control, credit);

    // Who made what is on screen: beside the map's makers, in some places those who found the houses it lacks.
    let found = false;
    ui.credited = (credit) => (found ? t('{credit} · Google · Microsoft', { credit }) : credit);
    let last = NaN, wasMoving = false;
    function onEye({ eyeM, moving }) {
        const m = shown(eyeM);
        // (On the ground there is no lower.)
        if (m !== last) { last = m; setText(height, heightText(m)); down.classList.toggle('is-end', m <= shown(EYE_M.min)); }
        if (wasMoving && !moving) bus.emit('announce', t('{height} above the ground', { height: heightText(m) }));
        wasMoving = moving;
    }

    function sync() {
        const s = store.get();
        const on_ = canLift(s), sky = s.view.mode === 'sky' && s.host.id === 'earth' && s.status.webgl !== false, w = sky ? ui.weather : null;
        root.hidden = !sky;
        control.hidden = !on_;
        credit.hidden = !on_ && !w;
        setText(credit, ui.layout === 'mobile' ? t('© OpenStreetMap · more') : !w ? ui.credited(t('© OpenStreetMap contributors · Mapterhorn · EOX')) : on_ ? ui.credited(t('© OpenStreetMap · Mapterhorn · EOX · Open-Meteo')) : t('Weather: Open-Meteo'));
        // Toasts make room for it (css).
        ui.root?.style.setProperty('--lift-h', `${sky ? (on_ ? 140 : 72) : 0}px`);
    }

    const offs = [bus.on('eye', onEye), bus.on('scenery', (s) => { if (!!s?.found !== found) { found = !found; sync(); } }), ui.on('weather', sync), ui.on('layout', sync), ...['view', 'host', 'status', 'layers'].map((k) => store.subscribe((s) => s[k], sync))];
    onEye({ eyeM: store.get().view.eyeM, moving: false });
    sync();
    return { destroy() { offs.forEach((off) => off()); root.textContent = ''; } };
}
