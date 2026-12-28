// Steps in the sky view (js/app/step.js): when one goes, when not, and who stands there afterwards. What draws them is a stand-in here (render/steps.js has tests of its own).
import test from 'node:test';
import assert from 'node:assert/strict';
import { createWalk, bindWalk, chargeAt, goMs, onRing, walkedTo, LEAST_MS, MOST_MS, NAMED_M, BASE_M, AHEAD_M } from '../js/app/step.js';
import { createStore, basePlace, canWalk } from '../js/core/store.js';
import { createBus } from '../js/core/bus.js';
import { bindLift } from '../js/app/lift.js';

const DEG = Math.PI / 180, M = 1 / (DEG * 6371000), HOME = { latDeg: 21.0285, lonDeg: 105.8542, elevM: 0, name: 'Old Quarter', country: 'Vietnam', cc: 'VN', tz: 'Asia/Ho_Chi_Minh', tzApprox: false, source: 'city' };
/** The spot so many metres east and north of an observer. */
const off = (o, e, n) => ({ lat: Math.round((o.latDeg + n * M) * 1e6) / 1e6, lon: Math.round((o.lonDeg + e * M / Math.cos(o.latDeg * DEG)) * 1e6) / 1e6 });
const flush = async () => { for (let i = 0; i < 12; i++) await null; };

/** A clock one turns by hand, with its animation frames. */
function handClock() {
    let t = 1000, q = [];
    return {
        now: () => t, raf: (fn) => { q.push(fn); }, get waiting() { return q.length; },
        /** `ms` on, in frames of 16 ms. */
        async run(ms) { for (const end = t + ms; t < end;) { t = Math.min(t + 16, end); const was = q; q = []; for (const fn of was) fn(t); await flush(); } },
        skip(ms) { t += ms; },
    };
}

/** ground.steps as render/steps.js fills it in, drawn by nobody: `at` is the observer one steps from. */
function fakeSteps(clock, store, { ready = () => 1, how = 'ok', arriveMs = 100 } = {}) {
    const calls = [];
    let spot = null, busy = 'idle', shown = true;
    const later = (ms, fn) => { const end = clock.now() + ms, wait = () => (clock.now() >= end ? fn() : clock.raf(wait)); clock.raf(wait); };
    const steps = {
        calls, can: true, onSwap: null, k: 0, ready_: ready, how,
        get busy() { return busy; }, set busy(v) { busy = v; },
        get ready() { return steps.ready_(clock.now() - steps.t0); },
        get shown() { return shown; }, set shown(v) { if (v !== shown) calls.push(['shown', v]); shown = v; },
        looks: 0, under: null, look() { steps.looks++; return steps.under ? { ...steps.under } : null; },
        aheads: [], next: null, ahead(m) { steps.aheads.push(m); return steps.next; },
        hover(h) { calls.push(['hover', h ? h.e : null]); },
        flash(h, ok) { calls.push(['flash', h.e, ok]); },
        begin(h) { if (busy !== 'idle') return null; busy = 'charge'; steps.t0 = clock.now(); steps.k = 0; spot = off(store.get().observer, h.e, h.n); calls.push(['begin', h.e]); return spot; },
        charge(k) { assert.ok(k >= steps.k, 'the light never runs back'); steps.k = k; },
        cancel() { calls.push(['cancel']); busy = 'idle'; },
        go(ms) { calls.push(['go', ms]); busy = 'glide'; return new Promise((done) => later(ms, () => { if (busy !== 'glide') { done(); return; } busy = 'settle'; if (steps.how === 'ok') steps.onSwap(spot); done(); })); },
        arrive() { return new Promise((done) => later(arriveMs, () => { busy = 'idle'; done(steps.how === 'ok' ? { ok: true } : { ok: false, late: steps.how === 'late' }); })); },
        swapLate() { steps.onSwap(spot); },
    };
    return steps;
}
const at = (e, n, o) => ({ e, n, z: 0, dist: Math.hypot(e, n, 1.7), open: true, wall: false, ...o });
const street = (o) => createStore({ observer: HOME, view: { mode: 'sky' }, status: { scenery: 'ready', phase: 'ready' }, ...o });

/** The rules over a store. */
function rules(o = {}) {
    const clock = handClock(), store = street(), steps = fakeSteps(clock, store, o), told = [];
    let may = true;
    const walk = createWalk({
        steps, now: clock.now, raf: clock.raf, may: () => may && store.get().view.mode === 'sky', tell: (p, d) => told.push(d && 'ok' in d ? [p, d.ok] : [p]),
        here: () => (store.get().view.mode === 'sky' ? store.get().observer : null), who: () => store.get().observer,
        stand: (s) => store.set({ observer: walkedTo(store.get().observer, s) }, 'step'),
    });
    return { clock, store, steps, walk, told, forbid() { may = false; } };
}
const names = (steps) => steps.calls.map((c) => c[0]);

// ---- the charge ----------------------------------------------------------------------------------------------------------------------------------------

test('the light runs a second at least and two at most, and shows how far the place is', () => {
    const run = (ready) => { let k = 0, ms = 0; const seen = []; while (k < 1) { ms += 16; const was = k; k = chargeAt(k, ms, 16, ready(ms)); assert.ok(k > was, `it always moves (${ms} ms)`); seen.push(k); } return { ms, seen }; };
    assert.ok(Math.abs(run(() => 1).ms - LEAST_MS) <= 16, 'ready at once: a second all the same');
    assert.ok(Math.abs(run(() => 0.12).ms - MOST_MS) <= 16, 'never ready: two, and off');
    const mid = run((ms) => (ms < 1300 ? 0.55 : 1));
    assert.ok(mid.ms > 1300 && mid.ms < 1560, `ready at 1.3 s: soon after (${mid.ms} ms)`);
    assert.ok(mid.seen.every((k, i) => !i || k - mid.seen[i - 1] < 0.08), 'and it runs the rest, it does not jump');
    assert.equal(chargeAt(0.3, 5000, 4000, 0), 1, 'a page that stood still does not start over');
});

test('one goes when it has run round, stands there when the new place does, and may go on then', async () => {
    const { clock, store, steps, walk, told } = rules();
    assert.equal(walk.take(at(20, 0)), 'go');
    assert.equal(walk.state, 'charge');
    await clock.run(960);
    assert.equal(walk.state, 'charge');
    assert.equal(store.get().observer, store.get().observer.from ?? store.get().observer, 'nobody has moved yet');
    await clock.run(60);
    assert.equal(walk.state, 'glide');
    assert.deepEqual(steps.calls.at(-1), ['go', goMs(Math.hypot(20, 1.7))]);
    assert.ok(!store.get().observer.spot);
    await clock.run(goMs(20) + 40);
    assert.equal(walk.state, 'settle');
    const o = store.get().observer;
    assert.deepEqual([o.latDeg, o.lonDeg, o.spot, o.name], [...Object.values(off(HOME, 20, 0)), true, 'Old Quarter'], 'in the frame of the swap');
    await clock.run(140);
    assert.equal(walk.state, 'idle');
    assert.deepEqual(told, [['charge'], ['go'], ['there', true]]);
    await clock.run(500);
    assert.equal(clock.waiting, 0, 'at rest nothing ticks');
    assert.equal(walk.take(at(0, 30)), 'go');
});

test('a place that is still being built holds him back to two seconds; the way takes 0.7 to 1.2 s', async () => {
    const { clock, steps, walk } = rules({ ready: () => 0.35 });
    walk.take(at(5, 5));
    await clock.run(1900);
    assert.equal(walk.state, 'charge');
    await clock.run(120);
    assert.equal(walk.state, 'glide');
    assert.equal(steps.k, 1);
    assert.ok(goMs(1) >= 700 && goMs(1) < 710 && goMs(50) > goMs(5) && goMs(100) === 1200);
});

test('one step at a time: whatever is clicked meanwhile only gives the dull light', async () => {
    const { clock, steps, walk } = rules();
    walk.take(at(20, 0));
    for (const ms of [300, 900, 650]) {
        await clock.run(ms);
        const n = steps.calls.length;
        assert.equal(walk.take(at(-30, 4), 0.03), 'busy', walk.state);
        assert.deepEqual(steps.calls.slice(n), [['flash', -30, false]]);
        // (The key has no place of its own: the light where he goes.)
        assert.equal(walk.take(walk.goal), 'busy');
        assert.deepEqual(steps.calls.at(-1), ['flash', 20, false]);
    }
    assert.equal(names(steps).filter((x) => x === 'begin').length, 1);
    await clock.run(1200);
    // A place that comes late dissolves by itself: nobody goes during that.
    steps.busy = 'settle';
    assert.equal(walk.take(at(1, 9), 0.03), 'busy');
});

test('blocked ground says a short no; where nobody can walk nothing is said at all', () => {
    const { steps, walk, forbid } = rules();
    assert.equal(walk.take(at(20, 0, { open: false })), 'no');
    assert.deepEqual(steps.calls, [['flash', 20, false]]);
    steps.can = false;
    assert.equal(walk.take(at(20, 0)), null);
    steps.can = true;
    forbid();
    assert.equal(walk.take(at(20, 0)), null);
    assert.equal(steps.calls.length, 1);
    assert.equal(walk.state, 'idle');
});

// ---- calling it off --------------------------------------------------------------------------------------------------------------------------------------

test('a click on the running light, Esc, or whatever takes the street away calls it off, and one stays', async () => {
    const cases = {
        'a click on the light': (r) => assert.equal(r.walk.take(at(20.3, 0.2), 0.02), 'off'),
        Esc: (r) => assert.equal(r.walk.off(), true),
        'the globe': (r) => r.store.set({ view: { mode: 'orbit' } }),
        'another place': (r) => r.store.set({ observer: { latDeg: 48.8584, lonDeg: 2.2945 } }, 'actions'),
        'something that wants him to stand still': (r) => r.forbid(),
        'the street let go of': (r) => { r.steps.busy = 'idle'; },
    };
    for (const [name, act] of Object.entries(cases)) {
        const r = rules();
        r.walk.take(at(20, 0));
        await r.clock.run(700);
        act(r);
        const o = r.store.get().observer;
        await r.clock.run(3000);
        assert.equal(r.walk.state, 'idle', name);
        assert.deepEqual(names(r.steps), ['begin', 'cancel'], name);
        assert.equal(r.store.get().observer, o, `${name}: nobody moves`);
        assert.deepEqual(r.told, [['charge'], ['off']], name);
        assert.equal(r.walk.off(), false, 'and there is nothing left to call off');
    }
});

test('once under way one arrives: Esc and a click no longer hold him; leaving the street leaves him on the new spot', async () => {
    const a = rules();
    a.walk.take(at(20, 0));
    await a.clock.run(1300);
    assert.equal(a.walk.state, 'glide');
    assert.equal(a.walk.off(), false);
    assert.equal(a.walk.take(at(20, 0), 0.02), 'busy');
    a.store.set({ view: { mode: 'orbit' } });
    await a.clock.run(40);
    assert.equal(a.store.get().observer.spot ?? false, false, 'not yet: the street is still in the picture');
    await a.clock.run(goMs(20));
    assert.equal(a.walk.state, 'idle');
    assert.equal(a.store.get().observer.lonDeg, off(HOME, 20, 0).lon);
    // Another place chosen meanwhile is stronger, whenever the picture swaps.
    const b = rules(), paris = { latDeg: 48.8584, lonDeg: 2.2945 };
    b.walk.take(at(20, 0));
    await b.clock.run(1300);
    b.store.set({ observer: paris }, 'actions');
    await b.clock.run(3000);
    assert.equal(b.store.get().observer.latDeg, paris.latDeg);
    assert.equal(b.walk.state, 'idle');
});

test('the street switched off on the way: whoever draws it lets go at once, and he stands where he went; a city chosen on the globe meanwhile stays chosen', async () => {
    const a = rules({ how: 'failed', arriveMs: 0 }), paris = { latDeg: 48.8584, lonDeg: 2.2945 };
    a.walk.take(at(20, 0));
    await a.clock.run(1300);
    a.steps.busy = 'idle';                                   // (render/steps.js stopped: both promises end)
    a.store.set({ view: { mode: 'orbit' } });
    await a.clock.run(40);
    await a.clock.run(goMs(20));
    assert.deepEqual([a.walk.state, a.store.get().observer.lonDeg], ['idle', off(HOME, 20, 0).lon]);
    assert.equal(a.told.length, 3);
    const b = rules();
    b.walk.take(at(20, 0));
    await b.clock.run(1300);
    b.store.set({ view: { mode: 'orbit' } });
    await b.clock.run(100);
    b.store.set({ observer: paris }, 'actions');
    await b.clock.run(3000);
    assert.deepEqual([b.walk.state, b.store.get().observer.latDeg], ['idle', paris.latDeg]);
});

test('what cannot begin while he is on his way waits for its end: nobody on his way, nothing waits', async () => {
    const { clock, steps, walk } = rules(), done = [];
    const wish = (k) => walk.after(() => done.push([k, walk.state]));
    assert.equal(wish('at rest'), false);
    walk.take(at(20, 0));
    assert.equal(wish('while the light runs'), false, 'that is called off by it');
    await clock.run(1300);
    assert.equal(walk.state, 'glide');
    assert.equal(wish('on the way'), true);
    assert.deepEqual(done, []);
    await clock.run(1200);
    assert.deepEqual([done, steps.busy], [[['on the way', 'idle']], 'idle']);
    walk.take(at(20, 0));
    await clock.run(3000);
    assert.equal(done.length, 1, 'once');
});

test('a place that could not be had, or comes late: he stands on the new spot in the old one, once', async () => {
    for (const how of ['failed', 'late']) {
        const r = rules({ how, ready: () => 0.1 });
        r.walk.take(at(0, 40));
        await r.clock.run(2000 + goMs(41) + 200);
        assert.equal(r.walk.state, 'idle');
        const o = r.store.get().observer;
        assert.equal(o.latDeg, off(HOME, 0, 40).lat, how);
        assert.deepEqual(r.told.at(-1), ['there', false]);
        if (how === 'late') { r.steps.swapLate(); assert.equal(r.store.get().observer.latDeg, o.latDeg); }
        // … and steps add up.
        r.steps.how = 'ok';
        assert.equal(r.walk.take(at(0, 40)), 'go');
        await r.clock.run(3600);
        assert.ok(Math.abs(r.store.get().observer.latDeg - HOME.latDeg - 80 * M) < 2e-6);
        // One that belongs to a place he has left for another says nothing any more.
        r.store.set({ observer: { latDeg: 1, lonDeg: 2 } }, 'actions');
        r.steps.swapLate();
        assert.equal(r.store.get().observer.latDeg, 1);
    }
});

test('a click on the light is meant as one sees it: a finger beside it, and along the way it lies flat', () => {
    const ring = at(0, 40), px = Math.PI / 3 / 720;
    assert.ok(onRing(at(0, 40), ring, 1.7, 14 * px));
    assert.ok(onRing(at(0, 90), ring, 1.7, 14 * px), 'fifty metres behind it is a finger\'s breadth above it');
    assert.ok(!onRing(at(0, 9), ring, 1.7, 14 * px), 'at one\'s feet is not');
    assert.ok(!onRing(at(6, 40), ring, 1.7, 14 * px), 'nor six metres to a side');
    assert.ok(!onRing(at(0, 90), ring, 60, 14 * px), 'from above, fifty metres are fifty metres');
    assert.ok(onRing(at(0.4, 3), at(0, 3), 1.7, 14 * px) && !onRing(at(1.6, 3), at(0, 3), 1.7, 14 * px));
});

// ---- who he is -------------------------------------------------------------------------------------------------------------------------------------------

test('he keeps his name, country and time zone; farther on the city list names the place, and back home it is home again', () => {
    const hanoi = { city: { name: 'Hanoi', cc: 'VN', country: 'Vietnam', tz: 'Asia/Ho_Chi_Minh' }, km: 1 };
    let asked = 0;
    const services = { cities: { nearest: () => { asked++; return hanoi; }, countryName: () => 'Vietnam' }, tz: null };
    const a = walkedTo(HOME, off(HOME, 15, 0), services);
    assert.deepEqual({ ...a, from: null }, { ...HOME, ...{ latDeg: HOME.latDeg, lonDeg: off(HOME, 15, 0).lon }, spot: true, from: null, home: null });
    assert.equal(a.from, HOME, 'the very object: basePlace');
    let o = a;
    for (let i = 0; i < 3; i++) o = walkedTo(o, off(o, 0, 95), services);
    assert.deepEqual([o.name, asked], ['Old Quarter', 0], `within ${NAMED_M} m`);
    o = walkedTo(o, off(o, 0, 95), services);
    assert.deepEqual([o.name, o.tz, o.source, o.from, asked], ['Hanoi', 'Asia/Ho_Chi_Minh', 'city', HOME, 1]);
    assert.equal(walkedTo(o, off(HOME, 3, 3), services).name, 'Old Quarter');
    // No list, or no city near: the old name is better than none.
    assert.equal(walkedTo(o, off(HOME, 0, 500), { cities: null }).name, 'Old Quarter');
    const far = walkedTo(o, off(HOME, 0, BASE_M + 20), services);
    assert.equal(far.from, null);
    assert.equal(basePlace(far), far, 'a new kilometre is a new place for the almanac');
});

test('where in the street the walk began goes along with him, to the address and the next visit; the next place forgets it', () => {
    const home = { lat: 21.02851234, lon: 105.85424321, az: 123.456, side: -1, z: 7, dry: false, judged: [0, 0] }, a = walkedTo(HOME, off(HOME, 15, 0), {}, home);
    assert.deepEqual(a.home, { lat: 21.028512, lon: 105.854243, az: 123.46, side: -1 });
    assert.deepEqual(walkedTo(a, off(a, 15, 0), {}, { ...home, az: null, side: null }).home, { lat: 21.028512, lon: 105.854243, az: null, side: null });
    assert.equal(walkedTo(HOME, off(HOME, 0, 40000), {}, home).home, null, 'a day\'s walk off it is none of his');
});

test('a walk is one place for whoever asks slowly: the store tells them nothing of it, and the height above the ground stays', () => {
    const store = street(), bus = createBus(), heard = [], eyes = [];
    store.subscribe((s) => basePlace(s.observer), (o) => heard.push(o.name));
    const lift = bindLift({ store, bus, setEye: (m) => eyes.push(m), scenery: () => ({ state: 'ready', maxEyeM: 200 }) });
    lift.set(30);
    for (let i = 1; i < 6; i++) store.set({ observer: walkedTo(store.get().observer, off(HOME, 20 * i, 0)) }, 'step');
    assert.deepEqual(heard, []);
    assert.equal(lift.eyeM, 30);
    store.set({ observer: { latDeg: 1, lonDeg: 1, name: 'Elsewhere', from: null } }, 'actions');
    assert.deepEqual(heard, ['Elsewhere']);
    assert.equal(lift.eyeM, 1.7);
});

// ---- in the app --------------------------------------------------------------------------------------------------------------------------------------------

/** The bound walk on a stand-in canvas. */
function bound(state, o) {
    const clock = handClock(), store = street(state), bus = createBus(), steps = fakeSteps(clock, store, o), on = {}, said = [], kept = [], docOn = {}, sky = { taken: false };
    let looks = 0, retries = 0, lost = null;
    const canvas = {
        cls: new Set(), classList: { toggle: (c, v) => (v ? canvas.cls.add(c) : canvas.cls.delete(c)) }, getBoundingClientRect: () => ({ left: 0, top: 0, width: 1000, height: 500 }),
        addEventListener: (n, fn) => { on[n] = fn; }, removeEventListener: (n) => { delete on[n]; },
    };
    bus.on('announce', (x) => said.push(x));
    const rig = { dragging: false }, doc = { hidden: false, addEventListener: (n, fn) => { docOn[n] = fn; } }, root = { dataset: { layout: 'desktop' } };
    const walk = bindWalk({
        store, bus, steps, canvas, rig, taken: () => sky.taken, persist: (x) => kept.push(x), keepLook: () => { looks++; }, retry: () => { retries++; }, onContextLost: (fn) => { lost = fn; }, root, doc, now: clock.now, raf: clock.raf,
    });
    const move = (x, y, extra) => on.pointermove?.({ pointerType: 'mouse', buttons: 0, clientX: x, clientY: y, ...extra });
    return { clock, store, bus, steps, on, said, kept, sky, canvas, rig, doc, docOn, root, walk, move, get looks() { return looks; }, get retries() { return retries; }, lose: () => lost() };
}
const hovers = (steps) => steps.calls.filter((c) => c[0] === 'hover').map((c) => c[1]);

test('a mouse shows where one could go: one look a frame, none while it drags or rests, none under a world or beside open ground', async () => {
    const w = bound();
    assert.equal(w.steps.shown, true);
    w.steps.under = at(12, 0);
    for (let i = 0; i < 9; i++) w.move(400 + i, 300);
    assert.equal(w.steps.looks, 0, 'after the frame');
    await w.clock.run(16);
    assert.equal(w.steps.looks, 1);
    assert.deepEqual(hovers(w.steps), [12]);
    assert.ok(w.canvas.cls.has('can-go'));
    await w.clock.run(500);
    assert.equal(w.steps.looks, 1, 'a resting mouse asks nothing');
    // The view turns under it: with the frames that show it.
    const camera = { quaternion: { x: 0, y: 0, z: 0, w: 1 }, fov: 60 };
    w.walk.update({ camera });
    await w.clock.run(16);
    w.walk.update({ camera });
    await w.clock.run(16);
    assert.equal(w.steps.looks, 2);
    // A press is no drag yet; a drag is no look.
    w.on.pointerdown({ clientX: 408, clientY: 300 });
    w.move(410, 300, { buttons: 1 });
    assert.equal(hovers(w.steps).at(-1), 12);
    w.rig.dragging = true;
    w.move(430, 300, { buttons: 1 });
    assert.equal(hovers(w.steps).at(-1), null);
    assert.ok(!w.canvas.cls.has('can-go'));
    camera.quaternion.x = 0.1;
    w.walk.update({ camera });
    await w.clock.run(32);
    assert.equal(w.steps.looks, 2);
    w.rig.dragging = false;
    w.on.pointerup({ pointerType: 'mouse', clientX: 430, clientY: 300 });
    await w.clock.run(16);
    assert.deepEqual([w.steps.looks, hovers(w.steps).at(-1)], [3, 12]);
    // A planet low over the roofs is what a click there means.
    w.sky.taken = true;
    w.move(440, 300);
    await w.clock.run(16);
    assert.equal(hovers(w.steps).at(-1), null);
    w.sky.taken = false;
    w.steps.under = at(12, 0, { open: false });
    w.move(441, 300);
    await w.clock.run(16);
    assert.ok(hovers(w.steps).at(-1) === null && !w.canvas.cls.has('can-go'));
    // A finger has no hover, and the interface over the picture takes the mouse away.
    w.steps.under = at(12, 0);
    const n = w.steps.looks;
    w.on.pointermove({ pointerType: 'touch', buttons: 1, clientX: 1, clientY: 1 });
    await w.clock.run(16);
    assert.equal(w.steps.looks, n);
    w.move(442, 300);
    w.on.pointerleave();
    await w.clock.run(16);
    assert.equal(w.steps.looks, n);
});

test('nothing listens where nobody can go, or while the interface is away; the light of a tap comes all the same', async () => {
    const off_ = [{ view: { mode: 'orbit' } }, { view: { mode: 'map' } }, { view: { mode: 'sky' }, host: { id: 'mars' } }, { host: { id: 'earth' }, layers: { landscape: false } },
        { layers: { landscape: true }, status: { webgl: false } }, { status: { webgl: true, scenery: 'loading' } }, { status: { scenery: 'none' } }, { status: { scenery: 'ready', introPlaying: true } }];
    const w = bound();
    assert.deepEqual(Object.keys(w.on).sort(), ['pointerdown', 'pointerleave', 'pointermove', 'pointerup']);
    for (const patch of off_) {
        w.store.set(patch);
        assert.deepEqual([Object.keys(w.on).length, w.steps.shown], [0, false], JSON.stringify(patch));
        assert.equal(w.walk.look({ x: 0, y: 0 }), null);
        assert.equal(w.walk.ahead(), null);
    }
    w.store.set({ status: { introPlaying: false } });
    // A trip (also the one after the sunset), a tour, a long exposure, the ruler, the telescope.
    for (const k of ['trip', 'tour', 'expose', 'ruler', 'scope']) {
        w.store.set({ ui: { [k]: k === 'trip' ? true : { id: 'x' } } });
        assert.equal(canWalk(w.store.get()), false, k);
        assert.equal(Object.keys(w.on).length, 0, k);
        w.store.set({ ui: { [k]: k === 'trip' ? false : null } });
    }
    assert.equal(w.steps.shown, true);
    for (const k of ['cinema', 'still']) {
        w.store.set({ ui: { [k]: true } });
        assert.deepEqual([Object.keys(w.on).length, w.steps.shown], [0, false], k);
        w.steps.under = at(9, 0);
        assert.equal(w.walk.tap(w.walk.look({ x: 0, y: -0.5 }), { touch: true }), 'go', `${k}: a tap still goes`);
        w.walk.off();
        w.store.set({ ui: { [k]: false } });
    }
});

test('a phone: nobody walks by surprise when he only wanted the interface back, a panel down or a menu shut', async () => {
    const w = bound({ ui: { sheet: 'half' } });
    w.root.dataset.layout = 'mobile';
    w.steps.under = at(9, 0);
    const h = () => w.walk.look({ x: 0, y: -0.5 });
    assert.equal(w.walk.tap(h(), { touch: true }), null);
    assert.equal(w.store.get().ui.sheet, 'peek', 'the panel goes down');
    assert.deepEqual(w.steps.calls.at(-1), ['flash', 9, true], 'and a light shows where one could go');
    w.steps.calls.length = 0;
    assert.equal(w.walk.woke({ x: 0, y: -0.5 }, { touch: true }), null);
    assert.deepEqual(w.steps.calls.at(-1), ['flash', 9, true], 'the tap that woke the interface');
    assert.equal(w.walk.tap(h(), { touch: true, shut: true }), null);
    assert.equal(w.walk.state, 'idle');
    assert.equal(w.walk.tap(h(), { touch: true }), 'go');
    // Two quick taps are one.
    assert.equal(w.walk.tap(h(), { touch: true, double: true }), null);
    assert.equal(w.walk.state, 'charge');
    // With the interface hidden the tap shows its button too: whoever presses that had tapped for it.
    w.walk.off();
    w.store.set({ ui: { cinema: true } });
    assert.equal(w.walk.tap(h(), { touch: true }), 'go');
    w.store.set({ ui: { cinema: false } });
    assert.equal(w.walk.state, 'idle');
});

test('whoever clicks in haste goes: only a click after a pause calls the light off', async () => {
    const w = bound({}, { ready: () => 0.1 }), px = { x: 0, y: -0.5 };
    w.steps.under = at(9, 0);
    const click = async (ms, double) => { await w.clock.run(ms); return w.walk.tap(w.walk.look(px), { double }); };
    assert.equal(await click(0), 'go');
    // (The browser calls the second one a double click, the third and all others single ones.)
    assert.equal(await click(110, true), null);
    for (let i = 0; i < 4; i++) assert.equal(await click(110), 'busy');
    assert.equal(w.walk.state, 'charge');
    assert.ok(!names(w.steps).includes('cancel') && !names(w.steps).includes('flash'), 'and nothing flickers');
    assert.equal(await click(300 + 320), 'off', 'that one means it');
    assert.deepEqual([w.walk.state, w.said.at(-1)], ['idle', 'Staying here.']);
});

test('a mouse wakes the interface by moving: its click on the ground goes, also after a rest, unless a world stands there', () => {
    const w = bound();
    w.steps.under = at(9, 0);
    w.sky.taken = true;
    assert.equal(w.walk.woke({ x: 0, y: -0.5 }), null);
    w.sky.taken = false;
    assert.equal(w.walk.woke({ x: 0, y: -0.5 }), 'go');
});

test('a hidden tab and a lost picture call the light off', () => {
    const w = bound();
    w.steps.under = at(9, 0);
    w.walk.tap(w.walk.look({ x: 0, y: 0 }));
    w.docOn.visibilitychange();
    assert.equal(w.walk.state, 'charge', 'still in sight');
    w.doc.hidden = true;
    w.docOn.visibilitychange();
    assert.equal(w.walk.state, 'idle');
    w.walk.tap(w.walk.look({ x: 0, y: 0 }));
    w.lose();
    assert.equal(w.walk.state, 'idle');
});

test('the key goes ahead; the words are said in full once, then in short; the place is kept and the view is not turned', async () => {
    const w = bound();
    w.steps.next = at(0, 15);
    assert.equal(w.walk.ahead(), 'go');
    assert.deepEqual(w.steps.aheads, [AHEAD_M]);
    assert.equal(w.walk.ahead(), 'busy');
    await w.clock.run(3000);
    assert.deepEqual(w.said, ['Walking there. Esc calls it off.', 'You are now 15 m farther north.']);
    assert.deepEqual([w.kept.length, w.kept[0].spot, w.looks], [1, true, 1]);
    w.steps.next = at(15, 0);
    w.walk.ahead();
    await w.clock.run(3000);
    assert.deepEqual(w.said.slice(2), ['Walking…', '21 m north-east of where you began.']);
    w.steps.next = at(-15, -15);
    w.walk.ahead();
    await w.clock.run(3000);
    assert.equal(w.said.at(-1), 'Back where you began.');
    w.walk.ahead();
    assert.equal(w.walk.off(), true);
    assert.equal(w.said.at(-1), 'Staying here.');
    w.steps.next = null;
    assert.equal(w.walk.ahead(), 'no');
    assert.equal(w.said.at(-1), 'No open ground that way.');
});

test('a place that could not be had is asked for once more from the spot one stands on; one that is only late is not', async () => {
    const w = bound({}, { how: 'failed' });
    w.steps.next = at(0, 15);
    w.walk.ahead();
    await w.clock.run(3400);
    assert.equal(w.retries, 1);
    w.steps.next = null;
    assert.equal(w.walk.ahead(), 'no');
    assert.equal(w.retries, 2, 'at the end of what there is: it may be there by now');
    w.steps.next = at(0, 15);
    for (const how of ['late', 'ok']) { w.steps.how = how; w.walk.ahead(); await w.clock.run(3400); }
    w.steps.next = null;
    w.walk.ahead();
    assert.equal(w.retries, 2);
    // It has come meanwhile, and he stands in its middle: what is shut now stays shut.
    w.steps.how = 'failed';
    w.steps.next = at(0, 15);
    w.walk.ahead();
    await w.clock.run(3400);
    assert.equal(w.retries, 3);
    w.steps.walk = { place: { at: { lat: 21, lon: 105 } }, eye: { x: 0, y: 0 } };
    w.steps.next = null;
    for (let i = 0; i < 3; i++) assert.equal(w.walk.ahead(), 'no');
    assert.equal(w.retries, 3);
});
