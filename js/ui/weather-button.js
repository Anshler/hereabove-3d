/**
 * The weather as a button (sky view): its picture on a small sky of its own, its name, the temperature, and whether it is
 * imagined or a forecast (ui/weather.js). It opens the choice of weather (ui.openWeather): the real one, or one to taste.
 * Hour and weather make the look of the scene, so it stands in the time bar beside the date; on a phone, whose bar is
 * full, beside the height pad (ui/shell.js puts it there).
 *
 * @module ui/weather-button
 */
import { h, menu, setAttr, setText } from './dom.js';
import { icon } from './icons.js';
import { noWeather, tasteIcon, weatherDetail, weatherIcon, weatherText, weatherWords } from './weather.js';
import { imaginedWeather } from '../core/store.js';
import { TASTES, weatherReach } from '../core/weather-taste.js';
import { t } from '../core/i18n.js';

/** @param {any} ctx UiCtx @returns {{el: HTMLElement, destroy(): void}} */
export function createWeatherButton(ctx) {
    const { store, ui, clock } = ctx;
    const pic = h('span', { class: 'wx__pic', 'aria-hidden': 'true' }), name = h('span', { class: 'wx__name' }), detail = h('span', { class: 'wx__detail' });
    const el = h('button', { class: 'wx', type: 'button', 'data-tip': t('Choose the weather') }, pic, h('span', { class: 'wx__words' }, name, detail), icon('chevron-up', { size: 14 }));
    /** Is the Sun down here? (A clear night has a Moon for its picture.) */
    const night = () => ui.snap?.observer?.sunAltDeg < -4;
    /** Real weather is known from 1940 to some days ahead of today. */
    const reach = () => weatherReach(ui.snap?.tMs ?? clock.tMs, Date.now());
    let drawn = '';
    function draw(id) {
        if (id === drawn) return;
        drawn = pic.dataset.wx = id;
        pic.replaceChildren(icon(id, { size: 27 }));
    }
    const choose = menu({
        button: el, label: t('Weather'), host: ui.root || document.body, items: () => TASTES.map(([id, title]) => ({
            kind: 'radio', group: id === 'real' ? t('Weather') : t('Imagined, on this screen only'), icon: tasteIcon(id, night()), name: t(title),
            detail: id !== 'real' ? undefined : reach() === 'ahead' ? t('No forecast goes this far ahead') : reach() === 'before' ? t('No record goes this far back') : t('What it is or was at this place and moment'),
            checked: () => store.get().layers.weather && (store.get().view.wx ?? 'real') === id, run: () => ui.act('setWeatherTaste', id),
        })),
    });
    ui.openWeather = () => choose.open();

    function sync() {
        const s = store.get(), wx = imaginedWeather(s), w = ui.weather, none = w ? null : noWeather(wx === 'real' ? reach() : '', s.layers.weather);
        el.hidden = !(s.view.mode === 'sky' && s.host.id === 'earth' && s.status.webgl !== false);
        if (el.hidden) { choose.close(); return; }
        draw(w ? weatherIcon(w, night()) : tasteIcon(wx !== 'real' ? wx : none[1] ? 'clear' : 'broken', night()));
        setText(name, w ? t(weatherWords(w)) : none[0]);
        setText(detail, w ? weatherDetail(w) : none[1]);
        setAttr(el, 'aria-label', w ? t('Weather: {weather}. Choose another', { weather: weatherText(w) }) : t('Choose the weather'));
    }
    const offs = [ui.on('weather', sync), ui.on('snap', () => { if (!el.hidden) sync(); }),
        ...['view', 'host', 'status', 'layers'].map((k) => store.subscribe((s) => s[k], sync))];
    sync();
    return { el, destroy() { offs.forEach((off) => off()); choose.destroy(); el.remove(); } };
}
