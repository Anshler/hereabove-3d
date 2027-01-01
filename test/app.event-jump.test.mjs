// Tests for js/app/event-jump.js: an event is always shown, from the ground or from space, and ui.event says which.
import test from 'node:test';
import assert from 'node:assert/strict';
import { createActions } from '../js/app/actions.js';
import * as eventJump from '../js/app/event-jump.js';
import { seenHere } from '../js/app/event-framing.js';
import { upcomingEvents, eventPlace } from '../js/astro/events.js';
import { createSnapshot, computeSnapshot } from '../js/astro/snapshot.js';
import { BODY_INDEX } from '../js/astro/bodies.js';
import { createStore } from '../js/core/store.js';

const { spaceOf, systemDistAU, spaceCamera, moonFrame, EVENT_LAPSE_MS } = eventJump;
const HANOI = { latDeg: 21.0285, lonDeg: 105.8542, elevM: 0, tz: 'Asia/Ho_Chi_Minh', name: 'Hanoi', country: 'Vietnam', source: 'url' };
const list = upcomingEvents(HANOI, Date.parse('2027-01-02T00:00:00Z'), 365);
const find = (f) => list.find(f);

/** Actions on a real store with a recording rig. */
function setup(view = {}, more = {}) {
    const store = createStore({ observer: HANOI, view: { mode: 'orbit', earthLock: true, ...view }, status: { reducedMotion: true, webgl: true } });
    const calls = [], on = [], toasts = [];
    const clock = { tMs: Date.parse('2027-01-02T00:00:00Z'), tweening: false, pause() {}, play() {}, setRate() {}, setRange() {}, setTime(t) { this.tMs = t; } };
    const rec = (name) => (...a) => { calls.push([name, ...a]); return Promise.resolve(true); };
    const rig = { camera: { aspect: 1.6 }, setMode: rec('setMode'), setSystem: rec('setSystem'), flyToLatLon: rec('flyToLatLon'), getView: () => null };
    const lift = { eyeM: 24, maxEyeM: 200, held: 0, press(d) { this.held = d; }, release() { this.held = 0; } };
    const actions = createActions({
        store, clock, bus: { emit: (k, v) => { if (k === 'toast') toasts.push(v.message); }, on: (k, fn) => { if (k === 'readout') on.push(fn); } },
        prefs: { load: (_k, d) => d, save() {}, remove() {} }, render: { rig }, lift, eventJump, ...more,
    });
    return { store, clock, calls, actions, lift, toasts, readout: (s) => on.forEach((fn) => fn(s)), last: (n) => calls.filter((c) => c[0] === n).at(-1) };
}

test('every kind of event has a picture: the sky when it is seen from here, else one from space', () => {
    for (const ev of list) {
        const { store, actions, last, clock } = setup();
        actions.jumpToEvent(ev);
        const v = store.get().view, e = store.get().ui.event;
        if (seenHere(ev)) {
            assert.equal(v.mode, 'sky', ev.title);
            const look = last('setMode')?.[2].look;
            assert.ok(look && Number.isFinite(look.azDeg) && look.altDeg > 0 && look.fovDeg > 0, `${ev.title}: nowhere to look`);
            assert.ok(Math.abs(clock.tMs - ev.visibleMs) < 130e3 || ev.kind === 'local-solar-eclipse', ev.title);
        } else if (spaceOf(ev)) {
            assert.equal(v.mode, 'orbit', ev.title);
            assert.ok(last(spaceOf(ev) === 'system' ? 'setSystem' : 'flyToLatLon'), `${ev.title}: the camera stays`);
        }
        if (e) assert.deepEqual([e.side, e.here], [seenHere(ev) ? 'sky' : 'space', seenHere(ev)], ev.title);
    }
});

test('from the solar system a planets’ event stays there; the other picture is one choice away, and back', () => {
    const ev = find((e) => e.kind === 'opposition' && e.visibleHere);
    const { store, actions, last } = setup({ system: true });
    actions.jumpToEvent(ev);
    assert.equal(store.get().ui.event.side, 'space');
    assert.ok(last('setSystem')[2].distR > 0 && Number.isFinite(last('setSystem')[2].acrossLonDeg));
    actions.otherView();
    assert.deepEqual([store.get().ui.event.side, store.get().view.mode, store.get().selection], ['sky', 'sky', ev.bodyId]);
    actions.otherView();
    assert.deepEqual([store.get().ui.event.side, store.get().view.mode], ['space', 'orbit']);
});

test('on another world the jump comes home first', () => {
    const { store, actions } = setup();
    store.set({ host: { ...store.get().host, id: 'mars' }, view: { ...store.get().view, mode: 'sky' } });
    actions.jumpToEvent(find((e) => e.kind === 'moon-phase' && e.visibleHere));
    assert.deepEqual([store.get().host.id, store.get().view.mode, store.get().selection], ['earth', 'sky', 'moon']);
    assert.equal(store.get().ui.event.side, 'sky');
});

test('the eye stands above the roofs, rises while the skyline hides the event, and stops when it is clear', () => {
    const ev = find((e) => e.kind === 'moon-phase' && e.visibleHere);
    let skyline = 40;
    const s = setup({}, { skylineAt: () => skyline });
    s.actions.jumpToEvent(ev);
    assert.equal(s.store.get().view.eyeM, 24);
    const snap = { tMs: s.clock.tMs, bodies: [] };
    snap.bodies[BODY_INDEX.moon] = { altDeg: 16, azDeg: 100 };
    s.readout(snap);
    assert.equal(s.lift.held, 0, 'the houses are not there yet');
    s.store.set({ status: { ...s.store.get().status, scenery: 'ready' } });
    s.readout(snap);
    assert.equal(s.lift.held, 1);
    skyline = 5;
    s.readout(snap);
    assert.equal(s.lift.held, 0);
    // Another event chosen on the way up stops it, too.
    skyline = 40;
    s.readout(snap);
    assert.equal(s.lift.held, 1);
    s.actions.jumpToEvent(find((e) => e.kind === 'opposition' && e.visibleHere));
    assert.equal(s.lift.held, 0);
});

test('the chip goes with its premise: another view, place or selection, its own Done, or time gone on', () => {
    const ev = find((e) => e.kind === 'moon-phase' && e.visibleHere);
    const leave = {
        view: (s) => s.actions.setViewMode('orbit'), selection: (s) => s.actions.select('mars'), done: (s) => s.actions.endEvent(),
        place: (s) => s.actions.setObserver({ latDeg: 10, lonDeg: 10 }, { fly: false }), time: (s) => s.readout({ tMs: s.clock.tMs + EVENT_LAPSE_MS + 1, bodies: [] }),
    };
    for (const [name, go] of Object.entries(leave)) {
        const s = setup();
        s.actions.jumpToEvent(ev);
        assert.ok(s.store.get().ui.event, name);
        go(s);
        assert.equal(s.store.get().ui.event, null, name);
    }
});

test('Go where it can be seen: the nearest larger city that sees it, and the event from there', async () => {
    const ev = find((e) => e.kind === 'lunar-eclipse' && !e.visibleHere);
    const city = (name, lat, lon, tz, pop = 1e6) => ({ name, lat, lon, tz, pop, country: '', cc: '' });
    const cities = { list: [city('Bangkok', 13.75, 100.5, 'Asia/Bangkok'), city('Honolulu', 21.3, -157.86, 'Pacific/Honolulu'), city('Hamlet', 21.4, -157.9, 'Pacific/Honolulu', 5e3)], nearest: () => ({ city: null, km: Infinity }) };
    const astro = { call: async (op, a) => { assert.equal(op, 'eventPlace'); return eventPlace(a.ev, a.places); } };
    const s = setup({}, { cities, astro });
    s.actions.jumpToEvent(ev);
    assert.deepEqual([s.store.get().ui.event.side, s.store.get().ui.event.go], ['space', true]);
    assert.equal(await s.actions.goWhereSeen(), true);
    assert.deepEqual([s.store.get().observer.name, s.store.get().view.mode, s.store.get().selection], ['Honolulu', 'sky', 'moon']);
    // Nowhere: a word, and one stays.
    const n = setup({}, { cities: { ...cities, list: cities.list.slice(0, 1) }, astro });
    n.actions.jumpToEvent(ev);
    assert.equal(await n.actions.goWhereSeen(), false);
    assert.equal(n.store.get().observer.name, 'Hanoi');
    assert.equal(n.toasts.length, 1);
});

test('the pictures from space: the Moon stands above the Earth, a solstice is seen from the side, orbits fit', () => {
    const snap = createSnapshot();
    computeSnapshot(Date.parse('2027-06-21T14:10:00Z'), HANOI, snap);
    const dot = (a, b) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2], DEG = Math.PI / 180;
    const cam = spaceCamera('moon', snap), m = snap.bodies[BODY_INDEX.moon].geoDirS;
    assert.ok(Math.abs(Math.acos(-dot(cam, m)) / DEG - 15) < 1e-6);
    assert.ok(-cam[1] < m[1], 'the view axis passes below the Moon');
    const side = spaceCamera('axis', snap);
    assert.ok(Math.abs(dot(side, snap.sunDirS)) < 1e-9 && Math.abs(Math.hypot(...side) - 1) < 1e-9);
    assert.ok(dot(side, snap.observer.upS) >= 0, 'on one’s own side');
    for (const aspect of [0.46, 1.6]) assert.ok(systemDistAU(['neptune'], aspect) <= 78 && systemDistAU(['mars'], aspect) < systemDistAU(['jupiter'], aspect));
});

test('the Moon of a picture from space stands below the chip, and clear of the Earth, on every screen', () => {
    const big = moonFrame({ w: 1920, h: 1080, insets: { bottom: 150, right: 400 } });
    for (const size of [null, { w: 1920, h: 1080, insets: { bottom: 150 } }, { w: 1160, h: 800, insets: { bottom: 130, right: 370 } }, { w: 390, h: 844, insets: { bottom: 130 } }]) {
        const f = moonFrame(size), limb = Math.asin(1 / f.distance) * 180 / Math.PI;
        assert.ok(f.above >= 7 && f.above <= 15 && limb < f.above - 0.9, JSON.stringify([size, f, limb]));
        if (!size) continue;
        const y = (size.h - size.insets.bottom) / 2 - size.h / 2 / Math.tan(22.5 * Math.PI / 180) * Math.tan(f.above * Math.PI / 180);
        assert.ok(y > (size.w < 700 ? 173 : 106) + 15 || f.above === 7, `${JSON.stringify(size)}: ${y} px from the top`);
    }
    assert.ok(big.above > 12);
});

test('from L1 the way in crosses the solar system’s range: the chip stays; seen from elsewhere in the system later, it goes', () => {
    const ev = find((e) => e.kind === 'moon-phase' && !seenHere(e)), { store, actions } = setup({ vantage: 'l1' });
    store.set({ status: { ...store.get().status, reducedMotion: false } });
    actions.jumpToEvent(ev);
    assert.ok(store.get().ui.event);
    store.set({ view: { ...store.get().view, system: true } });
    assert.ok(store.get().ui.event, 'on the way');
    store.set({ view: { ...store.get().view, system: false } });
    assert.ok(store.get().ui.event);
});

test('after an event one comes back to the street, unless one rose oneself', () => {
    const ev = find((e) => e.kind === 'opposition' && e.visibleHere);
    for (const own of [false, true]) {
        const { store, actions } = setup({ mode: 'sky', eyeM: 1.7 });
        store.set({ status: { ...store.get().status, scenery: 'ready' } });
        actions.jumpToEvent(ev);
        assert.equal(store.get().view.eyeM, 24);
        if (own) actions.lift(1);
        actions.endEvent();
        assert.equal(store.get().view.eyeM, 24, 'the view stays as it is');
        actions.setViewMode('orbit');
        assert.equal(store.get().view.eyeM, own ? 24 : 1.7);
    }
});

test('a place that sees it is looked for all over the Earth', async () => {
    const { loadCities } = await import('../js/geo/cities.js'), fs = await import('node:fs');
    const cities = loadCities(JSON.parse(fs.readFileSync(new URL('../data/cities.json', import.meta.url), 'utf8')));
    const call = async (op, a) => eventPlace(a.ev, a.places, {});
    for (const [kind, day] of [['lunar-eclipse', '2027-08-17'], ['lunar-eclipse', '2028-01-12']]) {
        const ev = upcomingEvents(HANOI, Date.parse(day + 'T00:00:00Z') - 864e5, 3).find((e) => e.kind === kind), { store, actions } = setup({}, { cities, astro: { call } });
        actions.jumpToEvent(ev);
        assert.equal(await actions.goWhereSeen(ev), true, day);
        // (Well up, not just setting: over the Americas the first, the second in Europe, too.)
        const o = store.get().observer, moon = computeSnapshot(ev.tMs, o, createSnapshot(), { detail: 'full' }).bodies[BODY_INDEX.moon];
        assert.ok(moon.altDeg > 15, `${day}: ${o.name}, ${moon.altDeg}° up`);
    }
});
