/**
 * The sky view's height control, shown where the eye can rise (store canLift): hold ↓ or ↑
 * (actions.lift, app/lift.js), the height between them (bus 'eye'). Over it, the weather in a line
 * (ui/weather.js), which opens the choice of weather (ui.openWeather: the real one, or one to taste), and the
 * data's credit, which OpenStreetMap and Open-Meteo ask for on the view itself (it opens About's).
 *
 * @module ui/lift
 */

import { h, on, setText, menu } from './dom.js';
import { icon } from './icons.js';
import { weatherText } from './weather.js';
import { canLift, imaginedWeather } from '../core/store.js';
import { TASTES } from '../core/weather-taste.js';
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
            icon('arrow', { size: 18 }));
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
    const words = h('span'), weather = h('button', { class: 'lift__wx', type: 'button', 'data-tip': t('Choose the weather') }, words, icon('chevron-down', { size: 12 }));
    const credit = h('button', { class: 'lift__credit', type: 'button', onClick: () => ui.openPanel('display', { reveal: 'credits' }) });
    const control = h('div', { class: 'lift__ctl glass', role: 'group', 'aria-label': t('Height above the ground') },
        holdButton(-1, t('Hold to sink to the ground'), 'Shift'), height, holdButton(1, t('Hold to rise'), 'Space'));
    root.append(weather, credit, control);
    const choose = menu({
        button: weather, label: t('Weather'), host: ui.root || document.body, items: () => TASTES.map(([id, name]) => ({
            kind: 'radio', group: id === 'real' ? t('Weather') : t('Imagined, on this screen only'), icon: id === 'real' ? 'live' : id === 'clear' ? 'sun' : 'cloud', name: t(name),
            detail: id === 'real' ? t('What it is or was at this place and moment') : undefined,
            checked: () => (store.get().view.wx ?? 'real') === id, run: () => ui.act('setWeatherTaste', id),
        })),
    });
    ui.openWeather = () => choose.open();

    // Who made what is on screen: beside the map's makers, in some places those who found the houses it lacks.
    let found = false;
    ui.credited = (credit) => (found ? t('{credit} · Google · Microsoft', { credit }) : credit);
    let last = NaN, wasMoving = false;
    function onEye({ eyeM, moving }) {
        const m = shown(eyeM);
        if (m !== last) { last = m; setText(height, heightText(m)); }
        if (wasMoving && !moving) bus.emit('announce', t('{height} above the ground', { height: heightText(m) }));
        wasMoving = moving;
    }

    function sync() {
        const s = store.get();
        const on_ = canLift(s), sky = s.view.mode === 'sky' && s.host.id === 'earth' && s.status.webgl !== false, w = sky ? ui.weather : null;
        const wx = imaginedWeather(s);
        root.hidden = !sky;
        control.hidden = !on_;
        setText(words, w ? weatherText(w) : t('Weather'));
        weather.setAttribute('aria-label', w ? t('Weather: {weather}. Choose another', { weather: words.textContent }) : t('Choose the weather'));
        credit.hidden = !on_ && !w;
        setText(credit, !w ? ui.credited(t('© OpenStreetMap contributors · Mapterhorn · EOX')) : on_ ? ui.credited(t('© OpenStreetMap · Mapterhorn · EOX · Open-Meteo')) : t('Weather: Open-Meteo'));
        // Toasts make room for it (css).
        ui.root?.style.setProperty('--lift-h', `${sky ? (on_ ? 74 : 0) + 24 : 0}px`);
        if (wx === 'real') ui.modes.clear('wx');
        else {
            ui.modes.set('wx', { icon: 'cloud', title: t('Imagined weather: {weather}', { weather: t(TASTES.find(([k]) => k === wx)[1]) }),
                actions: [{ label: t('Change'), run: () => choose.open() }], exit: { label: t('Real weather'), done: t('Real weather'), run: () => ui.act('setWeatherTaste', 'real') } });
        }
    }

    const offs = [bus.on('eye', onEye), bus.on('scenery', (s) => { if (!!s?.found !== found) { found = !found; sync(); } }), ui.on('weather', sync), ...['view', 'host', 'status', 'layers'].map((k) => store.subscribe((s) => s[k], sync))];
    onEye({ eyeM: store.get().view.eyeM, moving: false });
    sync();
    return { destroy() { offs.forEach((off) => off()); choose.destroy(); ui.modes.clear('wx'); root.textContent = ''; } };
}
