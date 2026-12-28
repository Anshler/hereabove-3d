/**
 * The sky view's height control, shown where the eye can rise (store canLift): an upright pad, hold ▲ to rise and ▼ to
 * sink (actions.lift, app/lift.js), the height between them (bus 'eye'). Beside it, the weather as a button with its
 * picture (ui/weather.js), which opens the choice of weather (ui.openWeather: the real one, or one to taste) and says when it is
 * imagined. And, small in the
 * bottom right corner as on any map, the data's credit, which OpenStreetMap and Open-Meteo ask for on the view itself (it opens About's).
 *
 * @module ui/lift
 */

import { h, on, setText, menu } from './dom.js';
import { icon } from './icons.js';
import { tasteIcon, weatherDetail, weatherIcon, weatherText, weatherWords } from './weather.js';
import { EYE_M, canLift, imaginedWeather } from '../core/store.js';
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
    const pic = h('span', { class: 'lift__pic', 'aria-hidden': 'true' }), name = h('span', { class: 'lift__name' }), detail = h('span', { class: 'lift__detail' });
    const weather = h('button', { class: 'lift__wx glass', type: 'button', 'data-tip': t('Choose the weather') }, pic, h('span', { class: 'lift__words' }, name, detail), icon('chevron-up', { size: 14 }));
    const credit = h('button', { class: 'lift__credit', type: 'button', onClick: () => ui.openPanel('display', { reveal: 'credits' }) });
    const up = holdButton(1, t('Hold to rise'), 'Space'), down = holdButton(-1, t('Hold to sink to the ground'), 'Shift');
    const control = h('div', { class: 'lift__ctl glass', role: 'group', 'aria-label': t('Height above the ground') }, up, height, down);
    root.append(control, weather, credit);
    /** Is the Sun down here? (A clear night has a Moon for its picture.) */
    const night = () => ui.snap?.observer?.sunAltDeg < -4;
    let drawn = '';
    function draw(id) {
        if (id === drawn) return;
        drawn = pic.dataset.wx = id;
        pic.replaceChildren(icon(id, { size: 22 }));
    }
    const choose = menu({
        button: weather, label: t('Weather'), host: ui.root || document.body, items: () => TASTES.map(([id, name]) => ({
            kind: 'radio', group: id === 'real' ? t('Weather') : t('Imagined, on this screen only'), icon: tasteIcon(id, night()), name: t(name),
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
        // (On the ground there is no lower.)
        if (m !== last) { last = m; setText(height, heightText(m)); down.classList.toggle('is-end', m <= shown(EYE_M.min)); }
        if (wasMoving && !moving) bus.emit('announce', t('{height} above the ground', { height: heightText(m) }));
        wasMoving = moving;
    }

    function sync() {
        const s = store.get();
        const on_ = canLift(s), sky = s.view.mode === 'sky' && s.host.id === 'earth' && s.status.webgl !== false, w = sky ? ui.weather : null;
        const wx = imaginedWeather(s);
        root.hidden = !sky;
        control.hidden = !on_;
        draw(w ? weatherIcon(w, night()) : tasteIcon(wx === 'real' ? 'broken' : wx, night()));
        setText(name, w ? t(weatherWords(w)) : t('Weather'));
        setText(detail, w ? weatherDetail(w) : '');
        weather.setAttribute('aria-label', w ? t('Weather: {weather}. Choose another', { weather: weatherText(w) }) : t('Choose the weather'));
        credit.hidden = !on_ && !w;
        setText(credit, ui.layout === 'mobile' ? t('© OpenStreetMap · more') : !w ? ui.credited(t('© OpenStreetMap contributors · Mapterhorn · EOX')) : on_ ? ui.credited(t('© OpenStreetMap · Mapterhorn · EOX · Open-Meteo')) : t('Weather: Open-Meteo'));
        // Toasts make room for it (css).
        ui.root?.style.setProperty('--lift-h', `${sky ? (on_ ? 140 : 72) : 0}px`);
    }

    const offs = [bus.on('eye', onEye), bus.on('scenery', (s) => { if (!!s?.found !== found) { found = !found; sync(); } }), ui.on('weather', sync), ui.on('layout', sync), ui.on('snap', () => { const id = ui.weather && weatherIcon(ui.weather, night()); if (id && id !== drawn && !root.hidden) draw(id); }), ...['view', 'host', 'status', 'layers'].map((k) => store.subscribe((s) => s[k], sync))];
    onEye({ eyeM: store.get().view.eyeM, moving: false });
    sync();
    return { destroy() { offs.forEach((off) => off()); choose.destroy(); root.textContent = ''; } };
}
