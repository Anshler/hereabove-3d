/**
 * The sound of the place (audio/soundscape.js), on unless somebody switches it off (display.sound, remembered). A browser
 * plays nothing before a click or a key, so the first one starts it, and only then is it loaded. Heard only in the sky view on Earth, silent while the page is hidden.
 *
 * The scene follows the snapshot (hour, season), the weather, the eye's height and how built up the surroundings are.
 *
 * @module app/sound
 */
import { basePlace } from '../core/store.js';
import { GUSTS } from '../core/gusts.js';

/** At least this long between two changes of the scene (ms). */
const STEP_MS = 700;

/**
 * What the soundscape needs to know of the moment. Pure.
 * @param {{snap:any, weather:any, eyeM:number, counts:any, monthLocal:number}} s counts: the surroundings' (ground.scenery)
 */
export function soundScene({ snap, weather: w, eyeM, counts: c, monthLocal }) {
    const lat = snap?.observer?.latDeg ?? 45, urban = c ? Math.min(1, (c.buildings ?? 0) / 1400) : 0.4;
    return {
        sunAltDeg: snap?.observer?.sunAltDeg, eyeM, urban,
        green: Number.isFinite(c?.trees) ? Math.min(1, c.trees / 900) : 1 - 0.65 * urban,
        water: Number.isFinite(c?.waterM) ? Math.min(1, Math.max(0, 1 - c.waterM / 160)) : 0,
        // Surf (render/sea.js): it carries far, and more the higher it breaks.
        surf: c?.surf ? Math.min(1, 0.8 * Math.sqrt(c.surf.hs)) / (1 + (c.surf.m / 140) ** 2) : 0, waveS: c?.surf?.t ?? 8,
        // In the tropics it is always summer; in the south, half a year later.
        month: Math.abs(lat) < 20 ? 6.5 : lat < 0 ? (monthLocal + 6) % 12 : monthLocal,
        ...(w ? { windMs: w.windMs, rainMmH: w.rainMmH, tempC: w.tempC, snow: Math.min(1, w.snowDepthM / 0.08 + w.snowCmH), fog: Number.isFinite(w.visM) ? Math.min(1, Math.max(0, (2600 - w.visM) / 2200)) : 0 } : { rainMmH: 0, snow: 0, fog: 0 }),
    };
}

/**
 * @param {{store:any, bus:any, getSnap:()=>any, getScenery:()=>any, win?:any, load?:()=>Promise<any>, onError?:(err:any)=>void}} deps
 * @returns {{ask(on:boolean):void, readonly on:boolean}} ask: call inside the click or key that switched it
 */
export function bindSound({ store, bus, getSnap, getScenery, win = window, load = () => import('../audio/soundscape.js'), onError = () => {} }) {
    let scape = null, loading = null, armed = false, weather = null, eyeM = store.get().view.eyeM, last = -Infinity, late = 0;
    const doc = win.document;
    const wanted = () => { const s = store.get(); return s.display.sound && s.view.mode === 'sky' && s.host.id === 'earth' && s.status.webgl !== false; };

    /** May the page make a sound? (Not every key and no made-up click counts for a browser; one that does not say is asked.) */
    const may = () => win.navigator?.userActivation?.hasBeenActive ?? true;
    const touched = () => { if (may()) return sync(); };

    function feed(soon = false) {
        if (!scape?.on) return;
        const wait = last + (soon ? 120 : STEP_MS) - performance.now();
        clearTimeout(late);
        if (wait > 0) { late = setTimeout(feed, wait); return; }
        last = performance.now();
        const snap = getSnap();
        scape.setScene(soundScene({ snap, weather, eyeM, counts: getScenery()?.counts, monthLocal: new Date(snap?.tMs ?? Date.now()).getUTCMonth() }));
    }
    async function sync() {
        const s = store.get();
        if (!wanted()) { if (scape?.on) scape.stop(); return; }
        try {
            scape ??= await (loading ??= load().then((m) => m.createSoundscape({ gusts: GUSTS, clock: () => performance.now() / 1000 })));
        } catch (err) { loading = null; onError(err); return; }
        if (!wanted() || scape.on) return;
        scape.setMusic(s.display.music);
        scape.setVolume(s.display.volume / 100);
        // (Without a click yet, the browser may leave this hanging: the next one tries again.)
        arm(true);
        if (await scape.start()) {
            arm(false);
            if (!wanted()) { scape.stop(); return; }
            last = -Infinity;
            feed();
        }
    }
    function arm(on) {
        if (on === armed) return;
        armed = on;
        for (const k of ['click', 'keydown']) win[on ? 'addEventListener' : 'removeEventListener'](k, touched, { capture: true, passive: true });
    }

    store.subscribe((s) => `${s.display.sound}|${s.view.mode}|${s.host.id}`, () => {
        const want = wanted();
        if (want && !scape?.on) arm(true);
        if (want ? may() : scape) sync();      // (whoever has clicked on the way here hears it at once)
    });
    store.subscribe((s) => s.display.music, (v) => scape?.setMusic(v));
    store.subscribe((s) => s.display.volume, (v) => scape?.setVolume(v / 100));
    bus.on('weather', (w) => { weather = w; feed(true); });
    // (Lightning: render/storm.js. The thunder takes its time.)
    bus.on('flash', (f) => { if (scape?.on) scape.thunder(f); });
    store.subscribe((s) => { const o = basePlace(s.observer); return `${o.latDeg}|${o.lonDeg}|${s.view.wx}`; }, () => scape?.hushThunder?.());
    // (A step: app/step.js. Whoever left on his way arrives nowhere.)
    bus.on('walk', (e) => scape?.step?.(e.left ? 'off' : e.phase));
    bus.on('eye', (e) => { eyeM = e.eyeM; feed(true); });
    bus.on('readout', () => { if (performance.now() - last > 2500) feed(); });
    doc?.addEventListener?.('visibilitychange', () => scape?.hush(doc.hidden));
    if (wanted()) arm(true);
    return { ask(on) { if (on) sync(); }, get on() { return !!scape?.on; } };
}
