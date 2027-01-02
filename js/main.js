// Hereabove 3D composition root (SPEC §E.8, §C.9).
//
// Boot order (no network on the critical path):
//   1. state from URL hash → saved prefs → timezone guess → Greenwich; tier detection
//   2. clock + first snapshot
//   3. UI mounted at once (panels work before WebGL exists); headless loop publishes readouts
//   4. render context + modules (each in try/catch), placeholders until textures arrive
//   5. sky.json / cities.json / textures in parallel (the tier's maps start in step 1, before the
//      render stack has loaded; the 512 px previews even earlier, from index.html)
//   6. rc.compile()   7. loop renders   8. loader hides when the previews are in or after 5 s
//   9. first-visit intro   10. idle: deferred textures, almanac push, service worker
//
// Static imports are limited to modules that need neither three.js nor the import map, so text
// mode still works in browsers without import maps or WebGL2. The render stack (three r170) and
// the UI are loaded with dynamic import() and isolated: a failing UI leaves the globe, a failing
// renderer leaves the panels.

import { APP_NAME, VERSION } from './version.js';
import { DEFAULT_STATE, SKY_DARK_SETTINGS, AURORA_SETTINGS, EYE_M, createStore, imaginedWeather, canWalk, basePlace } from './core/store.js';
import { imagine } from './core/weather-taste.js';
import { createBus } from './core/bus.js';
import { createClock, scrubSpanMs } from './core/clock.js';
import { parseHash, bindUrl } from './core/url-state.js';
import { isTourId } from './core/tour-catalog.js';
import { detectTier, createGovernor, isTier, autoStartTier, learnedTierRecord } from './core/quality.js';
import { keysForTier, prefetchTextures, setMaxTextureSize } from './core/texture-plan.js';
import * as prefs from './core/prefs.js';
import * as tz from './core/tz.js';
import * as format from './core/format.js';
import { LOCALES, pickLocale, setLocale, locale, t, N_ } from './core/i18n.js';
import { loadCities, placeToObserver } from './geo/cities.js';
import { createGeocoder, createLruCache } from './geo/geocode.js';
import { createHorizon, openAzimuth, goldenAzimuth, horizonAltDeg } from './geo/horizon.js';
import { mapPointOfDir } from './geo/mapview.js';
import { BODIES, isBodyId, bodyById, hostBodies, hostAt, isAway, isOrbit, isHostBuilt, airBend, BODY_INDEX } from './astro/bodies.js';
import { createSnapshot, computeSnapshot } from './astro/snapshot.js';
import { createExtras } from './astro/extras.js';
import { isSelectionId, isExtraId } from './core/selection.js';
import { registerExtras, registerStars } from './app/extras-setup.js';
import { createAstroClient } from './astro/client.js';
import { computeSkyglow, createSite, siteFor, manualSite } from './astro/skyglow.js';
import { auroraSeen } from './astro/geomag.js';
import { liftByRefraction } from './astro/photometry.js';
import { guideRefs, separationDeg } from './astro/sky-guide.js';
import { seeNow } from './astro/visibility.js';
import { decodeSky, emptyCatalog, mergeDeepStars } from './data/catalog.js';
import { createActions, normalizeObserver, viewModeLook, eclipseFocusExpired, USER_SOURCES } from './app/actions.js';
import { ribbonPlan } from './app/eclipse-chase.js';
import { createLoop, FEATURE_NAMES } from './app/loop.js';
import { bindLift } from './app/lift.js';
import { createTierSwitch } from './app/tier-switch.js';
import { createLabelsFeed } from './app/labels-feed.js';
import { photoLayers } from './app/expose.js';
import { playIntro, playDescent, placeAnswers, createPace, INTRO_TIMING, DESCENT } from './app/intro.js';
import { bindSound } from './app/sound.js';
import { showFallback, showContextLost, contextRestoring, hideContextLost, showFatal } from './app/fallback.js';
import { recordLoss, retryRecord, lossRecord, capTier } from './core/context-loss.js';
import { settingAfter } from './core/last-start.js';
import { buildDiagnostics } from './core/diagnostics.js';
import { sessionLoad, sessionSave } from './app/session.js';
import { createStartGuard } from './app/last-start.js';
import { createWakeLock } from './app/wake-lock.js';
import { createLater } from './app/later.js';
import { askEarly, closeUp, fliesIn } from './app/early.js';

// ---------------------------------------------------------------------------------------------
// Constants
// ---------------------------------------------------------------------------------------------

/** How long a first visit waits for cities.json before falling back to Greenwich (it is preloaded). */
const CITY_GUESS_WAIT_MS = 1500;
/** The loader hides this long after the loop starts even if the critical textures are still coming. */
const READY_MAX_WAIT_MS = 5000;
/** How long the first frame waits for the previews to decode (they are normally in by then). */
const PREVIEW_WAIT_MS = 300;
/** Never wait longer than this for shader compilation behind the loader. */
const COMPILE_MAX_WAIT_MS = 10000;
const DATA_TIMEOUT_MS = 20000;
/** How long the interface lets the 3D view's code go first (ms); it is here by then, or far from it. */
const STACK_WAIT_MS = 60;
/** How long the UI waits for its language's table (data/i18n/<code>.json) before it mounts in English. */
const LANG_WAIT_MS = 3000;
const QUALITY_SETTINGS = ['auto', 'low', 'medium', 'high', 'max'];
const DOUBLE_CLICK_MS = 380;
const DOUBLE_CLICK_PX = 12;
/** Trail (apparent path) parameters per body. */
const TRAIL_SPAN = { moon: { halfSpanDays: 14, stepHours: 2, refreshDays: 3 }, default: { halfSpanDays: 180, stepHours: 24, refreshDays: 45 } };
/** sessionStorage key of this tab's context-loss record (core/context-loss.js). */
const LOSS_KEY = 'contextLoss';

const startedAt = typeof performance !== 'undefined' ? performance.now() : 0;
/** The hash the page opened with: `sw=1`/`sw=0` is read at idle time, after bindUrl has rewritten it. */
const BOOT_HASH = typeof location !== 'undefined' ? String(location.hash) : '';
const noop = () => {};
const delay = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
const settle = (p) => {
    if (p && typeof p.catch === 'function') p.catch(noop);
    return p;
};
const idle = (fn, timeout = 2000) => {
    if (typeof requestIdleCallback === 'function') requestIdleCallback(() => fn(), { timeout });
    else setTimeout(fn, 200);
};

// The inline loader in index.html checks this to tell "modules failed to load" from "booting".
window.__pcBooted = true;

// ---------------------------------------------------------------------------------------------
// window.__app (SPEC §C.9): the handle smoke tests and curious developers use.
// ---------------------------------------------------------------------------------------------

const R = {
    /** @type {any} */ store: null,
    /** @type {any} */ clock: null,
    /** @type {any} */ actions: null,
    /** @type {any} */ loop: null,
    /** @type {any} */ rc: null,
    /** @type {any} */ rig: null,
    /** @type {Record<string, any>} */ mods: {},
    /** @type {any} */ labels: null,
    /** @type {any} */ labelsFeed: null,
    /** @type {any} */ textures: null,
    /** @type {any} */ governor: null,
    /** Staged tier switches (app/tier-switch.js), created with the render context. */
    /** @type {any} */ tierSwitch: null,
    /** The sky view's horizon profile (geo/horizon.js), kept by the ground module. */
    /** @type {any} */ horizon: null,
    /** The sky view's eye height (app/lift.js). */
    /** @type {any} */ lift: null,
    /** Steps to where one clicks (app/step.js), once there has been a street to walk in. */
    /** @type {any} */ walk: null,
    /** The rig's time base (app/intro.js createPace): real time, slower on the opening's way down. */
    pace: createPace(),
    /** The look the next change to the sky view takes (a trip's own, app/trips.js), once. */
    /** @type {any} */ nextLook: null,
    /** The opening, or a trip, is on its way down to a street, though the globe is still shown. */
    landing: false,
    /** WebGL renderer string: the key of the governor's learned tier. */
    rendererString: '',
    /** The device probe and detectTier's decision (the diagnostics report). */
    /** @type {any} */ env: null,
    /** @type {any} */ decision: null,
    /** This tab's context-loss record (core/context-loss.js), mirrored to sessionStorage when it can be. */
    /** @type {any} */ losses: null,
    /** Tier changes made for the app (governor steps, context-loss step-downs), newest last; at most 20. */
    /** @type {any[]} */ tierLog: [],
    /** @type {any} */ catalog: null,
    /** data/sky.json as fetched by the 3D boot, and its decoded base catalogue (baseCatalog()). */
    /** @type {Promise<any>|null} */ skyJsonP: null,
    /** @type {Promise<any>|null} */ catalogP: null,
    /** @type {any} */ snapFull: null,
    /** @type {any} */ bus: null,
    /** @type {any} */ texMod: null,
    /** @type {any} */ astro: null,
    /** The extra-object registry (astro/extras.js): guest stars, comets, spacecraft, … */
    /** @type {any} */ extras: null,
    /** The guided-tour runner (js/app/tours.js), created on the first tour. */
    /** @type {any} */ tours: null,
    /** 'Point at the sky' (js/camera/aim.js), created on first use. */
    /** @type {any} */ aim: null,
    /** The screen wake lock (app/wake-lock.js): night vision, the sky view on touch, the aim. */
    /** @type {any} */ wake: null,
    /** A video session's virtual time base (ms, app/recorder.js), or null: the rig reads real time. */
    /** @type {number|null} */ virtualNow: null,
    /** The service-worker client (app/sw-client.js), once registration has run. */
    /** @type {any} */ sw: null,
    /** The mounted interface (ui/index.js mountUI): update, openPanel, destroy. */
    /** @type {any} */ ui: null,
};

const app = {
    ready: false,
    version: VERSION,
    get tier() { return R.store?.get().quality.active ?? null; },
    get store() { return R.store; },
    get clock() { return R.clock; },
    get actions() { return R.actions; },
    /** The extra-object registry (astro/extras.js). */
    get extras() { return R.extras; },
    /** The latest full-detail snapshot. */
    snapshot() { return R.loop?.snapFull ?? R.snapFull; },
    /** Frame and resource counters for smoke tests and the debug overlay. */
    stats() {
        const ls = R.loop?.stats?.() ?? {};
        let rs = {};
        try {
            rs = R.rc?.stats?.() ?? {};
        } catch {
            rs = {};
        }
        return {
            fps: ls.fps ?? 0,
            frames: ls.frames ?? 0,
            drawCalls: rs.drawCalls ?? 0,
            geometries: rs.geometries ?? 0,
            textures: rs.textures ?? 0,
            programs: rs.programs ?? 0,
            /** True while a tier switch compiles behind paused drawing. */
            switching: !!R.tierSwitch?.pending,
            /** Render modules and programs that have still to come behind the first picture (app/later.js). */
            later: R.later?.left.length ?? 0,
            beamsVisible: countBeamsVisible(),
            labelsVisible: countLabelsVisible(),
            phase: R.store?.get().status.phase ?? 'boot',
            tier: R.store?.get().quality.active ?? null,
            disabled: ls.disabled ?? [],
        };
    },
    /**
     * The service worker serving this page (app/sw-client.js): `{version, controlled, precached,
     * staged, waiting, …}`; before it has loaded, only whether a worker controls the page.
     */
    get sw() {
        return R.sw?.state ?? { version: null, controlled: !!globalThis.navigator?.serviceWorker?.controller, precached: false };
    },
    /** Internals for debugging from the console (not a stable API). */
    get internals() { return R; },
};
window.__app = app;

function countBeamsVisible() {
    const beams = R.mods.beams;
    const st = R.store?.get();
    if (!beams || !st || !R.loop || R.loop.isDisabled(beams) || !R.loop.rendering) return 0;
    if (typeof beams.visibleCount === 'number') return beams.visibleCount;
    // Sky view, the unrolled map and the orrery (render/beams.js hides the group at systemBlend 0.999) draw none.
    if (!st.layers.beams || (R.rig?.skyBlend ?? 0) > 0.5 || (R.rig?.mapK ?? 0) > 0.02 || (R.rig?.systemBlend ?? 0) >= 0.999) return 0;
    return BODIES.filter((b) => b.kind === 'planet' || st.layers.sunMoonBeams).length;
}

function countLabelsVisible() {
    if (typeof R.labels?.visibleCount === 'number') return R.labels.visibleCount;
    try {
        return document.querySelectorAll('#labels-root .lbl:not(.is-hidden)').length;
    } catch {
        return 0;
    }
}

// ---------------------------------------------------------------------------------------------
// Inline loader bridge (index.html installs window.__pcLoader)
// ---------------------------------------------------------------------------------------------

let loaderAt = 0;
/** The name of the place this visit opens on, down on the ground ('': it has none); null: it opens elsewhere. */
let headedFor = null;
/** From now on the loader is one on the way to a street. @param {any} observer */
function headFor(observer) {
    headedFor = String(observer.name ?? '').replace(/^near\s+/i, '');
    window.__pcLoader?.offer?.('Go in now — the street will follow', 'Going in…');
    creep();
}
/** What the loader says on the way there, and the {place} in it. @returns {[string, string?]} */
function streetWords() {
    const step = R.mods?.ground?.scenery?.step ?? 0;
    return step > 1 ? [(R.mods.ground.scenery.linked ?? 0) > 0.8 ? 'Letting the light in' : 'Raising the houses'] : step > 0 ? ['Laying out the streets'] : headedFor ? ['On the way to {place}', format.placeName(headedFor)] : ['On the way there'];
}
const loader = {
    /** (The interface and the 3D view are built side by side: the bar and its words only go forward.) */
    progress(f, label) {
        if (f < loaderAt) return;
        loaderAt = f;
        // (On the way to a street the words are the street's.)
        const [words, place] = headedFor === null || f >= 1 ? [label] : streetWords();
        try {
            window.__pcLoader?.progress?.(f, words, place);
        } catch { /* cosmetic */ }
    },
    done() {
        try {
            if (window.__pcLoader?.done) window.__pcLoader.done();
            else document.getElementById('loader')?.remove();
        } catch {
            document.getElementById('loader')?.remove();
        }
    },
    /** Resolves when the user presses "continue with low detail" (or already has). */
    slow: new Promise((resolve) => {
        if (window.__pcSlow) resolve(true);
        else window.addEventListener('pc:slow', () => resolve(true), { once: true });
    }),
    /** … when he presses what is offered in its stead on the way to a street: to go in now. */
    in: new Promise((resolve) => { window.addEventListener('pc:in', () => resolve(true), { once: true }); }),
};

// ---------------------------------------------------------------------------------------------
// Environment
// ---------------------------------------------------------------------------------------------

function mediaMatches(q) {
    try {
        return typeof matchMedia === 'function' && matchMedia(q).matches;
    } catch {
        return false;
    }
}

/** Probes WebGL2 directly (only when the inline probe in index.html did not run). */
function probeWebGL2() {
    const out = { webgl2: false, renderer: '', maxTex: 0 };
    try {
        const c = document.createElement('canvas');
        const gl = c.getContext('webgl2');
        if (!gl) return out;
        out.webgl2 = true;
        out.maxTex = gl.getParameter(gl.MAX_TEXTURE_SIZE) || 0;
        let r = String(gl.getParameter(gl.RENDERER) || '');
        if (!r || /^WebKit WebGL$/i.test(r)) {
            const ext = gl.getExtension('WEBGL_debug_renderer_info');
            if (ext) r = String(gl.getParameter(ext.UNMASKED_RENDERER_WEBGL) || r);
        }
        out.renderer = r;
        gl.getExtension('WEBGL_lose_context')?.loseContext();
    } catch { /* no WebGL2 */ }
    return out;
}

function readEnv() {
    const pre = window.__pcEnv && typeof window.__pcEnv === 'object' ? window.__pcEnv : null;
    const probe = pre && typeof pre.webgl2 === 'boolean' ? pre : probeWebGL2();
    let importmap = pre?.importmap;
    if (typeof importmap !== 'boolean') {
        try {
            importmap = typeof HTMLScriptElement.supports === 'function' && HTMLScriptElement.supports('importmap');
        } catch {
            importmap = false;
        }
    }
    const nav = navigator;
    const env = {
        webgl2: !!probe.webgl2,
        importmap: !!importmap,
        rendererString: String(probe.renderer || ''),
        maxTextureSize: Number(probe.maxTex) || 0,
        dpr: Number(window.devicePixelRatio) || 1,
        deviceMemory: Number.isFinite(nav.deviceMemory) ? nav.deviceMemory : undefined,
        cores: Number.isFinite(nav.hardwareConcurrency) ? nav.hardwareConcurrency : undefined,
        coarse: mediaMatches('(pointer: coarse)'),
        reducedMotion: mediaMatches('(prefers-reduced-motion: reduce)'),
        screenW: Number(screen?.width) || window.innerWidth,
        screenH: Number(screen?.height) || window.innerHeight,
        saveData: !!nav.connection?.saveData,
        webdriver: !!nav.webdriver,
    };
    env.can3d = env.webgl2 && env.importmap;
    return env;
}

// ---------------------------------------------------------------------------------------------
// Data helpers
// ---------------------------------------------------------------------------------------------

/** Same-origin JSON fetch with a timeout. Resolves null on any failure (callers decide what to say). */
async function fetchJson(url, timeoutMs = DATA_TIMEOUT_MS) {
    const ac = new AbortController();
    const timer = setTimeout(() => ac.abort(), timeoutMs);
    try {
        const res = await fetch(url, { signal: ac.signal, credentials: 'same-origin' });
        if (!res.ok) throw new Error(`HTTP ${res.status} for ${url}`);
        return await res.json();
    } catch (err) {
        console.warn(`[main] could not load ${url}`, err);
        return null;
    } finally {
        clearTimeout(timer);
    }
}

function withTimeout(promise, ms) {
    return Promise.race([promise, delay(ms).then(() => null)]);
}

/**
 * The canvas the 3D view draws on. index.html's probe has opened its context already; only the low tier's needs the canvas's own
 * anti-aliasing (render/context.js), which is fixed as it is opened: a canvas like it takes its place, before anybody holds it.
 * @param {string} tier
 */
function takeCanvas(tier) {
    const gl = window.__pcEnv?.gl, canvas = document.getElementById('scene');
    if (!gl || !canvas) return;
    window.__pcEnv.gl = null;
    if (tier !== 'low' && !gl.isContextLost()) return;
    canvas.replaceWith(canvas.cloneNode());
    gl.getExtension('WEBGL_lose_context')?.loseContext();
}

/**
 * The city index the UI and actions see. It answers (empty) before cities.json has loaded and
 * delegates to the real index afterwards, so nothing has to wait for the file.
 */
function createCitiesProxy() {
    let index = null;
    const proxy = {
        get list() { return index?.list ?? []; },
        get countries() { return index?.countries ?? {}; },
        get size() { return index?.size ?? 0; },
        get ready() { return !!index; },
        search(q, limit) { return index ? index.search(q, limit) : []; },
        nearest(lat, lon, maxKm, cc) { return index ? index.nearest(lat, lon, maxKm, cc) : { city: null, km: Infinity }; },
        byTz(zone) { return index ? index.byTz(zone) : null; },
        countryName(cc) { return index?.countryName ? index.countryName(cc) : (cc ?? ''); },
        /** @internal */
        set(i) { index = i; },
    };
    return proxy;
}

/** Saved observer, validated (anything malformed is ignored). */
function loadSavedObserver() {
    const o = prefs.load('observer', null);
    if (!o || typeof o !== 'object') return null;
    const lat = Number(o.latDeg), lon = Number(o.lonDeg);
    if (!Number.isFinite(lat) || !Number.isFinite(lon) || Math.abs(lat) > 90) return null;
    return { ...o, source: 'saved' };
}

function loadSavedLayers() {
    const l = prefs.load('layers', null);
    if (!l || typeof l !== 'object') return null;
    const out = {};
    for (const k of Object.keys(DEFAULT_STATE.layers)) if (typeof l[k] === 'boolean') out[k] = l[k];
    return out;
}

function loadSavedDisplay() {
    const d = prefs.load('display', null);
    const out = { ...DEFAULT_STATE.display };
    if (d && typeof d === 'object') {
        if (['observer', 'device', 'utc'].includes(d.tzMode)) out.tzMode = d.tzMode;
        if (typeof d.hour12 === 'boolean') out.hour12 = d.hour12;
        if (SKY_DARK_SETTINGS.includes(d.skyDark)) out.skyDark = d.skyDark;
        if (AURORA_SETTINGS.includes(d.aurora)) out.aurora = d.aurora;
        for (const k of ['red', 'fade', 'lively', 'music']) if (typeof d[k] === 'boolean') out[k] = d[k];
        // (Until 2.2 sound was off unless asked for, and saved so with everything else: only who switched it off since then wants it off.)
        if (d.soundOff === true) out.sound = false;
        if (d.volume >= 0 && d.volume <= 100) out.volume = d.volume;
    }
    return out;
}

/**
 * Where the last visit ended (prefs `lastView`), for a plain address: the place, the globe, the map or the street
 * with its look. The time is not kept: a visit opens in the present.
 * @param {any} hash the parsed address
 */
function loadLastView(hash) {
    if (hash.observer || hash.view || hash.cam || hash.tour || hash.host || hash.vantage || hash.selection || Number.isFinite(hash.tMs)) return null;
    const v = prefs.load('lastView', null), o = v?.observer;
    if (!v || !['orbit', 'sky', 'map'].includes(v.mode) || !Number.isFinite(o?.latDeg) || !Number.isFinite(o?.lonDeg)) return null;
    return v;
}
/** Keeps it: whenever the page goes to the background, which is also how a visit ends. */
function bindLastView(store) {
    const keep = () => {
        const s = store.get();
        if (document.visibilityState !== 'hidden' || s.status.phase !== 'ready' || s.ui.tour || s.status.introPlaying) return;
        const cam = s.view.mode === 'sky' ? R.rig?.getView?.() : null;
        prefs.save('lastView', { mode: s.host.id === 'earth' ? s.view.mode : 'orbit', observer: s.observer, cam: cam?.mode === 'sky' ? cam : null, eyeM: s.view.eyeM });
    };
    document.addEventListener('visibilitychange', keep);
}

/**
 * Feeds the loop the observer's light pollution (astro/skyglow.js): estimated from the cities
 * around the observer and the globe's night map ('auto', as cities.json, the map and the ground's height
 * come in), or the chosen Sky darkness.
 */
function bindSkySite(store, loop, cities, cityIndexP, bus) {
    const site = createSite();
    let win = null, read = null, timer = 0;
    const refresh = () => {
        const st = store.get(), land = R.mods.ground?.scenery;
        try {
            siteFor(basePlace(st.observer), cities.list, st.display?.skyDark ?? 'auto', site, win, land?.state === 'ready' ? land.groundM : st.observer.elevM);
        } catch (err) {
            console.error('[main] light-pollution estimate failed', err);
            manualSite('pristine', site);
        }
        loop.setSkySite(site);
    };
    const look = async () => {
        const o = basePlace(store.get().observer), w = await read(o.latDeg, o.lonDeg);
        if (w && basePlace(store.get().observer) === o) { win = w; refresh(); }
    };
    const moved = (_o, _prev, _st, source) => {
        // (A walk's next kilometre: the last one's glow stays until its own is read.)
        if (source !== 'step') { win = null; refresh(); }
        clearTimeout(timer);
        if (read) timer = setTimeout(look, 250);
    };
    R.readLights = (r) => { read = r; look(); };
    store.subscribe((s) => basePlace(s.observer), moved);
    store.subscribe((s) => s.display?.skyDark, refresh);
    bus.on('scenery', (s) => { if (win && s.state === 'ready') refresh(); });
    cityIndexP.then(refresh);
    refresh();
}

// ---------------------------------------------------------------------------------------------
// Render stack loading
// ---------------------------------------------------------------------------------------------

/**
 * The Sun's figures for render/sunpath.js (astro worker `sunFigures`): today's path starts at the
 * observer's local midnight so its hour ticks fall on the clock's hours.
 * @param {any} snap
 * @returns {Promise<any>}
 */
function requestSunFigures(snap) {
    if (!R.astro || !snap?.observer) return Promise.reject(new Error('no astro client'));
    const o = snap.observer;
    const zone = R.store?.get?.().observer?.tz || tz.approxTzForLon(o.lonDeg);
    let dayStartMs;
    try { dayStartMs = tz.localDayStart(snap.tMs, zone); } catch { dayStartMs = undefined; }
    return R.astro.call('sunFigures', { observer: { latDeg: o.latDeg, lonDeg: o.lonDeg, elevM: o.elevM || 0 }, tMs: snap.tMs, dayStartMs });
}

/**
 * Imports what the first picture is made of, in parallel. Each entry is the module namespace or null (its failure
 * is logged and the feature is skipped). Literal specifiers keep the import graph crawlable. What shows nothing on a
 * globe just opened comes after it (bootRender's `later`).
 */
async function importRenderStack() {
    const specs = {
        context: import('./render/context.js'),
        textures: import('./render/textures.js'),
        streaks: import('./render/streaks.js'),
        earth: import('./render/earth.js'),
        atmosphere: import('./render/atmosphere.js'),
        aurora: import('./render/aurora.js'),
        sky: import('./render/sky.js'),
        bodies: import('./render/bodies.js'),
        ground: import('./render/ground.js'),
        trails: import('./render/trails.js'),
        beams: import('./render/beams.js'),
        planets: import('./render/planets.js'),
        pin: import('./render/pin.js'),
        flare: import('./render/flare.js'),
        extras: import('./render/extras.js'),
        dso: import('./render/dso.js'),
        labels: import('./render/labels.js'),
        rig: import('./camera/rig.js'),
        picking: import('./camera/picking.js'),
    };
    const keys = Object.keys(specs);
    const settled = await Promise.allSettled(keys.map((k) => specs[k]));
    /** @type {Record<string, any>} */
    const out = {};
    settled.forEach((r, i) => {
        if (r.status === 'fulfilled') out[keys[i]] = r.value;
        else {
            out[keys[i]] = null;
            console.error(`[main] render module '${keys[i]}' failed to load`, r.reason);
        }
    });
    return out;
}

// ---------------------------------------------------------------------------------------------
// Boot
// ---------------------------------------------------------------------------------------------

async function boot() {
    const env = readEnv();
    R.env = env;
    // The launch URL, before bindUrl rewrites the hash (bindLaunchQueue skips this page's own launch).
    const bootHref = location.href;
    loader.progress(0.1, 'Asking the sky what time it is');
    // Earlier context losses in this tab (iOS reloads instead of restoring): the 3D view may have
    // given up, or the session is held at a lower tier.
    const losses = lossRecord(sessionLoad(LOSS_KEY));
    R.losses = losses;
    // A start that the browser killed (a phone that ran out of memory) left its mark: this one runs a graphics level lower.
    const guard = R.guard = createStartGuard({ prefs, session: { load: sessionLoad, save: sessionSave }, coarse: env.coarse, again: performance.getEntriesByType?.('navigation')[0]?.type === 'reload', busy: stillLoading }), { died } = guard;
    if (died?.text) sessionSave(LOSS_KEY, Object.assign(losses, { text: true }));
    const unstable = env.can3d && losses.text;
    if (unstable) env.can3d = false;

    // Start everything that does not depend on state right away.
    const uiModP = import('./ui/index.js');
    const renderModsP = env.can3d ? importRenderStack() : null;
    const citiesJsonP = fetchJson('data/cities.json');
    R.skyJsonP = env.can3d ? fetchJson('data/sky.json') : null;

    const cities = createCitiesProxy();
    const cityIndexP = citiesJsonP.then((json) => {
        if (!json) return null;
        try {
            const index = loadCities(json, { canonTz: tz.canonTz });
            cities.set(index);
            return index;
        } catch (err) {
            console.error('[main] cities.json could not be indexed', err);
            return null;
        }
    });

    // ---- 1. State: hash → saved → timezone guess → Greenwich --------------------------------
    let hash = {};
    try {
        hash = parseHash(location.hash) ?? {};
    } catch {
        hash = {};
    }
    // The interface's language (core/i18n.js): #lang=, the saved choice, the device's language.
    // Its table (data/i18n/<code>.json) arrives before the UI mounts; English needs none.
    const lang = pickLocale(hash.lang, prefs.load('lang', null), navigator.language);
    const langP = lang === 'en' ? null : fetchJson(`data/i18n/${lang}.json`, LANG_WAIT_MS);
    let decision = { tier: 'low', ceiling: 'low', textMode: !env.can3d, reason: 'text' };
    try {
        decision = detectTier({
            webgl2: env.webgl2, rendererString: env.rendererString, maxTextureSize: env.maxTextureSize, dpr: env.dpr,
            deviceMemory: env.deviceMemory, cores: env.cores, coarse: env.coarse, screenW: env.screenW,
            screenH: env.screenH, saveData: env.saveData,
        });
    } catch (err) {
        console.error('[main] tier detection failed', err);
    }
    R.decision = decision;
    // Auto starts where the governor last settled on this GPU (if it dropped a tier recently), so
    // a device that cannot hold its detected tier does not pay the switch hitch on every visit.
    R.rendererString = env.rendererString;
    let autoTier = autoStartTier(decision.ceiling, prefs.load('qualityLearned', null), env.rendererString, Date.now());
    if (died && settingAfter(autoTier, died.lower) !== autoTier) prefs.save('qualityLearned', learnedTierRecord(autoTier = died.lower, env.rendererString, Date.now()));
    const governor = createGovernor({
        tier: autoTier,
        ceiling: decision.ceiling, coarse: env.coarse, dpr: env.dpr,
        maxTextureSize: env.maxTextureSize || undefined,
    });
    const lowered = (q) => (died ? settingAfter(q, died.lower) : q), savedQuality = lowered(prefs.load('quality', null));
    if (died && savedQuality !== prefs.load('quality', null)) prefs.save('quality', savedQuality);
    const qualitySetting = [lowered(hash.quality), savedQuality].find((q) => QUALITY_SETTINGS.includes(q)) ?? 'auto';
    let active = governor.pin(qualitySetting === 'auto' ? null : qualitySetting);
    if (window.__pcSlow && qualitySetting === 'auto') active = governor.pin('low');
    if (capTier(active, losses.cap) !== active) active = governor.pin(capTier(active, losses.cap));
    if (env.can3d) guard.arm(active); else guard.end();
    // The tier's Earth maps start now, in parallel with the UI and the render stack (the previews
    // are already on their way: index.html preloads them, and these fetches reuse that).
    let texPrefetch = null;
    if (env.can3d) {
        takeCanvas(governor.config().name);
        try {
            setMaxTextureSize(env.maxTextureSize);
            const k = keysForTier(governor.config());
            texPrefetch = prefetchTextures([...k.critical, ...k.primary], (...a) => fetch(...a));
        } catch (err) {
            console.error('[main] texture prefetch failed', err);
        }
    }

    const last = loadLastView(hash);
    if (last?.cam && env.can3d) hash.cam = last.cam;
    const savedObserver = last?.observer ?? loadSavedObserver();
    let observer = null;
    let observerFromDefault = false;
    if (hash.observer) {
        observer = normalizeObserver(hash.observer, { cities, tz });
    } else if (savedObserver) {
        observer = normalizeObserver(savedObserver, { cities, tz });
    } else {
        const index = await withTimeout(cityIndexP, CITY_GUESS_WAIT_MS);
        observer = guessObserver(index);
        observerFromDefault = observer.source === 'default' && !index;
    }

    // (Weather asked for by name, wx=, is shown even where the weather layer was last switched off.)
    const layers = { ...DEFAULT_STATE.layers, ...(loadSavedLayers() ?? {}), ...(hash.layers ?? {}), ...((hash.wx ?? 'real') !== 'real' && { weather: true }) };
    // A vantage point (vt=) is a globe-view pose, and needs the 3D view.
    const vantage = env.can3d && (hash.vantage === 'l1' || hash.vantage === 'moon') ? hash.vantage : 'none';
    // Standing on Mars or floating beside another planet (host=): a sky view; it needs the 3D view.
    const awayLink = env.can3d && isAway(hash.host) && vantage === 'none';
    const opens = hash.view ?? last?.mode;
    const view = {
        mode: awayLink ? 'sky' : env.can3d && (opens === 'sky' || opens === 'map') && vantage === 'none' ? opens : 'orbit', earthLock: hash.earthLock ?? true,
        // Body tracking needs the body: trk=b without sel= tracks nothing.
        track: hash.track === 'stars' || (hash.track === 'body' && isSelectionId(hash.selection)) ? hash.track : 'none',
        vantage, eyeM: (hash.view === 'sky' && hash.eyeM) || (last?.mode === 'sky' && last.eyeM) || EYE_M.min, wx: hash.wx ?? 'real',
    };
    // Whoever comes to stand on the ground finds the place on its way: asked for now, and the code that draws it fetched beside the engine.
    if (view.mode === 'sky' && !awayLink && layers.landscape !== false && !env.saveData) {
        headFor(observer);
        const exact = observer.spot === true;
        R.early = askEarly({ lat: observer.latDeg, lon: observer.lonDeg, tier: governor.config().name, exact, home: exact ? observer.home ?? null : null });
        for (const code of [import('./render/scenery.js'), import('./render/sky-cube.js'), import('./render/steps.js')]) code.catch(noop);      // (render/ground.js asks again, and says so if it cannot be had)
        // Who follows a link to a street and has never been here comes in from space, down to just that view (runIntro): it says what this is, and the last of the loading passes on the way.
        if (fliesIn(hash, { still: env.reducedMotion, online: navigator.onLine !== false, seen: prefs.load('introSeen', false) })) {
            R.flyIn = { cam: hash.cam?.mode === 'sky' ? hash.cam : null };
            view.mode = 'orbit';
            hash.cam = undefined;
        }
    }
    // A second place to compare with (loc2=): links only, never saved.
    let observer2 = null;
    if (hash.observer2) {
        try { observer2 = normalizeObserver(hash.observer2, { cities, tz }); } catch { observer2 = null; }
    }
    const store = createStore({
        observer,
        observer2,
        host: awayLink ? { ...DEFAULT_STATE.host, ...hash.host } : DEFAULT_STATE.host,
        // Phobos and Deimos ('moon:') exist only standing on Mars: off Mars their provider is not loaded.
        selection: isSelectionId(hash.selection) && !(String(hash.selection).startsWith('moon:') && !awayLink) ? hash.selection : null,
        view,
        layers,
        display: {
            ...loadSavedDisplay(), ...(hash.skyDark ? { skyDark: hash.skyDark } : {}), ...(hash.aurora ? { aurora: hash.aurora } : {}),
        },
        quality: { setting: qualitySetting, active, ceiling: decision.ceiling },
        // tab= (the install shortcut to Events): that tab, the phone's sheet raised to show it.
        ...(hash.panel ? { ui: { panel: hash.panel, sheet: 'half' } } : {}),
        status: {
            phase: 'loading', progress: 0.1, webgl: env.can3d, onlineSearch: 'unknown',
            reducedMotion: env.reducedMotion, coarse: env.coarse, introPlaying: false,
        },
    });
    R.store = store;
    R.governor = governor;
    bindBodyClasses(store);
    bindPreferences(store);
    if (env.can3d) bindGuard(store, guard);
    bindMedia(store);
    bindNightVision(store);
    bindLastView(store);

    // ---- 2. Clock and the first snapshot ----------------------------------------------------
    const clockOpts = {};
    if (Number.isFinite(hash.tMs)) {
        clockOpts.tMs = hash.tMs;
        // A date outside 1000–3000 arrives clamped; it is shown paused (SPEC §E.8).
        clockOpts.playing = hash.playing === true && !timeClamped(hash);
    } else if (hash.playing === false) {
        clockOpts.playing = false;
    }
    if (Number.isFinite(hash.rate)) clockOpts.rate = hash.rate;
    const clock = createClock(clockOpts);
    R.clock = clock;

    if (R.early) R.firstWeather = firstWeather(store, clock).catch(() => null);
    const snap = createSnapshot();
    const snapFull = createSnapshot();
    R.snapFull = snapFull;
    try {
        computeSnapshot(clock.tMs, store.get().observer, snapFull, { detail: 'full' });
        computeSnapshot(clock.tMs, store.get().observer, snap, { detail: 'frame' });
        computeSkyglow(snap, null, snap.skyglow);            // (is it night? the ground's first programs go by it)
    } catch (err) {
        console.error('[main] first snapshot failed', err);
    }

    // ---- Services ---------------------------------------------------------------------------
    const bus = createBus();
    R.bus = bus;
    const geoCache = createLruCache({
        max: 50,
        initial: prefs.load('geocache', []),
        onChange: debounce((entries) => prefs.save('geocache', entries), 1000),
    });
    const geocoder = createGeocoder({
        fetch: (...args) => fetch(...args),
        cache: geoCache,
        onStatus: (s) => {
            const st = store.get().status;
            if (st.onlineSearch !== s) store.set({ status: { ...st, onlineSearch: s } }, 'geocoder');
        },
    });
    let astro = null;
    try {
        astro = createAstroClient();
    } catch (err) {
        console.error('[main] astro client unavailable', err);
    }
    R.astro = astro;
    // `catalog()`: the decoded star catalogue, late-bound (it arrives with the 3D boot, or on first ask in text mode).
    const services = { cities, geocoder, astro, tz, format, catalog: baseCatalog };
    // Extra objects beyond the nine bodies: the registry, and the providers that need no download.
    const extras = createExtras();
    R.extras = extras;

    // ---- Actions (render objects are filled in later) ---------------------------------------
    const render = { rig: null, beams: null, pin: null, earth: null, governor };
    // The sky view's eye height, drawn by the ground module (real surroundings: setEye, scenery).
    const lift = R.lift = bindLift({
        store, bus, scenery: () => R.mods.ground?.scenery,
        setEye: (m) => { R.loop?.callModule(R.mods.ground, 'setEye', m); R.loop?.invalidate(); },
    });
    const sound = bindSound({ store, bus, getSnap: () => R.loop?.snapFull, getScenery: () => R.mods.ground?.scenery, onError: (err) => console.error('[main] the sound could not start', err) });
    const actions = createActions({
        store, bus, clock, prefs, tz, cities, render, astro, extras, lift,
        getSnap: () => snap,
        runIntro: (opts) => runIntro(opts),
        toggleDebug: () => toggleDebug(),
        lookNext: (look) => { R.nextLook = look; },
        size: () => R.rc?.size ?? null,
        worldLook: () => R.hostP?.then((w) => w.lookAgain()),
        skylineAt: (azDeg) => (R.horizon?.enabled ? horizonAltDeg(R.horizon, azDeg) : 0),
        arriving: (on) => { R.landing = on; },
        warmWorld: (h, o) => (R.rc ? R.worldHost().then((w) => w.warm(h, o)) : Promise.resolve()),
        depart: (h, o) => R.worldHost().then((w) => w.depart(h, o)),
        homeward: (arrive, land) => R.worldHost().then((w) => w.homeward(arrive, land)),
        comeBack: () => settle(R.hostP?.then((w) => w.comeBack())),
        warmWorlds: () => { if (R.rc) R.worldHost().then((w) => w.code()).catch(noop); },
        descend: (start) => playDescent({ rig: R.rig, pace: R.pace, start, ms: DESCENT.tripMs, ready: placeSettled }),
        sound: (on) => sound.ask(on),
        walk: { ahead: (m) => R.walk?.ahead(m) ?? null, off: () => R.walk?.off() ?? false, after: (fn) => R.walk?.after(fn) ?? false },
        diagnostics: () => diagnostics(),
        tours: {
            start: (id) => startTour(id),
            stop: () => R.tours?.stop(),
            next: () => R.tours?.next(),
            resume: () => R.tours?.resume(),
        },
        aim: {
            start: () => startAim(),
            stop: (reason) => R.aim?.stop(reason ?? 'user'),
            align: () => alignAim(),
        },
    });
    R.actions = actions;
    // A place somebody sent is one to find again, by its country's name too, once the cities are here. (A reload is no visit.)
    if (hash.observer?.name && performance.getEntriesByType?.('navigation')?.[0]?.type !== 'reload') settle(cityIndexP.then(() => actions.rememberPlace(normalizeObserver(hash.observer, { cities, tz }))));
    // The eclipse in focus (ui.eclipse, set by an eclipse jump) lapses once the time leaves its day.
    bus.on('readout', (s) => {
        const ui = store.get().ui;
        if (eclipseFocusExpired(ui.eclipse, s?.tMs, clock.tweening)) store.set({ ui: { ...ui, eclipse: null } }, 'actions');
    });

    // ---- 3. Loop (headless until the renderer exists) and the UI ----------------------------
    settle(registerExtras(extras, {
        fetchJson,
        // The deep-sky objects' list goes to their sprites (render/dso.js), whenever both exist.
        onDso: (p) => { R.dsoProvider = p; R.mods.dso?.setProvider?.(p); R.loop?.invalidate?.(); },
    }));
    const loop = createLoop({
        clock, store, bus, snap, snapFull, extras,
        governor: env.webdriver ? null : governor,
        onGovernor: () => applyGovernorStep(),
        onRenderFailure: (err) => enterTextMode('context-failed', err),
    });
    R.loop = loop;
    bindSkySite(store, loop, cities, cityIndexP, bus);
    bindHost({ store, bus, clock, loop, extras, cam: isAway(hash.host) ? hash.cam ?? null : null });
    loop.setAuroraActivity(store.get().display?.aurora ?? 'typical');
    store.subscribe((s) => s.display?.aurora, (a) => loop.setAuroraActivity(a ?? 'typical'));

    // A first visit on a plain link (no camera, tour or view in it): the interface tips follow the
    // intro (ui/coach.js), or the ready app when reduced motion skips the intro.
    const st1 = store.get();
    const firstRun = env.can3d && !prefs.load('introSeen', false) && !hash.cam && !hash.tour && hash.intro !== false
        && st1.view.mode === 'orbit' && st1.view.vantage === 'none' && st1.host.id === 'earth';
    // The 3D view goes first, the interface is mounted while the graphics process links its programs beside this thread: that is
    // the longest wait of a first visit, and behind the loader nobody misses the interface. A stack still on its way is not waited for.
    const table = await langP;
    let interfaceUp = noop;
    const uiP = new Promise((resolve) => { interfaceUp = resolve; });
    const viewP = env.can3d ? bootRender({ env, hash, store, bus, clock, actions, render, loop, snap, governor, renderModsP, astro, cities, texPrefetch, uiP }) : null;
    settle(viewP);
    if (viewP) await Promise.race([renderModsP.then(() => delay(0)), delay(STACK_WAIT_MS)]);
    if (table && typeof table === 'object') setLocale(lang, table);
    document.documentElement.lang = locale();
    try {
        const { mountUI } = await uiModP;
        R.ui = mountUI(document.getElementById('ui-root'), {
            store, bus, clock, actions, services, extras, env: { coarse: env.coarse, reducedMotion: env.reducedMotion, firstRun, tips: hash.intro !== false },
        });
        // tab=settings / tab=about: the old tab's section, opened inside Display.
        if (hash.reveal) R.ui.openPanel(hash.panel, { reveal: hash.reveal });
    } catch (err) {
        console.error('[main] the interface failed to load; the 3D view keeps running', err);
    }
    loader.progress(0.2, 'Finding every planet');
    bus.emit('readout', snapFull);
    loop.refreshReadout();
    loop.start();

    // URL ↔ state.
    bindUrl({
        win: window, store, clock, getCam: () => R.rig?.getView?.() ?? null, onExternalChange: (p) => applyHash(p),
        // (On the way in from space the address stays the link's.)
        suspended: () => !!store.get().ui.tour || !!R.flyIn,
    });
    reportHashProblems(hash, bus);
    if (locale() !== lang) bus.emit('toast', { message: `${LOCALES[lang]} could not be loaded, so the interface is in English.`, kind: 'warn' });
    bindLaunchQueue(bootHref);
    interfaceUp();
    // A link to another world without the 3D view opens on the Earth: say why (as actions.standOnMars does).
    if (isAway(hash.host) && !env.can3d) bus.emit('toast', { message: hash.host.id === 'mars' && !isOrbit(hash.host) ? t('Standing on Mars needs the 3D view.') : t('Other worlds need the 3D view.'), kind: 'info' });

    // Late city data: complete a provisional observer (default before cities.json, or a deep
    // link without a timezone) once the index is in.
    cityIndexP.then((index) => {
        if (!index) return;
        const cur = store.get().observer;
        if (observerFromDefault && cur.source === 'default') {
            const guess = guessObserver(index);
            if (guess.source === 'tzguess') store.set({ observer: guess }, 'boot');
        } else if ((cur.source === 'url' || cur.source === 'saved') && (cur.tzApprox || !cur.name || !cur.country || (cur.cc && cur.country === cur.cc))) {
            // (An observer saved with its ISO code as the country, 'Hanoi, VN', heals here too.)
            const country = cur.cc && cur.country === cur.cc ? '' : cur.country;
            let refined = null;
            try {
                refined = normalizeObserver({ ...cur, country, tz: cur.tzApprox ? null : cur.tz }, { cities, tz });
            } catch {
                refined = null;
            }
            const changed = refined && ['name', 'country', 'tz', 'tzApprox'].some((k) => refined[k] !== cur[k]);
            if (changed) store.set({ observer: refined }, 'boot');
        }
    });

    // ---- 4–9. The 3D view -------------------------------------------------------------------
    if (!env.can3d) {
        enterTextMode(unstable ? 'context-unstable' : env.webgl2 ? 'no-importmap' : 'no-webgl2');
    } else {
        try {
            await viewP;
        } catch (err) {
            enterTextMode('context-failed', err);
        }
    }

    if (died && !textMode) sayLowered(died);

    // A `#tour=` link plays once the view is ready (in text mode, as captions and time jumps).
    if (hash.tour) settle(startTour(hash.tour));

    // ---- 10. Idle work ----------------------------------------------------------------------
    if (textMode) settle(warmInterface());
    idle(() => pushAlmanac({ store, bus, clock, astro }), 3000);
    idle(registerServiceWorker, 6000);
    console.info(`${APP_NAME} ${VERSION} · ${store.get().status.webgl ? `${store.get().quality.active} tier` : 'text mode'} · ready in ${Math.round(performance.now() - startedAt)} ms`);
}

/**
 * Away from the Earth (ROADMAP stand-on-mars): store.host → app/world-host.js, loaded the first time somebody leaves. Leaving the sky
 * view, the map, or choosing an Earth place returns to the Earth.
 */
function bindHost({ store, bus, clock, loop, extras, cam }) {
    // (The Earth stood in that world's slot: selected on, it would be the planet.)
    const toEarth = () => { const { host, selection } = store.get(); if (isAway(host)) store.set({ host: { id: 'earth' }, ...(selection === host.id && { selection: null }) }, 'host'); };
    store.subscribe((s) => s.host.id, (id, was) => { if (isAway(was) && isAway(id) && store.get().selection === was) store.set({ selection: id }, 'host'); });
    const worldHost = R.worldHost = () => (R.hostP ??= import('./app/world-host.js').then((m) => m.createWorldHost({
        store, bus, clock, loop, extras, R, cam, getLayers: () => drawnLayers(store.get()), getTierCfg: () => currentCfg,
    })).catch((err) => { R.hostP = null; throw err; }));      // (the next trip tries again)
    store.subscribe((s) => `${s.host.id}@${hostAt(s.host)}`, () => {
        const h = store.get().host, away = isAway(h), cl = document.body.classList;
        cl.toggle('is-mars', h.id === 'mars' && !isOrbit(h));
        // That world's own colour is the Earth's while its slot holds it (astro/bodies.js hostBodies).
        const home = away ? hostBodies(h).find((b) => b.target) : null, css = document.body.style;
        if (R.homeVar) css.removeProperty(R.homeVar);
        R.homeVar = home ? `--body-${home.id}` : '';
        if (home) css.setProperty(R.homeVar, home.color);
        if (!away) {
            R.hostP?.then((w) => { if (!isAway(store.get().host)) w.leave(); });
            return;
        }
        if (!isHostBuilt(h)) { toEarth(); return; }
        worldHost().then((w) => (isAway(store.get().host) ? w.enter() : undefined)).catch((err) => {
            console.error('[main] leaving the Earth failed', err);
            bus.emit('toast', { message: h.id === 'mars' && !isOrbit(h) ? t("The view from Mars couldn't load.") : t("The view from there couldn't load."), kind: 'warn' });
            R.hostP = null;
            toEarth();
            if (store.get().view.mode === 'sky') settle(R.rig?.setMode?.('sky', { animate: false }));
        });
    }, { immediate: true });
    store.subscribe((s) => s.host, (h, prev) => { if (isAway(h) && prev?.id === h.id) R.hostP?.then((w) => w.siteChanged()); });
    // The globe and the map are the Earth's; so is any Earth place chosen while away.
    store.subscribe((s) => s.view.mode, (mode) => { if (mode !== 'sky') toEarth(); });
    store.subscribe((s) => s.observer, (_o, _prev, _st, source) => { if (source !== 'boot' && source !== 'step') toEarth(); });
}

/** Largest city in the device's timezone, else the default (Royal Observatory Greenwich). */
function guessObserver(index) {
    try {
        const place = index?.byTz?.(tz.deviceTz());
        if (place && Number.isFinite(place.lat) && Number.isFinite(place.lon)) return placeToObserver(place, 'tzguess');
    } catch { /* fall through */ }
    return { ...DEFAULT_STATE.observer };
}

/** True when the link's `t` was out of range and arrived clamped (an unreadable `t` is just invalid). */
function timeClamped(hash) {
    return Array.isArray(hash.invalid) && hash.invalid.includes('t') && Number.isFinite(hash.tMs);
}

function reportHashProblems(hash, bus) {
    const invalid = Array.isArray(hash.invalid) ? hash.invalid : [];
    if (!invalid.length) return;
    const clamped = timeClamped(hash);
    if (clamped) bus.emit('toast', { message: t('{app} covers years 1000–3000.', { app: APP_NAME }), kind: 'warn' });
    if (invalid.some((k) => k !== 't' || !clamped)) {
        bus.emit('toast', { message: t('Some link settings were invalid.'), kind: 'warn' });
    }
}

function debounce(fn, ms) {
    let timer = 0;
    let lastArgs = null;
    return (...args) => {
        lastArgs = args;
        clearTimeout(timer);
        timer = setTimeout(() => fn(...lastArgs), ms);
    };
}

// ---------------------------------------------------------------------------------------------
// Store → DOM / prefs bindings
// ---------------------------------------------------------------------------------------------

function bindBodyClasses(store) {
    const b = document.body;
    const sub = (sel, fn) => store.subscribe(sel, fn, { immediate: true });
    sub((s) => s.status.phase, (phase) => b.classList.toggle('is-ready', phase === 'ready'));
    sub((s) => s.ui.cinema, (v) => b.classList.toggle('is-cinema', !!v));
    sub((s) => s.ui.expose, (v) => b.classList.toggle('is-exposing', !!v));
    sub((s) => !!s.ui.tour, (v) => b.classList.toggle('is-touring', v));
    sub((s) => s.view.mode, (m) => {
        b.classList.toggle('is-sky', m === 'sky');
        b.classList.toggle('is-map', m === 'map');
    });
    sub((s) => s.status.coarse, (v) => b.classList.toggle('is-coarse', !!v));
    sub((s) => s.status.reducedMotion, (v) => b.classList.toggle('is-reduced-motion', !!v));
    sub((s) => s.status.webgl, (v) => b.classList.toggle('no-webgl', !v));
    sub((s) => s.quality.active, (tier) => {
        b.classList.remove('tier-low', 'tier-medium', 'tier-high', 'tier-max');
        if (isTier(tier)) b.classList.add(`tier-${tier}`);
    });
    let fadeTimer = 0;
    sub((s) => s.status.introPlaying, (v, prev) => {
        b.classList.toggle('is-intro', !!v);
        if (!v && prev) {
            // The interface fades in as the intro hands over.
            b.classList.add('is-intro-out');
            clearTimeout(fadeTimer);
            fadeTimer = setTimeout(() => b.classList.remove('is-intro-out'), 1000);
        }
    });
}

/**
 * Layers, display and the quality setting persist across visits (the observer is saved by actions).
 * A guided tour's layers are its own: they are not saved, and the tour restores the user's.
 */
function bindPreferences(store) {
    store.subscribe((s) => s.layers, (l) => {
        if (!store.get().ui.tour) prefs.save('layers', l);
    });
    store.subscribe((s) => s.display, (d) => prefs.save('display', { ...d, soundOff: !d.sound }));
    store.subscribe((s) => s.quality.setting, (q) => prefs.save('quality', q));
}

/** Something heavy is still coming in or being built (app/last-start.js). */
function stillLoading() {
    const st = R.store?.get().status;
    return st?.phase !== 'ready' || st.scenery === 'loading' || !!R.tierSwitch?.pending || (R.later?.left.length ?? 0) > 0;
}

/** What asks for much memory at once is marked while it is under way: another graphics level, and on the ground every new place. */
function bindGuard(store, guard) {
    const heavy = () => guard.arm(store.get().quality.active);
    store.subscribe((s) => s.quality.active, heavy);
    for (const of of [(s) => s.view.mode, (s) => s.observer]) store.subscribe(of, () => { if (store.get().view.mode === 'sky') heavy(); });
}

/** The last start died and this one runs a level lower: say so, with the way back. @param {{tier:string}} died */
function sayLowered(died) {
    const { active } = R.store.get().quality, NAMES = { low: N_('Low'), medium: N_('Medium'), high: N_('High'), max: N_('Max') };
    if (settingAfter(died.tier, active) === died.tier) return;
    logTier({ from: died.tier, to: active, cause: 'died' });
    R.bus?.emit('toast', { kind: 'warn', message: t('The page stopped unexpectedly at {from} graphics, so it now runs at {to}.', { from: t(NAMES[died.tier]), to: t(NAMES[active]) }), timeoutMs: 15000,
        actionLabel: t('Back to {tier}', { tier: t(NAMES[died.tier]) }), onAction: () => R.actions?.setQuality(died.tier) });
}

/**
 * Night vision (ROADMAP night-vision-mode, display.red): html.is-red turns the whole page dim red
 * (css/app.css), the browser's bar goes black, and the screen stays awake. The wake lock is also held
 * in the sky view on a touch-first device (someone holding a phone up to the sky). index.html sets
 * the class and the bar colour before the first paint when the saved setting is on.
 */
function bindNightVision(store) {
    const root = document.documentElement;
    const meta = document.querySelector('meta[name="theme-color"]');
    if (meta && !meta.dataset.base) meta.dataset.base = meta.content;
    const wake = (R.wake = createWakeLock());
    store.subscribe((s) => !!s.display.red, (on) => {
        root.classList.toggle('is-red', on);
        if (meta) meta.content = on ? '#000' : meta.dataset.base;
        wake.hold('red', on);
    }, { immediate: true });
    store.subscribe((s) => s.view.mode === 'sky' && !!s.status.coarse, (on) => wake.hold('sky', on), { immediate: true });
}

function bindMedia(store) {
    const watch = (query, key) => {
        try {
            const mq = matchMedia(query);
            mq.addEventListener('change', (e) => {
                const st = store.get().status;
                if (st[key] !== e.matches) store.set({ status: { ...st, [key]: e.matches } }, 'media');
            });
        } catch { /* matchMedia unsupported */ }
    };
    watch('(prefers-reduced-motion: reduce)', 'reducedMotion');
    watch('(pointer: coarse)', 'coarse');
}

function setPhase(phase, progress) {
    const store = R.store;
    if (!store) return;
    const st = store.get().status;
    const next = { ...st, phase };
    if (Number.isFinite(progress)) next.progress = progress;
    store.set({ status: next }, 'boot');
    if (phase === 'ready') {
        app.ready = true;
        loader.progress(1, 'Ready');
        loader.done();
    }
}

// ---------------------------------------------------------------------------------------------
// Text mode
// ---------------------------------------------------------------------------------------------

let textMode = false;

/**
 * Switches to text mode: banner, no canvas, panels stay live (the loop keeps publishing readouts).
 * 'context-unstable' (the GPU context lost three times within a minute) offers Retry: a reload
 * that starts the 3D view again, held at low for the session.
 * @param {'no-webgl2'|'no-importmap'|'context-failed'|'context-unstable'} reason
 * @param {unknown} [err]
 */
function enterTextMode(reason, err) {
    if (err) console.error(`[main] 3D view unavailable (${reason})`, err);
    if (textMode) return;
    textMode = true;
    // (Nobody comes in from space any more, and nobody will draw the place that was asked for.)
    R.flyIn = headedFor = null;
    R.early?.drop();
    R.guard?.end();
    try {
        R.loop?.setRenderPaused(true);
    } catch { /* already headless */ }
    hideContextLost();
    showFallback(reason, {
        onRetry: () => {
            sessionSave(LOSS_KEY, retryRecord(R.losses));
            location.reload();
        },
    });
    const store = R.store;
    if (store) {
        const st = store.get().status;
        store.set({ status: { ...st, webgl: false } }, 'boot');
        if (st.phase !== 'ready') setPhase('ready', 1);
        textModeStars(store);
    } else {
        loader.done();
    }
}

/**
 * The decoded base star catalogue (data/sky.json, data/catalog.js decodeSky), once per visit:
 * from the 3D boot's own fetch, else fetched on the first ask (text mode: the sky dome, a star
 * selection). Late-bound for the UI as `services.catalog()`, since the UI mounts before it exists.
 * Resolves null when it cannot load; the next ask tries again.
 * @returns {Promise<any>}
 */
function baseCatalog() {
    if (R.catalogP) return R.catalogP;
    const p = (R.skyJsonP ?? fetchJson('data/sky.json')).then((json) => {
        if (!json) return null;
        try {
            return decodeSky(json);
        } catch (err) {
            console.error('[main] sky.json could not be decoded', err);
            return null;
        }
    }).then((cat) => {
        if (!cat && R.catalogP === p) { R.catalogP = null; R.skyJsonP = null; }
        return cat;
    });
    R.catalogP = p;
    return p;
}

/**
 * Text mode: catalogue stars are registered by the render stack's catalogue install, which never
 * runs here, so a shared `sel=star:<hip>` link would wait for its data forever. The first star
 * selection fetches and decodes data/sky.json (pure data/catalog.js) and registers them.
 */
function textModeStars(store) {
    if (!R.extras || R.starExtras) return;
    let asked = false;
    const need = (sel) => {
        if (asked || R.starExtras || typeof sel !== 'string' || !sel.startsWith('star:')) return;
        asked = true;
        baseCatalog().then((cat) => {
            if (!cat || R.starExtras) { asked = false; return; }
            try {
                if (!R.catalog) { R.catalog = cat; R.baseCatalog = cat; }
                R.starExtras = registerStars(R.extras, {
                    getCatalog: () => R.catalog, fetchJson, onInfo: () => R.loop?.refreshReadout?.(),
                });
                R.starExtras.sync(store.get().selection);
                store.subscribe((s) => s.selection, (next) => R.starExtras?.sync(next));
                R.loop?.refreshReadout?.();
            } catch (err) {
                console.error('[main] catalogue stars are unavailable in text mode', err);
            }
        });
    };
    need(store.get().selection);
    store.subscribe((s) => s.selection, need);
}

// ---------------------------------------------------------------------------------------------
// The 3D view
// ---------------------------------------------------------------------------------------------

/** The eclipse ribbon's request state (ribbonPlan): the path shown, a request in flight, a known miss. */
const ribbonState = { path: null, pendingMs: NaN, missMs: NaN, seq: 0, retryAt: 0 };
/** Wall-clock wait (ms) before asking again after a failed path request. */
const RIBBON_RETRY_MS = 5000;

/** Shows, loads or clears the globe's eclipse path (render/eclipse-path.js) for the current state. */
function syncEclipseRibbon(store, loop, s) {
    const mod = R.mods.eclipsePath;
    if (!mod || !R.actions?.eclipsePath || !s) return;
    const plan = ribbonPlan(ribbonState, store.get().ui.eclipse, s.tMs, !!s.eclipse?.solar);
    if (plan.action === 'keep') return;
    if (plan.action !== 'clear' && performance.now() < ribbonState.retryAt) return;
    const seq = ++ribbonState.seq;
    if (ribbonState.path) loop.callModule(mod, 'clear');
    ribbonState.path = null;
    ribbonState.pendingMs = NaN;
    if (plan.action === 'clear') return;
    ribbonState.pendingMs = plan.atMs;
    const settleMiss = () => {
        if (seq !== ribbonState.seq) return;
        ribbonState.pendingMs = NaN;
        ribbonState.missMs = plan.atMs;
    };
    R.actions.eclipsePath(plan.atMs).then((path) => {
        if (seq !== ribbonState.seq) return;
        if (!path) return settleMiss();
        ribbonState.pendingMs = NaN;
        ribbonState.missMs = NaN;
        ribbonState.path = path;
        loop.callModule(mod, 'show', path);
    }, () => {
        // A failed request (worker error) is not a known miss: drop it so a later readout retries.
        if (seq !== ribbonState.seq) return;
        ribbonState.pendingMs = NaN;
        ribbonState.retryAt = performance.now() + RIBBON_RETRY_MS;
    });
}

/**
 * The render modules the first picture does without (app/later.js): fetched, made, compiled and put in once the app stands, or at
 * once where something asks for them (a link into the sky view or the solar system, a tool, a layer). Each comes compiled, so
 * the frame that first draws it waits for nothing.
 * @param {{rc:any, rig:any, loop:any, store:any, clock:any, bus:any, snap:any, render:any, sky:any, far:boolean, attached:()=>boolean, modules:any[],
 *   names:Map<any, string>, film:boolean, at:{sceneRoot:any, space:any, earthScene:any, earthSpace:any, earthFurnSpace:any}, hidden:any[]}} d
 *   `far`: the link's camera is out among the planets; `film`: the opening comes next, and ends in the sky view; `modules`, `names`: the boot's lists, until the loop has them (`attached`);
 *   `at`: the groups they go into; `hidden`: branches of the scene whose programs were left out of the boot's compile
 */
function createLaterModules(d) {
    const { rc, rig, loop, store, clock, bus, snap, render, at } = d;
    const later = createLater({
        idle: (fn) => idle(fn, 500),
        // (The chips at the edge and the meteors come with the sky: nobody asked for them.)
        onWait: (name) => { if (name !== 'edgeChips' && name !== 'meteors') bus.emit('toast', { message: t('Loading…'), kind: 'info' }); },
        onFail: (name, err, wanted) => {
            console.error(`[main] ${name} could not be loaded; going on without it`, err);
            if (wanted) {
                bus.emit('toast', {
                    message: t("{feature} couldn't load.", { feature: t(FEATURE_NAMES[name] ?? N_('A visual feature')) }), kind: 'warn',
                    actionLabel: t('Retry'), onAction: () => later.again(),
                });
            }
        },
    });
    const st = () => store.get(), rm = () => !!st().status.reducedMotion, picked = (kind) => String(st().selection ?? '').startsWith(`${kind}:`);
    const inSky = () => d.film || st().view.mode === 'sky', eclipsed = () => !!st().ui.eclipse || !!snap.eclipse?.solar;
    /** @param {(mod:any)=>void} [then] once it is in */
    const add = (name, load, make, parent, need, then) => later.add(name, async (m) => {
        const mod = make(m);
        loop.callModule(mod, 'setQuality', currentCfg);
        const cfg = currentCfg;
        if (d.attached()) await rc.compile({ paced: true, quiet: true, only: mod.scene ? { root: mod.scene, camera: mod.camera, scene: mod.scene } : { root: mod.object3d } });
        parent.add(mod.object3d);
        R.mods[name] = mod;
        if (d.attached()) loop.replaceModule(null, mod, name);
        else { d.modules.push(mod); d.names.set(mod, name); }
        const s = st();
        if (cfg !== currentCfg) loop.callModule(mod, 'setQuality', currentCfg);
        loop.callModule(mod, 'setLayers', drawnLayers(s));
        loop.callModule(mod, 'setSelection', s.ui.expose ? null : s.selection);
        loop.callModule(mod, 'setHost', s.host.id, hostAt(s.host));
        then?.(mod);
        loop.invalidate();
    }, need, load);

    // The Earth's whole surface program first: the way down, the map and its layers need it.
    if (R.mods.earth?.complete) later.add('earth', () => R.mods.earth.complete((only) => rc.compile({ paced: true, quiet: true, only })), () => st().view.mode !== 'orbit' || !!st().layers.footprint);
    later.add('capture', async () => {}, undefined, () => render.loadCapture());
    // The sky view's ground, the telescope's discs, a second place's beams: made with the rest, their programs not linked yet.
    for (const o of d.hidden) later.add('programs', () => rc.compile({ paced: true, quiet: true, only: { root: o } }), inSky);
    // The angle ruler (sky view): its reading goes to ui.ruler and, as a label, to the feed.
    add('ruler', () => import('./render/ruler.js'), (m) => m.createRuler(rc, { onChange: (r) => onRulerChange(r) }), at.sceneRoot, () => !!st().ui.ruler);
    // Long exposure (Expose in sky view): stacks rendered frames while ui.expose is set.
    add('longExposure', () => import('./render/long-exposure.js'), (m) => m.createLongExposure(rc, {
        rig, store, clock, rising: () => R.lift?.moving === true || R.mods.ground?.scenery?.revealing === true, placeSerial: () => R.mods.ground?.scenery?.serial ?? 0,
    }), at.sceneRoot, () => !!st().ui.expose, (mod) => { render.longExposure = mod; });
    // The solar-system zoom's orrery: its own scene and camera, drawn over the main scene.
    add('orrery', () => import('./render/orrery.js'), (m) => m.createOrrery(rc, {
        requestOrbits: (centerMs) => (R.astro ? R.astro.call('orbits', { centerMs }) : Promise.reject(new Error('no astro client'))),
        requestMoonOrbit: (centerMs) => (R.astro ? R.astro.call('moonOrbit', { centerMs }) : Promise.reject(new Error('no astro client'))),
    }), at.sceneRoot, () => d.far || rig.system === true || rig.systemBlend > 0, (mod) => rc.setOverlay?.(mod.scene, mod.camera));
    // Off-screen pointers (sky view): chips at the edge for bodies outside the field; a tap turns there.
    add('edgeChips', () => import('./render/edge-chips.js'), (m) => m.createEdgeChips(rc, {
        root: document.getElementById('labels-root'),
        onActivate: (id) => { if (isBodyId(id)) R.actions.select(id, { fly: true }); },
    }), at.sceneRoot, inSky);
    // Meteor showers (sky view): radiants near their peak and illustrative meteors; the radiant labels go to the feed.
    add('meteors', () => import('./render/meteors.js'), (m) => m.createMeteors(rc, {
        clock, store, reducedMotion: rm(), onAnchors: () => R.labelsFeed?.markDirty(),
        onPicture: () => { if (!(R.mods.weather?.veil > 0.8) && !isAway(st().host)) R.notice?.('meteors', 'meteors'); },
    }), at.earthScene, inSky, () => R.labelsFeed?.markDirty());
    // Satellites (astro/satellites.js): dots, ground track and beams on the globe, star-like points in sky view.
    add('satellites', () => import('./render/satellites.js'), (m) => m.createSatellites(rc, { extras: R.extras, sky: d.sky }), at.earthSpace, () => picked('sat'));
    // The globe's eclipse ribbon, and Baily's beads near second and third contact.
    add('eclipsePath', () => import('./render/eclipse-path.js'), (m) => m.createEclipsePath(rc), at.earthFurnSpace, eclipsed, (mod) => {
        render.eclipsePath = mod;
        syncEclipseRibbon(store, loop, snap);
    });
    add('totality', () => import('./render/totality.js'), (m) => m.createTotality(rc), at.space, eclipsed);
    // Sun paths and the analemma (sky view) and the subsolar figure-8 (globe), from the astro worker.
    add('sunPath', () => import('./render/sunpath.js'), (m) => m.createSunPath(rc, { store, request: requestSunFigures }), at.earthFurnSpace, () => !!st().layers.sunPath);
    // The precession circle, the pole of date and the equinox points.
    add('precession', () => import('./render/precession.js'), (m) => m.createPrecession(rc), at.sceneRoot, () => !!st().layers.precession, () => R.labelsFeed?.markDirty());
    // Halley's tails, and the spacecraft's radio beams from the pin.
    add('comets', () => import('./render/comets.js'), (m) => m.createComets(rc, { extras: R.extras }), at.earthSpace, () => picked('comet'));
    add('craft', () => import('./render/craft.js'), (m) => m.createCraftBeams(rc, { extras: R.extras, reducedMotion: rm() }), at.earthFurnSpace, () => !!st().layers.spacecraft || picked('craft'));
    return later;
}

/** Readout-driven housekeeping that needs the render stack (trails refresh). */
let trailsState = { id: '', centerMs: NaN, ac: null };
let introAbort = null;
let debugOverlay = null;
let debugLoading = false;
let currentCfg = null;
let readyFlag = false;

async function bootRender(ctx) {
    const { env, hash, store, bus, clock, render, loop, snap, governor, renderModsP, astro, cities, texPrefetch, uiP } = ctx;
    const m = await renderModsP;
    if (!m?.context?.createRenderContext) throw new Error('The 3D engine could not be loaded.');
    loader.progress(0.35, 'Turning the Earth to your side');

    // Render context.
    const canvas = document.getElementById('scene');
    currentCfg = governor.config();
    const rc = m.context.createRenderContext(canvas, { tierCfg: currentCfg });
    R.rc = rc;
    rc.onInvalidate?.(() => loop.invalidate());
    // Which of the ground's program sets this browser has linked before, on this graphics card, in this version: it has kept them, most likely (render/scenery.js linkAll).
    const linkKey = (tier) => `${VERSION}|${env.rendererString}|${tier}`, linked = new Set([prefs.load('linked', [])].flat());
    rc.linkedBefore = (tier) => linked.has(linkKey(tier));
    rc.onLinked = (tier) => { if (!rc.linkedBefore(tier)) { linked.add(linkKey(tier)); prefs.save('linked', [...linked].slice(-4)); } };

    // Textures (placeholders until loaded).
    let textures = null;
    let texWarned = false;
    try {
        textures = m.textures.createTextureStore(rc.renderer, {
            prefetched: texPrefetch,
            onProgress: (ev) => {
                if (ev?.error && !texWarned) {
                    texWarned = true;
                    bus.emit('toast', { message: t("Some imagery couldn't load."), kind: 'warn' });
                }
                // Chunks move only the loader's bar (until ready); a frame is due when a map is in or failed.
                updateLoaderProgress();
                if (ev?.done || ev?.error) loop.invalidate();
            },
        });
    } catch (err) {
        console.error('[main] texture store unavailable', err);
        textures = null;
    }
    R.textures = textures;
    R.texMod = m.textures;
    textures?.setAnisotropy?.(currentCfg.anisotropy);
    // Back online: the tier's maps that failed (a download, a restore's stand-in) are fetched again.
    if (textures && m.textures.keysForTier) {
        window.addEventListener('online', () => {
            const k = m.textures.keysForTier(currentCfg);
            settle(textures.load([...k.critical, ...k.primary]));
            if (readyFlag) loadRest(currentCfg);
        });
    }
    R.tierSwitch = makeTierSwitch(rc, loop, textures, m.textures, currentCfg);
    // 5. The previews and the tier's maps (already downloading since boot()) decode while the
    // modules are built; whatever is in before the compile starts is uploaded at once.
    const keys = textures && m.textures.keysForTier ? m.textures.keysForTier(currentCfg) : { critical: [], primary: [], deferred: [] };
    const criticalP = textures ? textures.load(keys.critical) : Promise.resolve();
    const primaryP = textures ? textures.load(keys.primary) : Promise.resolve();
    // (The night map also tells how bright the sky of the place is: bindSkySite.)
    settle(primaryP.then(async () => {
        const night = m.textures.nightKeyFor(currentCfg) === 'night2k' ? 'night2k' : 'night4k';
        if (textures?.isReady(night)) R.readLights?.((await import('./render/skyglow.js')).readNightMap(m.textures.ASSETS[night].url));
    }));

    // Star catalog (already decoded if sky.json beat the 3D engine here).
    let catalog = null;
    const catalogP = baseCatalog();
    catalog = await withTimeout(catalogP, 0);

    // Modules, each isolated: a failure skips that feature only.
    const names = new Map();
    const modules = [];
    // The observer's furniture (beams, pin, medallions, paths, the eclipse ribbon, the flare) sits in
    // one group that a vantage point hides: L1 and lunar orbit show the Earth as a camera would.
    const furniture = new rc.THREE.Group();
    furniture.name = 'furniture';
    rc.scene.add(furniture);
    R.furniture = furniture;
    // What the flat map has no place for (the loop hides both groups while the globe is unrolled): the
    // bodies in space, and the furniture that points into it (beams, medallions, paths, the eclipse
    // ribbon, the flare). The pins stay: they ride the morph onto the map.
    const space = new rc.THREE.Group();
    space.name = 'space';
    rc.scene.add(space);
    const furnitureSpace = new rc.THREE.Group();
    furnitureSpace.name = 'furniture.space';
    furniture.add(furnitureSpace);
    // What only the Earth has: hidden while the observer is at another world (app/world-host.js), one
    // group inside each parent so the map and vantage rules above keep applying.
    R.earthGroups = [];
    const earthOnly = (parent) => {
        const g = new rc.THREE.Group();
        g.name = 'earthOnly';
        parent.add(g);
        R.earthGroups.push(g);
        return g;
    };
    const earthScene = earthOnly(rc.scene), earthSpace = earthOnly(space);
    const earthFurniture = earthOnly(furniture), earthFurnSpace = earthOnly(furnitureSpace);
    const create = (name, factory, parent = rc.scene) => {
        if (!factory) return null;
        try {
            const mod = factory();
            if (!mod || !mod.object3d) throw new Error(`${name}: factory returned no object3d`);
            parent.add(mod.object3d);
            modules.push(mod);
            names.set(mod, name);
            R.mods[name] = mod;
            return mod;
        } catch (err) {
            console.error(`[main] ${name} could not be created; continuing without it`, err);
            return null;
        }
    };
    const rm = env.reducedMotion;
    // One landscape profile for the whole stack: the ground builds and draws it; bodies (picking),
    // the flare and the labels test against it, so they all agree with the silhouette.
    const horizon = createHorizon();
    R.horizon = horizon;
    /** The clouds, for what they hide: the land's light, the flare, star figures and names. */
    const clouds = () => (R.mods.weather && !R.loop?.isDisabled?.(R.mods.weather) ? R.mods.weather : null);
    /** … and the northern lights over the place, once there are any (bindAurora). */
    const aurora = () => (R.mods.auroraSky && !R.loop?.isDisabled?.(R.mods.auroraSky) ? R.mods.auroraSky : null);
    // Fast-time streaks: shared uniforms for the stars and planet glyphs, set by its update().
    create('streaks', m.streaks && (() => m.streaks.createStreaks(rc, { store, reducedMotion: rm })));
    // A plain globe opens with the surface program that shows just that; the whole one follows (createLaterModules).
    const begins = store.get(), flyIn = R.flyIn ?? null, introWanted = !flyIn && wantIntro(env, hash, store), opensOnGlobe = !introWanted && !flyIn && !(rm && firstVisit(hash, store)) && begins.view.mode !== 'sky';
    const opensOnGround = (begins.view.mode === 'sky' || !!flyIn) && begins.host.id === 'earth' && begins.layers.landscape !== false && !env.saveData;
    const firstLook = opensOnGlobe && begins.view.mode === 'orbit' && begins.view.vantage === 'none' && !hash.cam && !hash.tour && !begins.layers.footprint;
    const earth = create('earth', m.earth && (() => m.earth.createEarth(rc, { textures, reducedMotion: rm, firstLook })), earthScene);
    create('aurora', m.aurora && (() => m.aurora.createAurora(rc, { reducedMotion: rm })), earthScene);
    create('atmosphere', m.atmosphere && (() => m.atmosphere.createAtmosphere(rc)), earthScene);
    const sky = create('sky', m.sky && (() => m.sky.createSky(rc, { catalog: catalog ?? emptyCatalog(), textures, reducedMotion: rm, clouds })));
    // Deep-sky objects (astro/dso.js, data/dso.json) as faint true-size sprites.
    create('dso', m.dso && (() => m.dso.createDsoLayer(rc, { provider: R.dsoProvider ?? null })));
    create('bodies', m.bodies && (() => m.bodies.createBodies(rc, { textures, horizon })), space);
    const ground = create('ground', m.ground && (() => m.ground.createGround(rc, {
        textures, horizon, reducedMotion: rm, online: !env.saveData, early: R.early, clouds, aurora, sky: () => { landWarms = true; return loadWeather(); }, onScenery: (s) => bus.emit('scenery', s),
    })));
    if (ground) {
        // The opening and trips tell the ground early that they are going down, so the place is on its way while the globe still turns.
        const update = ground.update, early = {};
        ground.update = (fi) => update(R.landing && fi?.viewMode !== 'sky' ? Object.assign(early, fi, { viewMode: 'sky' }) : fi);
        // Who has stepped somewhere, or opens a link to such a spot, stands exactly there (before the ground hears of the place).
        if (ground.steps) store.subscribe((s) => s.observer, (o) => { ground.steps.exact = o.spot === true; ground.steps.home = o.home ?? null; }, { immediate: true });
        // An address that opens on the ground says where: the place is on its way from now on, behind the loader, not from the first picture on.
        // Their programs take longest of all: they are begun before anything else is made. What only the globe shows is linked behind them.
        if (opensOnGround) {
            rc.unseen = flyIn ? [] : [R.mods.earth, R.mods.aurora, R.mods.atmosphere].map((mod) => mod?.object3d).filter(Boolean);
            R.landing = !!flyIn;                             // (the globe is what one sees, the ground where one goes)
            loop.callModule(ground, 'apply', snap);          // (in the light of this hour: what is linked first goes by it)
            ground.arrive?.(begins.observer.latDeg, begins.observer.lonDeg, R.firstWeather);
            await withTimeout(ground.begun, SCENERY_CODE_WAIT_MS);
        }
    }
    else R.early?.drop();
    const trails = create('trails', m.trails && (() => m.trails.createTrails(rc)), earthFurnSpace);
    const beams = create('beams', m.beams && (() => m.beams.createBeams(rc, { reducedMotion: rm })), earthFurnSpace);
    // The second place's beams (two-observers: dashed, amber), from snap.second.
    create('beams2', m.beams && (() => m.beams.createBeams(rc, { reducedMotion: rm, second: true })), earthFurnSpace);
    // After the beams: the medallions sit on the label anchors the beams compute each frame.
    create('planets', m.planets && (() => m.planets.createPlanets(rc, { beams, isLabelShown: (id) => R.labels?.isShown?.(id) ?? null })), furnitureSpace);
    const pin = create('pin', m.pin && (() => m.pin.createPin(rc)), earthFurniture);
    create('pin2', m.pin && (() => m.pin.createPin(rc, { second: true, reducedMotion: rm })), earthFurniture);
    create('flare', m.flare && (() => m.flare.createFlare(rc, { horizon, clouds })), furnitureSpace);
    // Extra objects (astro/extras.js): their glyphs and reticle at infinity.
    create('extras', m.extras && (() => m.extras.createExtrasLayer(rc, { extras: R.extras, sky })), space);

    // Labels and camera rig.
    let labels = null;
    try {
        labels = m.labels?.createLabels(document.getElementById('labels-root'), { cap: currentCfg.labelCap });
    } catch (err) {
        console.error('[main] labels unavailable', err);
        labels = null;
    }
    // A time-lapse recording drives the rig's tweens on its own (virtual) time base.
    const rig = m.rig?.createRig ? m.rig.createRig(rc, { dom: canvas, reducedMotion: rm, now: () => R.virtualNow ?? R.pace.now() }) : null;
    if (!rig) throw new Error('The camera rig could not be created.');
    R.rig = rig;
    R.labels = labels;
    // Pictures of the view (app/capture.js) come with the first one asked for, or once the app stands.
    let captureP = null;
    render.loadCapture = () => (captureP ??= import('./app/capture.js').then((x) => {
        const credit = () => {
            const land = R.mods.ground?.scenery, weather = R.mods.weather;
            return [land?.shown ? `${x.MAP_CREDIT}${land.found ? ' · Google · Microsoft' : ''}` : '',
                weather?.veil > 0 || weather?.animating ? imaginedWeather(store.get()) === 'real' ? 'Weather: Open-Meteo' : 'Weather: imagined' : ''].filter(Boolean).join(' · ');
        };
        render.capture = x.createCapture({ getRc: () => R.rc, getLoop: () => R.loop, getFeed: () => R.labelsFeed, credit });
    }, (err) => { captureP = null; throw err; }));
    // The time-lapse recorder (app/recorder.js, loaded by actions.recordVideo).
    render.video = { getRc: () => R.rc, getLoop: () => R.loop, setNow: (ms) => { R.virtualNow = Number.isFinite(ms) ? ms : null; } };
    render.rig = rig;
    render.beams = beams;
    render.pin = pin;
    render.earth = earth;

    const labelsFeed = labels ? createLabelsFeed({
        labels, store, snap,
        getCatalog: () => R.catalog,
        // The trails and meteor showers are the Earth's: nothing to label from elsewhere.
        getTrails: () => (isAway(snap.host) ? null : R.mods.trails ?? null),
        getBeams: () => R.mods.beams ?? null,
        getPin: () => R.mods.pin ?? null,
        getPlanets: () => (R.mods.planets && !R.loop?.isDisabled?.(R.mods.planets) ? R.mods.planets : null),
        getRuler: () => (R.mods.ruler && !R.loop?.isDisabled?.(R.mods.ruler) ? R.mods.ruler : null),
        getOrrery: () => (R.mods.orrery && !R.loop?.isDisabled?.(R.mods.orrery) ? R.mods.orrery : null),
        // Sky-view guide labels with their own anchors (render/precession.js: years, pole stars, equinoxes).
        getSkyMarks: () => (R.mods.precession && !R.loop?.isDisabled?.(R.mods.precession) ? [R.mods.precession] : []),
        extras: R.extras,
        getSkyExtras: () => (R.mods.meteors && !isAway(snap.host) && !R.loop?.isDisabled?.(R.mods.meteors) ? [R.mods.meteors] : []),
    }) : null;
    R.labelsFeed = labelsFeed;
    loader.progress(0.45, 'Lighting the cities');

    // What the first picture does without comes later (createLaterModules), but for what this address opens on.
    let st0 = store.get(), attached = false;
    // (The curtains' shell draws on the high tiers alone; a tier switch compiles all there is.)
    const hidden = opensOnGlobe ? [ground?.object3d, R.mods.planets?.scope, st0.observer2 ? null : R.mods.beams2?.object3d, currentCfg.atmoSteps ? null : R.mods.aurora?.object3d].filter(Boolean) : [];
    const later = createLaterModules({
        rc, rig, loop, store, clock, bus, snap, render, sky, far: hash.cam?.mode === 'orbit' && hash.cam.distance > SYSTEM_FROM_R, attached: () => attached, modules, names, film: introWanted,
        at: { sceneRoot: rc.scene, space, earthScene, earthSpace, earthFurnSpace }, hidden,
    });
    R.later = later;
    render.bring = (...names) => later.bring(...names);
    await later.needed();

    // Initial module state.
    st0 = store.get();
    for (const mod of modules) {
        loop.callModule(mod, 'setQuality', currentCfg);
        loop.callModule(mod, 'setLayers', drawnLayers(st0));
        loop.callModule(mod, 'setSelection', st0.selection);
        loop.callModule(mod, 'apply', snap);
    }
    if (pin) loop.callModule(pin, 'setObserver', st0.observer.latDeg, st0.observer.lonDeg);
    rig.setEarthLock?.(st0.view.earthLock);
    rig.setTracking?.(st0.view.track, st0.selection);

    // Catalog: install now or when it arrives.
    const installCatalog = (cat) => {
        if (!cat) {
            bus.emit('toast', { message: t("The star catalogue couldn't load — stars and constellations are hidden."), kind: 'warn' });
            return;
        }
        R.catalog = cat;
        R.baseCatalog = cat;
        if (sky && typeof sky.setCatalog === 'function') loop.callModule(sky, 'setCatalog', cat);
        else if (sky && m.sky) replaceSky(m.sky, rc, cat, textures, rm);
        labelsFeed?.markDirty();
        loop.invalidate();
        afterCatalog();
    };
    // Catalogue stars become selectable (astro/stars.js) and the max tier's deeper stars load.
    const afterCatalog = () => {
        if (!R.starExtras && R.extras) {
            try {
                R.starExtras = registerStars(R.extras, {
                    getCatalog: () => R.catalog,
                    fetchJson,
                    onInfo: () => { labelsFeed?.markDirty(); loop.invalidate(); },
                });
                R.starExtras.sync(store.get().selection);
                store.subscribe((s) => s.selection, (sel) => R.starExtras?.sync(sel));
            } catch (err) {
                console.error('[main] catalogue stars could not be made selectable', err);
            }
        }
        syncDeepStars(currentCfg);
    };
    if (catalog) {
        R.catalog = catalog;
        R.baseCatalog = catalog;
        afterCatalog();
    } else catalogP.then(installCatalog);

    // Does the opening end on the street? (Under reduced motion a first visit simply opens there.) Then the street's
    // programs too: linked with the others and drawn once behind the loader, they cannot stop the film halfway (one
    // takes the graphics driver half a second).
    const arriveP = introWanted || (env.reducedMotion && firstVisit(hash, store)) ? canArrive(store.get()) : null;
    const warmed = arriveP !== null && await withTimeout(arriveP, SCENERY_CODE_WAIT_MS) !== false;
    if (warmed) {
        ground?.prepare?.();
        await withTimeout(import('./render/scenery.js').catch(noop), SCENERY_CODE_WAIT_MS);
    }

    // 6. Compile. No eager upload meanwhile: it would wait on the main thread for the GPU process
    // to finish linking (textures.js holdUploads).
    updateLoaderProgress();
    const compileP = withTimeout(rc.compile({ but: opensOnGround ? [...hidden, ...rc.unseen ?? [], ...(ground?.surroundings ? [ground.surroundings] : [])] : hidden }), COMPILE_MAX_WAIT_MS);      // (what the place is drawn with is linked in an order of its own)
    textures?.holdUploads?.(compileP);
    // (What follows measures the interface, and speaks through it.)
    await Promise.all([compileP, uiP]);
    compiled = true;
    updateLoaderProgress();

    // Camera: a deep-link view, or sky view; otherwise the rig homes itself on its first snapshot
    // (straight above the observer, north up), which is also where the intro ends.
    // A first visit under reduced motion opens where the film would have ended: on the street.
    if (arriveP && !introWanted && await withTimeout(arriveP, ARRIVAL_WAIT_MS)) {
        headFor(st0.observer);
        ground?.arrive?.(st0.observer.latDeg, st0.observer.lonDeg);
        store.set({ view: { mode: 'sky' } }, 'intro');
        prefs.save('introSeen', true);
        st0 = store.get();
    }
    try {
        if (hash.cam) rig.setView?.(hash.cam);
        R.actions?.scopeFromLink?.(hash.cam);
        rig.update?.(0, snap);
        // (On another world app/world-host.js aims, once that world is there: a look given here would stand in its way.)
        if (!hash.cam && st0.view.mode === 'sky' && !isAway(st0.host)) {
            R.skyAim = viewModeLook('sky', 'boot', store.get().selection, snap);
            settle(rig.setMode?.('sky', { animate: false, look: R.skyAim }));
        }
        // The flat map from the link (view=map): unrolled at once (its `cam` is m:lat,lon,dist).
        if (st0.view.mode === 'map' && hash.cam?.mode !== 'map') settle(rig.setMode?.('map', { animate: false }));
        // A vantage point from the link (vt=): cut there; `cam` is the orbit pose it returns to.
        if (st0.view.vantage !== 'none') settle(rig.setVantage?.(st0.view.vantage, { animate: false }));
    } catch (err) {
        console.error('[main] initial camera placement failed', err);
    }
    bindViewInsets(rig, store);

    // 7. Render. A preview already downloaded is a few ms from decoded: give it that, so the first
    // frame is a lit Earth (a pending decode would otherwise resolve after that frame).
    await withTimeout(criticalP, PREVIEW_WAIT_MS);
    loop.attach({
        rc, rig, modules, moduleNames: names, labels, labelsFeed, governor: env.webdriver ? null : governor,
        getTierCfg: () => currentCfg, horizon, mapHidden: [space, furnitureSpace],
        // A satellite up in sky view moves visibly at 1×: keep drawing (render/satellites.js).
        falling: () => clouds()?.animating === true,
        alive: () => (R.mods.ground?.alive === true && !loop.isDisabled(R.mods.ground)) || aurora()?.alive === true || R.mods[`place.${store.get().host.id}`]?.alive === true,
        overcast: () => (clouds()?.shut ? 1 : clouds()?.veil ?? 0),
        liveMotion: (blend) => !!R.mods.satellites && !loop.isDisabled(R.mods.satellites) && R.mods.satellites.moving(blend),
        lift: R.lift,
    });
    attached = true;
    R.lift.sync();
    // A link to another world left the Earth before the renderer existed: tell the render stack now, and wait a little for what is to be seen there.
    const awayP = isAway(store.get().host) ? Promise.resolve(R.hostP).then((w) => (isAway(store.get().host) ? w?.enter() : undefined)).catch(noop) : null;
    bindRenderState({ store, bus, clock, rc, rig, loop, snap, astro, m, labels, labelsFeed, textures });
    bindWeather({ store, bus, clock, loop, online: !env.saveData });
    bindAurora({ store, bus, loop, snap });
    bindSteps({ store, bus, rc, rig, loop, snap, pick: m.picking, cities });
    bindWay({ store, bus, rig });

    // 8. Ready: the previews (or, if they failed, the maps), or 5 s, or "continue with low detail".
    const slowP = loader.slow.then(() => 'slow');
    const imageryP = criticalP.then(() => (keys.critical.every((k) => textures.isReady(k)) ? 'previews' : primaryP.then(() => 'textures')));
    const outcome = await Promise.race([imageryP, delay(READY_MAX_WAIT_MS).then(() => 'timeout'), slowP]);
    if (outcome === 'slow' && store.get().quality.setting === 'auto') {
        governor.pin('low');
        store.set({ quality: { ...store.get().quality, active: 'low' } }, 'boot');
    }
    if (awayP) await withTimeout(awayP, AWAY_WAIT_MS);
    // The loader leaves over a drawn globe: without KHR_parallel_shader_compile, compile() returns
    // at once and the first frame is where the shaders link.
    await drawnFrame(loop, 4000);
    if (introWanted && warmed) await calmFrames(loop, CALM_MAX_MS);
    // A visit that opens on the street waits for it, and hears what is on its way: better the loader than an empty plain. Who would rather not wait is let in.
    let letIn = false;
    loader.in.then(() => { letIn = true; });
    // (Who comes in from space need not wait for the last of it: that will be there by the time he lands.)
    const coming = () => { const s = R.mods.ground?.scenery; return s?.state === 'loading' && !(flyIn && s.nearly); };
    for (const t0 = performance.now(); performance.now() - t0 < (closeUp(hash) ? GLANCE_WAIT_MS : STREET_WAIT_MS) && !letIn && (st0.view.mode === 'sky' || flyIn) && st0.host.id === 'earth' && coming();) {
        await delay(80);
    }
    readyFlag = true;
    rc.linkGently = true;
    setPhase('ready', 1);

    // 9. Intro (first visit) or a quick launch.
    let filmP = null;
    if (introWanted) {
        settle(filmP = runIntro({ preRoll: true, arriveP }));
    } else if (flyIn) {
        settle(filmP = runIntro({ preRoll: true, arriveP: Promise.resolve(true), flight: flyIn }));
    } else if (st0.view.mode === 'orbit' && !hash.cam && st0.view.vantage === 'none') {
        try {
            settle(beams?.launch?.({ staggerMs: rm ? 0 : 90 }));
            if (!rm) settle(pin?.drop?.());
        } catch { /* cosmetic */ }
    }

    // 10. Deferred imagery once the first frames are out; not during the opening, whose picture would stand still for
    // half a second while the big maps go to the graphics card.
    Promise.resolve(filmP).then(() => idle(() => {
        if (textures) loadRest(currentCfg);
    }, 1500));
    // (Their files come down meanwhile: a visit that ends with the film opens whole offline too.)
    if (filmP && texPrefetch) idle(() => {
        const { deferred } = keysForTier(currentCfg);
        for (const [url, d] of prefetchTextures(deferred, (...a) => fetch(...a))) if (!texPrefetch.has(url)) texPrefetch.set(url, d);
    }, 300);
    // What the first picture and the interface did without; what somebody asks for meanwhile comes first.
    for (const of of [(s) => s.view.mode, (s) => s.layers, (s) => s.selection, (s) => s.ui]) store.subscribe(of, later.look);
    bus.on('readout', later.look);
    window.addEventListener('online', later.again);
    // Somebody looking at the globe may well step down into the sky view next: its code and shaders by then.
    // (Not while the camera is on its way somewhere: the driver holds pictures back over programs as long as these.)
    const prepareGround = () => { if (R.rig?.tweening || R.loop?.host?.moving) setTimeout(prepareGround, 1000); else if (!env.webdriver) R.mods.ground?.prepare?.(); };
    settle(Promise.resolve(filmP).then(() => Promise.all([later.open(), warmInterface()])).then(() => idle(prepareGround, 6000)));
    if (hash.debug) settle(setDebug(true));
}

let compiled = false;

/** The interface's own later parts (ui/lazy.js), one per idle moment. */
const warmInterface = () => R.ui?.warm?.(() => new Promise((resolve) => idle(resolve, 1000)));

/** What to say when an online source of the sky view fails. The view goes on with what it has. */
const NOTICES = {
    offline: ['info', N_('You are offline: the ground stays plain here until the connection is back.')],
    saver: ['info', N_('Data Saver is on, so Real surroundings stay off.')],
    none: ['warn', N_('The map services are not answering: the ground stays plain for now.')],
    map: ['warn', N_('Buildings and streets could not be loaded: this is the bare terrain.')],
    terrain: ['warn', N_('Terrain heights could not be loaded: some ground is flatter than it should be.')],
    stretch: ['warn', N_('The next stretch could not be loaded. You can still walk about in this one.')],
    colour: ['info', N_('The colours of the land could not be loaded: plain ones stand in.')],
    surfaces: ['info', N_('Pictures of walls and streets could not be loaded: drawn ones stand in.')],
    feet: ['info', N_('Buildings missing from the map could not be looked up: this place may be emptier than it is.')],
    tall: ['info', N_('Building heights could not be looked up: they are estimated.')],
    weather: ['warn', N_('The weather service is not answering: the sky is shown clear.')],
    winter: ['info', N_('The winter so far could not be looked up: lying snow and ice are estimated.')],
    meteors: ['info', N_('This is an hour of meteors in one picture, as a camera would gather them.')],
};
/** One notice per failure (or remark) and place; it can be raised again once the source has worked in between. */
function createNotices({ store, bus }) {
    const said = {};
    return (source, problem, retry) => {
        const o = basePlace(store.get().observer), key = problem ? `${problem} ${o.latDeg},${o.lonDeg}` : '';
        if (said[source] === key || (problem && store.get().view.mode !== 'sky')) return;
        said[source] = key;
        const n = NOTICES[problem];
        if (!n) return;
        // A mere remark waits until somebody has the interface up: no message across a film.
        const away = (s) => s.ui.still || s.ui.trip || s.status.introPlaying;
        if (n[0] === 'info' && away(store.get())) {
            const off = store.subscribe(away, (v) => { if (!v) { off(); if (said[source] === key) bus.emit('toast', { kind: 'info', message: t(n[1]), timeoutMs: 6000 }); } });
            return;
        }
        bus.emit('toast', { kind: n[0], message: t(n[1]), timeoutMs: 9000, ...(n[0] === 'warn' ? { actionLabel: t('Retry'), onAction: retry } : null) });
    };
}

/** Faster than this (sim seconds per second), weather is not asked for: it would be gone on arrival. */
const WEATHER_MAX_RATE = 3600;

/**
 * The sky view's real weather (geo/weather.js, loaded with the first sky view on the Earth that has the
 * layer on): the simulated instant's sample goes to the ground, the weather module and the interface
 * (bus 'weather') when it changes visibly; null where there is none. On the globe nothing is asked
 * for, and the last place's weather stays until the place changes. Weather to taste (view.wx) takes its place,
 * made from it (core/weather-taste.js).
 */
/** The real weather's source (geo/weather.js), made once: a visit that opens on the ground asks it before anything is drawn (firstWeather), bindWeather goes on with it. */
let weatherSource = null, onWeather = noop;
const theWeather = () => (weatherSource ??= import('./geo/weather.js').then((mod) => ({ mod, wx: mod.createWeather({ onChange: () => onWeather() }) }), (err) => { weatherSource = null; throw err; }));
/**
 * The weather a visit opens in: what the ground's first programs leave out goes by it, and made for another weather they would have to be made again.
 * @returns {Promise<object|null>} null: none is shown, or it cannot be had
 */
async function firstWeather(store, clock) {
    // (As one stands there: who comes in from space looks at the globe still.)
    const now = store.get(), st = { ...now, view: { ...now.view, mode: 'sky' } }, o = basePlace(st.observer), taste = imaginedWeather(st);
    if (!st.layers.weather) return null;
    const real = navigator.onLine === false ? null : await withTimeout(theWeather().then(({ wx }) => new Promise((resolve) => {
        const look = () => { const w = wx.at(clock.tMs, {}); if (w || wx.state === 'none') resolve(w ?? null); };
        onWeather = look;
        wx.want(o.latDeg, o.lonDeg, clock.tMs, { soon: true });
        look();
    })).catch(() => null), WEATHER_WAIT_MS);
    // (The imagined kinds lie over the day's own cold and snow line: bindWeather's words.)
    return taste === 'real' ? real || null : imagine(taste, real || null, o, clock.tMs, {});
}

function bindWeather({ store, bus, clock, loop, online }) {
    let geo = null, geoP = null, geoOff = false, wx = null, lat = NaN, lon = NaN, shown = false, walked = false;
    const next = {}, now = {}, made = {};
    const show = (w) => {
        if (w ? shown && !(geo ? geo.weatherMoved(w, now) : w.code === now.code) : !shown) return;
        shown = !!w;
        const out = R.weatherNow = w ? Object.assign(now, w) : null;
        for (const mod of [R.mods.ground, R.mods.weather, R.mods.auroraSky]) loop.callModule(mod, 'setWeather', out);
        bus.emit('weather', out);
        loop.invalidate();
    };
    const sync = () => {
        const st = store.get(), o = basePlace(st.observer), on = st.layers.weather && st.host.id === 'earth';
        if (on && st.view.mode === 'sky') {
            if (!weatherOff) loadWeather();
            if (!geoOff) {
                geoP ??= theWeather().then((source) => {
                    geo = source.mod;
                    wx = source.wx;
                    onWeather = sync;
                }).then(sync, (err) => { geoP = null; geoOff = true; console.error('[main] the weather could not start', err); sync(); });
            }
            if (wx && online && navigator.onLine !== false) {
                lat = o.latDeg;
                lon = o.lonDeg;
                const site = R.mods.ground?.scenery;
                wx.want(lat, lon, clock.tMs, {
                    fast: clock.tweening || (clock.playing && Math.abs(clock.rate) > WEATHER_MAX_RATE),
                    groundM: site?.state === 'ready' ? site.groundM : undefined,
                });
            }
        }
        const real = on && wx && o.latDeg === lat && o.lonDeg === lon ? wx.at(clock.tMs, next) : null, taste = imaginedWeather(st);
        if (on && st.view.mode === 'sky' && (geoOff || wx) && online && navigator.onLine !== false) {
            R.notice?.('weather', geoOff || wx.failed ? 'weather' : null, () => { geoOff = false; wx?.retry(); sync(); });
            R.notice?.('winter', wx?.unsure ? 'winter' : null);
        }
        // (A kilometre on, the service may have another answer: the last one stays until it is here.)
        if (!real && walked && taste === 'real' && on && wx?.state === 'loading') return;
        show(taste === 'real' ? real : imagine(taste, real, o, clock.tMs, made));
    };
    store.subscribe((s) => s.observer, (_o, _prev, _st, source) => { walked = source === 'step'; });
    // Code that could not be had is asked for again when the sky view is entered or the network is back.
    store.subscribe((s) => s.view.mode, () => { weatherOff = geoOff = false; });
    window.addEventListener('online', () => { weatherOff = geoOff = false; });
    // ('scenery': the real ground's height has arrived.)
    for (const k of ['readout', 'scenery']) bus.on(k, sync);
    for (const k of ['layers', 'host', 'view', 'observer']) store.subscribe((s) => s[k], sync);
    clock.onChange((ev) => { if (ev.type !== 'jump') sync(); });
    window.addEventListener('online', sync);
    sync();
}

/**
 * Clouds, rain and snow (render/weather.js) are for the sky view alone: their code comes with its first need, before the
 * surroundings', whose land takes the clouds' shadows. Resolves in any case; without them the sky stays clear.
 */
let weatherP = null, weatherOff = false, landWarms = false;
function loadWeather() {
    let mod = null;
    return weatherP ??= import('./render/weather.js').then(async (m) => {
        const { rc, loop, store } = R;
        mod = m.createWeatherLayer(rc, { reducedMotion: R.env.reducedMotion, onFlash: (f) => R.bus.emit('flash', f), lively: () => store.get().display?.lively !== false });
        loop.callModule(mod, 'setQuality', currentCfg);
        rc.scene.add(mod.object3d);
        // Compiled before its first frame, which would wait for it. Surroundings that are on their way do that for both (warm()).
        if (!landWarms) await rc.compile({ paced: true, quiet: true });
        const st = store.get();
        R.mods.weather = mod;
        loop.replaceModule(null, mod, 'weather');
        loop.callModule(mod, 'setQuality', currentCfg);
        loop.callModule(mod, 'setLayers', drawnLayers(st));
        loop.callModule(mod, 'setSelection', st.selection);
        loop.callModule(mod, 'setHost', st.host.id, hostAt(st.host));
        if (R.weatherNow) loop.callModule(mod, 'setWeather', R.weatherNow);
        loop.invalidate();
    }).catch((err) => { weatherP = null; weatherOff = true; mod?.object3d?.removeFromParent(); console.error('[main] the clouds could not start', err); });
}

/** The aurora from the ground (render/aurora-sky.js): its code comes when an oval stands in the night of a sky view, or soon will. */
function bindAurora({ store, bus, loop, snap }) {
    let p = null, off = false;
    const sync = () => {
        const st = store.get();
        if (p || off || st.view.mode !== 'sky' || st.host.id !== 'earth' || !st.layers.atmosphere || !auroraSeen(snap, 4)) return;
        let mod = null;
        p = import('./render/aurora-sky.js').then(async (m) => {
            const { rc } = R;
            mod = m.createAuroraSky(rc, { reducedMotion: R.env.reducedMotion, horizon: R.horizon });
            loop.callModule(mod, 'setQuality', currentCfg);
            rc.scene.add(mod.object3d);
            await Promise.all([mod.link(), rc.compile({ paced: true, quiet: true })]);
            R.mods.auroraSky = mod;
            loop.replaceModule(null, mod, 'aurora');
            loop.callModule(mod, 'setQuality', currentCfg);
            loop.callModule(mod, 'setLayers', drawnLayers(store.get()));
            loop.callModule(mod, 'setHost', store.get().host.id, hostAt(store.get().host));
            loop.callModule(mod, 'setWeather', R.weatherNow ?? null);
            loop.invalidate();
        }).catch((err) => { p = null; off = true; mod?.object3d?.removeFromParent(); console.error('[main] the aurora could not start', err); });
    };
    // Asked for again like the weather's code, and at another place, but not with every readout.
    for (const f of [(s) => s.view.mode, (s) => s.observer]) store.subscribe(f, () => { off = false; });
    window.addEventListener('online', () => { off = false; sync(); });
    bus.on('readout', sync);
    for (const k of ['view', 'layers', 'observer']) store.subscribe((s) => s[k], sync);
}

/** Steps to where one clicks in the sky view (app/step.js): the code comes with the first whole street, and is a part of that. */
function bindSteps({ store, bus, rc, rig, loop, snap, pick, cities }) {
    const steps = R.mods.ground?.steps;
    let p = null;
    /** The place about where he stands now, which the step could not have. (Once the ground has heard of the move: it asks for what it knows.) */
    const askAgain = (o = store.get().observer) => {
        if (store.get().observer !== o) return;
        if (snap.observer.latDeg !== o.latDeg || snap.observer.lonDeg !== o.lonDeg) setTimeout(askAgain, 100, o);
        else R.mods.ground?.retryScenery?.();
    };
    if (steps) store.subscribe(canWalk, (can) => {
        if (!can || p) return;
        p = import('./app/step.js').then((m) => {
            const camera = () => rig.camera ?? rc.camera;
            R.walk = m.bindWalk({
                store, bus, steps, rig, cities, tz, canvas: document.getElementById('scene'), root: document.getElementById('ui-root'),
                taken: (ndc) => !!pickDrawn({ rc, rig, snap, pick, ndc, camera: camera() }),
                may: () => !R.actions.recording && R.virtualNow === null,
                persist: (o) => { if (o.source === 'saved' || USER_SOURCES.includes(o.source)) prefs.save('observer', { ...o, from: undefined }); },
                keepLook: () => R.keepLook?.(), retry: askAgain, radPerPx: () => camera().fov * Math.PI / 180 / (rc.size?.h || 800), onContextLost: (fn) => rc.onContextLost?.(fn),
            });
            loop.replaceModule(null, R.walk, 'walk');
        }).catch((err) => { p = null; console.error('[main] steps could not start', err); });
    }, { immediate: true });
}

/** The longest the loader waits before the opening for the map's answer, for the street's code, and for frames to come evenly (ms). */
const SCENERY_CODE_WAIT_MS = 900, CALM_MAX_MS = 2600;
/** So much of a street's programs is linked (render/scenery.js `nearly`) when the way down to it may begin. */
const NEARLY = 0.6;
/** So long (ms) the first programs of the ground wait to hear what the weather is (a day of another year takes over two seconds): made for a wrong one they would have to be made again. */
const WEATHER_WAIT_MS = 2800;
/** The longest the loader stays for the street a visit opens on (ms): on a first visit the graphics driver alone needs some five seconds, on a slow line the map many more. */
const STREET_WAIT_MS = 25000;
/** … and who follows a link to another planet, for that. */
const AWAY_WAIT_MS = 6000;
/** The sky view's own field (camera/rig.js SKY_FOV), degrees. */
const GROUND_FOV = 56;
/** … for one behind a telescope's picture, in which nothing of it is to be seen. */
const GLANCE_WAIT_MS = 3000;
/** Resolves once a dozen frames have come evenly, or after `maxMs`. */
function calmFrames(loop, maxMs) {
    return new Promise((resolve) => {
        const t0 = performance.now();
        let last = t0, even = 0;
        const tick = () => {
            const now = performance.now();
            even = now - last > 45 ? 0 : even + 1;
            last = now;
            loop.invalidate();
            if (even > 12 || now - t0 > maxMs) resolve(undefined);
            else requestAnimationFrame(tick);
        };
        requestAnimationFrame(tick);
        setTimeout(resolve, maxMs + 500);
    });
}

/**
 * Resolves once the loop has drawn a frame after this call, or after `maxMs` (a hidden tab has no
 * animation frames).
 * @param {{stats?:()=>{frames?:number}, invalidate?:()=>void}} loop
 * @param {number} maxMs
 */
function drawnFrame(loop, maxMs) {
    const count = () => loop.stats?.().frames ?? 0;
    const f0 = count();
    let done = false;
    loop.invalidate?.();
    const drawn = new Promise((resolve) => {
        const tick = () => (done || count() > f0 ? resolve() : requestAnimationFrame(tick));
        requestAnimationFrame(tick);
    });
    return Promise.race([drawn, delay(maxMs)]).then(() => { done = true; });
}

/** The next length (0…1) of a bar that stands at `f` while a street is on its way: toward how much of its map, its houses and what draws them is here. @param {number} [all] the share of the programs that counts as all */
function nearer(f, all = 1) {
    const s = R.mods?.ground?.scenery;
    return Math.min(0.98, f + Math.max((0.2 + 0.4 * [0.15, 0.6, 1][s?.step ?? 0] + 0.4 * Math.min(1, (s?.linked ?? 0) / all) - f) * 0.16, (0.98 - f) * 0.003));
}

/** Who stands in the sky view while its ground is still on its way hears how far it has come (bus 'way', ui/way.js). */
function bindWay({ store, bus, rig }) {
    let timer = 0, f = 0;
    const waits = () => { const s = store.get(); return s.status.phase === 'ready' && !s.status.introPlaying && s.view.mode === 'sky' && s.host.id === 'earth' && R.mods.ground?.scenery?.state === 'loading'; };
    const tell = () => {
        if (!waits()) { clearInterval(timer); timer = f = 0; bus.emit('way', null); return; }
        // (Not over the globe, nor in the clouds on the way down.)
        if (!(rig.skyBlend > 0.95)) return;
        f = nearer(f);
        bus.emit('way', { f, step: R.mods.ground.scenery.step });
    };
    const look = () => { if (!timer && waits()) timer = setInterval(tell, 100); };
    bus.on('scenery', look);
    store.subscribe((s) => `${s.view.mode}|${s.status.introPlaying}|${s.status.phase}`, look);
}

/** On the way to a street the loader's bar goes on by itself: most of what it tells happens in workers and on the graphics card. */
function creep() {
    if (readyFlag || textMode || headedFor === null) return;
    updateLoaderProgress();
    setTimeout(creep, 90);
}

function updateLoaderProgress() {
    if (readyFlag) return;
    const p = R.textures?.progress?.() ?? { loaded: 0, total: 0 };
    const tex = p.total > 0 ? Math.min(1, p.loaded / p.total) : 0;
    const f = 0.45 + 0.4 * tex + (compiled ? 0.1 : 0);
    // (The globe's maps are the least of it: the street, by how far its map and houses have come and how much of what draws them is linked. The bar glides there, and never stands quite still.)
    if (headedFor !== null) {
        // (Who comes in from space is let go when most is linked: that is his whole.)
        loader.progress(nearer(loaderAt, R.flyIn ? NEARLY : 1));
        return;
    }
    loader.progress(Math.min(0.98, f), tex < 1 ? 'Lighting the cities' : 'Letting the light in');
}

/** The max tier's deeper stars (scripts/build-stars.mjs; ≈ 1.1 MB, fetched only on that tier). */
const DEEP_STARS_URL = 'data/stars8.json';
let deepStarsP = null;

/**
 * The max tier draws the base catalogue plus data/stars8.json (V 6–8, catalog.js mergeDeepStars),
 * so the telescope's aperture gain has stars to reveal; any other tier goes back to the base
 * catalogue. Fetched once, the first time max is active (offline only after that first use).
 * @param {any} cfg the active TierCfg
 */
function syncDeepStars(cfg) {
    const base = R.baseCatalog;
    const sky = R.mods.sky;
    if (!base || !sky || typeof sky.setCatalog !== 'function') return;
    const want = cfg?.deepStars === true;
    if (!want) {
        if (R.catalog !== base) {
            R.catalog = base;
            R.loop?.callModule(sky, 'setCatalog', base);
            R.extras?.refresh();
            R.labelsFeed?.markDirty();
            R.loop?.invalidate();
        }
        return;
    }
    if (R.catalog !== base && R.catalog?.stars?.baseCount) return;   // already merged
    deepStarsP ??= fetchJson(DEEP_STARS_URL, 30000).then((json) => {
        if (!json) { deepStarsP = null; return null; }
        try {
            return mergeDeepStars(R.baseCatalog, json);
        } catch (err) {
            console.error('[main] data/stars8.json could not be decoded', err);
            return null;
        }
    });
    deepStarsP.then((merged) => {
        if (!merged || currentCfg?.deepStars !== true || R.catalog === merged) return;
        R.catalog = merged;
        R.loop?.callModule(R.mods.sky, 'setCatalog', merged);
        R.extras?.refresh();
        R.labelsFeed?.markDirty();
        R.loop?.invalidate();
    });
}

/** Scratch: the true direction under a tap (picking.js skyTapDir). */
const TAP_DIR = new Float64Array(3);

/**
 * A deep-sky object or catalogue star under a tap (sky view, or orbit view where the tap misses
 * the globe): render/dso.js pick, then render/sky.js pickStar, both on the sphere at the tap's
 * true direction. Returns a selection id or null.
 */
function pickSkyObject({ store, rc, rig, snap, pick, ndc, camera }) {
    if (!pick?.skyTapDir || !camera) return null;
    const sky = store.get().view.mode === 'sky';
    const k = sky ? airBend(rc.world, rig.skyBlend ?? 1) : 0;
    if (!sky && (rig.skyBlend ?? 0) < 0.5 && pick.pickEarth?.(ndc, camera, snap.earthMatrix)) return null;
    if (!pick.skyTapDir(ndc, camera, sky ? snap.observer.upS : null, k, TAP_DIR)) return null;
    if (sky && snap.near?.gapOf(TAP_DIR) < 0) return null;       // (on the planet beside one: nothing behind it is meant)
    const h = rc.size?.h || 800;
    const radPerPx = ((camera.fov || 45) * Math.PI / 180) / h;
    let id = null;
    try {
        id = R.mods.dso && !R.loop?.isDisabled?.(R.mods.dso) ? R.mods.dso.pick?.(TAP_DIR, radPerPx) ?? null : null;
        if (!id) {
            const s = R.mods.sky?.pickStar?.(TAP_DIR, radPerPx, 14) ?? null;
            if (s && s.hip > 0) id = `star:${s.hip}`;
        }
    } catch (err) {
        console.error('[main] sky-object picking failed', err);
        return null;
    }
    // A star gets its registry slot before the selection lands, so 'fly' finds it in this snapshot.
    if (id && id.startsWith('star:') && R.starExtras) {
        R.starExtras.sync(id);
        try { R.extras?.fill(snap); } catch { /* the loop fills it next frame */ }
    }
    return id;
}

/** The sky module without setCatalog(): rebuild it with the catalog and swap it in place. */
function replaceSky(skyMod, rc, catalog, textures, reducedMotion) {
    const prev = R.mods.sky;
    try {
        const next = skyMod.createSky(rc, { catalog, textures, reducedMotion });
        if (prev) {
            rc.scene.remove(prev.object3d);
            try { prev.dispose?.(); } catch { /* ignore */ }
        }
        rc.scene.add(next.object3d);
        R.mods.sky = next;
        R.loop.replaceModule(prev, next, 'sky');
        const st = R.store.get();
        R.loop.callModule(next, 'setQuality', currentCfg);
        R.loop.callModule(next, 'setLayers', drawnLayers(st));
        R.loop.callModule(next, 'setSelection', st.selection);
    } catch (err) {
        console.error('[main] sky rebuild failed', err);
    }
}

function wantIntro(env, hash, store) {
    if (env.reducedMotion || hash.intro === false || hash.tour || store.get().view.vantage !== 'none') return false;
    return hash.intro === true || firstVisit(hash, store);
}
/** Nobody has been here before, and the address asks for no view of its own. */
function firstVisit(hash, store) {
    const s = store.get();
    return !prefs.load('introSeen', false) && hash.intro !== false && !hash.tour && !hash.cam && s.view.mode === 'orbit' && s.view.vantage === 'none' && !isAway(s.host);
}

/**
 * The layers the renderers draw: the store's, minus the chart overlays (constellation figures, grids,
 * the ecliptic, the visibility footprint and sub-points) while a vantage point shows the Earth as a
 * camera out there would. The store keeps the user's choices.
 */
const VANTAGE_LAYERS_OFF = Object.freeze({ constellations: false, eqGrid: false, ecliptic: false, altAzGrid: false, footprint: false, subpoints: false, precession: false, satellites: false });
/**
 * The flat map (view.mode 'map') is a map, not a sky: no star chart behind it, and the sub-points
 * (where each body stands overhead) always on, since they are what the map is for.
 */
const MAP_LAYERS = Object.freeze({ constellations: false, eqGrid: false, ecliptic: false, altAzGrid: false, subpoints: true, precession: false });
/** On the street with the interface away (ui/still.js, the opening's arrival): the sky without its charts. */
const gazing = (st) => st.view.mode === 'sky' && (st.ui.still || st.status.introPlaying);
function drawnLayers(st) {
    // Until the flight back has landed, the furniture (main's vantage subscriber) is still away too.
    let l = st.view.vantage !== 'none' || R.furniture?.visible === false ? { ...st.layers, ...VANTAGE_LAYERS_OFF } : st.layers;
    if (st.view.mode === 'map') l = { ...l, ...MAP_LAYERS };
    if (gazing(st)) l = { ...l, constellations: false, altAzGrid: false };
    // A long exposure (ui.expose) draws the photo layers: no line art.
    return st.ui.expose ? photoLayers(l) : l;
}

/** From this distance on (Earth radii; camera/rig.js systemBlend) the solar system comes in. */
const SYSTEM_FROM_R = 80;
/** How long the view takes to turn down the street of a place that has just appeared. */
const STREET_TURN_MS = 2600;
/** From this eye height on (m) one looks over the street, not down it. */
const ALOFT_M = 8;
/** Wires store changes, input and GPU events to the render stack. */
function bindRenderState({ store, bus, clock, rc, rig, loop, snap, astro, m, labels, labelsFeed, textures }) {
    // Layers / selection / observer → modules. While a long exposure runs (ui.expose) the renderers
    // get the photo layers (no line art, drawnLayers) and no selection (no reticle); the store keeps both.
    const exposing = () => !!store.get().ui.expose;
    store.subscribe((s) => s.layers, () => {
        loop.broadcast('setLayers', drawnLayers(store.get()));
        updateTrails({ store, clock, astro, loop, labelsFeed });
    });
    store.subscribe(gazing, () => loop.broadcast('setLayers', drawnLayers(store.get())));
    store.subscribe((s) => s.selection, (id) => {
        loop.broadcast('setSelection', exposing() ? null : id);
        updateTrails({ store, clock, astro, loop, labelsFeed });
    });
    store.subscribe((s) => !!s.ui.expose, (on) => {
        const st = store.get();
        loop.broadcast('setLayers', drawnLayers(st));
        loop.broadcast('setSelection', on ? null : st.selection);
        // No lens-flare ghosts in the stack, and steady stars (no twinkle beads along the trails).
        const flare = R.mods.flare;
        if (flare && !loop.isDisabled(flare)) flare.object3d.visible = !on;
        if (R.mods.sky) loop.callModule(R.mods.sky, 'setReducedMotion', on || !!st.status.reducedMotion);
    });
    store.subscribe((s) => s.observer, (o) => {
        const pin = R.mods.pin;
        if (pin) loop.callModule(pin, 'setObserver', o.latDeg, o.lonDeg);
    });
    // A new second place drops its pin (cosmetic; the loop's snapshot places it).
    store.subscribe((s) => s.observer2, (o2) => {
        const pin2 = R.mods.pin2;
        if (!pin2 || !o2 || store.get().status.reducedMotion) return;
        loop.callModule(pin2, 'setObserver', o2.latDeg, o2.lonDeg);
        try { settle(pin2.drop?.()); } catch { /* cosmetic */ }
    });
    store.subscribe((s) => s.view.earthLock, (on) => {
        try { rig.setEarthLock?.(on); } catch (err) { console.error('[main] earth-lock failed', err); }
    });
    // Sky-view tracking follows the store; body tracking follows the selection (and ends with it).
    store.subscribe((s) => `${s.view.track ?? 'none'}|${s.selection ?? ''}`, () => {
        const st = store.get();
        const kind = st.view.track ?? 'none';
        if (kind === 'body' && !st.selection) {
            store.set({ view: { ...st.view, track: 'none' } }, 'rig');
            return;
        }
        // Tracking (Telescope, K) takes the look: the phone no longer steers it.
        if (kind !== 'none' && R.aim?.active) R.aim.stop('track');
        try { rig.setTracking?.(kind, st.selection); } catch (err) { console.error('[main] tracking failed', err); }
    });
    rig.onTrackEnd?.(({ reason, kind, id }) => {
        const st = store.get();
        if ((st.view.track ?? 'none') !== 'none') store.set({ view: { ...st.view, track: 'none' } }, 'rig');
        const name = kind === 'body' && isBodyId(id) ? hostBodies(st.host)[BODY_INDEX[id]].name : kind === 'body' && isExtraId(id) ? R.extras?.meta(id)?.name : null;
        if (reason === 'set') {
            bus.emit('toast', {
                message: name ? t('Stopped following: {body} set below the horizon.', { body: t(name) })
                    : kind === 'body' ? t('Stopped following: The tracked object set below the horizon.') : t('Stopped following: The tracked field set below the horizon.'),
                kind: 'info',
            });
        }
    });
    // Where the user turned to in the sky, and from which place: coming back does not re-aim, except
    // a view left as it was aimed (R.skyAim).
    let lastLook = null, lookSnap = null;
    const placeKey = () => { const o = store.get().observer; return `${o.latDeg},${o.lonDeg}`; };
    /** The Earth sky at the clock's instant: the loop's frame may still show the last one. */
    const skyNow = () => {
        if (store.get().host.id !== 'earth') return null;
        lookSnap ??= createSnapshot();
        lookSnap.extras = snap.extras;
        return computeSnapshot(clock.tMs, store.get().observer, lookSnap, { detail: 'frame' });
    };
    store.subscribe((s) => s.view.mode, (mode, prev, _state, source) => {
        // A long exposure, the ruler and pointing are sky-view things: the globe ends them.
        if (mode !== 'sky' && store.get().ui.expose) R.actions?.expose?.(null);
        if (mode !== 'sky' && store.get().ui.ruler) R.actions?.setRuler?.(false);
        if (mode !== 'sky') R.aim?.stop('view');
        // The map draws its own layers (drawnLayers: sub-points on, no star chart).
        if (mode === 'map' || prev === 'map') loop.broadcast('setLayers', drawnLayers(store.get()));
        // On another world the camera is its own (app/world-host.js).
        if (mode === 'sky' && isAway(store.get().host)) return;
        try {
            const from = prev === 'sky' && snap.host === 'earth' ? rig.getView?.() : null;
            if (from?.mode === 'sky') {
                const a = R.skyAim;
                lastLook = a && separationDeg(a.azDeg, a.altDeg, from.azDeg, from.altDeg) < 1 ? null : { key: placeKey(), azDeg: from.azDeg, altDeg: from.altDeg };
            }
            // No look of its own after an event jump, which has already aimed the rig (viewModeLook).
            const own = mode === 'sky' ? R.nextLook : null;
            if (mode === 'sky') R.nextLook = null;
            const look = own ?? viewModeLook(mode, source, store.get().selection, mode === 'sky' ? skyNow() : null,
                lastLook?.key === placeKey() ? lastLook : null, streetLook());
            if (mode === 'sky') R.skyAim = look;
            if (own || (look && look === lastLook)) R.keepLook();
            settle(rig.setMode?.(mode, { animate: !store.get().status.reducedMotion, look }));
        } catch (err) {
            console.error('[main] view change failed', err);
        }
    });
    // Back in one's own sky from another world, at once: that look means nothing here.
    store.subscribe((s) => s.host, (h, prev) => {
        if (!isAway(prev) || isAway(h) || store.get().view.mode !== 'sky') return;
        const look = viewModeLook('sky', 'host', store.get().selection, skyNow(), lastLook?.key === placeKey() ? lastLook : null, streetLook());
        rig.setView?.({ mode: 'sky', ...(look ?? rig.homeLook), fovDeg: GROUND_FOV });
    });
    /** Above the roofs (a chase after the light always is) the street's walls no longer say where the light is best. */
    const aloft = () => { const st = store.get(); return !!st.ui.chase || st.view.eyeM > ALOFT_M; };
    /** Down the street of the place that is there, if it is the observer's and has one; the rig's default look follows it. */
    const streetLook = () => {
        const st = store.get(), s = R.mods.ground?.scenery?.look, o = st.observer;
        const here = !!s && st.host.id === 'earth' && st.layers.landscape && Math.abs(s.lat - o.latDeg) + Math.abs(s.lon - o.lonDeg) < 1e-6;
        rig.setStreet?.(here ? s : null);
        if (!here) return null;
        const home = rig.homeLook;
        if (!aloft()) home.gold = (sunAz, sunAlt) => ({ azDeg: goldenAzimuth(R.horizon, sunAz, sunAlt, s.azDeg), altDeg: home.altDeg + 3, gold: true });
        return home;
    };
    // A new place's streets have appeared: by day the view turns down one of them, slowly and once; a view that opens
    // on a wall along the nearest open stretch. Unless the user has aimed the view here (or something else has: a
    // selection, tracking, a tour).
    const notice = createNotices({ store, bus });
    R.notice = notice;
    bus.on('scenery', (s) => {
        // (Somebody has stepped to where the next place could not be had: he still has the old one.)
        const why = s.state === 'ready' && store.get().observer.spot && ['none', 'offline'].includes(s.problem) ? 'stretch' : s.problem ?? null;
        if (s.state === 'none' || s.state === 'ready') notice('scenery', why, () => R.mods.ground?.retryScenery?.());
    });
    let facedKey = '', leftLook = null;
    // The look the last place was left with: only that one may be turned (a link's or an event's own aim is not).
    // (A step is no new place: nobody turns the view, and Home looks where it did.)
    store.subscribe((s) => s.observer, (_o, _prev, _st, source) => { if (source === 'step') return; const v = rig.getView?.(); leftLook = v?.mode === 'sky' ? v : null; streetLook(); });
    for (const of of [(s) => s.host, (s) => s.layers.landscape]) store.subscribe(of, streetLook);
    R.keepLook = () => { facedKey = placeKey(); };
    bus.on('scenery', ({ state }) => {
        if (state !== 'ready' || facedKey === placeKey()) return;
        const moved = facedKey !== '';
        facedKey = placeKey();
        const st = store.get(), v = rig.getView?.(), a = R.skyAim, home = streetLook(), snap1 = skyNow();
        if (v?.mode !== 'sky' || st.selection || st.view.track !== 'none' || st.ui.tour || st.ui.expose || st.ui.ruler || st.ui.aim || st.ui.scope || rig.dragging) return;
        const best = snap1 && home ? viewModeLook('sky', 'place', null, snap1, null, home) : null, down = !!best && (best === home || !!best.gold), street = down ? best : home;
        // (Behind the loader nobody sees it turn.)
        const o = { animate: readyFlag && !st.status.reducedMotion, durationMs: STREET_TURN_MS };
        if (down && a && rig.landOn?.(street, o)) { R.skyAim = street; return; }
        const own = moved ? leftLook : a;
        if (!own || rig.tweening || separationDeg(own.azDeg, own.altDeg, v.azDeg, v.altDeg) >= 1 || (own.fovDeg && Math.abs(own.fovDeg - v.fovDeg) > 1)) return;
        if (!down && aloft()) return;
        const azDeg = down ? street.azDeg : openAzimuth(R.horizon, v.azDeg);
        if (!down && Math.abs(azDeg - v.azDeg) < 1) return;
        R.skyAim = down ? street : { azDeg, altDeg: v.altDeg };
        settle(rig.setMode?.('sky', { ...o, look: R.skyAim }));
    });
    // Vantage points (after the view.mode subscriber, so a switch to sky view leads): the rig flies
    // there and back; the observer's furniture and the labels go as one sets out, there or to another
    // world, and return once the camera is home. Another camera move ending a vantage clears it here.
    let furnished = true;
    const showFurniture = (on) => {
        furnished = on;
        if (R.furniture) R.furniture.visible = on;
        // (The names come back with the next picture: till then they stand where they were put away.)
        const names = () => document.body.classList.toggle('is-vantage', !furnished);
        if (on) requestAnimationFrame(names); else names();
        loop.broadcast('setLayers', drawnLayers(store.get()));
    };
    showFurniture(store.get().view.vantage === 'none');
    rig.onVantage?.((out) => showFurniture(!out));
    store.subscribe((s) => s.view.vantage, (vt) => {
        try {
            settle(rig.setVantage?.(vt, { animate: !store.get().status.reducedMotion }));
        } catch (err) {
            console.error('[main] vantage change failed', err);
        }
    });
    // The solar-system zoom: view.system (the UI's caption) and a body class follow the crossfade.
    const showSystem = (shown) => {
        document.body.classList.toggle('is-system', shown);
        const st = store.get();
        if (!!st.view.system !== shown) store.set({ view: { ...st.view, system: shown } }, 'rig');
    };
    rig.onSystemChange?.(({ shown }) => showSystem(shown));
    // A link straight into the solar system has crossed over before anyone listened; a restored
    // view (a tour's end) cannot set it either way: the rig says.
    if (rig.systemShown) showSystem(true);
    store.subscribe((s) => !!s.view.system, (v) => {
        const shown = !!rig.systemShown;
        if (v !== shown) showSystem(shown);
    });
    rig.onVantageEnd?.(({ reason }) => {
        const st = store.get();
        if (st.view.vantage !== 'none') store.set({ view: { ...st.view, vantage: 'none' } }, 'rig');
        if (reason === 'failed') bus.emit('toast', { message: t("That vantage point couldn't load."), kind: 'warn' });
    });
    // The ruler turned off: its arc and label go.
    store.subscribe((s) => !!s.ui.ruler, (on) => {
        if (on || !R.mods.ruler) return;
        loop.callModule(R.mods.ruler, 'clear');
        labelsFeed?.markDirty();
    });
    store.subscribe((s) => s.status.reducedMotion, (v) => {
        for (const mod of [R.mods.sky, R.mods.beams, R.mods.pin]) if (mod) loop.callModule(mod, 'setReducedMotion', v || (mod === R.mods.sky && exposing()));
        try { rig.setReducedMotion?.(v); } catch { /* the rig keeps its boot-time setting */ }
    });
    store.subscribe((s) => s.quality, () => applyTierCfg(R.governor.config()));

    // Trails follow simulated time (re-centred when the clock has moved far from the path centre).
    bus.on('readout', (s) => {
        if (!trailsState.id) return;
        const span = trailsState.id === 'moon' ? TRAIL_SPAN.moon : TRAIL_SPAN.default;
        if (Math.abs(s.tMs - trailsState.centerMs) > span.refreshDays * 864e5) updateTrails({ store, clock, astro, loop, labelsFeed, force: true });
    });
    if (store.get().layers.trails && store.get().selection) updateTrails({ store, clock, astro, loop, labelsFeed });

    // The globe's eclipse ribbon: the eclipse in focus, else one in progress (ribbonPlan).
    let lastReadout = null;
    bus.on('readout', (s) => {
        lastReadout = s;
        syncEclipseRibbon(store, loop, s);
    });
    store.subscribe((s) => s.ui.eclipse, () => syncEclipseRibbon(store, loop, lastReadout ?? snap));
    syncEclipseRibbon(store, loop, snap);

    // Clicks on the globe / glyphs; labels.
    const pick = m.picking;
    let lastClick = { t: 0, x: 0, y: 0 };
    const ndc = { x: 0, y: 0, ndcX: 0, ndcY: 0 };
    rig.onClick?.((ev) => {
        const now = performance.now();
        if (!ev || store.get().status.introPlaying) return;
        // (A tap that only woke the interface is no click on the Earth: ui/still.js.)
        if (now - (R.ui?.wokeAt ?? -1e9) < 600) { R.walk?.woke({ x: ev.ndcX, y: ev.ndcY }, { double: !!ev.double, touch: ev.pointerType !== 'mouse' }); return; }
        // The rig reports double clicks itself; fall back to timing them here.
        const dbl = typeof ev.double === 'boolean' ? ev.double
            : now - lastClick.t < DOUBLE_CLICK_MS && Math.hypot(ev.clientX - lastClick.x, ev.clientY - lastClick.y) < DOUBLE_CLICK_PX;
        lastClick = { t: dbl ? 0 : now, x: ev.clientX, y: ev.clientY };
        ndc.x = ndc.ndcX = ev.ndcX;
        ndc.y = ndc.ndcY = ev.ndcY;
        handleSceneClick({ store, rc, rig, snap, pick, ndc, dbl, touch: ev.pointerType !== 'mouse' });
    });
    labels?.onActivate?.((id) => {
        const s = store.get();
        if (id === 'observer') {
            store.set({ ui: { ...s.ui, palette: true } }, 'labels');
            return;
        }
        if (id === 'observer2') {
            store.set({ ui: { ...s.ui, palette: 'compare' } }, 'labels');
            return;
        }
        if (id === 'earth') {
            R.actions.setSystem?.(false);
            return;
        }
        if (isSelectionId(id)) {
            R.actions.select(id);
            showPicked(store);
            return;
        }
        const a = labelsFeed?.anchorById?.(id);
        if (a && Number.isFinite(a.tMs)) {
            clock.pause();
            clock.setTime(a.tMs, { animateMs: s.status.reducedMotion ? 0 : 900 });
        }
    });

    // GPU context loss (context-loss-backoff-and-diagnostics). Losses are counted in a sliding
    // window kept for the tab's session: a second within a minute holds the session one tier
    // lower, a third gives up on the 3D view. Drawing resumes once the maps are back on the GPU.
    rc.onContextLost?.(() => {
        loop.setRenderPaused(true);
        // Counted in memory too: without sessionStorage the window still works within the page.
        const { record, action } = recordLoss(R.losses, Date.now(), store.get().quality.active);
        R.losses = record;
        sessionSave(LOSS_KEY, record);
        if (action === 'text') {
            enterTextMode('context-unstable');
            return;
        }
        showContextLost();
        if (action === 'step-down') holdTier(record.cap, 'context-loss');
    });
    rc.onContextRestored?.(() => {
        if (textMode) return undefined;
        R.guard?.arm(store.get().quality.active);            // (all of it goes to the card again)
        const resume = () => {
            if (textMode) return;
            hideContextLost();
            loop.setRenderPaused(false);
            loop.invalidate();
        };
        contextRestoring();
        let restored = null;
        try {
            restored = textures?.restore?.(restoreKeys()) ?? null;
        } catch (err) {
            console.error('[main] texture restore failed', err);
        }
        if (!restored) {
            resume();
            return undefined;
        }
        restored.then(resume, resume);
        // rc draws nothing until it settles: a frame would upload a map whose decoded copy was closed.
        return restored;
    });
}

/**
 * The texture keys a context restore brings back: the tier the modules hold (staged or committed)
 * and the one asked for (a step down at the loss), so another tier's closed maps (max's 8192 px
 * ones after a step down) are dropped rather than fetched and uploaded again; so is a stand-in
 * whose own map is in (max's 4096 px maps once the 8192 px ones are), which nothing draws. Null
 * (every key) without the texture plan.
 * @returns {Set<string>|null}
 */
function restoreKeys() {
    const mod = R.texMod;
    if (!mod?.keysForTier) return null;
    const keep = new Set(mod.LATE_KEYS);
    for (const cfg of [currentCfg, R.governor?.config?.()]) {
        if (!cfg) continue;
        const k = mod.keysForTier(cfg);
        const all = [...k.critical, ...k.primary, ...k.deferred];
        const mask = mod.maskKeyFor?.(cfg);
        const unused = new Set(all.filter((key) => R.textures?.isReady?.(key))
            .map((key) => mod.interimKeyFor?.(key)).filter((key) => key && key !== mask));
        for (const key of all) if (!unused.has(key)) keep.add(key);
        // (And the map of the world one is beside.)
        if (isOrbit(R.store?.get().host)) for (const key of mod.worldKeysFor?.(R.store.get().host.id, cfg) ?? []) keep.add(key);
    }
    return keep.size ? keep : null;
}

/**
 * Holds the session at `cap` or below (a context lost twice within a minute): the governor is
 * pinned there and the tier switches as for a governor step. Saved preferences are untouched.
 * @param {string|null} cap
 * @param {string} cause
 */
function holdTier(cap, cause) {
    const gov = R.governor, store = R.store;
    if (!gov || !store) return;
    const q = store.get().quality;
    const to = capTier(q.active, cap);
    if (to === q.active) return;
    logTier({ from: q.active, to, cause });
    store.set({ quality: { ...q, active: gov.pin(to) } }, 'context-loss');
    R.bus?.emit('toast', { message: t('Reduced graphics detail to keep things stable'), kind: 'info' });
}

/** Adds a tier change to the diagnostics log (at most 20; `atS`: seconds since boot). */
function logTier(entry) {
    R.tierLog.push({ atS: Math.round((performance.now() - startedAt) / 100) / 10, ...entry });
    if (R.tierLog.length > 20) R.tierLog.shift();
}

/**
 * The 'Copy diagnostics' report (core/diagnostics.js): version, tier decision and setting, GPU,
 * governor and tier log, module strikes, context losses, recent errors, stats and the hash
 * without the place.
 */
function diagnostics() {
    const env = R.env ?? {};
    const st = R.store?.get();
    const ls = R.loop?.stats?.() ?? {};
    return buildDiagnostics({
        version: VERSION, nowMs: Date.now(), decision: R.decision, quality: st?.quality, renderer: env.rendererString,
        maxTex: R.rc?.renderer?.capabilities?.maxTextureSize ?? env.maxTextureSize, dpr: window.devicePixelRatio, renderDpr: R.rc?.dpr,
        viewport: [window.innerWidth, window.innerHeight], coarse: env.coarse, userAgent: navigator.userAgent, webgl: st?.status.webgl,
        governor: R.governor, tierLog: R.tierLog, disabled: ls.disabled, strikes: ls.strikes, losses: R.losses,
        errors: window.__pcErrors, stats: app.stats(), hash: location.hash, sw: app.sw, lang: locale(),
    });
}

/**
 * Keeps the globe centred in the part of the screen the interface leaves free: left of the
 * desktop side panel and above the time bar, or above the mobile bottom sheet. Measured from
 * G7's layout (`#ui-root[data-layout]`, `.panel`, `.timebar`, `.sheet`) whenever it changes.
 * Cinema mode (UI hidden) uses the whole screen.
 * @param {any} rig
 * @param {any} store
 */
function bindViewInsets(rig, store) {
    if (typeof rig?.setViewInsets !== 'function') return;
    const root = document.getElementById('ui-root');
    if (!root) return;
    let frame = 0;
    let lastKey = '';
    let lastLayout = '';
    let now = { left: 0, right: 0, top: 0, bottom: 0 };
    let glide = 0, filmEnded = false;
    const clampPx = (v, max) => Math.round(Math.min(max, Math.max(0, v)));
    const measure = () => {
        frame = 0;
        const W = window.innerWidth, H = window.innerHeight;
        const ins = { left: 0, right: 0, top: 0, bottom: 0 };
        // (The opening is a film too: centred, whatever comes up later.)
        if (!store.get().ui.cinema && !store.get().status.introPlaying) {
            const layout = root.dataset.layout;
            if (layout !== lastLayout) { lastLayout = layout; watch(); }
            if (layout === 'desktop') {
                const panel = root.querySelector('.panel')?.getBoundingClientRect();
                if (panel && panel.width > 0 && panel.left > W * 0.4) ins.right = clampPx(W - panel.left, W * 0.5);
                const bar = root.querySelector('.timebar')?.getBoundingClientRect();
                if (bar && bar.height > 0 && bar.top > H * 0.5) ins.bottom = clampPx(H - bar.top, H * 0.4);
            } else if (layout === 'mobile') {
                const sheet = root.querySelector('.sheet')?.getBoundingClientRect();
                if (sheet && sheet.height > 0) ins.bottom = clampPx(H - sheet.top, H * 0.55);
            }
            // In Sky view the eclipsed Sun is framed below the Eclipse Companion.
            const ecl = store.get().view.mode === 'sky' ? root.querySelector('.ecl:not([hidden])')?.getBoundingClientRect() : null;
            if (ecl && ecl.height > 0 && ecl.bottom < H * 0.5) ins.top = clampPx(ecl.bottom + 8, H * 0.4);
        }
        const key = `${ins.left},${ins.right},${ins.top},${ins.bottom}`;
        if (key === lastKey) return;
        lastKey = key;
        clearInterval(glide);
        const from = now;
        now = ins;
        const put = (k) => {
            const at = {};
            for (const e in ins) at[e] = from[e] + (ins[e] - from[e]) * k;
            try {
                rig.setViewInsets(at);
            } catch (err) {
                console.error('[main] view insets failed', err);
                clearInterval(glide);
            }
            R.hostP?.then((w) => w.reshaped());
        };
        if (!filmEnded) { put(1); return; }
        // The opening was centred on the whole screen: the picture glides to its place beside the interface.
        filmEnded = false;
        const t0 = performance.now();
        glide = setInterval(() => {
            const u = Math.min(1, (performance.now() - t0) / 1400);
            put(u * u * (3 - 2 * u));
            if (u >= 1) clearInterval(glide);
        }, 16);
    };
    // Measured in a task queued from a frame callback, i.e. just after that frame's own layout:
    // the reads then cost nothing. Inside the callback they would lay out the UI's pending class
    // changes first, then the browser would lay out again for the frame's own DOM writes.
    const afterFrame = () => setTimeout(measure, 0);
    const schedule = () => {
        if (!frame) frame = requestAnimationFrame(afterFrame);
    };
    // Classes and the layout anywhere in the UI; inline styles only where they move the sheet
    // (the root's --sheet-h and the sheet's drag transform). Watching `style` on the whole
    // subtree woke this up on every time-bar thumb and tooltip write.
    let styleObs = null;
    try {
        new MutationObserver(schedule).observe(root, { attributes: true, subtree: true, attributeFilter: ['class', 'data-layout'] });
        styleObs = new MutationObserver(schedule);
        styleObs.observe(root, { attributes: true, attributeFilter: ['style'] });
    } catch { /* very old browser: window resize still works */ }
    const ro = typeof ResizeObserver === 'function' ? new ResizeObserver(schedule) : null;
    const watched = new Set();
    // The sheet exists only in the phone layout, so the set is refreshed after layout switches.
    const watch = () => {
        for (const sel of ['.panel', '.timebar', '.sheet', '.ecl']) {
            const el = root.querySelector(sel);
            if (!el || watched.has(el)) continue;
            watched.add(el);
            ro?.observe(el);
            if (sel === '.sheet') styleObs?.observe(el, { attributes: true, attributeFilter: ['style'] });
        }
    };
    watch();
    window.addEventListener('resize', schedule);
    store.subscribe((s) => s.ui.cinema, schedule);
    store.subscribe((s) => s.status.introPlaying, (on) => { filmEnded = !on && !store.get().status.reducedMotion; schedule(); });
    store.subscribe((s) => s.view.mode, schedule);
    schedule();
}

/** A world picked in the view opens its card; a phone's sheet at its peek rises to half with it. */
function showPicked(store) {
    const ui = store.get().ui;
    const raise = ui.sheet === 'peek' && document.getElementById('ui-root')?.dataset.layout === 'mobile';
    store.set({ ui: { ...ui, panel: 'details', ...(raise ? { sheet: 'half' } : {}) } }, 'click');
}

/** The world, satellite or other drawn thing of the sky under a point of the screen, or null. */
function pickDrawn({ rc, rig, snap, pick, ndc, camera }) {
    let id = null;
    try {
        const cands = R.mods.bodies?.pickCandidates?.() ?? snap.bodies.map((b) => ({ id: b.id, dirS: b.dirS }));
        id = pick?.pickDir?.(ndc, camera, cands, rc.size, 18) ?? null;
    } catch (err) {
        console.error('[main] body picking failed', err);
    }
    if (!id) {
        // Satellites (render/satellites.js): their dots on the globe, their points in sky view.
        try {
            const sv = (rig.skyBlend ?? 0) >= 0.5;
            const cands = R.mods.satellites?.pickCandidates?.(sv, camera) ?? null;
            if (cands && cands.length) {
                id = (sv ? pick?.pickDir?.(ndc, camera, cands, rc.size, 16) : pick?.pickPoint?.(ndc, camera, cands, rc.size, 16)) ?? null;
            }
        } catch (err) {
            console.error('[main] satellite picking failed', err);
        }
    }
    if (!id) {
        // Extra objects (render/extras.js: guest stars, comets, spacecraft), at their drawn places.
        try {
            const cands = R.mods.extras?.pickCandidates?.() ?? null;
            if (cands && cands.length) id = pick?.pickDir?.(ndc, camera, cands, rc.size, 16) ?? null;
        } catch (err) {
            console.error('[main] extra-object picking failed', err);
        }
    }
    return id;
}

/**
 * A click (not a drag) on the canvas: a body glyph selects it (double-click flies to it);
 * the globe in orbit view moves the observer (double-click flies closer); in sky view one goes to
 * the ground one clicks (app/step.js), and a double-click on empty sky centres it.
 */
function handleSceneClick({ store, rc, rig, snap, pick, ndc, dbl, touch }) {
    // A vantage point is a camera, not a map: nothing to pick from 1.5 million km. A double-click looks there, as in the sky.
    if (store.get().view.vantage !== 'none' || (rig.vantage ?? 'none') !== 'none') {
        if (dbl) settle(rig.centerAt?.(ndc.x, ndc.y));
        return;
    }
    const camera = rig.camera ?? rc.camera;
    if (store.get().ui.ruler && store.get().view.mode === 'sky' && R.mods.ruler) {
        rulerTap({ rc, camera, snap, pick, ndc });
        return;
    }
    if (store.get().view.mode === 'map' || (rig.mapK ?? 0) > 0) {
        handleMapClick({ store, rc, rig, snap, pick, ndc, dbl, camera });
        return;
    }
    if ((rig.systemBlend ?? 0) >= 0.5) {
        let id = null;
        // The solar-system zoom: the orrery's sprites and edge arrows; the Earth flies back home.
        try {
            id = R.mods.orrery?.pick?.(ndc.x, ndc.y) ?? null;
        } catch (err) {
            console.error('[main] orrery picking failed', err);
        }
        if (id === 'earth') settle(R.actions.setSystem?.(false));
        else if (id && isBodyId(id)) {
            R.actions.select(id);
            showPicked(store);
        }
        return;
    }
    let id = pickDrawn({ rc, rig, snap, pick, ndc, camera });
    // Deep-sky objects and catalogue stars, on the sphere (but not through the ground or a house).
    const ground = id ? null : R.walk?.look(ndc) ?? null;
    if (!id && !ground) id = pickSkyObject({ store, rc, rig, snap, pick, ndc, camera });
    if (id && isSelectionId(id)) {
        R.actions.select(id, { fly: dbl });
        showPicked(store);
        return;
    }
    if (store.get().view.mode === 'sky') {
        if (ground && !ground.wall) R.walk.tap(ground, { double: dbl, touch, shut: performance.now() - (R.ui?.shutAt ?? -1e9) < 600 });
        // Empty sky, or a house: a double-click glides there and zooms in a little (the rig ignores it mid-transition).
        else if (dbl) settle(rig.centerAt?.(ndc.x, ndc.y));
        return;
    }
    if ((rig.skyBlend ?? 0) > 0.5) return;
    let ll = null;
    try {
        ll = pick?.pickEarth?.(ndc, camera, snap.earthMatrix) ?? null;
    } catch (err) {
        console.error('[main] globe picking failed', err);
    }
    if (!ll || !Number.isFinite(ll.latDeg) || !Number.isFinite(ll.lonDeg)) return;
    if (dbl) {
        const d = Math.hypot(camera.position.x, camera.position.y, camera.position.z);
        settle(rig.flyToLatLon?.(ll.latDeg, ll.lonDeg, { distance: Math.max(1.5, Math.min(d, 2.4)) }));
        return;
    }
    R.actions.setObserver({ latDeg: ll.latDeg, lonDeg: ll.lonDeg, source: 'click' }, { fly: false, undoable: true });
}

/**
 * A tap while the ruler is on (sky view): the body under it (18 px, at its drawn place), else a
 * bright named star, else that point of the sky (unprojected, then refraction taken off, so the
 * ruler draws it back where it was tapped).
 */
function rulerTap({ rc, camera, snap, pick, ndc }) {
    const ruler = R.mods.ruler;
    const up = snap.observer.upS;
    let end = null;
    try {
        const cands = R.mods.bodies?.pickCandidates?.() ?? snap.bodies.map((b) => ({ id: b.id, dirS: b.dirS }));
        const id = pick?.pickDir?.(ndc, camera, cands, rc.size, 18) ?? null;
        if (id && isBodyId(id)) {
            const b = snap.bodies.find((x) => x.id === id);
            if (b) end = { kind: 'body', id, name: id === 'moon' ? N_('the Moon') : id === 'sun' ? N_('the Sun') : hostBodies(store0().host)[BODY_INDEX[id]].name, dir: b.dirS };
        }
        if (!end && R.catalog?.starNames?.length && store0().layers.stars !== false) {
            const stars = R.catalog.starNames.filter((s) => s.mag <= RULER_STAR_MAG);
            const sc = stars.map((s, i) => ({ id: String(i), dirS: liftByRefraction(s.dirS, up, airBend(rc.world, 1), new Float64Array(3)) }));
            const k = pick?.pickDir?.(ndc, camera, sc, rc.size, 14) ?? null;
            if (k !== null) {
                const s = stars[Number(k)];
                end = { kind: 'star', id: `star:${s.hip}`, name: s.name, dir: s.dirS };
            }
        }
        if (!end) {
            const v = new rc.THREE.Vector3(ndc.x, ndc.y, 0.5).unproject(camera).sub(camera.position).normalize();
            const app = [v.x, v.y, v.z];
            // Undo the drawn lift: the true direction whose lifted place is the tapped one.
            const dir = Float64Array.from(app), l = new Float64Array(3);
            for (let k = 0; k < 4; k++) {
                liftByRefraction(dir, up, airBend(rc.world, 1), l);
                for (let c = 0; c < 3; c++) dir[c] += app[c] - l[c];
                const n = Math.hypot(dir[0], dir[1], dir[2]) || 1;
                dir[0] /= n; dir[1] /= n; dir[2] /= n;
            }
            end = { kind: 'point', id: null, name: null, dir };
        }
    } catch (err) {
        console.error('[main] ruler tap failed', err);
        return;
    }
    R.loop.callModule(ruler, 'tap', end);
    const r = ruler.reading?.();
    if (r && r.ends === 2 && r.text) R.bus?.emit('announce', t('{from} to {to}: {text}', { from: t(r.from), to: t(r.to), text: r.text.replace(' · ', ', ') }));
    else if (r && r.ends === 1) R.bus?.emit('announce', t('From {from}: now tap a second point', { from: t(r.from) }));
}
const RULER_STAR_MAG = 3.5;
const store0 = () => R.store.get();

/** The ruler's reading changed: into ui.ruler (the UI's pill) and a label rebuild. */
function onRulerChange(r) {
    const st = R.store?.get();
    if (!st?.ui.ruler || !r) return;
    R.store.set({ ui: { ...st.ui, ruler: { ends: r.ends, from: r.from, to: r.to, deg: r.deg, text: r.text, fists: r.fists } } }, 'ruler');
    R.labelsFeed?.markDirty();
}

/**
 * A click on the flat map (once it has fully unrolled): a sub-point dot selects its body, anywhere
 * else moves the observer there (Undo, like the globe); a double click zooms in about the point.
 */
function handleMapClick({ store, rc, rig, snap, pick, ndc, dbl, camera }) {
    if ((rig.mapK ?? 0) < 0.999 || rig.tweening || !rig.mapFrame) return;
    let id = null;
    try {
        const f = rig.mapFrame;
        const cands = snap.bodies.map((b) => ({ id: b.id, posS: mapPointOfDir(f, snap.earthMatrix, b.geoDirS, new Float64Array(3)) }));
        id = pick?.pickPoint?.(ndc, camera, cands, rc.size, 14) ?? null;
    } catch (err) {
        console.error('[main] map picking failed', err);
    }
    if (id && isBodyId(id) && !dbl) {
        R.actions.select(id);
        showPicked(store);
        return;
    }
    if (dbl) {
        rig.zoomAt?.(0.5, ndc.x, ndc.y);
        return;
    }
    const ll = pick?.pickMap?.(ndc, camera, rig.mapFrame) ?? null;
    if (!ll || !Number.isFinite(ll.latDeg) || !Number.isFinite(ll.lonDeg)) return;
    R.actions.setObserver({ latDeg: ll.latDeg, lonDeg: ll.lonDeg, source: 'click' }, { fly: false, undoable: true });
}

/** Shows the selected body's apparent path (±6 months; the Moon: ±2 weeks) when the layer is on. */
function updateTrails({ store, clock, astro, loop, labelsFeed, force = false }) {
    const trails = R.mods.trails;
    if (!trails) return;
    const st = store.get();
    const id = st.selection;
    const wanted = st.layers.trails && id && id !== 'sun' && astro;
    if (!wanted) {
        trailsState.ac?.abort();
        if (trailsState.id) {
            loop.callModule(trails, 'clear');
            labelsFeed?.markDirty();
        }
        trailsState = { id: '', centerMs: NaN, ac: null };
        return;
    }
    if (!force && trailsState.id === id && Number.isFinite(trailsState.centerMs)) return;
    trailsState.ac?.abort();
    const ac = new AbortController();
    const centerMs = clock.tMs;
    const span = id === 'moon' ? TRAIL_SPAN.moon : TRAIL_SPAN.default;
    trailsState = { id, centerMs, ac };
    astro.call('path', { bodyId: id, centerMs, halfSpanDays: span.halfSpanDays, stepHours: span.stepHours }, { signal: ac.signal })
        .then((path) => {
            if (ac.signal.aborted || !path) return;
            const stations = Array.isArray(path.stations) ? path.stations : [];
            loop.callModule(trails, 'show', path, stations, bodyById(id)?.color ?? '#ffffff');
            labelsFeed?.markDirty();
            loop.invalidate();
        })
        .catch((err) => {
            if (err?.name !== 'AbortError') console.error('[main] path computation failed', err);
        });
}

// ---------------------------------------------------------------------------------------------
// Quality tiers
// ---------------------------------------------------------------------------------------------

/**
 * Applies a resolved TierCfg everywhere: renderer, modules, textures, label cap. Idempotent. A
 * tier with other shader variants is staged (makeTierSwitch); a DPR step applies at once.
 */
function applyTierCfg(cfg) {
    if (!cfg || cfg === currentCfg) return;
    if (!R.rc || !R.tierSwitch) {
        currentCfg = cfg;
        return;
    }
    settle(R.tierSwitch.request(cfg));
}

/**
 * Staged tier switches (app/tier-switch.js, hitch-free-tier-switch): drawing pauses, the modules
 * take the tier's defines and meshes and rc its post chain, every variant compiles against the
 * target it will draw into (rc.compile paced), maps decoded meanwhile upload one per task before
 * they bind, and only then the DPR changes and drawing resumes. A context lost meanwhile ends the
 * compile; drawing then waits for the restore ('context' pause).
 */
function makeTierSwitch(rc, loop, textures, texMod, cfg) {
    return createTierSwitch({
        current: cfg,
        timeoutMs: COMPILE_MAX_WAIT_MS,
        pause: () => loop.setRenderPaused(true, 'tier'),
        resume: () => {
            loop.setRenderPaused(false, 'tier');
            loop.invalidate();
        },
        stage: (next) => {
            currentCfg = next;
            try {
                rc.prepareTier(next);
            } catch (err) {
                console.error('[main] tier switch failed', err);
            }
            loop.broadcast('setQuality', next);
            syncDeepStars(next);
            if (textures && texMod?.keysForTier) {
                const keys = texMod.keysForTier(next);
                settle(textures.load([...keys.critical, ...keys.primary]));
                if (readyFlag) loadRest(next);
            }
        },
        compile: (next) => {
            const compiled = rc.compile({ paced: true });
            if (!textures) return compiled;
            // Held from here, then one per task: the re-uploads of a new anisotropy (max) before
            // the commit, the maps decoded during the compile after it (bound once uploaded).
            const uploaded = textures.holdUploads(compiled, { bind: false });
            const keys = texMod?.keysForTier?.(next);
            const list = keys ? [...keys.critical, ...keys.primary, ...keys.deferred] : null;
            // Not a mere stand-in (max: a 4096 map shown until its 8192 one is in); brc4k is also
            // max's own water mask.
            const stand = new Set(list?.map((k) => texMod.interimKeyFor?.(k)).filter(Boolean));
            const mask = texMod?.maskKeyFor?.(next);
            textures.setAnisotropy?.(next.anisotropy, list ? list.filter((k) => !stand.has(k) || k === mask) : undefined);
            return uploaded;
        },
        commit: () => rc.commitTier(),
        onError: (phase, err) => console.error(`[main] tier switch failed (${phase})`, err),
    });
}

/** How often a great map that waits looks whether its moment has come (ms). */
const GREAT_LOOK_MS = 700;
let greatJob = 0;

/**
 * What a tier loads behind the first picture. Max's great maps (core/texture-plan.js greatKeysFor) come at a moment of their
 * own: in a street once it stands, for a page needs most when a place is built and drawn for the first time; and on a phone,
 * whose browser closes a page that asks for too much, the Earth's three only when somebody goes up to the globe.
 */
function loadRest(cfg) {
    const { textures, texMod, store } = R, job = ++greatJob, great = texMod.greatKeysFor(cfg), all = [...great.globe, ...great.sky];
    settle(textures.load([...texMod.keysForTier(cfg).deferred.filter((k) => !all.includes(k)), ...texMod.LATE_KEYS]));
    const below = () => store.get().view.mode === 'sky' || (R.rig?.skyBlend ?? 0) > 0.02, building = () => below() && !R.tierSwitch?.pending && stillLoading();
    const bring = async (keys, wait) => {
        const left = keys.filter((k) => !textures.isReady(k));
        while (left.length && wait()) {
            await delay(GREAT_LOOK_MS);
            if (job !== greatJob || textMode) return;
        }
        if (!left.length) return;
        R.guard?.arm(store.get().quality.active);
        await textures.load(left);
    };
    settle(bring(great.globe, store.get().status.coarse ? below : building));
    settle(bring(great.sky, building));
}

/** The governor stepped down (DPR or tier): mirror it in the store and apply its config. */
function applyGovernorStep() {
    const gov = R.governor;
    const store = R.store;
    if (!gov || !store) return;
    const q = store.get().quality;
    if (gov.lastStep) logTier({ ...gov.lastStep, cause: 'governor' });
    if (q.active !== gov.tier) {
        store.set({ quality: { ...q, active: gov.tier } }, 'governor');
        // A tier drop is remembered for this GPU; the next visit starts there (autoStartTier).
        prefs.save('qualityLearned', learnedTierRecord(gov.tier, R.rendererString, Date.now()));
    }
    applyTierCfg(gov.config());
}

// ---------------------------------------------------------------------------------------------
// Intro
// ---------------------------------------------------------------------------------------------

/** After the fly-around, how long the way down waits for the map service's answer (ms). */
const ARRIVAL_WAIT_MS = 2500;
/** On the street the picture stands alone this long, with its caption, before the interface comes (ms). */
const ARRIVAL_HOLD_MS = 5200;
/** … who has followed a link has come for its view, and gets the interface sooner. */
const LINK_HOLD_MS = 1500;

/**
 * Can the opening end on the street here? The sky view must have its surroundings, and the map service must answer:
 * nobody is taken down into an empty plain.
 */
async function canArrive(st) {
    const g = R.mods.ground;
    if (R.env.saveData || !g?.prepare || !st.layers.landscape || st.host.id !== 'earth') return false;
    return placeAnswers(st.observer);
}

/** The street is there, or will not come. */
const placeSettled = () => { const s = R.mods.ground?.scenery?.state; return s !== 'loading' && s !== 'off'; };

/**
 * Plays the opening (or a replay): space, the beams, then down to the street (app/intro.js). Any pointer, wheel or
 * key input takes it to its end at once. `preRoll` (the first visit, started as the loader fades) holds the opening
 * pose until it is gone; `arriveP`: canArrive's answer, already asked for.
 * `flight`: only the way down, to the view of the link one has followed ({cam}: the address's, or null).
 * @param {{force?:boolean, preRoll?:boolean, arriveP?:Promise<boolean>|null, flight?:{cam:any}|null}} [opts]
 */
async function runIntro({ force = false, preRoll = false, arriveP = null, flight = null } = {}) {
    const store = R.store;
    const rig = R.rig;
    if (!store || !rig || introAbort) return 'busy';
    if (store.get().status.reducedMotion && !force) return 'unavailable';
    if (store.get().view.vantage !== 'none') {
        // The intro writes the camera itself: leave a vantage point at once (a cut home).
        try { settle(rig.setVantage?.('none', { animate: false })); } catch { /* the intro takes over anyway */ }
        store.set({ view: { ...store.get().view, vantage: 'none' } }, 'intro');
    }
    if (store.get().view.mode !== 'orbit') {
        store.set({ view: { ...store.get().view, mode: 'orbit' } }, 'intro');
    }
    // Likewise out of the solar-system zoom, at once.
    if (rig.system) {
        try { settle(rig.setSystem?.(false, { animate: false })); } catch { /* the intro takes over anyway */ }
    }
    const ac = new AbortController();
    introAbort = ac;
    const bus = R.bus;
    const skip = () => {
        if (ac.signal.aborted) return;
        ac.abort();
        bus?.emit('intro', 'skip');
        // The interface is there at once; the camera needs a moment more.
        store.set({ status: { introPlaying: false } }, 'intro');
    };
    const opts = { capture: true, passive: true };
    window.addEventListener('pointerdown', skip, opts);
    window.addEventListener('wheel', skip, opts);
    window.addEventListener('keydown', skip, { capture: true });
    store.set({ status: { ...store.get().status, introPlaying: true } }, 'intro');
    bus?.emit('intro', 'start');
    arriveP ??= canArrive(store.get()).catch(() => false);
    // The street's code and shaders (ready already on a first visit), and the place itself once the map answers.
    if (!flight) R.mods.ground?.prepare?.();
    arriveP.then((ok) => { R.landing = ok && introAbort === ac; });
    let result = 'unavailable';
    const preRollMs = preRoll ? INTRO_TIMING.preRollMs : 0;
    try {
        if (flight) {
            try {
                settle(R.mods.beams?.launch?.({ staggerMs: 60 }));
                settle(R.mods.pin?.drop?.());
            } catch { /* cosmetic */ }
            await delay(preRollMs);
            result = 'done';
        } else result = await Promise.race([
            playIntro({
                rig, beams: R.mods.beams, pin: R.mods.pin, snap: R.loop.snap,
                reducedMotion: false, signal: ac.signal, labelsFeed: R.labelsFeed, preRollMs, bus,
            }),
            delay(9000 + preRollMs).then(() => 'timeout'),
        ]);
        if (await withTimeout(arriveP, ARRIVAL_WAIT_MS) && store.get().view.mode === 'orbit' && !store.get().ui.tour) {
            const r = await playDescent({
                rig, pace: R.pace, bus, signal: ac.signal, ready: placeSettled, ms: flight ? DESCENT.linkMs : DESCENT.ms,
                start: () => {
                    if (flight) prefs.save('introSeen', true);
                    if (flight?.cam) R.nextLook = { azDeg: flight.cam.azDeg, altDeg: flight.cam.altDeg, fovDeg: flight.cam.fovDeg };
                    store.set({ view: { ...store.get().view, mode: 'sky' } }, 'intro');
                },
            });
            if (r === 'landed') await Promise.race([delay(flight ? LINK_HOLD_MS : ARRIVAL_HOLD_MS), new Promise((resolve) => ac.signal.addEventListener('abort', resolve, { once: true }))]);
        }
    } catch (err) {
        console.error('[main] intro failed', err);
    } finally {
        window.removeEventListener('pointerdown', skip, opts);
        window.removeEventListener('wheel', skip, opts);
        window.removeEventListener('keydown', skip, { capture: true });
        if (!ac.signal.aborted && result === 'timeout') ac.abort();
        introAbort = null;
        R.landing = false;
        if (flight) R.flyIn = null;
        R.labelsFeed?.endIntro?.();
        store.set({ status: { ...store.get().status, introPlaying: false } }, 'intro');
        bus?.emit('intro', 'done');
        prefs.save('introSeen', true);
        R.loop?.invalidate();
    }
    return result;
}

// ---------------------------------------------------------------------------------------------
// Debug overlay (?debug=1 or the Backquote shortcut via actions.toggleDebug)
// ---------------------------------------------------------------------------------------------

async function setDebug(on) {
    if (on && !debugOverlay && !debugLoading && R.rc) {
        debugLoading = true;
        try {
            const mod = await import('./render/debug.js');
            debugOverlay = mod.createDebugOverlay(R.rc, document.body);
            R.loop.setDebug(debugOverlay);
        } catch (err) {
            console.error('[main] debug overlay unavailable', err);
        } finally {
            debugLoading = false;
        }
    } else if (!on && debugOverlay) {
        try { debugOverlay.dispose?.(); } catch { /* ignore */ }
        debugOverlay = null;
        R.loop.setDebug(null);
    }
    return !!debugOverlay;
}

function toggleDebug() {
    settle(setDebug(!debugOverlay));
    return !debugOverlay;
}

// ---------------------------------------------------------------------------------------------
// Hash changes after boot (user edits the address bar or follows an in-page link)
// ---------------------------------------------------------------------------------------------

function applyHash(p) {
    const { store, clock, actions } = R;
    if (!p || !store) return;
    // Another language (the hash's own, this visit only, §12 'Choosing'): the page is built in
    // one, so it reloads with the address bar's hash; nothing is saved.
    if (p.lang && Object.hasOwn(LOCALES, p.lang) && p.lang !== locale()) {
        location.reload();
        return;
    }
    // A link opened during a tour ends it first (restoring the state it found), then applies.
    R.tours?.stop('link');
    const rm = store.get().status.reducedMotion;
    if (p.observer) actions.setObserver({ ...p.observer, source: 'url' }, { fly: true });
    if (p.observer2) actions.setObserver2?.({ ...p.observer2, source: 'url' });
    if (Number.isFinite(p.rate) || Number.isFinite(p.tMs)) clock.setRate(p.rate ?? 1);      // (an address without a pace means the real one)
    if (Number.isFinite(p.tMs)) {
        clock.setTime(p.tMs, { animateMs: rm ? 0 : 1200 });
        if (p.playing === true && !timeClamped(p)) clock.play();
        else clock.pause();
    } else if (p.live === true) {
        clock.goLive({ animateMs: rm ? 0 : 900 });
    } else if (p.playing === false) {
        clock.pause();
    } else if (p.playing === true) {
        clock.play();
    }
    if (p.view) actions.setViewMode(p.view);
    // (After the place and the view: a new place starts on the ground.)
    store.set({ view: { eyeM: (store.get().view.mode === 'sky' && p.eyeM) || EYE_M.min } }, 'url');
    if (isAway(p.host)) {
        store.set({ host: { ...DEFAULT_STATE.host, ...p.host, at: hostAt(p.host) }, view: { mode: 'sky', vantage: 'none', track: 'none' } }, 'url');
        // (A look of the link's own, set below, is to stay; without one the view is composed.)
        if (p.cam) R.hostP?.then((w) => w.keepLook());
    } else if (isAway(store.get().host)) store.set({ host: { id: 'earth' } }, 'url');
    if (typeof p.earthLock === 'boolean') actions.setEarthLock(p.earthLock);
    if (p.selection !== undefined) actions.select(p.selection);
    actions.setTracking?.(p.track ?? 'none');
    if (p.layers) store.set({ layers: { ...store.get().layers, ...p.layers } }, 'url');
    // Weather by name; an address without one means the real weather, as everywhere: absent is the default.
    if (!p.invalid?.includes('wx')) actions.setWeatherTaste?.(p.wx ?? 'real');
    if ((p.wx ?? 'real') !== 'real') store.set({ layers: { weather: true } }, 'url');
    if (p.quality) actions.setQuality(p.quality);
    if (p.skyDark) actions.setSkyDark(p.skyDark);
    if (p.aurora) actions.setAuroraActivity(p.aurora);
    if (p.cam && R.rig) {
        R.keepLook?.();
        try { R.rig.setView?.(p.cam); } catch (err) { console.error('[main] camera from link failed', err); }
        actions.scopeFromLink?.(p.cam);
    }
    // After the view and camera: a vantage keeps `cam` as its way back (absent: back to the globe).
    actions.setVantage?.(p.view === 'sky' || p.view === 'map' ? 'none' : p.vantage ?? 'none');
    if (typeof p.debug === 'boolean') settle(setDebug(p.debug));
    if (p.panel) {
        const ui = store.get().ui;
        store.set({ ui: { ...ui, panel: p.panel, sheet: ui.sheet === 'peek' ? 'half' : ui.sheet } }, 'url');
        if (p.reveal) R.ui?.openPanel(p.panel, { reveal: p.reveal });
    }
    if (R.bus) reportHashProblems(p, R.bus);
    if (p.tour) settle(startTour(p.tour));
}

/**
 * The installed app's launches (manifest.webmanifest launch_handler 'focus-existing'): a shortcut
 * (Sky view, Events) or link opened while the app runs focuses this window instead of a new one,
 * and its URL arrives here; its hash is applied like a hand-edited one. The first launch is this
 * page's own (already applied at boot) and is skipped.
 * @param {string} bootHref
 */
function bindLaunchQueue(bootHref) {
    const q = /** @type {any} */ (window).launchQueue;
    if (!q || typeof q.setConsumer !== 'function') return;
    let first = true;
    try {
        q.setConsumer((params) => {
            const url = String(params?.targetURL || '');
            const own = first && url === bootHref;
            first = false;
            let hash = '';
            try { hash = url && !own ? new URL(url).hash : ''; } catch { hash = ''; }
            if (hash.length <= 1) return;
            const p = parseHash(hash);
            // Another language reloads (applyHash): the link's hash goes to the address bar first,
            // and its hashchange applies it.
            if (p.lang && p.lang !== locale()) location.hash = hash;
            else applyHash(p);
        });
    } catch { /* launch handling is a courtesy */ }
}

// ---------------------------------------------------------------------------------------------
// Guided tours (js/app/tours.js, loaded on the first tour)
// ---------------------------------------------------------------------------------------------

let toursModP = null;

/**
 * Starts guided tour `id` (core/tour-catalog.js); a running intro yields to it.
 * @param {string} id
 * @returns {Promise<boolean>} true once it plays
 */
async function startTour(id) {
    if (!R.store || !isTourId(id)) return false;
    introAbort?.abort();
    toursModP ??= import('./app/tours.js');
    let mod;
    try {
        mod = await toursModP;
    } catch (err) {
        toursModP = null;
        console.error('[main] guided tours unavailable', err);
        R.bus?.emit('toast', { message: t('The tour could not be loaded.'), kind: 'warn' });
        return false;
    }
    R.tours ??= mod.createTourRunner({
        store: R.store, bus: R.bus, clock: R.clock, actions: R.actions, astro: R.astro, win: window,
        getRig: () => (textMode ? null : R.rig), getSnap: () => R.loop?.snap ?? null,
    });
    return R.tours.start(id);
}

// ---------------------------------------------------------------------------------------------
// 'Point at the sky' (js/camera/aim.js, loaded on first use; actions.pointAtSky asked iOS first)
// ---------------------------------------------------------------------------------------------

let aimModP = null;
/** Align picks the body or star nearest the centre within this angle (the compass may be 15° out). */
const ALIGN_MAX_DEG = 35;
const AIM_STOP_TOASTS = Object.freeze({
    idle: N_('Stopped following the phone after 2 minutes without movement.'),
    track: N_('Stopped following the phone: tracking holds the view now.'),
    nodata: N_("This device doesn't report which way it is pointing."),
    unsupported: N_("This browser can't read the phone's orientation."),
});

/**
 * Starts following the phone in sky view: tracking and a long exposure end, ui.aim is set, and the
 * rig's look then comes from the sensors. Resolves true on the first reading.
 * @returns {Promise<boolean>}
 */
async function startAim() {
    const store = R.store, rig = R.rig;
    if (!store || !rig || textMode) return false;
    aimModP ??= import('./camera/aim.js');
    let mod;
    try {
        mod = await aimModP;
    } catch (err) {
        aimModP = null;
        console.error('[main] pointing unavailable', err);
        R.bus?.emit('toast', { message: t("Pointing at the sky couldn't load."), kind: 'warn' });
        return false;
    }
    R.aim ??= mod.createAim({ rig, wake: R.wake, offsetDeg: Number(prefs.load('aimOffset', 0)) || 0, onStop: (reason) => onAimStop(reason) });
    if (R.aim.active) return true;
    const st = store.get();
    if (st.view.mode !== 'sky') return false;
    if ((st.view.track ?? 'none') !== 'none') store.set({ view: { ...st.view, track: 'none' } }, 'aim');
    if (st.ui.expose) R.actions?.expose?.(null);
    store.set({ ui: { ...store.get().ui, aim: { source: 'starting', offsetDeg: R.aim.offsetDeg, aligned: null } } }, 'aim');
    const res = await R.aim.start();
    if (res !== 'ok') {
        if (res === 'unsupported') onAimStop('unsupported');
        return false;
    }
    store.set({ ui: { ...store.get().ui, aim: { source: R.aim.source, offsetDeg: R.aim.offsetDeg, aligned: null } } }, 'aim');
    R.bus?.emit('announce', t('Pointing at the sky: move the phone to look around. Directions are approximate.'));
    return true;
}

/** The aim stopped (by the user, idle, a hidden page, leaving sky view, no sensor). */
function onAimStop(reason) {
    const st = R.store?.get();
    if (st?.ui.aim) R.store.set({ ui: { ...st.ui, aim: null } }, 'aim');
    const msg = AIM_STOP_TOASTS[reason];
    if (msg) R.bus?.emit('toast', { message: t(msg), kind: 'info' });
    else if (reason === 'user') R.bus?.emit('announce', t('Stopped following the phone'));
}

/**
 * 'Align': the selected body, or the brightest-looking thing nearest the centre (the Moon, a bright
 * planet, a bright star by night; never the Sun or a body beside it), is taken to be where the phone points. The
 * azimuth offset is saved for next time.
 * @returns {string|null} the name aligned on
 */
function alignAim() {
    const aim = R.aim, snap = R.loop?.snap, store = R.store;
    if (!aim?.active || !snap || !store) return null;
    const look = aim.look;
    const sel = store.get().selection;
    const refs = guideRefs(snap, null);
    const sb = sel && sel !== 'sun' ? snap.bodies.find((b) => b.id === sel) : null;
    if (sb && sb.above && seeNow(sb, snap) !== 'glare' && !refs.some((r) => r.id === sel)) refs.push({ id: sel, name: bodyById(sel).name, azDeg: sb.azDeg, altDeg: sb.altDeg, mag: sb.mag });
    let best = null, bestSep = ALIGN_MAX_DEG;
    for (const r of refs) {
        // The selection wins ties: it is what the user is looking for.
        const sep = separationDeg(look.azDeg, look.altDeg, r.azDeg, r.altDeg) * (r.id === sel ? 0.6 : 1);
        if (sep < bestSep) { bestSep = sep; best = r; }
    }
    if (!best) {
        R.bus?.emit('toast', { message: t('Point the phone at the Moon, a bright planet or a bright star, centre it, then tap Align.'), kind: 'info' });
        return null;
    }
    const off = aim.align(best.azDeg);
    try { prefs.save('aimOffset', Math.round(off * 10) / 10); } catch { /* storage is optional */ }
    const ui = store.get().ui;
    if (ui.aim) store.set({ ui: { ...ui, aim: { ...ui.aim, offsetDeg: off, aligned: best.name } } }, 'aim');
    const body = t(best.name);
    const deg = `${off < 0 ? '−' : '+'}${Math.abs(Math.round(off))}°`;
    R.bus?.emit('toast', { message: t('Aligned on {body}: the compass is corrected by {deg}.', { body, deg }), kind: 'info', timeoutMs: 3500 });
    R.bus?.emit('announce', t('{body} centred: directions aligned', { body: body.charAt(0).toUpperCase() + body.slice(1) }));
    return best.name;
}

// ---------------------------------------------------------------------------------------------
// Idle extras
// ---------------------------------------------------------------------------------------------

/**
 * One almanac push at boot (SPEC §E.8 step 10): rise/set for the next day, twilight, tonight's
 * verdicts, the scrubber's sun-altitude series and the next year of events, all from the worker.
 * The UI keeps these fresh for the simulated time itself and treats this as a head start.
 */
async function pushAlmanac({ store, bus, clock, astro }) {
    if (!astro?.call) return;
    const o = store.get().observer;
    const observer = { latDeg: o.latDeg, lonDeg: o.lonDeg, elevM: o.elevM || 0 };
    const now = clock.tMs;
    const half = scrubSpanMs(clock.rate);
    const ids = BODIES.map((b) => b.id);
    const [riseSet, twilight, tonight, sun] = await Promise.allSettled([
        astro.call('riseSet', { bodyIds: ids, observer, fromMs: now, toMs: now + 26 * 3600e3 }),
        astro.call('twilight', { observer, nearMs: now }),
        astro.call('tonight', { observer, nearMs: now }),
        astro.call('sunSeries', { observer, fromMs: now - half, toMs: now + half, n: 96 }),
    ]);
    const val = (r) => (r.status === 'fulfilled' ? r.value : null);
    bus.emit('almanac', {
        riseSet: val(riseSet), twilight: val(twilight), tonight: val(tonight),
        sunSeries: val(sun) ? { fromMs: now - half, toMs: now + half, values: val(sun) } : null,
    });
    try {
        const list = await astro.call('events', {
            observer, fromMs: now - 2 * 864e5, days: 367, tz: o.tz || undefined, hour12: !!store.get().display?.hour12,
        });
        if (Array.isArray(list)) bus.emit('events', list);
    } catch (err) {
        if (err?.name !== 'AbortError') console.error('[main] event search failed', err);
    }
}

/**
 * The service worker (app/sw-client.js, loaded now): registered on https hosts or with `#sw=1`,
 * the "A new version is ready" toast, and `__app.sw`. The first visit loaded everything before the
 * worker existed, so it is handed those URLs (sw.js keeps only this version's same-scope files).
 */
function registerServiceWorker() {
    if (!('serviceWorker' in navigator)) return;
    import('./app/sw-client.js')
        .then(({ createSwClient }) => {
            R.sw = createSwClient({
                nav: navigator, win: window, bus: R.bus, secure: window.isSecureContext === true,
                loc: { protocol: location.protocol, hostname: location.hostname, hash: BOOT_HASH },
                urls: () => performance.getEntriesByType('resource').map((e) => e.name),
            });
            return R.sw.start();
        })
        .catch(() => { /* offline support is a bonus */ });
}

// ---------------------------------------------------------------------------------------------
// Go
// ---------------------------------------------------------------------------------------------

boot().catch((err) => {
    console.error('[main] boot failed', err);
    if (R.ui && R.store) {
        // The panels work: keep them, explain the missing globe. Never a blank screen.
        try {
            enterTextMode('context-failed');
            return;
        } catch { /* fall through to the fatal screen */ }
    }
    showFatal(err);
});
