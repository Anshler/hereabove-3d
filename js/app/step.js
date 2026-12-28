/**
 * Steps in the sky view: a click on the ground, or a key, and one goes there. What one sees of it is render/steps.js (`ground.steps`); this module says when.
 *
 *  - The charge. A light runs round the spot for one second at least, and up to two while the place there is still being built; then one goes, ready or not. One step at a time.
 *    A click on that light, Esc, leaving the street, another place, the interface called back, a hidden tab or a lost context call it off, and one stays.
 *  - Once under way one arrives. Whatever interrupts that (the globe, Mars, the surroundings switched off) leaves one on the new spot; only another place chosen meanwhile is stronger.
 *  - Whoever clicks in haste means "go", not "stay": only a click after a pause calls the light off.
 *  - The observer moves in the frame in which the new place takes the old one's (or, if that could not be had, on arrival): `walkedTo` keeps who he is.
 *  - What stands before the ground wins: a world, a satellite, the interface; main.js asks for those first.
 *
 * Loaded by main.js with the first whole street, nothing of it before. At rest it does nothing: it hears of the pointer only while there is ground to go to and the interface shows it.
 *
 * @module app/step
 */
import { canWalk } from '../core/store.js';
import { normalizeObserver, NOWHERE } from './actions.js';
import { homeNear } from '../core/url-state.js';
import { distanceKm } from '../geo/coords.js';
import { latLonToOffset, offsetToLatLon } from '../geo/stepping.js';
import { t, N_ } from '../core/i18n.js';

/** The light runs so long (ms) at least, and at most, ready or not. */
export const LEAST_MS = 1000, MOST_MS = 2000;
/** Ready at last, the light runs out its round no faster than one in this time (ms). */
const SPRINT_MS = 380;
/** Longer than the longest way: whoever has left the street on his way has moved by then (ms). */
const LEFT_MS = 1500;
/** The key goes so far (m). */
export const AHEAD_M = 15;
/** So far (m) from where the walk began the place keeps its name; so far it keeps its almanac, weather and events. */
export const NAMED_M = 300, BASE_M = 1000;
/** Clicks that follow each other this fast (ms) are one. */
const HASTE_MS = 600;
/** A press that moves farther than this (px) turns the view (camera/rig.js CLICK_PX). */
const DRAG_PX = 6;

/** The way there takes so long (ms). */
export const goMs = (dist) => Math.min(1200, 700 + 5 * dist);

/**
 * How far the light has run, 0…1: as far as the place is done, but no faster than a round in a second. Where it waits for the place it goes on slowly, so as to be round after two.
 * @param {number} k how far it was @param {number} ms since the click @param {number} dt since the last look (ms) @param {number} ready 0…1
 */
export function chargeAt(k, ms, dt, ready) {
    if (ms >= MOST_MS) return 1;
    return Math.min(1, Math.max(k + (1 - k) * dt / (MOST_MS - ms + dt), Math.min(ms / LEAST_MS, ready, k + dt / SPRINT_MS)));
}

/**
 * Is a click on the light that is running? As one sees it: within the ring (render/steps.js ringR), or `slack` (radians) beside it. (Along the way it lies flat: some metres are a hair.)
 * @param {{e:number, n:number, dist:number}} a where the click meets the ground @param {{e:number, n:number, dist:number}} ring @param {number} eyeM
 */
export function onRing(a, ring, eyeM, slack) {
    const along = a.dist - ring.dist, side = Math.sqrt(Math.max((a.e - ring.e) ** 2 + (a.n - ring.n) ** 2 - along ** 2, 0)) / Math.max(Math.min(a.dist, ring.dist), 1);
    return Math.hypot(side, eyeM * (1 / Math.max(a.dist, 0.5) - 1 / ring.dist)) < Math.max(1.3 * (0.42 + 0.026 * ring.dist) / ring.dist, slack);
}

/**
 * The observer after a step: the same one at the very spot. His name, country and time zone are those of the place where the walk began (`from`), also when he comes back to it; more than
 * NAMED_M from there the offline cities are asked, as for a click on the globe. A kilometre on, the walk begins anew here (core/store.js basePlace).
 * @param {any} o Observer @param {{lat:number, lon:number}} spot @param {{cities?:any, tz?:any}} [services] @param {any} [home] where in the street the walk began (site.home)
 */
export function walkedTo(o, spot, services = {}, home = null) {
    const from = o.from ?? o, m = 1000 * distanceKm(from.latDeg, from.lonDeg, spot.lat, spot.lon), at = { latDeg: spot.lat, lonDeg: spot.lon };
    let who = from;
    if (m > NAMED_M) {
        const near = normalizeObserver({ ...at, elevM: from.elevM, source: from.source }, services);
        if (near.name) who = near;                          // (no city near, or no list yet: the old name is better than none)
    }
    return { ...NOWHERE, ...who, ...at, spot: true, from: m > BASE_M ? null : from, home: homeNear(home, spot.lat, spot.lon) };
}

/**
 * The rules, without a browser: idle → charge → glide → settle → idle.
 * @param {{steps:any, may:()=>boolean, here:()=>any, who?:()=>any, stand:(spot:{lat:number, lon:number})=>void, tell?:(phase:string, data?:any)=>void, eyeM?:()=>number,
 *   now?:()=>number, raf?:(fn:()=>void)=>void}} o
 *   steps: ground.steps · may: can a step begin, or go on charging? · here: the observer who is shown in the street, null while no street is (a new one: another place was chosen) · who: the observer, in the street or not ·
 *   stand: he stands there from now on (here() is a new one then) · tell: 'charge' {hit}, 'off' {why}, 'go', 'there' {ok, late}
 */
export function createWalk({ steps, may, here, who = here, stand, tell = () => {}, eyeM = () => 1.7, now = () => performance.now(), raf = (fn) => requestAnimationFrame(fn) }) {
    let state = 'idle', go = null, stood = null, next = null;
    /** One stands there now. (A place that came late says so once more.) */
    function put(spot) {
        stand(spot);
        stood = here();
        if (go) go.stood = true;
    }
    // (Somebody has chosen another place since: his.)
    steps.onSwap = (spot) => { const o = here(); if (o && (o === go?.from || o === stood)) put(spot); };
    const over = () => { state = 'idle'; go = null; };
    /** The way is over: where one went one stands now, unless he has been taken elsewhere. */
    function done(g, ok, late = false) {
        if (!g.stood && who() === g.from) put(g.spot);
        const left = here() === null;
        over();
        tell('there', left ? { ok: false, left } : { ok, late });
        after();
    }
    /** Whoever waited for that. */
    function after() { const f = next; next = null; f?.(); }

    /** Calls a charging light off. @param {string} [why] @returns {boolean} there was one */
    function off(why = 'user') {
        if (state !== 'charge') return false;
        over();
        steps.cancel();
        tell('off', { why });
        return true;
    }

    function tick() {
        const g = go;
        if (!g) return;
        const at = here(), ms = now();
        if (state === 'charge') {
            // (steps.busy: whoever draws the street has let go of it.)
            if (at !== g.from || !may() || steps.busy === 'idle') { off('gone'); return; }
            g.k = chargeAt(g.k, ms - g.t0, ms - g.last, steps.ready);
            g.last = ms;
            steps.charge(g.k);
            if (g.k >= 1) leave(g);
        } else if (at === null) {
            // (The picture leaves the street while he still walks in it: he moves when he is there, or it would be built anew about him in plain sight.)
            g.left ??= ms;
            if (state === 'settle' || ms - g.left > LEFT_MS) { done(g, false); return; }
        } else if (at !== g.from && at !== stood) { over(); tell('off', { why: 'gone' }); after(); return; }
        if (go === g) raf(tick);
    }
    function leave(g) {
        state = 'glide';
        tell('go');
        Promise.resolve(steps.go(goMs(g.hit.dist))).then(() => {
            if (go !== g) return null;
            state = 'settle';
            return steps.arrive();
        }).then((r) => { if (go === g) done(g, !!r?.ok, !!r?.late); });
    }

    return {
        get state() { return state; },
        /** Where one is going, or null. */
        get goal() { return go?.hit ?? null; },
        /**
         * To the spot a look has met.
         * @param {any} hit steps.look's or steps.ahead's; it is copied
         * @param {number} [slack] a click this near (radians) to the running light means it; none: a key, which never calls it off
         * @param {boolean} [haste] it came right after another: the light it hits goes on
         * @returns {'go'|'no'|'busy'|'off'|null} null: nobody can go anywhere now
         */
        take(hit, slack = NaN, haste = false) {
            if (state === 'charge' && onRing(hit, go.hit, eyeM(), slack)) { if (haste) return 'busy'; off(); return 'off'; }
            if (state !== 'idle' || steps.busy !== 'idle') { steps.flash(slack >= 0 ? hit : go?.hit ?? hit, false); return 'busy'; }
            if (!may() || !steps.can) return null;
            const spot = hit.open ? steps.begin(hit) : null;
            if (!spot) { steps.flash(hit, false); return 'no'; }
            go = { hit: { ...hit }, spot, from: here(), t0: now(), last: now(), k: 0, stood: false };
            state = 'charge';
            tell('charge', { hit: go.hit });
            raf(tick);
            return 'go';
        },
        off,
        /** Puts something off until he who is on his way is there. @param {() => void} fn @returns {boolean} false: nobody is, and nothing is called */
        after(fn) { if (state !== 'glide' && state !== 'settle') return false; next = fn; return true; },
    };
}

const WAYS = [N_('north'), N_('north-east'), N_('east'), N_('south-east'), N_('south'), N_('south-west'), N_('west'), N_('north-west')];
/** '15 m', 'north-east' of a way so far east and north. */
const wayWords = (e, n) => ({ distance: t('{n} m', { n: Math.round(Math.hypot(e, n)) }), direction: t(WAYS[Math.round(Math.atan2(e, n) / (Math.PI / 4) + 8) % 8]) });

/**
 * The walk in the app: the pointer, the words, the place.
 * @param {{store:any, bus:any, steps:any, canvas:any, rig:any, cities?:any, tz?:any, taken?:(ndc:{x:number, y:number})=>boolean, may?:()=>boolean, persist?:(o:any)=>void, keepLook?:()=>void, retry?:()=>void,
 *   radPerPx?:()=>number, onContextLost?:(fn:()=>void)=>void, root?:any, doc?:any, now?:()=>number, raf?:(fn:()=>void)=>void}} deps
 *   taken: something of the sky there would be picked · may: nothing else forbids it (a recording) · persist: keeps the place for the next visit · keepLook: the view is not turned at the new place ·
 *   retry: asks for the place about the spot he stands on, which the step could not have · root: the interface's (its layout)
 */
export function bindWalk({ store, bus, steps, canvas, rig, cities = null, tz = null, taken = () => false, may = () => true, persist = () => {}, keepLook = () => {}, retry = () => {}, radPerPx = () => 0.0015, onContextLost = () => {},
    root = null, doc = globalThis.document, now = () => performance.now(), raf = (fn) => requestAnimationFrame(fn) }) {
    const say = (text) => bus.emit('announce', text);
    let told = false, began = null, missed = false, clicked = -Infinity;
    /** Where one really stands: a place opens at the finest spot near by, up to 110 m from the one its name belongs to. */
    const standsAt = () => { const w = steps.walk, o = store.get().observer; return w?.place?.at ? { ...offsetToLatLon(w.place.at, w.eye.x, w.eye.y), mpp: w.place.at.mpp } : { lat: o.latDeg, lon: o.lonDeg }; };

    const walk = createWalk({
        steps, now, raf, eyeM: () => store.get().view.eyeM, may: () => canWalk(store.get()) && may(),
        here() { const s = store.get(); return s.view.mode === 'sky' && s.host.id === 'earth' && s.status.webgl !== false && s.layers.landscape !== false ? s.observer : null; },
        who: () => store.get().observer,
        stand({ lat, lon }) {
            const o = store.get().observer;
            if (o.spot && o.latDeg === lat && o.lonDeg === lon) return;
            store.set({ observer: walkedTo(o, { lat, lon }, { cities, tz }, steps.walk?.place?.home) }, 'step');
            persist(store.get().observer);
            keepLook();
        },
        tell(phase, d = {}) {
            bus.emit('walk', { phase, ...d });
            if (phase === 'charge' && !(began && store.get().observer.from)) began = standsAt();
            if (phase === 'charge') say(told ? t('Walking…') : store.get().status.coarse ? t('Walking there. A tap on the light calls it off.') : t('Walking there. Esc calls it off.'));
            else if (phase === 'off' && d.why === 'user') say(t('Staying here.'));
            else if (phase === 'there' && !d.left) arrived(d);
            again();
        },
    });
    /** In words: in full the first time, then how far one is from where the walk began. */
    function arrived({ ok, late }) {
        const o = store.get().observer, [e, n] = latLonToOffset(began, o.latDeg, o.lonDeg, []);
        say(Math.hypot(e, n) < 2 ? t('Back where you began.') : told ? t('{distance} {direction} of where you began.', wayWords(e, n)) : t('You are now {distance} farther {direction}.', wayWords(e, n)));
        told = true;
        // (It is asked for once more, and the street's own patience goes on from there: a word on screen, later tries, the network coming back. Until then he walks about in the old place.)
        missed = !ok && !late;
        if (missed) retry();
    }
    /** What came of asking for a step. (No way on, and the place about him is still missing: it may be there by now.) */
    const came = (r) => {
        const w = steps.walk;
        if (w?.place && Math.hypot(w.eye.x, w.eye.y) < 0.5) missed = false;      // (he stands in the middle of one: it has come)
        if (r === 'no' && missed) retry();
        return r;
    };

    // ---- the pointer: a mouse shows where one could go -------------------------------------------------

    const hit = {}, ndc = { x: 0, y: 0, ndcX: 0, ndcY: 0 }, seen = new Float64Array(5), box = root ?? {};
    let x = 0, y = 0, downX = 0, downY = 0, over = false, queued = false, hears = false, shows = false, cinema = false;
    const point = (on) => canvas.classList.toggle('can-go', on);
    /** What the look at a place of the screen meets (steps.look), into `out`. */
    function lookAt(cx, cy, out) {
        const r = canvas.getBoundingClientRect();
        ndc.x = ndc.ndcX = (cx - r.left) / (r.width || 1) * 2 - 1;
        ndc.y = ndc.ndcY = 1 - (cy - r.top) / (r.height || 1) * 2;
        return steps.look(ndc.x, ndc.y, out);
    }
    function look() {
        queued = false;
        if (!hears || !over || rig.dragging) return;
        const h = lookAt(x, y, hit), idle = walk.state === 'idle' && steps.busy === 'idle', open = !!h && (idle ? h.open && !taken(ndc) : walk.state === 'charge' && onRing(h, walk.goal, store.get().view.eyeM, 14 * radPerPx()));
        if (idle) steps.hover(open ? h : null);
        point(open);
    }
    /** At most one look a frame, after the picture is drawn. */
    function again() { if (queued || !hears || !over) return; queued = true; raf(look); }
    function leave() { over = false; steps.hover(null); point(false); }
    const listeners = {
        pointermove(ev) {
            if (ev.pointerType !== 'mouse') return;
            over = true; x = ev.clientX; y = ev.clientY;
            if (!ev.buttons) again();
            else if (Math.hypot(x - downX, y - downY) >= DRAG_PX) { steps.hover(null); point(false); }
        },
        pointerdown(ev) { downX = ev.clientX; downY = ev.clientY; },
        // (After the rig has seen it.)
        pointerup(ev) { if (ev.pointerType === 'mouse') { x = ev.clientX; y = ev.clientY; again(); } },
        pointerleave: leave,
    };
    function sync() {
        const s = store.get(), can = canWalk(s);
        // (Whoever calls the interface back while the light runs had tapped for that.)
        if (cinema && !s.ui.cinema) walk.off('interface');
        cinema = !!s.ui.cinema;
        shows = can && !cinema && !s.ui.still;
        steps.shown = shows && steps.can;
        if (hears === shows) return;
        hears = shows;
        for (const [type, fn] of Object.entries(listeners)) canvas[hears ? 'addEventListener' : 'removeEventListener'](type, fn, { passive: true });
        if (!hears) leave();
    }
    for (const of of [(s) => s.view, (s) => s.status, (s) => s.host, (s) => s.layers, (s) => s.ui]) store.subscribe(of, sync);
    bus.on('eye', again);
    // Nobody looks: the light would stand still and send him off when he comes back. And without a picture nothing can be made ready.
    doc?.addEventListener?.('visibilitychange', () => { if (doc.hidden) walk.off('hidden'); });
    onContextLost(() => walk.off('lost'));
    sync();

    return {
        /** For the loop (app/loop.js), with every frame it draws: the view turns under a resting pointer, and a place has cleared. */
        update({ camera: c }) {
            steps.shown = shows && steps.can;
            if (!over) return;
            const q = c.quaternion;
            if (q.x === seen[0] && q.y === seen[1] && q.z === seen[2] && q.w === seen[3] && c.fov === seen[4]) return;
            seen[0] = q.x; seen[1] = q.y; seen[2] = q.z; seen[3] = q.w; seen[4] = c.fov;
            again();
        },
        get state() { return walk.state; },
        /** What a click meets: {…, open, wall}, or null for the sky (or no street). @param {{x:number, y:number}} at ndc */
        look: (at) => (canWalk(store.get()) ? steps.look(at.x, at.y, {}) : null),
        /**
         * A click or a tap on the ground (`h`: look's). A double click is one click: its second half neither calls the step off nor asks for another. The tap that shut a menu or
         * finds a phone's panel raised was meant for that: the panel goes down, a light shows where one could go, and nobody walks.
         * @param {any} h @param {{double?:boolean, touch?:boolean, shut?:boolean}} [ev]
         */
        tap(h, { double = false, touch = false, shut = false } = {}) {
            const haste = now() - clicked < HASTE_MS;
            clicked = now();
            if (double || shut) return null;
            if (touch && store.get().ui.sheet !== 'peek' && box.dataset?.layout === 'mobile') {
                store.set({ ui: { sheet: 'peek' } }, 'step');
                steps.flash(h, h.open);
                return null;
            }
            return came(walk.take(h, (touch ? 26 : 14) * radPerPx(), haste));
        },
        /**
         * A click while the interface had stepped back. A finger wakes it by that, and nobody goes: a light shows where one could. A mouse wakes it by moving, so its click means the ground:
         * who walks straight on need not stir it between two steps.
         * @param {{x:number, y:number}} at ndc @param {{double?:boolean, touch?:boolean}} [ev]
         */
        woke(at, ev = {}) {
            const h = this.look(at);
            if (!h || h.wall || taken(at)) return null;
            if (!ev.touch) return this.tap(h, ev);
            steps.flash(h, h.open);
            return null;
        },
        /** The key: so far the way one looks. @returns {'go'|'no'|'busy'|null} */
        ahead(metres = AHEAD_M) {
            if (!canWalk(store.get()) || !steps.can) return null;
            if (walk.state !== 'idle') return /** @type {any} */ (walk.take(walk.goal));
            const h = steps.ahead(metres, {}), r = h ? walk.take(h) : 'no';
            if (r === 'no') say(t('No open ground that way.'));
            return /** @type {any} */ (came(r));
        },
        /** Esc. @returns {boolean} a light was running */
        off: () => walk.off(),
        after: walk.after,
    };
}
