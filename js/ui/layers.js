/**
 * Display tab (UI-REDESIGN §4.11): Graphics first, always open, with what each choice gives and what runs; a switch
 * per layer (actions.toggleLayer), the current view's first (`where`: 'globe', which counts the map and the solar
 * system, 'sky' or 'both'), then the other view's; Sky conditions, Comfort, About this app (ui/about.js), Replay intro and
 * Reset all settings. Each other group is a <details data-reveal> whose summary gives its state; pref
 * `displayOpen` keeps the open ones. Language · Ngôn ngữ (titled in both, so it is found in either)
 * saves the choice and reloads (actions.setLanguage; core/i18n.js). Text mode keeps Sky conditions,
 * Comfort, Language, About and the App row. Tables are English (N_), translated where shown.
 *
 * @module ui/layers
 */

import { DEFAULT_STATE } from '../core/store.js';
import { load as loadPref, save as savePref } from '../core/prefs.js';
import { ovalSummary } from '../astro/geomag.js';
import { VERSION } from '../version.js';
import { h, on, setText, segmented, switchRow, tpl } from './dom.js';
import { icon } from './icons.js';
import { mountAbout } from './about.js';
import { LAYER_GROUPS, layersFor, BORTLE_NAMES, TIER_NAME } from './layer-list.js';
import { t, N_, LOCALES, locale } from '../core/i18n.js';

/** What each graphics choice gives, in one line under the row. */
const TIER_NOTE = {
    auto: N_('Picks what this device draws smoothly, and steps down if it falls behind.'),
    low: N_('For slow devices: plain light, fewer plants and things, no glow.'),
    medium: N_('Soft light and glow, real clouds and shadows. For most laptops and phones.'),
    high: N_('Finer clouds, shadows and plants, light between the houses. For a graphics card.'),
    max: N_('Everything at full detail: 8K Earth maps, full screen resolution, every effect at its finest.'),
};
const AURORA_STATE = { quiet: N_('Quiet aurora'), typical: N_('Typical aurora'), storm: N_('Aurora storm') };

/**
 * Mounts the Display tab.
 * @param {HTMLElement} root tab panel
 * @param {any} ctx UiCtx
 * @returns {{destroy(): void}}
 */
export function mountDisplay(root, ctx) {
    const { store, ui } = ctx;
    const offs = [];
    const st0 = store.get();
    const opened = loadPref('displayOpen', ['beams']);
    const fill = (text, parts) => tpl(text, parts).textContent;
    /** A group: its summary is its title and its state (`set`). */
    const fold = (id, title, ...kids) => {
        const state = h('span', { class: 'fold__state' });
        const el = h('details', { class: 'fold', 'data-reveal': id, open: opened.includes(id) },
            h('summary', null, title, ' ', state), h('div', { class: 'fold__body' }, ...kids));
        return { el, body: el.lastChild, set: (text) => setText(state, text) };
    };
    // Each group stays as the user leaves it (a reveal counts).
    offs.push(on(root, 'toggle', () => savePref('displayOpen', [...root.querySelectorAll('[data-reveal][open]')].map((d) => d.dataset.reveal)), true));

    // ---------------------------------------------------------------- layers
    /** @type {Record<string, ReturnType<typeof switchRow>>} */
    const rows = {};
    const otherTitle = h('span');
    const boxes = [...LAYER_GROUPS.map((g) => {
        for (const [key, label, keys, desc] of g.items) {
            rows[key] = switchRow({
                label: t(label), desc: desc ? t(desc) : undefined, keys: keys || undefined, checked: !!st0.layers?.[key],
                onChange: (v) => ui.act('toggleLayer', key, v),
            });
        }
        return fold(g.id, t(g.title));
    }), fold('other', otherTitle)];
    const resetLayers = h('button', { class: 'btn btn--ghost btn--sm', type: 'button' }, icon('undo', { size: 15 }), t('Reset layers'));
    const viewNote = h('p', { class: 'display__view' });
    // The rows are compact; ⓘ shows every layer's description (still each row's aria-describedby).
    const describe = h('button', {
        class: 'icon-btn icon-btn--sm', type: 'button', 'aria-expanded': 'false', 'aria-label': t('What the layers show'), 'data-tip': t('What the layers show'),
    }, icon('info', { size: 16 }));
    const layersEl = h('div', { class: 'display-layers' },
        h('div', { class: 'section-head' }, viewNote, describe, resetLayers), boxes.map((b) => b.el),
        h('p', { class: 'note' }, t('Layer choices are remembered on this device and included in shared links.')));
    /** Each box's keys in this view. */
    let shown = [];
    let shownView = '';
    function placeLayers() {
        const view = store.get().view?.mode === 'sky' ? 'sky' : 'globe';
        if (view === shownView) return;
        shownView = view;
        const { groups, other: rest } = layersFor(view);
        shown = [...groups.map(([, keys]) => keys), rest];
        boxes.forEach((b, i) => b.body.replaceChildren(...shown[i].map((k) => rows[k].el)));
        setText(otherTitle, view === 'sky' ? t('Only on the globe') : t('Only in Sky view'));
        setText(viewNote, view === 'sky' ? t('Layers for the Sky view.') : t('Layers for the globe view.'));
    }
    offs.push(on(describe, 'click', () => describe.setAttribute('aria-expanded', String(layersEl.classList.toggle('is-described')))));
    offs.push(on(resetLayers, 'click', () => {
        store.set({ layers: { ...DEFAULT_STATE.layers } });
        ui.flash(t('Layers reset to their defaults'));
        ctx.bus.emit('announce', t('Layers reset to their defaults.'));
    }));

    // ---------------------------------------------------------------- quality
    const quality = segmented({
        label: t('Graphics'), className: 'seg--tiers',
        options: ['auto', 'low', 'medium', 'high', 'max'].map((v) => ({ value: v, label: v === 'auto' ? t('Auto') : t(TIER_NAME[v]) })),
        value: st0.quality?.setting || 'auto', onChange: (v) => ui.act('setQuality', v),
    });
    // Max is never chosen automatically, so its cost is spelled out next to the choice.
    const tierNote = h('p', { class: 'note' }), running = h('span', { class: 'graphics__now' });
    const qualityBox = h('section', { class: 'graphics', 'data-reveal': 'quality', 'aria-label': t('Graphics') },
        h('div', { class: 'graphics__head' }, icon('sparkle', { size: 17 }), h('h3', null, t('Graphics')), running), quality.el, tierNote,
        h('p', { class: 'note graphics__risk for-coarse' }, t('Max needs a lot of memory and may crash the page on a phone or tablet. It then comes back one level lower.')));

    // ---------------------------------------------------------------- sky conditions
    // Light pollution in the Sky view (js/astro/skyglow.js), focused by a reveal.
    const skyDark = h('select', { class: 'select', 'data-autofocus': '' },
        h('option', { value: 'auto' }, t('Auto (from your place)')),
        h('option', { value: 'pristine' }, t('Pristine (no light pollution)')),
        ...BORTLE_NAMES.map((name, i) => h('option', { value: String(i + 1) }, `Bortle ${i + 1} · ${t(name)}`)));
    skyDark.value = st0.display?.skyDark || 'auto';
    const skyHint = h('p', { class: 'note' });
    offs.push(on(skyDark, 'change', () => ui.act('setSkyDark', skyDark.value)));
    // The Kp the modelled ovals are drawn for (js/astro/geomag.js). No live data.
    const aurora = segmented({
        label: t('Aurora'),
        options: [{ value: 'quiet', label: t('Quiet') }, { value: 'typical', label: t('Typical') }, { value: 'storm', label: t('Storm') }],
        value: st0.display?.aurora || 'typical', onChange: (v) => ui.act('setAuroraActivity', v),
    });
    const auroraHint = h('p', { class: 'note' });
    const conditions = fold('conditions', t('Sky conditions'),
        h('label', { class: 'field' }, h('span', { class: 'field__label' }, t('Light pollution')), skyDark), skyHint,
        h('div', { class: 'field' }, h('span', { class: 'field__label', 'aria-hidden': 'true' }, t('Aurora')), aurora.el), auroraHint);

    // ---------------------------------------------------------------- comfort
    // A device preference (display.red, saved, never in links).
    const red = switchRow({
        label: t('Night vision'), keys: ['Shift', 'N'],
        desc: t('A dim red screen that keeps your eyes dark-adapted outdoors. The screen stays awake while it is on'),
        checked: !!st0.display?.red, onChange: (v) => ui.act('setNightVision', v),
        note: globalThis.navigator && !('wakeLock' in navigator) ? t('This browser cannot keep the screen awake') : '',
    });
    const prefer = (key, label, desc) => switchRow({ label, desc, checked: !!st0.display?.[key], onChange: (v) => ui.act('prefer', key, v) });
    const fade = prefer('fade', t('Fade the interface while I look'), t('After a few seconds without a touch only the picture is left. Any movement brings the interface back'));
    const lively = prefer('lively', t('Leaves and water move'), t('Off, the Sky view stands still and saves power'));
    const motion = h('p', { class: 'note' });
    const comfort = fold('comfort', t('Comfort'), fade.el, lively.el, red.el, motion);

    // ---------------------------------------------------------------- sound
    const sound = switchRow({ label: t('The sound of the place'), keys: ['Shift', 'S'], desc: t('Wind, leaves and rain in an empty world, as the hour and the weather have it, and now and then something far off. All made in code'),
        checked: !!st0.display?.sound, onChange: (v) => ui.act('setSound', v) });
    const music = prefer('music', t('Music'), t('A slow piece now and then, and long silences'));
    const volume = h('input', { type: 'range', class: 'range', min: '0', max: '100', step: '5' });
    offs.push(on(volume, 'input', () => ui.act('prefer', 'volume', volume.value)));
    const soundBox = fold('sound', t('Sound'), sound.el, music.el, h('label', { class: 'field' }, h('span', { class: 'field__label' }, t('Volume')), volume));

    // ---------------------------------------------------------------- language
    // Titled in both languages, each choice in its own: findable whatever the page speaks.
    const langSeg = segmented({
        label: 'Language · Ngôn ngữ', options: Object.entries(LOCALES).map(([value, label]) => ({ value, label })),
        value: locale(), onChange: (v) => ui.act('setLanguage', v),
    });
    for (const b of langSeg.el.children) b.setAttribute('lang', b.dataset.value);
    const langBox = fold('lang', 'Language · Ngôn ngữ', langSeg.el, h('p', { class: 'note' }, t('Changing the language reloads the page; the place, time and view stay.')));
    langBox.set(LOCALES[locale()]);

    // ---------------------------------------------------------------- about, app
    const aboutBox = fold('about', t('About this app'));
    aboutBox.set(t('Version {version}', { version: VERSION }));
    const about = mountAbout(aboutBox.body, ctx);
    const replay = h('button', { class: 'btn btn--soft', type: 'button' }, icon('play', { size: 14 }), t('Replay intro'));
    const reset = h('button', { class: 'btn btn--danger-ghost', type: 'button' }, icon('undo', { size: 16 }), t('Reset all settings'));
    const confirmYes = h('button', { class: 'btn btn--danger', type: 'button' }, t('Reset'));
    const confirmNo = h('button', { class: 'btn btn--ghost', type: 'button' }, t('Cancel'));
    const confirm = h('div', { class: 'confirm', role: 'group', 'aria-label': t('Confirm reset'), hidden: true },
        h('p', { class: 'confirm__text' }, t('Reset layers, graphics and time display to their defaults? Your location is kept.')),
        h('div', { class: 'confirm__actions' }, confirmNo, confirmYes));
    const noGl = h('p', { class: 'note' }, t('Layers are drawn in the 3D view, which this device can’t show.'));

    root.append(qualityBox, layersEl, noGl, conditions.el, comfort.el, soundBox.el, langBox.el, aboutBox.el,
        h('div', { class: 'group group--actions' }, h('div', { class: 'btn-row' }, replay, reset), confirm));

    offs.push(on(replay, 'click', () => ui.act('replayIntro')));
    offs.push(on(reset, 'click', () => { confirm.hidden = false; reset.hidden = true; confirmNo.focus(); }));
    offs.push(on(confirmNo, 'click', () => { confirm.hidden = true; reset.hidden = false; reset.focus(); }));
    offs.push(on(confirmYes, 'click', () => {
        const d = DEFAULT_STATE;
        store.set({ layers: { ...d.layers }, display: { ...d.display } });
        ui.act('setQuality', d.quality.setting);
        ui.act('setTzMode', d.display.tzMode);
        ui.act('setEarthLock', d.view.earthLock);
        confirm.hidden = true;
        reset.hidden = false;
        reset.focus();
        ctx.bus.emit('toast', { message: t('Settings reset to defaults'), kind: 'info', timeoutMs: 3000 });
    }));

    const sync = () => {
        const st = store.get();
        const gl = st.status?.webgl !== false;
        layersEl.hidden = qualityBox.hidden = replay.hidden = soundBox.el.hidden = fade.el.hidden = lively.el.hidden = !gl;
        noGl.hidden = gl;
        placeLayers();
        const ly = st.layers || {};
        for (const key in rows) rows[key].set(!!ly[key]);
        boxes.forEach((b, i) => b.set(t('{n} of {total} on', { n: shown[i].filter((k) => ly[k]).length, total: shown[i].length })));
        rows.clouds.setNote(st.quality?.active === 'low' ? t('Not drawn at Low quality') : '');
        const qs = st.quality?.setting || 'auto';
        const tier = t(TIER_NAME[st.quality?.active] || 'Medium');
        const chosen = TIER_NAME[qs] ? t(TIER_NAME[qs]) : t('Auto');
        quality.set(qs);
        // Auto, or Max held lower (repeated GPU context losses), says what runs.
        setText(running, chosen === tier ? '' : t('Now running: {tier}', { tier }));
        setText(tierNote, qs === 'max' ? [t(TIER_NOTE.max), t('Large download (about 15 MB more); for fast GPUs.')].join(' ') : t(TIER_NOTE[qs] ?? TIER_NOTE.auto));
        const sd = st.display?.skyDark || 'auto';
        if (skyDark.value !== sd) skyDark.value = sd;
        const sg = ui.snap?.skyglow;
        setText(skyHint, sd === 'auto'
            ? sg?.auto ? t('Estimated Bortle {n} from the cities around {place}: moonlight and city glow brighten the sky and hide faint stars.', { n: sg.bortle, place: ui.placeShort(st.observer) })
                : t('Estimated from the cities around you: moonlight and city glow brighten the sky and hide faint stars.')
            : sd === 'pristine' ? t('No light pollution: the sky of a remote dark site, with moonlight only.')
                : t('{name} (Bortle {n}), wherever you are.', { n: sd, name: t(BORTLE_NAMES[Number(sd) - 1]) }));
        const au = st.display?.aurora || 'typical';
        aurora.set(au);
        setText(auroraHint, ovalSummary(au));
        const bortle = sd === 'auto' ? sg?.auto && sg.bortle : sd !== 'pristine' && sd;
        conditions.set(fill('{sky} · {aurora}', {
            sky: bortle ? fill('Bortle {n}', { n: bortle }) : sd === 'auto' ? t('Auto') : t('No light pollution'), aurora: t(AURORA_STATE[au]),
        }));
        red.set(!!st.display?.red);
        fade.set(!!st.display?.fade);
        lively.set(!!st.display?.lively);
        sound.set(!!st.display?.sound);
        music.set(!!st.display?.music);
        if (volume !== document.activeElement) volume.value = String(st.display?.volume ?? 70);
        comfort.set(st.display?.red ? t('Night vision on') : t('Night vision off'));
        soundBox.set(st.display?.sound ? t('On') : t('Off'));
        setText(motion, st.status?.reducedMotion || ui.reducedMotion()
            ? t('Reduced motion is on (system setting): transitions are cuts and the intro is skipped.')
            : t('Animations follow your system’s motion setting.'));
    };
    for (const k of ['layers', 'quality', 'display', 'observer', 'status']) offs.push(store.subscribe((s) => s[k], sync));
    offs.push(store.subscribe((s) => s.view?.mode, sync));
    // The estimated class arrives with the readouts (snap.skyglow).
    let lastSky = '';
    offs.push(ui.on('snap', (snap) => {
        const key = `${snap?.skyglow?.auto}|${snap?.skyglow?.bortle}`;
        if (key !== lastSky) { lastSky = key; sync(); }
    }));
    sync();

    return { destroy() { offs.forEach((off) => off()); about.destroy(); root.textContent = ''; } };
}
