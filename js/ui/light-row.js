/**
 * The light of the day (sky view): Dawn, Morning, Noon, Golden hour, Blue hour, Night (astro/light.js), each a small
 * painted sky. A press moves the clock to the next such moment at this place (actions.goToLight), and the light
 * travels over the land on the way; the one it is now is marked. The last button goes after a sunset
 * (actions.chaseLight), and while that runs a mode chip names the city, with another one or the way home.
 *
 * @module ui/light-row
 */
import { h, on, rovingKeys, setAttr } from './dom.js';
import { icon } from './icons.js';
import { skyCss } from './sky-picture.js';
import { LIGHTS, lightNow, sunAlt } from '../astro/light.js';
import { t } from '../core/i18n.js';

/** The altitude each swatch is painted for (Noon and Night have none of their own). */
const PAINT = { noon: 55, night: -16 };
/** What the height control (ui/lift.js) takes at the left, with its gap (px; css .light). */
const HEIGHT_W = 146;

/**
 * @param {HTMLElement} root its region
 * @param {any} ctx UiCtx
 * @returns {{destroy(): void}}
 */
export function mountLightRow(root, ctx) {
    const { store, ui, clock } = ctx;
    const btns = LIGHTS.map((l) => {
        const b = h('button', { class: 'light__btn', type: 'button', 'data-light': l.id, 'data-tip': t('{light}: go to the next one here', { light: t(l.name) }), 'data-kbd': 'D' },
            h('span', { class: 'light__pic', 'aria-hidden': 'true' }), h('span', { class: 'light__name' }, t(l.name)));
        b.firstChild.style.background = skyCss(PAINT[l.id] ?? l.altDeg);
        return b;
    });
    const go = h('button', { class: 'light__btn light__chase', type: 'button', 'aria-label': t('Where is the Sun setting now?'), 'data-tip': t('Where is the Sun setting now?') },
        icon('set', { size: 18 }));
    const row = h('div', { class: 'light__row glass', role: 'toolbar', 'aria-label': t('The light of the day') }, ...btns, go);
    root.append(row);

    const offs = [on(row, 'click', (e) => {
        const b = /** @type {HTMLElement} */ (e.target).closest('button');
        if (b === go) ui.act('chaseLight', { rising: false });
        else if (b) { ui.act('goToLight', b.dataset.light); ui.emit('light'); }
    })];
    offs.push(rovingKeys(row, [...btns, go], (b) => { for (const x of [...btns, go]) x.tabIndex = x === b ? 0 : -1; b.focus(); }));
    btns.concat(go).forEach((b, i) => { b.tabIndex = i ? -1 : 0; });

    /**
     * On a desktop the row stands between the height control and the toolbar: with every name, with the present one's
     * alone, or in a row of its own over them, whatever fits in this language. (Messages make room: --toast-up.)
     */
    function fit() {
        const bar = root.parentElement, own = ui.layout === 'desktop' && !root.hidden && bar?.clientWidth;
        row.classList.remove('is-tight');
        root.classList.remove('is-own');
        if (own) {
            let free = own - HEIGHT_W;
            for (const x of bar.children) if (x !== root) free -= x.offsetWidth + 8;
            if (row.offsetWidth > free) row.classList.add('is-tight');
            if (row.offsetWidth > free) root.classList.add('is-own');
        }
        if (root.classList.contains('is-own')) ui.root.style.setProperty('--toast-up', '50px');
        else ui.root.style.removeProperty('--toast-up');
    }
    const ro = typeof ResizeObserver === 'function' ? new ResizeObserver(() => requestAnimationFrame(fit)) : null;

    let now = '';
    function sync() {
        const s = store.get(), sky = s.view.mode === 'sky' && s.host.id === 'earth';
        if (root.hidden === sky) { root.hidden = !sky; requestAnimationFrame(fit); }
        if (!sky) return;
        const id = lightNow(clock.tMs, s.observer);
        if (id === now) return;
        now = id;
        for (const b of btns) { b.classList.toggle('is-on', b.dataset.light === id); setAttr(b, 'aria-current', b.dataset.light === id ? 'true' : null); }
        fit();
    }
    function chip() {
        const s = store.get(), c = s.ui.chase;
        if (!c || s.view.mode !== 'sky') { ui.modes.clear('chase'); return; }
        const alt = Math.round(sunAlt(clock.tMs, s.observer.latDeg, s.observer.lonDeg));
        ui.modes.set('chase', {
            icon: c.rising ? 'rise' : 'set', title: c.rising ? t('The Sun is rising over {place}', { place: ui.placeShort(s.observer) }) : t('The Sun is setting over {place}', { place: ui.placeShort(s.observer) }),
            detail: t('Right now, {alt}° above the horizon', { alt }),
            actions: [{ label: t('Another one'), run: () => ui.act('chaseLight', { rising: c.rising }) }],
            exit: { label: t('Go home'), done: t('Back home'), run: () => ui.act('endChase') },
        });
    }
    offs.push(ui.on('snap', sync), ...['view', 'host', 'observer'].map((k) => store.subscribe((s) => s[k], sync)),
        store.subscribe((s) => s.ui.chase, chip), store.subscribe((s) => s.view.mode, chip), store.subscribe((s) => s.observer, chip));
    offs.push(ui.on('layout', () => requestAnimationFrame(() => { ro?.disconnect(); if (root.parentElement) ro?.observe(root.parentElement); fit(); })));
    sync();
    chip();
    return { destroy() { ro?.disconnect(); offs.forEach((off) => off()); ui.modes.clear('chase'); root.textContent = ''; } };
}
