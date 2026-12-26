// Tests for js/app/intro.js — the beam launch reaches the bus once, on the timeline, never on a skip; and the way
// down: its pace, its wait for the place, the caption, a skip, and the question whether there is a place at all.
import test from 'node:test';
import assert from 'node:assert/strict';
import { playIntro, playDescent, createPace, descentPace, placeAnswers, INTRO_TIMING, DESCENT } from '../js/app/intro.js';

const IDENTITY = new Float64Array([1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1]);

/** A fake rig, beams, bus and frame clock driven by hand. */
function harness() {
    let t = 0;
    let pending = null;
    const pos = { x: 0, y: 0, z: 0, set(x, y, z) { this.x = x; this.y = y; this.z = z; } };
    const emitted = [];
    const launches = [];
    const snap = {
        earthMatrix: IDENTITY,
        sunDirS: new Float64Array([1, 0, 0]),
        observer: { upS: new Float64Array([0, 1, 0]), northS: new Float64Array([0, 0, -1]), latDeg: 10, lonDeg: 106 },
    };
    return {
        emitted, launches,
        opts: {
            rig: { camera: { position: pos }, mode: 'orbit' },
            beams: { launch: (o) => { launches.push(o.staggerMs); return Promise.resolve(); }, skipLaunch: () => launches.push('skip') },
            snap,
            bus: { emit: (type, payload) => emitted.push([type, payload]) },
            now: () => t,
            raf: (cb) => { pending = cb; return 1; },
            caf: () => { pending = null; },
        },
        /** Advances the clock to `ms` in 50-ms frames. */
        async run(ms) {
            while (t < ms && pending) {
                t += 50;
                const cb = pending;
                pending = null;
                cb(t);
                await Promise.resolve();
            }
        },
    };
}

test('playIntro emits intro/launch once, when the beams launch on the timeline', async () => {
    const hz = harness();
    const done = playIntro({ ...hz.opts, preRollMs: 700 });
    await hz.run(700 + INTRO_TIMING.beamsMs - 100);
    assert.deepEqual(hz.emitted, [], 'nothing before the launch (after the pre-roll)');
    await hz.run(700 + INTRO_TIMING.beamsMs + 100);
    assert.deepEqual(hz.emitted, [['intro', 'launch']]);
    assert.deepEqual(hz.launches, [INTRO_TIMING.staggerMs]);
    await hz.run(700 + INTRO_TIMING.maxMs + 500);
    assert.equal(await done, 'done');
    assert.deepEqual(hz.emitted, [['intro', 'launch']], 'once');
});

test('a skip before the launch jumps to the end without a title card', async () => {
    const hz = harness();
    const ac = new AbortController();
    const done = playIntro({ ...hz.opts, signal: ac.signal });
    await hz.run(1000);
    ac.abort();
    assert.equal(await done, 'skipped');
    assert.deepEqual(hz.emitted, []);
    assert.deepEqual(hz.launches, ['skip']);
});

test('reduced motion: no intro, no event', async () => {
    const hz = harness();
    assert.equal(await playIntro({ ...hz.opts, reducedMotion: true }), 'unavailable');
    assert.deepEqual(hz.emitted, []);
});

/** A rig whose transition takes DESCENT.rigMs on the pace's time base, and a frame clock driven by hand. */
function descent({ readyAt = 0, ...more } = {}) {
    let t = 1000, pending = null, t0 = NaN, landedAt = NaN;
    const pace = createPace(() => t), emitted = [], ac = new AbortController();
    const u = () => (pace.now() - t0) / DESCENT.rigMs;
    const rig = { get tweening() { return !(u() >= 1); }, get skyBlend() { return u() > 0.7 ? 1 : 0; } };
    const p = playDescent({ rig, pace, signal: ac.signal, ready: () => t - 1000 >= readyAt, start: () => { t0 = pace.now(); }, bus: { emit: (_t, x) => emitted.push([x, t - 1000]) },
        now: () => t, raf: (cb) => { pending = cb; }, ...more });
    return {
        p, pace, ac, emitted, get u() { return u(); }, get landedAt() { return landedAt; },
        run(ms) { for (const end = t + ms; t < end;) { t += 16; const cb = pending; pending = null; cb?.(); if (!pending && !(landedAt > 0)) landedAt = t - 1000; } },
    };
}

test('the way down takes about its time, says when it starts and when the street is in view, and leaves real time behind', async () => {
    const d = descent();
    d.run(12000);
    assert.equal(await d.p, 'landed');
    assert.ok(Math.abs(d.landedAt - DESCENT.ms) < 0.35 * DESCENT.ms, `${d.landedAt} ms`);
    assert.deepEqual(d.emitted.map((e) => e[0]), ['descend', 'land']);
    assert.ok(d.emitted[1][1] < d.landedAt, 'the caption comes on the way');
    assert.equal(d.pace.k, 1);
    const trip = descent({ ms: DESCENT.tripMs, bus: null });
    trip.run(9000);
    assert.ok(trip.landedAt < 0.65 * d.landedAt, 'a trip is quicker');
});

test('it hovers high up while the place is on its way, and not for ever', async () => {
    const d = descent({ readyAt: 6000 });
    d.run(5900);
    assert.ok(d.u < DESCENT.hoverAt + 0.03, `still up there (${d.u.toFixed(2)})`);
    d.run(9000);
    assert.equal(await d.p, 'landed');
    const never = descent({ readyAt: Infinity });
    never.run(2000 + DESCENT.hoverMs + DESCENT.ms + 3000);
    assert.equal(await never.p, 'landed', 'without an answer it lands all the same');
    assert.ok(descentPace(0.45, false) < descentPace(0.1, false) && descentPace(0.45, true) === descentPace(0.1, true));
});

test('a skip answers at once and the rest takes under a second', async () => {
    const d = descent({ readyAt: Infinity });
    d.run(1000);
    d.ac.abort();
    assert.equal(await d.p, 'skipped');
    d.run(1000);
    assert.ok(d.u >= 1);
    assert.equal(d.pace.k, 1);
    assert.deepEqual(d.emitted.map((e) => e[0]), ['descend'], 'no caption over the interface');
});

test('createPace: the speed changes without a jump', () => {
    let t = 0;
    const p = createPace(() => t);
    t = 100;
    assert.equal(p.now(), 100);
    p.set(0.5);
    assert.equal(p.now(), 100);
    t = 300;
    assert.equal(p.now(), 200);
    p.set(1);
    t = 400;
    assert.equal(p.now(), 300);
});

test('placeAnswers: a tile, a kept tile or "nothing there" is a place; silence, no network or the pole is none', async () => {
    class NoTile extends Error {}
    const asked = [];
    const via = (get) => ({ load: async () => ({ NoTile, createLoader: (o) => ({ get: (kind, tile) => { asked.push([kind, tile, o]); return get(); } }) }), offline: false });
    const at = { latDeg: 35.6595, lonDeg: 139.7005 };
    assert.equal(await placeAnswers(at, via(async () => 9000)), true);
    assert.deepEqual(asked[0].slice(0, 2), ['vec', { z: 14, x: 14549, y: 6452 }], 'the tile it stands on');
    assert.equal(await placeAnswers(at, via(async () => { throw new NoTile(); })), true, 'open sea');
    assert.equal(await placeAnswers(at, via(async () => { throw new Error('offline'); })), false);
    assert.equal(await placeAnswers(at, { load: async () => { throw new Error('no code'); } }), false);
    assert.equal(await placeAnswers({ latDeg: 89, lonDeg: 0 }, via(async () => 1)), false);
});
