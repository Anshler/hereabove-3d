// Tests for js/app/loop.js render-on-demand: star twinkle (only while stars are visible, at most
// ~30 Hz) and the display-cadence feed to the governor. Driven by a fake requestAnimationFrame,
// a stub render context and the real store, clock and snapshot.
import test from 'node:test';
import assert from 'node:assert/strict';
import { createLoop, TWINKLE_FRAME_MS, FINE_FOV_DEG, RAIN_FRAME_MS, PACE_MS } from '../js/app/loop.js';
import { createStore } from '../js/core/store.js';
import { createClock } from '../js/core/clock.js';
import { SOLAR_FILTER, SOLAR_FILTER_PLAIN } from '../js/astro/photometry.js';

const LUXOR = { latDeg: 25.7, lonDeg: 32.6, elevM: 0, name: 'Luxor', country: 'Egypt', tz: 'Africa/Cairo', tzApprox: false, source: 'url' };
const NIGHT = Date.parse('2027-08-01T22:00:00Z'); // Sun −46°
const DAY = Date.parse('2027-08-02T08:00:00Z'); // Sun +62°
const near = (a, b, eps, msg) => assert.ok(Math.abs(a - b) <= eps, `${msg}: ${a}`);
const TOTALITY = Date.parse('2027-08-02T10:07:00Z'); // Sun +82°, fully covered

/**
 * An app on a display ticking every `frameMs` (paused unless `rate` ≠ 1). Returns counters after
 * `ms`. `headless`: no render stack yet (boot); `probeTicks`: the governor's probe() answers true
 * that many times.
 * @param {{tMs:number, frameMs?:number, ms?:number, twinkle?:boolean, mode?:'sky'|'orbit',
 *          reducedMotion?:boolean, stars?:boolean, headless?:boolean, rate?:number, probeTicks?:number}} o
 */
function run({
    tMs, frameMs = 1000 / 60, ms = 2000, twinkle = true, mode = 'sky', reducedMotion = false, stars = true, headless = false,
    rate = 1, probeTicks = 0, playing = rate !== 1, fov = 60, lift = null, alive = null, lively = true, rain = null, overcast = null,
}) {
    let queue = [];
    const win = {
        requestAnimationFrame(fn) { queue.push(fn); return queue.length; },
        cancelAnimationFrame() {},
        addEventListener() {},
        removeEventListener() {},
    };
    const doc = { visibilityState: 'visible', addEventListener() {}, removeEventListener() {} };
    const store = createStore({
        observer: LUXOR,
        layers: { stars },
        display: { lively },
        status: { phase: 'ready', reducedMotion, introPlaying: false },
    });
    const clock = createClock({ tMs, playing, rate });
    const counts = { rains: [], renders: 0, idle: [], samples: [], applies: 0 };
    let probeLeft = 0;
    const governor = {
        idle(dt) { counts.idle.push(dt); },
        sample(dt) { counts.samples.push(dt); return null; },
        probe() { return probeLeft-- > 0; },
    };
    const rc = { renderer: null, camera: {}, size: { w: 100, h: 100 }, render() { counts.renders++; } };
    // rain(s): falls, and is drawn between two frames of the scene (render/context.js renderRain).
    if (rain) Object.assign(rc, { rain: { step() {} }, renderRain(s) { if (!rain(s)) return false; counts.rains.push(s * 1000); return true; } });
    const rig = { mode, skyBlend: mode === 'sky' ? 1 : 0, tweening: false, camera: { fov }, update() { return false; } };
    const probe = { object3d: {}, apply() { counts.applies++; } };
    const render = headless ? {} : { rc, rig, modules: [probe], getTierCfg: () => ({ twinkle, labelCap: 40 }), lift, alive, falling: rain ? () => true : null, overcast };
    const loop = createLoop({ clock, store, bus: { emit() {} }, win, doc, governor, ...render });
    loop.start();
    // Let the boot frames (first snapshot, view mode) settle, then count.
    let now = 1000;
    const step = () => {
        const fns = queue;
        queue = [];
        for (const fn of fns) fn(now);
        now += frameMs;
    };
    for (let i = 0; i < 5; i++) step();
    counts.renders = counts.rains.length = 0;
    counts.applies = 0;
    counts.idle.length = 0;
    counts.samples.length = 0;
    probeLeft = probeTicks;
    const ticks = Math.round(ms / frameMs);
    for (let i = 0; i < ticks; i++) step();
    loop.dispose();
    return { ...counts, ticks, perSecond: counts.renders / (ms / 1000) };
}

test('twinkle at night in sky view renders at ~30 Hz, whatever the display rate', () => {
    for (const hz of [60, 120, 144, 165]) {
        const r = run({ tMs: NIGHT, frameMs: 1000 / hz });
        assert.ok(r.perSecond >= 27 && r.perSecond <= 34, `${hz} Hz display: ${r.perSecond} frames/s`);
        assert.deepEqual(r.samples, [], `${hz} Hz: throttled frames are never consecutive, so never governor samples`);
        // The tick right after a render may carry its cost; only later idle ticks are cadence.
        if (hz === 60) assert.deepEqual(r.idle, [], '60 Hz: every idle tick follows a render');
        for (const dt of r.idle) assert.ok(Math.abs(dt - 1000 / hz) < 1e-6, `${hz} Hz: ${dt}`);
    }
    assert.ok(TWINKLE_FRAME_MS > 1000 / 60 && TWINKLE_FRAME_MS <= 1000 / 30);
});

test('a 30 Hz display draws twinkle on every tick and feeds the governor its consecutive frames', () => {
    const r = run({ tMs: NIGHT, frameMs: 1000 / 30 });
    assert.equal(r.renders, r.ticks);
    assert.equal(r.samples.length, r.ticks);
});

test('no twinkle frames when no star is visible or twinkle is off', () => {
    assert.equal(run({ tMs: DAY }).renders, 0, 'daytime sky view, Sun 62° up: idle like the orbit view');
    assert.equal(run({ tMs: NIGHT, twinkle: false }).renders, 0, 'tier without twinkle');
    assert.equal(run({ tMs: NIGHT, mode: 'orbit' }).renders, 0, 'orbit view');
    assert.equal(run({ tMs: NIGHT, reducedMotion: true }).renders, 0, 'reduced motion');
    assert.equal(run({ tMs: NIGHT, stars: false }).renders, 0, 'star layer off');
});

test('under a closed deck no star twinkles; through a thin one they do', () => {
    assert.equal(run({ tMs: NIGHT, overcast: () => 1 }).renders, 0);
    assert.ok(run({ tMs: NIGHT, overcast: () => 0.85 }).perSecond > 25);
});

test('totality brings the stars, and their twinkle, out in a daytime sky', () => {
    const r = run({ tMs: TOTALITY });
    assert.ok(r.perSecond >= 27 && r.perSecond <= 34, `${r.perSecond} frames/s`);
});

test('idle ticks feed the governor the display cadence', () => {
    for (const hz of [30, 48, 60, 144]) {
        const r = run({ tMs: DAY, frameMs: 1000 / hz });
        assert.equal(r.renders, 0);
        assert.equal(r.idle.length, r.ticks, `${hz} Hz: every tick is idle`);
        for (const dt of r.idle) assert.ok(Math.abs(dt - 1000 / hz) < 1e-6, `${hz} Hz: ${dt}`);
        assert.deepEqual(r.samples, []);
    }
    const boot = run({ tMs: NIGHT, frameMs: 1000 / 30, headless: true });
    assert.equal(boot.idle.length, boot.ticks, 'the headless boot ticks count too (before the intro renders)');
});

test('the governor\'s cadence probe holds frames back even while animating', () => {
    const lapse = run({ tMs: DAY, mode: 'orbit', rate: 3600 });
    assert.equal(lapse.renders, lapse.ticks, 'a time-lapse draws every tick');
    assert.equal(lapse.idle.length, 0);
    const probed = run({ tMs: DAY, mode: 'orbit', rate: 3600, probeTicks: 8 });
    assert.equal(probed.renders, probed.ticks - 8, 'eight ticks held back');
    assert.equal(probed.idle.length, 7, 'the first held tick follows a render; the other seven are cadence');
    assert.equal(probed.samples.length, lapse.samples.length - 9, 'and the first frame after them is not consecutive');
});

test('the sky view\'s lift: a frame on every tick while it moves, none at rest', () => {
    const lift = { left: 0, dts: [], update(dt) { this.dts.push(dt); return this.left-- > 0; } };
    assert.equal(run({ tMs: DAY, lift }).renders, 0, 'at rest');
    near(lift.dts.at(-1), 1 / 60, 1e-9, 'seconds, every tick');
    lift.left = 5 + 30;   // the boot frames, then half a second
    const r = run({ tMs: DAY, lift });
    assert.equal(r.renders, 30);
    // A throwing lift is reported once and dropped: the loop goes on.
    const err = console.error;
    let said = 0;
    console.error = () => { said++; };
    try {
        assert.equal(run({ tMs: DAY, lift: { update() { throw new Error('x'); } } }).renders, 0);
    } finally {
        console.error = err;
    }
    assert.equal(said, 1);
});

test('telescope zoom: below FINE_FOV_DEG a running clock recomputes the snapshot and draws every frame', () => {
    // Live 1× at a 1° field: the sky turns 15″/s, pixels per second, so every frame moves it.
    const fine = run({ tMs: NIGHT, rate: 1, playing: true, twinkle: false, fov: FINE_FOV_DEG / 2, ms: 1000 });
    assert.equal(fine.applies, fine.ticks, 'a fresh snapshot on every tick');
    assert.equal(fine.renders, fine.ticks, 'a frame on every tick');
    // At a wide field the same clock refreshes twice a second (SNAP_STALE_MS) and draws only then.
    const wide = run({ tMs: NIGHT, rate: 1, playing: true, twinkle: false, fov: 30, ms: 1000 });
    assert.ok(wide.applies <= 3 && wide.renders <= 3, `wide: ${wide.applies} applies, ${wide.renders} renders`);
    // Paused at a narrow field: nothing to do.
    const paused = run({ tMs: NIGHT, rate: 1, playing: false, twinkle: false, fov: 1, ms: 1000 });
    assert.equal(paused.applies, 0);
    assert.equal(paused.renders, 0);
});

/** A sky-view app whose exposure (rc.setExposure) is recorded; `frames(ms)` runs it. */
function exposureApp({ tMs, fov, bloom = {} }) {
    let queue = [];
    let now = 1000;
    const win = { requestAnimationFrame(fn) { queue.push(fn); return queue.length; }, cancelAnimationFrame() {}, addEventListener() {}, removeEventListener() {} };
    const doc = { visibilityState: 'visible', addEventListener() {}, removeEventListener() {} };
    const store = createStore({ observer: LUXOR, view: { mode: 'sky' }, selection: 'sun', status: { phase: 'ready' } });
    const seen = [1];
    let loop = null, renders = 0;
    const rc = {
        renderer: null, camera: {}, size: { w: 100, h: 100 }, render() { renders++; },
        setExposure(e) { if (Math.abs(seen.at(-1) - e) >= 1e-4) { seen.push(e); loop.invalidate(); } },
    };
    const rig = { mode: 'sky', skyBlend: 1, tweening: false, camera: { fov }, update() { return false; } };
    loop = createLoop({ clock: createClock({ tMs, playing: false }), store, bus: { emit() {} }, win, doc, rc, rig, modules: [], getTierCfg: () => ({ twinkle: false, labelCap: 40, bloom }) });
    loop.start();
    const frames = (ms) => {
        const n = renders;
        for (let t = 0; t < ms; t += 16) { const fns = queue; queue = []; for (const fn of fns) fn(now); now += 16; }
        return renders - n;
    };
    frames(100);
    const scope = (s) => store.set({ ui: { ...store.get().ui, scope: s } });
    return { store, rig, seen, frames, scope, dispose: () => loop.dispose(), exposure: () => seen.at(-1) };
}

test('the telescope on the Sun eases a solar filter in, and out again when another view or target takes over', () => {
    const app = exposureApp({ tMs: DAY, fov: 0.7 });
    assert.deepEqual(app.seen, [1], 'a narrow field alone puts no filter on');
    app.scope({ id: 'sun', fovDeg: 0.7 });
    app.frames(1000);
    const full = app.exposure();
    assert.ok(full >= SOLAR_FILTER && full < 1.05 * SOLAR_FILTER, `${full}`);
    assert.ok(app.seen.length > 15, 'eased in');
    for (let i = 1; i < app.seen.length; i++) assert.ok(app.seen[i] < app.seen[i - 1]);
    assert.equal(app.frames(1000), 0, 'and the view idles again');
    // A drag ends the telescope's chip in the same narrow field: no white flash.
    app.scope(null);
    app.frames(1000);
    assert.equal(app.exposure(), full);
    // Zooming out takes it off; it does not come back without the telescope.
    app.rig.camera.fov = 20;
    app.store.set({ layers: { ecliptic: true } });
    app.frames(1000);
    assert.equal(app.exposure(), 1);
    app.rig.camera.fov = 0.7;
    app.store.set({ layers: { ecliptic: false } });
    app.frames(1000);
    assert.equal(app.exposure(), 1);
    // Another target.
    app.scope({ id: 'sun', fovDeg: 0.7 });
    app.frames(1000);
    app.store.set({ selection: 'moon', ui: { ...app.store.get().ui, scope: { id: 'moon', fovDeg: 0.7 } } });
    app.frames(1000);
    assert.equal(app.exposure(), 1, 'the Moon needs none');
    app.dispose();
});

test('the solar filter comes off for totality, is lighter without bloom, and only the Sun gets one', () => {
    const total = exposureApp({ tMs: TOTALITY, fov: 0.7 });
    total.scope({ id: 'sun', fovDeg: 0.7 });
    total.frames(1000);
    assert.deepEqual(total.seen, [1]);
    total.dispose();
    const low = exposureApp({ tMs: DAY, fov: 0.7, bloom: null });
    low.scope({ id: 'sun', fovDeg: 0.7 });
    low.frames(1000);
    assert.ok(low.exposure() >= SOLAR_FILTER_PLAIN && low.exposure() < 1.05 * SOLAR_FILTER_PLAIN);
    low.dispose();
    const wide = exposureApp({ tMs: DAY, fov: 5 });
    wide.scope({ id: 'sun', fovDeg: 5 });
    wide.frames(1000);
    assert.deepEqual(wide.seen, [1], 'an eclipse framing opened from a link');
    wide.dispose();
});

// A host=mars link: app/world-host.js adds the Mars sky as soon as a renderer exists, often before
// main.js attaches the stack. Dropped there, the dome kept uFade 0: a black sky over a lit desert.
test('a module added before the first stack is attached joins it and is drawn', () => {
    let queue = [];
    const win = {
        requestAnimationFrame(fn) { queue.push(fn); return queue.length; },
        cancelAnimationFrame() {},
        addEventListener() {},
        removeEventListener() {},
    };
    const doc = { visibilityState: 'visible', addEventListener() {}, removeEventListener() {} };
    const store = createStore({ observer: LUXOR, status: { phase: 'ready', reducedMotion: false, introPlaying: false } });
    const loop = createLoop({ clock: createClock({ tMs: DAY, playing: false }), store, bus: { emit() {} }, win, doc });
    const module = () => {
        const n = { apply: 0, update: 0 };
        return { n, object3d: {}, apply() { n.apply++; }, update() { n.update++; } };
    };
    let at = 1000;
    const step = () => { const fns = queue; queue = []; at += 17; for (const fn of fns) fn(at); };
    const early = module(), a = module(), b = module();
    loop.start();
    step();
    loop.replaceModule(null, early, 'marsSky');
    const stack = (modules) => ({
        rc: { renderer: null, camera: {}, size: { w: 100, h: 100 }, render() {} },
        rig: { mode: 'sky', skyBlend: 1, tweening: false, camera: { fov: 60 }, update() { return false; } },
        modules, getTierCfg: () => ({ twinkle: false, labelCap: 40 }),
    });
    loop.attach(stack([a]));
    step();
    for (const m of [early, a]) assert.ok(m.n.apply > 0 && m.n.update > 0, JSON.stringify(m.n));
    // A later attach replaces the whole stack.
    const was = early.n.update;
    loop.attach(stack([b]));
    step();
    assert.ok(b.n.update > 0);
    assert.equal(early.n.update, was);
    loop.dispose();
});

test('leaves and water keep the sky view moving at the twinkle\'s pace, unless switched off, slow or still', () => {
    const alive = () => true;
    near(run({ tMs: DAY, frameMs: 1000 / 120, alive }).renders, 60, 6, 'about 30 a second for two seconds');
    assert.equal(run({ tMs: DAY }).renders, 0, 'nothing moves: nothing is drawn');
    assert.equal(run({ tMs: DAY, alive, lively: false }).renders, 0, 'switched off in Display');
    assert.equal(run({ tMs: DAY, alive, reducedMotion: true }).renders, 0);
    assert.equal(run({ tMs: DAY, alive, mode: 'orbit' }).renders, 0, 'only on the street');
    // 80 ms a frame: after 40 late ones the world stands still, to spare the machine.
    const slow = run({ tMs: DAY, frameMs: 80, ms: 12000, alive }).renders;
    assert.ok(slow > 30 && slow < 60, `${slow} frames, then rest`);
});

test('what looks again every few seconds is not a slow machine: after minutes of rest the surroundings still wake', () => {
    // (An aurora not to be seen asks for one frame in four seconds, render/aurora-sky.js: 75 of them here.)
    const wakes = (frameMs) => {
        let tick = 0;
        const rest = 300000 / frameMs, every = Math.round(4000 / frameMs);
        // (The lift is asked once a tick, alive() also after a frame.)
        return run({ tMs: DAY, frameMs, ms: 312000, lift: { update() { tick++; return false; } }, alive: () => tick > rest || tick % every === 0 }).renders;
    };
    near(wakes(1000 / 60), 75 + 12 * 30, 8, 'one in four seconds for five minutes, then thirty a second for twelve');
    // On a machine that is slow they end all the same, however long it rested before.
    const slow = wakes(80);
    assert.ok(slow > 75 + 30 && slow < 75 + 60, `${slow} frames, then rest`);
});

test('rain falls on between two frames of the scene, at the display\'s rate and no faster than an eye needs', () => {
    const rain = () => true;
    for (const hz of [60, 75, 100, 120, 144, 240]) {
        const r = run({ tMs: DAY, frameMs: 1000 / hz, rain }), all = (r.renders + r.rains.length) / 2;
        assert.ok(r.perSecond >= 24 && r.perSecond <= 38, `${hz} Hz: ${r.perSecond} frames of the scene, as without`);
        assert.ok(all > 55 && all < 92 && all <= hz + 1, `${hz} Hz: ${all} pictures a second`);
        for (let i = 1; i < r.rains.length; i++) assert.ok(r.rains[i] - r.rains[i - 1] >= RAIN_FRAME_MS - 1e-6);
        assert.deepEqual(r.samples, [], 'none of them is a sample for the governor');
    }
    assert.equal(run({ tMs: DAY, frameMs: 1000 / 30, rain }).rains.length, 0, 'a slow display has no room for any');
    assert.equal(run({ tMs: DAY, rain, reducedMotion: true }).rains.length, 0);
    const none = run({ tMs: DAY, rain: () => false });
    assert.ok(none.rains.length === 0 && none.renders > 50, 'nothing to draw it over: the scene\'s own frames go on');
});

test('no error can stop the loop: a throwing predicate, or a throw anywhere in a frame', () => {
    const errors = [], was = console.error;
    console.error = (...a) => errors.push(a);
    try {
        // (A place that is going away once made this getter throw, and the app froze for good.)
        const r = run({ tMs: NIGHT, alive: () => { throw new TypeError('null has no waterM'); } });
        near(r.renders, 60, 6, 'the stars go on twinkling');
        const l = run({ tMs: NIGHT, lift: { get moving() { throw new Error('boom'); }, update() { throw new Error('boom'); } } });
        assert.ok(l.renders > 40, `${l.renders} frames with a broken lift`);
    } finally { console.error = was; }
    assert.ok(errors.length >= 1 && errors.length < 6, 'said once each, not every frame');
});

test('never more than some hundred pictures a second, and never one on top of two the card is still at: a full card freezes the machine, sound and all', () => {
    assert.ok(PACE_MS > 1000 / 111 && PACE_MS < 1000 / 101);
    for (const [hz, want] of [[60, 60], [90, 90], [100, 100], [120, 60], [144, 72], [165, 82.5], [240, 80]]) {
        const c = run({ tMs: DAY, frameMs: 1000 / hz, ms: 2000, rate: 3600, stars: false });
        near(c.renders / 2, want, 2, `${hz} Hz`);
        assert.ok(c.samples.every((dt) => Math.abs(dt - 1000 / want) < 0.5), 'and the governor is told the pictures\' own interval');
    }
    // A card that needs 40 ms a picture: the next waits until it is done.
    let queue = [], now = 1000, done = [], most = 0, drawn = 0;
    const win = { requestAnimationFrame(fn) { queue.push(fn); return queue.length; }, cancelAnimationFrame() {}, addEventListener() {}, removeEventListener() {} };
    const rc = {
        renderer: null, camera: {}, size: { w: 100, h: 100 },
        render() { drawn++; done.push(Math.max(now, done.at(-1) ?? 0) + 40); most = Math.max(most, done.filter((t) => t > now).length); },
        busy: () => done.filter((t) => t > now).length >= 2,
    };
    const loop = createLoop({
        clock: createClock({ tMs: DAY, playing: true, rate: 3600 }), store: createStore({ observer: LUXOR, status: { phase: 'ready', reducedMotion: false, introPlaying: false } }), bus: { emit() {} }, win,
        doc: { visibilityState: 'visible', addEventListener() {}, removeEventListener() {} }, rc,
        rig: { mode: 'orbit', skyBlend: 0, tweening: false, camera: { fov: 60 }, update() { return true; } }, modules: [], getTierCfg: () => ({ twinkle: false, labelCap: 40 }),
    });
    loop.start();
    const go = (ms) => { for (const end = now + ms; now < end;) { now += 1000 / 165; const fns = queue; queue = []; for (const fn of fns) fn(now); } };
    go(3000);
    assert.ok(most <= 2, `${most} in line`);
    near(drawn / 3, 25, 3, 'as many as it can do');
    // One that never says it is done is not waited for forever.
    rc.busy = () => true;
    drawn = 0;
    go(3000);
    assert.ok(drawn >= 8 && drawn < 20, `${drawn}`);
    loop.dispose();
});
