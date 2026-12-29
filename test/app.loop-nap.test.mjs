// The frame loop at rest (js/app/loop.js): it looks for work a few times a second instead of at every frame of the display, keeps the
// readout's pace, and is awake at once when something may have changed.
import test from 'node:test';
import assert from 'node:assert/strict';
import { createLoop, NAP_MS, FULL_INTERVAL_MS } from '../js/app/loop.js';
import { createStore } from '../js/core/store.js';
import { createClock } from '../js/core/clock.js';

/** A display of `hz` and its timers, moved by hand. */
function stage({ hz = 120, playing = false, mode = 'orbit', falling = null } = {}) {
    let queue = [], timers = [], now = 1000, id = 0, renders = 0, ticks = 0;
    const heard = {}, cadence = [], readouts = [], moves = { on: false }, dts = [];
    const win = {
        requestAnimationFrame(fn) { queue.push(fn); return ++id; }, cancelAnimationFrame() { queue = []; },
        setTimeout(fn, ms) { timers.push({ id: ++id, fn, at: now + ms }); return id; }, clearTimeout(i) { timers = timers.filter((t) => t.id !== i); },
        addEventListener(type, fn) { (heard[type] ??= new Set()).add(fn); }, removeEventListener(type, fn) { heard[type]?.delete(fn); },
    };
    const store = createStore({ observer: { latDeg: 48.9, lonDeg: 2.4, elevM: 0, tz: 'Europe/Paris' }, status: { phase: 'ready' } });
    const clock = createClock({ tMs: Date.parse('2026-12-27T12:00:00Z'), playing, rate: 1 });
    const rig = { mode, skyBlend: mode === 'sky' ? 1 : 0, tweening: false, camera: { fov: 60 }, update(dt) { ticks++; dts.push(dt); return moves.on; } };
    const governor = { idle(dt) { cadence.push(dt); }, sample() { return null; }, probe() { return false; } };
    const loop = createLoop({
        clock, store, win, doc: { visibilityState: 'visible', addEventListener() {}, removeEventListener() {} }, governor, rig, falling,
        bus: { emit(type) { if (type === 'readout') readouts.push(now); } }, modules: [], getTierCfg: () => ({ twinkle: true, labelCap: 24 }),
        rc: { renderer: null, camera: {}, size: { w: 9, h: 9 }, render() { renders++; } },
    });
    loop.start();
    const run = (ms) => {
        ticks = renders = 0;
        cadence.length = readouts.length = dts.length = 0;
        const end = now + ms;
        for (const step = 1000 / hz; now < end; now += step) {
            for (const t of timers.filter((x) => x.at <= now)) { timers = timers.filter((x) => x !== t); t.fn(); }
            const q = queue;
            queue = [];
            for (const f of q) f(now);
        }
        return { ticks, renders, cadence: [...cadence], readouts: [...readouts], dts: [...dts] };
    };
    run(1000);
    return { run, loop, store, clock, moves, fire: (type) => { for (const f of heard[type] ?? []) f({}); }, heard };
}

test('paused and still: some twenty looks a second, and not one picture', () => {
    for (const hz of [60, 165]) {
        const r = stage({ hz }).run(2000);
        assert.equal(r.renders, 0);
        assert.ok(r.ticks / 2 < 30 && r.ticks / 2 >= 1000 / (NAP_MS + 20), `${hz} Hz: ${r.ticks / 2} looks a second`);
        assert.deepEqual(r.cadence, [], 'the time slept is not taken for the display’s pace');
        assert.ok(r.dts.every((dt) => dt < 17), 'nor for a step of the camera');
    }
});

test('live: the readout keeps its four a second, the picture its two', () => {
    const r = stage({ playing: true }).run(4000);
    assert.ok(r.readouts.length >= 15, `${r.readouts.length} readouts in 4 s`);
    for (let i = 1; i < r.readouts.length; i++) assert.ok(r.readouts[i] - r.readouts[i - 1] < FULL_INTERVAL_MS + 20, `${r.readouts[i] - r.readouts[i - 1]} ms`);
    assert.ok(r.renders >= 6 && r.renders <= 9, `${r.renders} pictures in 4 s`);
    assert.ok(r.ticks < 4 * 60, `${r.ticks} looks in 4 s on a 120 Hz display`);
});

test('whatever may matter wakes it at once', () => {
    for (const [what, touch] of Object.entries({
        invalidate: (s) => s.loop.invalidate(), store: (s) => s.store.set({ layers: { beams: false } }), clock: (s) => s.clock.setTime(Date.parse('2027-01-01T00:00:00Z')),
        module: (s) => s.loop.replaceModule(null, { object3d: {} }, 'x'),
    })) {
        const s = stage();
        s.run(500);
        touch(s);
        assert.equal(s.run(1000 / 120 + 1).renders, 1, what);
    }
    for (const type of ['pointermove', 'pointerdown', 'wheel', 'keydown', 'touchstart']) {
        const s = stage();
        s.run(500);
        s.moves.on = true;                                   // (what the input set in motion is seen in the very next frame)
        s.fire(type);
        assert.ok(s.run(1000 / 120).renders >= 1, type);
    }
});

test('the interface stepping back costs the globe no picture; the sky view goes without its charts then', () => {
    for (const mode of ['orbit', 'sky']) {
        const s = stage({ mode });
        s.store.set({ view: { ...s.store.get().view, mode } });
        s.run(500);
        s.store.set({ ui: { ...s.store.get().ui, still: true } }, 'still');
        assert.equal(s.run(50).renders > 0, mode === 'sky', mode);
    }
});

test('a motion nobody announced starts within a nap, and then every frame is its own', () => {
    const s = stage({ hz: 60 });
    s.run(500);
    s.moves.on = true;
    const r = s.run(1000);
    assert.ok(r.renders >= 60 - Math.ceil((NAP_MS + 17) / 16.7), `${r.renders} of 60`);
});

test('no nap where something moves by itself, and none left behind', () => {
    const s = stage({ mode: 'sky', falling: () => true });
    assert.ok(s.run(1000).ticks > 55, 'rain (at 120 Hz every second look follows a picture too soon)');
    const t = stage();
    t.loop.dispose();
    assert.ok(Object.values(t.heard).every((x) => !x.size), 'its listeners go with it');
});
