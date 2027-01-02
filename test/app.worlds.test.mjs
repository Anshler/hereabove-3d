// Tests for going to another world and home again (js/app/actions.js seeEarthFrom, leaveWorld): one leaves
// when the place is ready, arrives where the Earth is to be seen, and comes back to the view one left.
import test from 'node:test';
import assert from 'node:assert/strict';
import { createActions, GROUND_AHEAD_MS } from '../js/app/actions.js';
import * as eventJump from '../js/app/event-jump.js';
import { createStore } from '../js/core/store.js';
import { siteForEarth } from '../js/astro/world-site.js';
import { computeGroundSnapshot } from '../js/astro/host-common.js';
import { computeMarsSnapshot } from '../js/astro/host-mars.js';
import { createSnapshot } from '../js/astro/snapshot.js';
import { earthSlot } from '../js/astro/bodies.js';

const T0 = Date.parse('2027-03-01T00:00:00Z');
const tick = (ms = 0) => new Promise((r) => setTimeout(r, ms));

function setup(view = {}, more = {}) {
    const store = createStore({ view: { mode: 'orbit', ...view }, status: { reducedMotion: true, webgl: true } });
    const toasts = [], said = [], done = () => Promise.resolve(true);
    const clock = { tMs: T0, tweening: false, pause() {}, play() {}, setRate() {}, setRange() {}, setTime(t) { this.tMs = t; } };
    const rig = { camera: { aspect: 1.6 }, setMode: done, setSystem: done, flyToLatLon: done, getView: () => null };
    const actions = createActions({
        store, clock, bus: { emit: (k, v) => { if (k === 'toast') toasts.push(v); else if (k === 'announce') said.push(v); }, on() {} },
        prefs: { load: (_k, d) => d, save() {}, remove() {} }, render: { rig }, ...more,
    });
    return { store, actions, toasts, said, host: () => store.get().host, view: () => store.get().view };
}
/** A place that takes as long as the test likes. */
function slowWorlds() {
    const asked = [];
    const ask = (h) => new Promise((ready, fail) => asked.push({ h, ready, fail }));
    return { asked, warmWorld: ask, depart: ask };
}

test('beside a planet: there at once, the planet selected, and home in the view one left', async () => {
    for (const mode of ['orbit', 'sky']) {
        const { actions, host, view, store } = setup({ mode });
        assert.equal(actions.seeEarthFrom('saturn'), true);
        assert.deepEqual([host().id, host().at, view().mode, store.get().selection], ['saturn', 'orbit', 'sky', 'saturn']);
        actions.seeEarthFrom('jupiter');               // from one to the next: home is still the Earth's view
        actions.leaveWorld();
        assert.deepEqual([host().id, view().mode, store.get().selection], ['earth', mode, null]);
    }
});

test('one leaves when the place is ready; a slow one says so, and the message goes on arrival', async () => {
    const w = slowWorlds(), { actions, host, toasts } = setup({}, w);
    actions.seeEarthFrom('saturn');
    assert.deepEqual([host().id, w.asked[0].h.id, w.asked[0].h.at], ['earth', 'saturn', 'orbit']);
    await tick(420);
    assert.deepEqual([toasts.length, toasts[0].key, toasts[0].timeoutMs], [1, 'trip', 0]);
    assert.match(toasts[0].message, /Saturn/);
    w.asked[0].ready();
    await tick();
    assert.equal(host().id, 'saturn');
    assert.deepEqual(toasts.at(-1), { key: 'trip' });
});

test('beside a world its ground is made ready meanwhile, unless one has gone on', async (ctx) => {
    ctx.mock.timers.enable({ apis: ['setTimeout'] });
    const w = slowWorlds(), { actions } = setup({}, w), settled = async () => { for (let i = 0; i < 60; i++) await new Promise((r) => setImmediate(r)); };
    actions.seeEarthFrom('moon');
    ctx.mock.timers.tick(GROUND_AHEAD_MS);
    await settled();
    assert.deepEqual([w.asked.length, w.asked[0].h.id, w.asked[0].h.at], [1, 'moon', 'ground']);
    assert.ok(Number.isFinite(w.asked[0].h.latDeg));
    actions.seeEarthFrom('moon');
    actions.setViewMode('orbit');
    ctx.mock.timers.tick(GROUND_AHEAD_MS);
    await settled();
    assert.equal(w.asked.length, 1);
});

test('whatever else one chooses meanwhile calls the trip off: a place, a view, a site on Mars, an event', async () => {
    const acts = {
        setObserver: (a) => a.setObserver({ latDeg: 35.7, lonDeg: 139.7, name: 'Tokyo', source: 'city' }), map: (a) => a.setViewMode('map'), sky: (a) => a.setViewMode('sky'), l1: (a) => a.setVantage('l1'),
        mars: (a) => a.standOnMars({ latDeg: 1, lonDeg: 2, name: '' }), event: (a) => a.jumpToEvent({ id: 'x', kind: 'equinox', title: 'Equinox', tMs: T0, view: 'orbit' }),
    };
    for (const [name, act] of Object.entries(acts)) {
        const w = slowWorlds(), { actions, host, toasts } = setup({}, { ...w, eventJump });
        actions.seeEarthFrom('saturn');
        act(actions);
        w.asked[0].ready();
        await tick();
        assert.notEqual(host().id, 'saturn', name);
        assert.ok(toasts.some((t) => t.key === 'trip' && !t.message), `${name}: the message goes`);
    }
});

test('a later choice wins over one still on its way; home too', async () => {
    const w = slowWorlds(), { actions, host } = setup({}, w);
    actions.seeEarthFrom('saturn');
    actions.seeEarthFrom('uranus');
    w.asked[1].ready();
    await tick();
    assert.equal(host().id, 'uranus');
    w.asked[0].ready();
    await tick();
    assert.equal(host().id, 'uranus', 'the first one came too late');
    actions.seeEarthFrom('neptune');
    actions.leaveWorld();
    w.asked[2].ready();
    await tick();
    assert.equal(host().id, 'earth');
});

test('a place that cannot be built leaves one where one is, and says why', async (ctx) => {
    ctx.mock.method(console, 'error', () => {});
    const w = slowWorlds(), { actions, host, toasts } = setup({}, w);
    actions.seeEarthFrom('saturn');
    w.asked[0].fail(new Error('no'));
    await tick(5);
    assert.equal(host().id, 'earth');
    assert.equal(toasts.at(-1).kind, 'warn');
});

test('on the ground: a place from which the Earth is up, on every world', async () => {
    for (const id of ['moon', 'mercury', 'venus', 'mars', 'jupiter', 'saturn', 'uranus', 'neptune']) {
        const { actions, host } = setup();
        actions.seeEarthFrom(id, { at: 'ground' });
        for (let i = 0; i < 100 && host().id === 'earth'; i++) await tick(5);
        const h = host();
        assert.deepEqual([h.id, h.at], [id, 'ground']);
        assert.ok(Math.abs(h.latDeg) <= 90 && Number.isFinite(h.lonDeg), id);
    }
});

test('the Moon’s orbit and the Sun’s side are places of the globe view', () => {
    const { actions, view, host } = setup({ mode: 'sky' });
    actions.seeEarthFrom('moon');
    assert.deepEqual([host().id, view().vantage], ['earth', 'moon']);
    actions.seeEarthFrom('sun');
    assert.equal(view().vantage, 'l1');
    assert.equal(actions.seeEarthFrom('pluto'), false);
});

test('the chosen place: the Earth over the horizon as the sky there is computed, the night as dark as it gets', () => {
    const snap = createSnapshot();
    for (const id of ['moon', 'mercury', 'venus', 'mars', 'jupiter', 'saturn', 'uranus', 'neptune']) {
        for (let k = 0; k < 9; k++) {
            const t = T0 + k * 97 * 864e5 + k * 5e6, s = siteForEarth(id, t), h = { id, at: 'ground', ...s };
            (id === 'mars' ? computeMarsSnapshot : computeGroundSnapshot)(t, h, snap, { detail: 'full' });
            const e = snap.bodies[earthSlot(h)], sun = snap.bodies[0], when = `${id} ${new Date(t).toISOString().slice(0, 10)}`;
            assert.ok(s.earthAltDeg > 0 && e.above, `${when}: ${s.earthAltDeg}`);
            assert.ok(Math.abs(e.altDeg - s.earthAltDeg) < 0.3, `${when}: the site says ${s.earthAltDeg}, the sky ${e.altDeg}`);
            assert.ok(Math.abs(sun.altDeg - s.sunAltDeg) < 0.5, `${when}: the Sun ${s.sunAltDeg}, the sky ${sun.altDeg}`);
        }
    }
});

/** The actions with a journey that only tells what it is asked for. */
function flying(view = {}) {
    const calls = [], legs = [];
    const s = setup(view, { depart: (h) => new Promise((ok, no) => legs.push({ h, ok, no })), homeward: (arrive, land) => new Promise((ok, no) => legs.push({ home: true, arrive, land: () => { land(); ok(); }, no })), comeBack: () => calls.push('back') });
    s.store.set({ status: { reducedMotion: false } });
    return { ...s, calls, legs };
}

test('home is the view one left from: pressed twice, called off for another world, chosen anew on the way out', async () => {
    const a = flying({ mode: 'orbit' });
    a.actions.seeEarthFrom('saturn');
    a.legs[0].ok(true);
    await tick();
    a.actions.leaveWorld();
    a.actions.leaveWorld();
    assert.equal(a.legs.length, 2, 'one way home');
    a.legs[1].arrive();
    assert.ok(!a.said.includes('Back on the Earth'), 'not before one is');
    a.legs[1].land();
    assert.equal(a.said.at(-1), 'Back on the Earth');
    await tick();
    assert.deepEqual([a.host().id, a.view().mode], ['earth', 'orbit']);

    const b = flying({ mode: 'sky' });
    b.actions.seeEarthFrom('saturn');
    assert.equal(b.view().mode, 'orbit', 'up to the globe first');
    b.actions.seeEarthFrom('jupiter');
    assert.deepEqual(b.calls, ['back']);
    b.legs[1].ok(true);
    await tick();
    b.actions.leaveWorld();
    b.actions.seeEarthFrom('mars');
    assert.deepEqual([b.calls.length, b.host().id], [2, 'jupiter']);
    b.legs[3].ok(true);
    await tick();
    b.actions.leaveWorld();
    b.legs[4].arrive();
    b.legs[4].land();
    await tick();
    assert.deepEqual([b.host().id, b.view().mode], ['earth', 'sky'], 'the sky one first left from');
});

test('nobody looks after a body on the way; a journey that fails or has nobody to draw it ends where it was going', async (ctx) => {
    ctx.mock.method(console, 'error', () => {});
    const a = flying({ mode: 'sky' });
    a.actions.seeEarthFrom('saturn');
    a.legs[0].ok(true);
    await tick();
    a.store.set({ view: { ...a.view(), track: 'body' } });
    a.actions.leaveWorld();
    assert.equal(a.view().track, 'none');
    a.legs[1].no(new Error('no'));
    await tick();
    assert.deepEqual([a.host().id, a.view().mode], ['earth', 'sky'], 'at once, then');
    // Out of the sky to a world that cannot be had: back in the sky.
    a.actions.seeEarthFrom('uranus');
    a.legs[2].no(new Error('no'));
    await tick(5);
    assert.deepEqual([a.host().id, a.view().mode, a.toasts.at(-1).kind], ['earth', 'sky', 'warn']);
    // The graphics are lost for good on the way home: one is there.
    a.actions.seeEarthFrom('saturn');
    a.legs[3].ok(true);
    await tick();
    a.actions.leaveWorld();
    a.store.set({ status: { webgl: false } });
    assert.deepEqual([a.host().id, a.view().mode], ['earth', 'sky']);
});
