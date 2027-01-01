/**
 * The toolbar (docs/roadmap/UI-REDESIGN.md §4.2), the same four labelled controls in every view:
 * [Globe | Sky | Map] [Sound] [Tools ▾] [Share ▾] [⋯]. Tools follows the view: on the globe, where to
 * look from (with a page of its own for the other worlds: worlds.js), Turn with the Earth, Reset the view and Sky view tools…; in Sky view, Follow, the
 * telescope, the ruler and pointing (sky-tools.js), the weather (lift.js) and long exposures (expose.js).
 * Sound is there in Sky view only (app/sound.js). Globe stays
 * checked at L1, Earthrise and the solar system, and returns to the close view. Phones get a
 * captioned floating column; text mode keeps Share and ⋯. It sets the camera's mode chips (the
 * viewpoint, the map, the telescope, following) and owns the share flow (SPEC F.4): actions.share()
 * → 'shared' (the system sheet, inside the click) | 'copied' (a toast) | 'failed' (a dialog with
 * the link); S goes straight there. Under reduced motion a 200 ms fade softens view and place cuts.
 *
 * @module ui/view-switch
 */

import { h, on, setAttr, trapFocus, menu, rovingKeys } from './dom.js';
import { icon, swapIcon } from './icons.js';
import { lazyPart } from './lazy.js';
import { mountExpose, EXPOSE_PRESETS } from './expose.js';
import { mountSkyTools, canPointAtSky, isDarkSite, toggleDarkSky } from './sky-tools.js';
import { offerNow, install } from './install.js';
import { TIER_NAME } from './layer-list.js';
import { isAway } from '../astro/bodies.js';
import { solarFilter } from '../astro/photometry.js';
import { load as loadPref, save as savePref } from '../core/prefs.js';
import { imaginedWeather } from '../core/store.js';
import { hidesSky } from './weather.js';
import { otherSide, worldChip, worldItems, worldOf, worldTitle } from './worlds.js';
import { t, N_, intl } from '../core/i18n.js';

/** The viewpoints' chips: [title, detail (English; t() where shown), icon]. */
const VANTAGE_CHIP = Object.freeze({
    l1: [worldTitle.bind(null, 'sun'), N_('1.5 million km sunward, at the L1 point'), 'sun'],
    moon: [worldTitle.bind(null, 'moon'), N_('Earthrise, 150 km above the Moon · play time to watch it rise'), 'moon'],
    system: [() => t('Solar system'), N_('Distances to scale · planets enlarged, not to scale'), 'planet'],
});
const TOOLS_NAME = { orbit: N_('Tools for the globe'), map: N_('Tools for the map'), sky: N_('Tools for the Sky view') };

/**
 * Mounts the toolbar.
 * @param {HTMLElement} root `.viewbar`
 * @param {any} ctx UiCtx (with ui.modes)
 * @returns {{warm(): Promise<void>, destroy(): void}}
 */
export function mountViewSwitch(root, ctx) {
    const { store, ui, bus } = ctx;
    const host = ui.root || document.body;
    const offs = [];
    const st = () => store.get();
    const gl = () => st().status?.webgl !== false;
    const sel = () => st().selection;
    const selName = () => ui.bodyName(sel());

    // ---------------------------------------------------------------- [Globe | Sky | Map]
    const segBtn = (mode, iconName, label, tip, kbd) => h('button', {
        class: 'seg__btn', type: 'button', role: 'radio', 'aria-checked': 'false', 'data-mode': mode, 'data-tip': tip, 'data-kbd': kbd,
    }, icon(iconName, { size: 18 }), h('span', { class: 'seg__label' }, label));
    const segs = [segBtn('orbit', 'globe', t('Globe'), t('Globe view'), 'V'), segBtn('sky', 'sky', t('Sky'), t('Stand here and look up'), 'V'),
        segBtn('map', 'map', t('Map'), t('The world map'), 'M')];
    const seg = h('div', { class: 'seg seg--view glass', role: 'radiogroup', 'aria-label': t('View') }, ...segs);
    // Its chip goes at once (view.system lasts the fly-back's first half).
    const leaveSystem = () => { ui.modes?.clear('view'); ui.act('setSystem', false); };
    const setMode = (mode) => {
        const v = st().view;
        // Globe is also the way back from a viewpoint and from the solar system.
        if (mode === 'orbit' && v?.mode === 'orbit' && v?.system) leaveSystem();
        else if (v?.mode !== mode || (v?.vantage ?? 'none') !== 'none') ui.act('setViewMode', mode);
    };
    offs.push(on(seg, 'click', (e) => {
        const b = /** @type {HTMLElement} */ (e.target).closest('[data-mode]');
        if (b) setMode(b.dataset.mode);
    }));
    offs.push(rovingKeys(seg, segs, (b) => { setMode(b.dataset.mode); b.focus(); }));

    // ---------------------------------------------------------------- Tools, Share, ⋯
    const btn = (cls, iconName, label, tip, kbd) => h('button', { class: `vb-btn glass ${cls}`, type: 'button', 'data-tip': tip, 'data-kbd': kbd },
        icon(iconName, { size: 19 }), h('span', { class: 'vb-btn__label' }, label), cls === 'vb-more' || cls === 'vb-sound' ? null : icon('chevron-down', { size: 14, className: 'vb-btn__chev' }));
    const toolsBtn = btn('vb-tools', 'tools', t('Tools'), t('Camera and sky tools'));
    toolsBtn.append(h('span', { class: 'vb-btn__dot', 'aria-hidden': 'true' }));
    const soundBtn = btn('vb-sound', 'mute', t('Sound'), t('The sound of the place'), 'Shift+S');
    offs.push(on(soundBtn, 'click', () => ui.act('setSound')));
    const shareBtn = btn('vb-share', 'share', t('Share'), t('Share'), 'S');
    const moreBtn = btn('vb-more', 'more', t('More'), t('More'));
    moreBtn.setAttribute('aria-label', t('More'));
    root.append(seg, soundBtn, toolsBtn, shareBtn, moreBtn);
    root.setAttribute('role', 'group');
    root.setAttribute('aria-label', t('View controls'));
    const placement = () => (ui.layout === 'mobile' ? 'bottom' : 'top');

    const pointable = canPointAtSky(typeof window !== 'undefined' ? window : null, !!(ctx.env?.coarse ?? st().status?.coarse));
    const view = () => st().view || {};
    const vt = () => (view().system ? 'system' : view().vantage ?? 'none');
    const look = (kind, iconName, name, detail) => ({
        kind: 'radio', group: t('Look from'), icon: iconName, name, detail, checked: () => vt() === kind,
        run: () => (kind === 'system' ? (ui.act('setSystem', true), sync()) : vt() === 'system' ? leaveSystem() : ui.act('setVantage', kind)),
    });
    const reset = () => ({ group: 9, icon: 'home', name: t('Reset the view'), detail: t('Back to the starting framing'), kbd: 'Home', run: () => ui.act('resetCamera') });
    const follow = (kind, name, detail) => ({
        kind: 'radio', group: t('Keep in view'), icon: kind === 'stars' ? 'star' : kind === 'body' ? 'crosshair' : 'sky', name, detail, kbd: 'K',
        checked: () => (view().track ?? 'none') === kind, run: () => ui.act('setTracking', kind),
        ...(kind === 'body' ? { disabled: () => !sel(), disabledText: t('Select something first') } : null),
    });
    /** The menu's other page, 'worlds', for the one opening that asks for it. */
    let page = '';
    const turnTo = (p) => { if (p === 'worlds') ui.act('warmWorlds'); page = p; requestAnimationFrame(() => tools.open()); };
    /** See the Earth from…: the list of worlds, one step on. */
    const worlds = (group) => ({ group, icon: 'vantage', name: t('See the Earth from…'), detail: t('The Moon, Mars, Saturn and every other planet'), run: () => turnTo('worlds') });
    const toolsItems = () => {
        const mode = view().mode, p = page;
        page = '';
        if (p === 'worlds') return [...worldItems(ctx), { group: 9, icon: 'globe', name: t('Near the Earth'), detail: t('Back to where you were'), hidden: () => !worldOf(st()), run: () => goHome() },
            { group: 9, icon: 'tools', name: t('Other tools…'), run: () => turnTo('') }];
        if (mode === 'sky') {
            const x = st().ui.expose;
            const lx = t('A long photograph');
            return [
                { group: t('Sky and weather'), icon: 'cloud', name: t('Weather…'), detail: t('The real one, or rain, snow or fog to taste'), hidden: () => isAway(st().host), run: () => ui.openWeather?.() },
                { kind: 'check', group: t('Sky and weather'), icon: 'star', name: t('See a dark sky'), detail: t('The stars as from a place without city lights'),
                    hidden: () => isAway(st().host) || (!isDarkSite(st()) && ui.snap?.skyglow?.bortle < 4), checked: () => isDarkSite(st()), run: () => toggleDarkSky(ctx) },
                follow('none', t('Nothing: look around freely'), t('The view stays where you point it')),
                follow('body', () => (sel() ? t('Follow {body}', { body: selName() }) : t('The world you chose')), t('It stays in the middle as time runs')),
                follow('stars', t('The stars'), t('The view turns with the sky, and the ground moves past')),
                { kind: 'check', group: t('Come closer'), icon: 'eye', name: () => (sel() ? t('Telescope on {body}', { body: selName() }) : t('Telescope')),
                    detail: t('See it at its true size, as through an eyepiece'), disabled: () => !sel(), disabledText: t('Select something first'),
                    checked: () => !!st().ui.scope, run: () => (st().ui.scope ? ui.act('leaveTelescope') : ui.act('telescope', sel())) },
                { kind: 'check', group: t('Come closer'), icon: 'ruler', name: t('Angle ruler'), kbd: 'A',
                    detail: t('How far apart are two things in the sky? Tap both'), checked: () => !!st().ui.ruler, run: () => ui.act('setRuler') },
                { kind: 'check', group: t('Come closer'), icon: 'phone', name: t('Point the phone at the sky'), detail: t('The view follows your phone'),
                    hidden: () => !pointable, checked: () => !!st().ui.aim, run: () => ui.act('pointAtSky') },
                ...(x ? [{ group: lx, icon: 'aperture', name: t('Stop the exposure'), detail: t('Long exposure: {preset}', { preset: t(EXPOSE_PRESETS.find((p) => p.id === x)?.title ?? x) }), run: () => ui.act('expose', null) }]
                    : EXPOSE_PRESETS.map((p) => ({ id: p.id, group: lx, icon: 'aperture', name: t(p.title), detail: t(p.desc), run: () => ui.act('expose', p.id) }))),
                ...(st().quality?.active === 'low' ? [{ note: t('Low quality stacks without the glow (bloom).'), group: lx }] : []),
                worlds(8), reset(),
            ];
        }
        const skyTools = { group: 10, icon: 'sky', name: t('Sky view tools…'), detail: t('Weather, telescope, following and long photographs'),
            run: () => { ui.act('setViewMode', 'sky'); requestAnimationFrame(() => tools.open()); } };
        if (mode === 'map') return [reset(), skyTools];
        return [
            look('none', 'globe', t('Near the Earth'), t('Orbit the globe from close by')),
            look('system', 'planet', t('The whole solar system'), t('Zoom out until the beams become lines across the solar system')),
            worlds(t('Look from')),
            { kind: 'check', group: 9, icon: 'globe', name: t('Turn with the Earth'), detail: t('Your place stays in view as the Earth turns'), kbd: 'L',
                hidden: () => vt() !== 'none', checked: () => !!view().earthLock, run: () => ui.act('setEarthLock', !view().earthLock) },
            reset(), skyTools,
        ];
    };
    const goHome = () => (st().host?.id !== 'earth' ? ui.act('leaveWorld') : ui.act('setViewMode', 'orbit'));
    const tools = menu({ button: toolsBtn, label: t('Tools'), items: toolsItems, host, placement });

    const shareMenu = menu({
        button: shareBtn, label: t('Share'), host, placement, items: () => [
            // Inside the click, so the system share sheet keeps its user activation.
            { icon: 'link', name: t('Share link'), kbd: 'S', run: () => share(),
                detail: () => (!gl() ? t('Opens this place and time') : imaginedWeather(st()) === 'real' ? t('Opens exactly this view: place, time, camera and layers') : t('Opens exactly this view, with the weather you imagined')) },
            { icon: 'postcard', name: t('Postcard…'), detail: t('A designed image of this view, ready to post'), run: () => ui.openPostcard() },
            { icon: 'video', name: t('Time-lapse video…'), detail: t('A clip of a day here, a night of turning stars or the 2027 eclipse'),
                hidden: () => !gl(), run: () => ui.openVideo() },
        ],
    });

    const fsOn = () => !!(document.fullscreenElement || document.webkitFullscreenElement);
    const coarse = () => document.body.classList.contains('is-coarse');
    const moreMenu = menu({
        button: moreBtn, label: t('More'), host, placement, items: () => [
            { icon: 'sparkle', name: t('Graphics…'), detail: () => (TIER_NAME[st().quality?.setting] ? t(TIER_NAME[st().quality.setting]) : t('Auto')), hidden: () => !gl(), run: () => ui.openPanel('display', { reveal: 'quality' }) },
            { icon: gl() && coarse() ? 'help' : 'keyboard', name: !gl() ? t('Keyboard shortcuts') : coarse() ? t('Gestures and help') : t('Keyboard shortcuts and mouse'), kbd: '?',
                detail: !gl() ? t('The keys, and what each one does') : coarse() ? t('Drag, pinch and tap: what each one does') : t('The keys, and what the mouse does'), run: () => ui.toggleHelp(true) },
            { icon: 'sparkle', name: t('Interface tips'), detail: t('The tips from the first visit, again'), hidden: () => !gl(), run: () => ui.showTips() },
            { kind: 'check', icon: 'eye', name: t('Night vision'), kbd: 'Shift+N', checked: () => !!st().display?.red,
                // In red the accent is no cue, so the words say it is on.
                detail: () => (st().display?.red ? t('On: choose again for full colour') : t('A dim red screen for dark-adapted eyes, kept awake')), run: () => ui.act('setNightVision') },
            { icon: 'eye-off', name: t('Hide the interface'), detail: () => (coarse() ? t('Just the view; tap Show interface to return') : t('Just the view; move the pointer to return')), kbd: 'H',
                hidden: () => !gl(), run: () => ui.act('toggleCinema') },
            { kind: 'check', icon: 'fullscreen', name: t('Fullscreen'), detail: t('Use the whole screen'), kbd: 'F', checked: fsOn,
                hidden: () => !gl() || (!document.fullscreenEnabled && !document.webkitFullscreenEnabled), run: () => ui.act('toggleFullscreen') },
            { icon: 'download', name: t('Install the app'), detail: t('Open it like an app, offline too'), hidden: () => !offerNow(), run: () => install(ctx) },
            { icon: 'info', name: t('About, credits and help'), detail: t('Version, accuracy, credits, privacy, report a problem'),
                run: () => ui.openPanel('display', { reveal: 'about' }) },
        ],
    });

    // A menu open across a change of view would offer the other view's items.
    offs.push(store.subscribe((s) => s.view?.mode, () => tools.close()));

    // ---------------------------------------------------------------- state → toolbar and chips
    /** The telescope on the Sun: its solar filter 'on', or 'off' in totality (app/loop.js); else ''. */
    const sunFilter = () => {
        const sc = st().ui.scope;
        if (sc?.id !== 'sun' || !(solarFilter(sc.fovDeg) > 0.5)) return '';
        return solarFilter(sc.fovDeg, ui.snap?.eclipse?.obscurationAtObserver) > 0.5 ? 'on' : 'off';
    };
    let filterSaid = '';
    let worldSaid = '';
    offs.push(ui.on('snap', () => {
        const f = sunFilter();
        if (f !== filterSaid) { filterSaid = f; sync(); }
        // (Away from home the chip counts the distance: once the first readout from there is in, and as time runs.)
        if (st().host?.id === 'earth') return;
        const w = worldChip(ctx)?.detail ?? '';
        if (w !== worldSaid) { worldSaid = w; ui.modes?.update('world', { detail: w }); }
    }));

    function sync() {
        const s = st();
        const v = s.view || {};
        const mode = v.mode === 'sky' || v.mode === 'map' ? v.mode : 'orbit';
        for (const b of segs) {
            const on_ = b.dataset.mode === mode;
            setAttr(b, 'aria-checked', String(on_));
            b.tabIndex = on_ ? 0 : -1;
            b.classList.toggle('is-on', on_);
        }
        setAttr(toolsBtn, 'aria-label', t(TOOLS_NAME[mode]));
        soundBtn.hidden = mode !== 'sky' || isAway(s.host) || !(globalThis.AudioContext ?? globalThis.webkitAudioContext);
        const heard = !!s.display?.sound;
        if (soundBtn.getAttribute('aria-pressed') !== String(heard)) {
            soundBtn.setAttribute('aria-pressed', String(heard));
            soundBtn.classList.toggle('is-on', heard);
            swapIcon(soundBtn, heard ? 'sound' : 'mute', 19);
        }
        const k = vt();
        const trk = v.track ?? 'none';
        const busy = k !== 'none' || trk !== 'none' || !!(s.ui.scope || s.ui.ruler || s.ui.aim || s.ui.expose);
        toolsBtn.classList.toggle('is-on', busy);
        const m = ui.modes;
        if (!gl()) {
            // Text mode (from the start, or a fall mid-session): no 3D view, so no view chips, and
            // Esc goes on to clear the selection.
            for (const id of ['view', 'map', 'scope', 'follow', 'world']) m.clear(id);
            return;
        }
        const back = { label: t('Back to the globe'), done: t('Back to the globe'), run: () => (v.system ? leaveSystem() : ui.act('setViewMode', 'orbit')) };
        // (An event on show has a chip of its own, which says what the view from space is.)
        if (mode === 'orbit' && VANTAGE_CHIP[k] && !s.ui.event) m.set('view', { icon: VANTAGE_CHIP[k][2], title: VANTAGE_CHIP[k][0](), detail: t(VANTAGE_CHIP[k][1]), actions: k === 'moon' ? otherSide(ctx, 'moon', false) : [], exit: back });
        else m.clear('view');
        const away = worldChip(ctx);
        if (away) m.set('world', away); else m.clear('world');
        if (mode === 'map') {
            m.set('map', { icon: 'map', title: t('World map'), exit: back,
                detail: t('Lines: sunset, civil, nautical and astronomical twilight. Dots: overhead now.') });
        } else m.clear('map');
        const sc = s.ui.scope;
        if (sc) {
            const f = intl(Intl.NumberFormat, { maximumSignificantDigits: 2 }).format(sc.fovDeg);
            const sun = sunFilter(), clouds = !isAway(s.host) && hidesSky(ui.weather);
            m.set('scope', { icon: 'eye', title: t('Telescope on {body}', { body: ui.bodyName(sc.id) }),
                detail: clouds ? t('{f}° field, behind clouds', { f }) : sun === 'on' ? t('{f}° field, through a solar filter', { f }) : sun ? t('{f}° field, the filter off for totality', { f })
                    : trk === 'body' ? t('{f}° field, followed', { f }) : t('{f}° field', { f }),
                actions: clouds ? [{ label: t('Clear sky'), run: () => ui.act('setWeatherTaste', 'clear') }] : [],
                exit: { label: t('Leave the telescope'), done: t('Telescope off'), run: () => ui.act('leaveTelescope') } });
        } else m.clear('scope');
        if (mode === 'sky' && trk !== 'none' && !sc) {
            m.set('follow', { icon: trk === 'stars' ? 'star' : 'crosshair', title: trk === 'stars' ? t('Following the stars') : t('Following {body}', { body: selName() }),
                detail: trk === 'stars' ? t('The view turns with the sky') : t('Kept centred as time runs'),
                exit: { label: t('Stop following'), done: t('Not following'), run: () => ui.act('setTracking', 'none') } });
        } else m.clear('follow');
    }
    for (const sel_ of [(s) => s.view, (s) => s.selection, (s) => !!s.ui.event, (s) => s.ui.scope, (s) => s.ui.ruler, (s) => s.ui.aim, (s) => s.ui.expose, (s) => s.status?.webgl, (s) => s.display?.sound, (s) => s.host?.id, (s) => s.host?.at]) {
        offs.push(store.subscribe(sel_, sync));
    }

    offs.push(ui.on('weather', () => { if (st().ui.scope) sync(); }));

    // ---------------------------------------------------------------- reduced-motion fade
    const fade = h('div', { class: 'fade-overlay', 'aria-hidden': 'true' });
    host.appendChild(fade);
    let fadeTimer = 0;
    const flashFade = () => {
        if (!ui.reducedMotion()) return;
        fade.classList.remove('is-on');
        void fade.offsetWidth;
        fade.classList.add('is-on');
        clearTimeout(fadeTimer);
        fadeTimer = setTimeout(() => fade.classList.remove('is-on'), 220);
    };
    offs.push(store.subscribe((s) => s.view?.mode, flashFade));
    offs.push(store.subscribe((s) => s.observer, (_o, _prev, _st, source) => { if (source !== 'step') flashFade(); }));      // (a step dissolves by itself)

    // ---------------------------------------------------------------- share
    const urlInput = h('input', { class: 'input input--url', type: 'text', readonly: true, 'aria-label': t('Link to this view'), spellcheck: 'false' });
    const copyBtn = h('button', { class: 'btn btn--primary', type: 'button' }, icon('copy', { size: 16 }), t('Copy'));
    const copyMsg = h('p', { class: 'share__msg', role: 'status' });
    const closeBtn = h('button', { class: 'icon-btn', type: 'button', 'aria-label': t('Close') }, icon('close', { size: 18 }));
    const dialog = h('div', { class: 'dialog share glass', role: 'dialog', 'aria-modal': 'true', 'aria-labelledby': 'share-title' },
        h('header', { class: 'dialog__head' }, h('h2', { class: 'dialog__title', id: 'share-title' }, icon('share', { size: 20 }), t('Share this view')), closeBtn),
        h('p', { class: 'prose' }, t('This link opens exactly what you see: the place, the time, the view and the layers.')),
        h('div', { class: 'share__row' }, urlInput, copyBtn),
        copyMsg);
    const layer = h('div', { class: 'modal-layer share-layer', hidden: true }, h('div', { class: 'modal-backdrop' }), dialog);
    host.appendChild(layer);
    let release = null;
    const closeShare = () => {
        if (layer.hidden) return;
        layer.hidden = true;
        layer.classList.remove('is-open');
        release?.(); release = null;
    };
    function openShare(url) {
        urlInput.value = url;
        copyMsg.textContent = '';
        layer.hidden = false;
        layer.classList.add('is-open');
        release = trapFocus(dialog, { initial: urlInput });
        requestAnimationFrame(() => urlInput.select());
    }
    offs.push(on(closeBtn, 'click', closeShare));
    offs.push(on(layer.querySelector('.modal-backdrop'), 'click', closeShare));
    offs.push(on(dialog, 'keydown', (e) => { if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); closeShare(); } }));
    offs.push(on(urlInput, 'focus', () => urlInput.select()));
    offs.push(on(copyBtn, 'click', async () => {
        urlInput.select();
        let ok = false;
        try { await navigator.clipboard.writeText(urlInput.value); ok = true; } catch { ok = false; }
        if (!ok) { try { ok = document.execCommand?.('copy') === true; } catch { ok = false; } }
        copyMsg.textContent = ok ? t('Link copied.') : t('Press {key}+C to copy the selected link.', { key: /Mac/.test(navigator.platform) ? '⌘' : 'Ctrl' });
    }));

    /** Share flow shared by the menu and the S shortcut. */
    async function share() {
        let url = String(globalThis.location?.href || '');
        try { url = ctx.actions?.shareUrl?.() || url; } catch { /* keep location.href */ }
        let result;
        if (typeof ctx.actions?.share === 'function') {
            try { result = await ctx.actions.share(); } catch { result = 'failed'; }
        } else {
            try { await navigator.clipboard.writeText(url); result = 'copied'; } catch { result = 'failed'; }
        }
        if (result === 'copied') bus.emit('toast', { message: t('Link copied'), kind: 'info', timeoutMs: 2500 });
        else if (result === 'failed') openShare(url);
        return result;
    }
    ui.share = share;

    // The dialogs come with their first use (ui/lazy.js).
    const postcard = lazyPart(() => import('./postcard.js').then((m) => m.mountPostcard(host, ctx)), { bus, name: 'the postcard' });
    ui.openPostcard = (opts) => postcard.use((p) => p.open(opts));
    const videoDlg = lazyPart(() => import('./video.js').then((m) => m.mountVideo(host, ctx)), { bus, name: 'the video dialog' });
    ui.openVideo = () => videoDlg.use((p) => p.open());
    const subs = [mountExpose(ctx, { savePhoto: (caption) => ui.openPostcard({ mode: 'photo', caption }) }), mountSkyTools(ctx), tools, shareMenu, moreMenu, postcard, videoDlg];
    sync();

    return {
        /** Fetches the dialogs ahead of their first use. */
        async warm() {
            await postcard.warm();
            await videoDlg.warm();
        },
        destroy() {
            offs.forEach((off) => off());
            subs.forEach((x) => x.destroy());
            clearTimeout(fadeTimer);
            release?.();
            layer.remove();
            fade.remove();
            root.textContent = '';
        },
    };
}
