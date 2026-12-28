// The sky view's eye height (js/app/lift.js): the held rise and sink, its limits and easing, and its
// binding to the store, the bus and the ground module (a stub here: setEye and scenery).
import test from 'node:test';
import assert from 'node:assert/strict';
import { createLift, bindLift, SPEED, GAIN, EASE_S } from '../js/app/lift.js';
import { createStore, EYE_M } from '../js/core/store.js';
import { createBus } from '../js/core/bus.js';
import { serializeHash } from '../js/core/url-state.js';

const near = (a, b, eps, msg) => assert.ok(Math.abs(a - b) <= eps, `${msg ?? ''} ${a} vs ${b}`);
/** Ticks `s` seconds at `hz`; returns how many ticks moved. */
function run(lift, s, hz = 60) {
    let moved = 0;
    for (let i = 0; i < Math.round(s * hz); i++) if (lift.update(1 / hz)) moved++;
    return moved;
}

test('it rises while held, faster the higher, and stops shortly after the release', () => {
    const rests = [];
    const lift = createLift({ onRest: (m) => rests.push(m) });
    assert.equal(lift.eyeM, 1.7);
    assert.equal(run(lift, 1), 0, 'nothing held: no frames');
    lift.press(1);
    run(lift, 1);
    const h1 = lift.eyeM;
    run(lift, 1);
    const h2 = lift.eyeM;
    assert.ok(h1 > 4 && h1 < 8, `after 1 s: ${h1.toFixed(1)} m`);
    assert.ok(h2 - h1 > 1.5 * (h1 - 1.7), `the second second covers more (${h2.toFixed(1)} m)`);
    assert.equal(lift.moving, true);
    assert.deepEqual(rests, [], 'nothing committed on the way');
    lift.release();
    const coast = run(lift, 1);
    near(coast / 60, EASE_S, 0.05, 'eased out');
    assert.equal(lift.moving, false);
    assert.deepEqual(rests, [lift.eyeM], 'committed once, at rest');
    assert.equal(run(lift, 1), 0, 'and no frames after');
});

test('the start is eased, and full speed is SPEED + GAIN · height', () => {
    const lift = createLift();
    lift.press(1);
    lift.update(1 / 60);
    assert.ok(lift.eyeM - 1.7 < 0.1 * (SPEED + GAIN * 1.7) / 60, 'a soft first frame');
    run(lift, 2);
    const h = lift.eyeM;
    lift.update(1 / 60);
    near((lift.eyeM - h) * 60, SPEED + GAIN * h, 0.02, 'm/s');
    // From the ground to 200 m in a few seconds.
    lift.setMax(200);
    lift.reset();
    lift.press(1);
    const s = run(lift, 10) / 60;
    assert.equal(lift.eyeM, 200);
    assert.ok(s > 3.5 && s < 5.5, `${s.toFixed(2)} s`);
});

test('the frame rate hardly changes the ride', () => {
    const at = (hz) => { const l = createLift(); l.press(1); run(l, 2.5, hz); return l.eyeM; };
    const ref = at(240);
    for (const hz of [30, 60, 144]) near(at(hz) / ref, 1, 0.08, `${hz} Hz`);
});

test('it lands softly on the ground and at the ceiling, and idles while held there', () => {
    for (const [from, dir, to] of [[60, -1, 1.7], [1.7, 1, 80]]) {
        const lift = createLift();
        lift.setMax(80);
        lift.set(from);
        lift.press(dir);
        let prev = lift.eyeM, v = 0;
        while (lift.update(1 / 60)) { v = Math.abs(lift.eyeM - prev) * 60; prev = lift.eyeM; }
        assert.equal(lift.eyeM, to);
        assert.ok(v < 5, `the last frame's speed: ${v.toFixed(1)} m/s`);
        assert.equal(lift.moving, false);
        assert.equal(run(lift, 1), 0, 'held against the limit: no frames');
        lift.press(-dir);
        assert.ok(run(lift, 0.5) > 0, 'and it can turn back');
        assert.ok(lift.eyeM > 1.7 && lift.eyeM < 80);
    }
});

test('reduced motion: it moves only while held, at full speed at once', () => {
    const lift = createLift({ reducedMotion: () => true });
    lift.press(1);
    lift.update(1 / 60);
    near((lift.eyeM - 1.7) * 60, SPEED + GAIN * 1.7, 1e-9);
    lift.release();
    const h = lift.eyeM;
    assert.equal(lift.update(1 / 60), false);
    assert.equal(lift.eyeM, h);
});

test('a ceiling that comes down leaves the eye alone until it is ready, then brings it down', () => {
    const lift = createLift();
    lift.set(120);
    lift.setMax(60);
    assert.equal(lift.eyeM, 120);
    lift.press(1);
    assert.equal(run(lift, 1), 0, 'above it: only down');
    lift.press(-1);
    run(lift, 0.1);
    assert.ok(lift.eyeM < 120 && lift.eyeM > 100, 'smoothly');
    lift.setMax(60, true);
    assert.equal(lift.eyeM, 60);
    for (const m of [undefined, 0, NaN, 1.7, 9999]) { lift.setMax(m); assert.equal(lift.maxEyeM, EYE_M.max); }
});

test('bindLift: the ground, the store, the readout and the URL follow; a new place starts on its ground', () => {
    const store = createStore({ view: { mode: 'sky', eyeM: 30 }, status: { phase: 'ready' } });
    const bus = createBus();
    const eyes = [];
    let ground;   // the module as it may be: missing at first
    const lift = bindLift({ store, bus, setEye: (m) => eyes.push(m), scenery: () => ground?.scenery });
    let live = null;
    bus.on('eye', (l) => { live = l.eyeM; });
    assert.equal(lift.eyeM, 30, 'a link’s height');
    lift.sync();
    assert.equal(store.get().status.scenery, 'none', 'no ground: none');
    assert.equal(eyes.at(-1), 30);
    ground = { scenery: { state: 'loading', maxEyeM: 0 } };
    bus.emit('scenery', ground.scenery);
    assert.equal(store.get().status.scenery, 'loading');
    assert.equal(lift.eyeM, 30);
    bus.emit('scenery', { state: 'ready', maxEyeM: 150 });
    assert.equal(store.get().status.scenery, 'ready');

    lift.press(1);
    run(lift, 0.5);
    assert.equal(store.get().view.eyeM, 30, 'committed when it stops');
    assert.equal(live, lift.eyeM);
    assert.equal(eyes.at(-1), lift.eyeM);
    lift.release();
    run(lift, 1);
    assert.equal(store.get().view.eyeM, Math.round(lift.eyeM * 10) / 10);
    assert.match(serializeHash({ state: store.get() }), new RegExp(`&up=${store.get().view.eyeM}$`));

    // The same place, named later: no change. Another one: the ground.
    store.set({ observer: { name: 'Greenwich' } }, 'boot');
    assert.ok(lift.eyeM > 30);
    lift.press(1);
    store.set({ observer: { latDeg: 21.03, lonDeg: 105.85 } }, 'actions');
    assert.equal(lift.eyeM, 1.7);
    assert.equal(eyes.at(-1), 1.7);
    assert.equal(store.get().view.eyeM, 1.7);
    assert.equal(run(lift, 1), 0, 'the hold ended too');

    // A tour gives back the view it found; leaving the sky view lets go.
    store.set({ view: { ...store.get().view, eyeM: 12.3 } }, 'tour');
    assert.equal(lift.eyeM, 12.3);
    lift.press(1);
    run(lift, 0.5);
    store.set({ view: { mode: 'orbit' } }, 'actions');
    assert.ok(run(lift, 1) < 30 && !lift.moving);
    bus.emit('scenery', { state: 'gone' });
    assert.equal(store.get().status.scenery, 'none', 'an unknown state is none');
});
