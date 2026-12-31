/**
 * On the way: the ground of a sky view takes some seconds to come where it was not asked for beforehand (down from the globe at once, a jump
 * to another place). Until it stands there is only a plain to see, so a fine bar and a few words say what is coming, as the loader does.
 *
 * bus 'way': {f: how far it has come, 0…1, step: 0 asked for, 1 its map is here, 2 its houses stand} from main.js, null once it is there (or
 * will not come). Straight on the picture, under everything else of the interface; what comes at once shows nothing.
 *
 * @module ui/way
 */
import { h, setText } from './dom.js';
import { t } from '../core/i18n.js';

/** So long (ms) it may take before anything is said. */
const HUSH_MS = 500;

/** The words for a step. Pure. @param {number} step @param {string} place its short name, or '' */
export function wayWords(step, place) {
    return step > 1 ? t('Raising the houses…') : step > 0 ? t('Laying out the streets…') : place ? t('On the way to {place}…', { place }) : t('On the way there…');
}

/**
 * @param {any} ctx UiCtx (store, bus, ui)
 * @returns {{destroy(): void}}
 */
export function mountWay({ bus, ui, store }) {
    const words = h('p', { class: 'way__words', role: 'status' }), fill = h('span', { class: 'way__fill' });
    const el = h('div', { class: 'way', hidden: true }, words, h('div', { class: 'way__bar', 'aria-hidden': 'true' }, fill));
    (document.getElementById('ui-root') ?? document.body).prepend(el);
    let since = 0, shown = false, timer = 0;
    const off = bus.on('way', (w) => {
        if (!w || ui.layout === 'text') {
            since = 0;
            if (!shown) return;
            shown = false;
            el.classList.remove('is-on');
            timer = setTimeout(() => { el.hidden = true; setText(words, ''); }, 700);
            return;
        }
        since ||= performance.now();
        fill.style.transform = `scaleX(${w.f.toFixed(3)})`;
        if (!shown) {
            if (performance.now() - since < HUSH_MS) return;
            shown = true;
            clearTimeout(timer);
            el.hidden = false;
            void el.offsetWidth;                             // (the fade begins from nothing)
            el.classList.add('is-on');
        }
        setText(words, wayWords(w.step, ui.placeShort(store.get().observer)));
    });
    return { destroy() { off(); clearTimeout(timer); el.remove(); } };
}
