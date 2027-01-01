// Camera rig behaviour (js/camera/rig.js) driven in Node: the real rig with three's vendored
// module (test/helpers/three-hooks.mjs supplies the page's import map), a stand-in RenderContext,
// a scripted clock and real snapshots. Covers the deep-link return pose, one-shot event jumps,
// the 'Center' framing and sky-view zoom about the cursor.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { register } from 'node:module';
import { createSnapshot, computeSnapshot } from '../js/astro/snapshot.js';
import { BODY_INDEX } from '../js/astro/bodies.js';
import { seeNow } from '../js/astro/visibility.js';
import { createStore } from '../js/core/store.js';
import { createActions, selectionLook, viewModeLook, openingLook, eventFraming } from '../js/app/actions.js';
import * as eventJump from '../js/app/event-jump.js';
import { upcomingEvents } from '../js/astro/events.js';
import { localSolarEclipseAt } from '../js/astro/local-eclipse.js';

register('./helpers/three-hooks.mjs', import.meta.url);
const THREE = await import('three');
const { createRig, skyRayAzAlt, skyLookFor } = await import('../js/camera/rig.js');

const D = Math.PI / 180;
const PARIS = { latDeg: 48.85, lonDeg: 2.35, elevM: 0, name: 'Paris', country: 'France', tz: 'Europe/Paris', tzApprox: false, source: 'url' };
const LUXOR = { latDeg: 25.7, lonDeg: 32.6, elevM: 0, name: 'Luxor', country: 'Egypt', tz: 'Africa/Cairo', tzApprox: false, source: 'url' };
const HCMC = { latDeg: 10.82, lonDeg: 106.63, elevM: 0, name: 'HCMC', country: 'Vietnam', tz: 'Asia/Ho_Chi_Minh', tzApprox: false, source: 'url' };

function snapAt(tMs, observer) {
    const s = createSnapshot();
    computeSnapshot(tMs, observer, s, { detail: 'frame' });
    return s;
}

/** A canvas stand-in: enough of an element for OrbitControls and the rig's pointer/wheel input. */
class FakeCanvas extends EventTarget {
    constructor(w, h) {
        super();
        this.w = w;
        this.h = h;
        this.style = {};
        this.clientWidth = w;
        this.clientHeight = h;
        this.ownerDocument = { defaultView: new EventTarget(), body: null, documentElement: null };
        this.root = new EventTarget();
    }
    getBoundingClientRect() { return { left: 0, top: 0, width: this.w, height: this.h }; }
    getRootNode() { return this.root; }
    setPointerCapture() {}
    releasePointerCapture() {}
    hasPointerCapture() { return false; }
    send(type, props) {
        const e = new Event(type, { cancelable: true });
        Object.assign(e, { button: 0, pointerType: 'touch', deltaMode: 0, ...props });
        this.dispatchEvent(e);
        return e;
    }
}

/** The real rig on a stand-in RenderContext with a scripted clock. */
function makeRig({ w = 1600, h = 900, dom = false } = {}) {
    const camera = new THREE.PerspectiveCamera(45, w / h, 0.01, 4000);
    camera.position.set(0, 0, 3.4);    // render/context.js: where the camera starts
    const clock = { t: 1000 };
    const rc = { camera, size: { w, h, insets: { left: 0, right: 0, top: 0, bottom: 0 } }, invalidate() {} };
    const el = dom ? new FakeCanvas(w, h) : null;
    const rig = createRig(rc, { dom: el, reducedMotion: false, now: () => clock.t });
    /** Advances `ms` of wall time in 16 ms frames; snap may be a function of the elapsed ms. */
    const run = (ms, snap, onFrame) => {
        for (let el = 0; el < ms; el += 16) {
            clock.t += 16;
            rig.update(16, typeof snap === 'function' ? snap(el + 16) : snap);
            onFrame?.(el + 16);
        }
    };
    return { rig, camera, clock, rc, el, run };
}

/** NDC of a world direction seen from the camera (a point far along it). */
function ndcOfDir(camera, dir) {
    camera.updateMatrixWorld();
    return new THREE.Vector3().copy(camera.position).addScaledVector(dir, 1e3).project(camera);
}

/** World direction under an NDC point of the camera. */
function dirAtNdc(camera, x, y) {
    camera.updateMatrixWorld();
    return new THREE.Vector3(x, y, 0.5).unproject(camera).sub(camera.position).normalize();
}

const vec = (a) => new THREE.Vector3(a[0], a[1], a[2]);
const near = (a, b, tol, msg) => assert.ok(Math.abs(a - b) <= tol, `${msg}: ${a} vs ${b} (±${tol})`);
const angDiff = (a, b) => Math.abs(((a - b + 540) % 360) - 180);

// ---- bug-skylink-return-pose ----------------------------------------------------------------------

test('a shared sky-view link returns to the globe over the observer, not the never-placed camera', () => {
    const { rig, run } = makeRig();
    const snap = snapAt(Date.parse('2026-11-03T20:00:00Z'), PARIS);
    // main.js: rig.setView(hash.cam) before the first snapshot, then the first update.
    rig.setView('s:180,20,70');
    rig.update(0, snap);
    assert.deepEqual(rig.getView(), { mode: 'sky', azDeg: 180, altDeg: 20, fovDeg: 70 });
    rig.setMode('orbit', { animate: false });
    run(32, snap);
    const v = rig.getView();
    assert.equal(v.mode, 'orbit');
    near(v.latDeg, PARIS.latDeg, 0.1, 'lat');
    near(v.lonDeg, PARIS.lonDeg, 0.1, 'lon');
    near(v.distance, 3.4, 1e-6, 'distance');
});

test('sky view entered from a placed globe still returns to that globe pose', () => {
    const { rig, run } = makeRig();
    const snap = snapAt(Date.parse('2026-11-03T20:00:00Z'), PARIS);
    rig.setView('o:-20,120,5');
    rig.update(0, snap);
    rig.setView('s:90,30,60');
    rig.setMode('orbit', { animate: true });
    run(2000, snap);
    const v = rig.getView();
    near(v.latDeg, -20, 1e-6, 'lat');
    near(v.lonDeg, 120, 1e-6, 'lon');
    near(v.distance, 5, 1e-6, 'distance');
});

// ---- bug-event-jump-double-flight ----------------------------------------------------------------

/**
 * The actions API on a real store and rig, with main.js's view.mode subscriber mirrored (the same
 * viewModeLook decision; main.js is checked to call it below). `frames()` advances the loop with a
 * snapshot at the clock's current instant; the clock sweeps linearly over the action's animateMs.
 */
function makeApp({ observer, t0, view, cam }) {
    const h = makeRig();
    const store = createStore({ observer, view: { mode: view, earthLock: true } });
    const clockApi = {
        tMs: t0, from: t0, to: t0, dur: 0, el: 0,
        pause() {},
        setTime(t, { animateMs = 0 } = {}) { this.from = this.tMs; this.to = t; this.dur = animateMs; this.el = 0; if (!animateMs) this.tMs = t; },
        tick(dt) {
            if (this.dur > 0 && this.el < this.dur) {
                this.el = Math.min(this.dur, this.el + dt);
                this.tMs = this.from + (this.to - this.from) * (this.el / this.dur);
            }
        },
    };
    let snap = snapAt(t0, observer);
    store.subscribe((s) => s.view.mode, (mode, _prev, _state, source) => {
        h.rig.setMode(mode, { animate: true, look: viewModeLook(mode, source, store.get().selection, snap) });
    });
    const actions = createActions({
        store, clock: clockApi, bus: { emit() {} },
        prefs: { load: (_k, d) => d, save() {}, remove() {} },
        render: { rig: h.rig }, getSnap: () => snap, eventJump,
    });
    if (cam) h.rig.setView(cam);
    h.rig.update(0, snap);
    if (!cam && view === 'sky') h.rig.setMode('sky', { animate: false });
    h.run(32, snap);
    const frames = (ms, onFrame) => h.run(ms, () => {
        clockApi.tick(16);
        snap = snapAt(clockApi.tMs, observer);
        return snap;
    }, onFrame);
    return { ...h, store, actions, frames };
}

test('viewModeLook: entering sky view turns to the selected body, except after an event jump', () => {
    const snap = snapAt(Date.parse('2027-08-02T10:05:00Z'), LUXOR);
    const jup = snap.bodies[BODY_INDEX.jupiter];
    assert.ok(jup.altGeomDeg > 0, 'Jupiter is up');
    assert.deepEqual(viewModeLook('sky', 'actions', 'jupiter', snap), { azDeg: jup.azDeg, altDeg: jup.altDeg },
        'the apparent (refracted) position the sky view draws');
    assert.deepEqual(viewModeLook('sky', undefined, 'jupiter', snap), selectionLook('jupiter', snap));
    // The jump has already aimed the rig at the event's instant: no second look from this frame.
    assert.equal(viewModeLook('sky', 'event', 'jupiter', snap), undefined);
    assert.equal(viewModeLook('orbit', 'actions', 'jupiter', snap), undefined);
    // Nothing selected, an unknown id, or a body below the horizon: where the user last looked from
    // here, else the opening look; the rig's default without a snapshot to choose from.
    assert.deepEqual(viewModeLook('sky', 'actions', null, snap), openingLook(snap));
    assert.deepEqual(viewModeLook('sky', 'actions', 'pluto', snap), openingLook(snap));
    // The user's own last look is handed back as it is (main.js knows it by that, and does not turn it when the streets arrive).
    const mine = { azDeg: 184.8, altDeg: 26.1 };
    assert.equal(viewModeLook('sky', 'actions', null, snap, mine, { azDeg: 84, altDeg: 11 }), mine);
    const last = { azDeg: 12, altDeg: 30 };
    assert.equal(viewModeLook('sky', 'actions', null, snap, last), last);
    assert.deepEqual(viewModeLook('sky', 'actions', 'jupiter', snap, last), selectionLook('jupiter', snap), 'a selection wins');
    assert.equal(viewModeLook('sky', 'event', null, snap, last), undefined);
    assert.equal(viewModeLook('orbit', 'actions', null, snap, last), undefined);
    assert.equal(viewModeLook('sky', 'actions', null, null), undefined);
    // By day down the street one stands in, if there is one; a low or eclipsed Sun is looked at itself.
    const street = { azDeg: 140, altDeg: 13 }, noon = snapAt(Date.parse('2027-06-02T10:05:00Z'), LUXOR), dusk = snapAt(Date.parse('2027-06-02T16:20:00Z'), LUXOR);
    assert.equal(viewModeLook('sky', 'actions', null, noon, null, street), street);
    assert.equal(viewModeLook('sky', 'actions', null, noon, last, street), last, 'not where the user looked elsewhere');
    assert.deepEqual(viewModeLook('sky', 'actions', 'sun', noon, null, street), selectionLook('sun', noon));
    assert.equal(viewModeLook('sky', 'event', null, noon, null, street), undefined);
    assert.ok(dusk.observer.sunAltDeg > 0 && dusk.observer.sunAltDeg < 12);
    assert.deepEqual(viewModeLook('sky', 'actions', null, dusk, null, street), openingLook(dusk));
    assert.deepEqual(viewModeLook('sky', 'actions', null, snap, null, street), openingLook(snap), 'the eclipse of 2027');
    // Where the skyline is known the low Sun's light is looked for (geo/horizon.js goldenAzimuth).
    const lit = { ...street, gold: (az, alt) => ({ azDeg: az - 20, altDeg: alt }) }, s = dusk.bodies[0];
    assert.deepEqual(viewModeLook('sky', 'actions', null, dusk, null, lit), { azDeg: s.azDeg - 20, altDeg: s.altDeg });
    assert.equal(viewModeLook('sky', 'actions', null, dusk, last, lit), last);
    assert.equal(viewModeLook('sky', 'actions', null, noon, null, lit), lit);
    assert.deepEqual(viewModeLook('sky', 'actions', null, snap, null, lit), openingLook(snap));
    const down = ['sun', 'moon', 'mercury', 'venus', 'mars', 'saturn', 'uranus', 'neptune']
        .find((id) => !snap.bodies[BODY_INDEX[id]].above);
    assert.ok(down, 'some body is below the horizon');
    assert.equal(selectionLook(down, snap), undefined);
    assert.equal(selectionLook('jupiter', null), undefined);
});

test('openingLook: the first sky view faces something worth seeing, with the horizon in the picture', () => {
    const at = (iso, latDeg, lonDeg) => snapAt(Date.parse(iso), { latDeg, lonDeg, elevM: 0 });
    const faces = (snap, id, note) => {
        const look = openingLook(snap), b = snap.bodies[BODY_INDEX[id]];
        assert.ok(look, note);
        assert.equal(look.azDeg, b.azDeg, `${note}: faces ${id}`);
        assert.ok(look.altDeg >= 15 && look.altDeg <= 20, `${note}: look ${look.altDeg}° up keeps the ground in a 70° field`);
        return b.altDeg - look.altDeg;
    };
    // The three evenings where the due-south look had no world in it.
    const hanoi = faces(at('2026-12-26T14:20:00Z', 21.0285, 105.8542), 'moon', 'Hanoi, evening');
    assert.ok(Math.abs(hanoi) < 30, `in frame: ${hanoi}° from the centre`);
    faces(at('2027-01-08T20:00:00Z', 51.5074, -0.1278), 'saturn', 'London, Jupiter still in the haze');
    faces(at('2027-01-08T22:00:00Z', 51.5074, -0.1278), 'jupiter', 'London, two hours later');
    const day = at('2026-12-27T02:00:00Z', 21.0285, 105.8542);
    assert.ok(Math.abs(faces(day, 'sun', 'Hanoi, morning')) < 30);
    // An eclipsed Sun is worth more than the horizon.
    const ecl = snapAt(Date.parse('2027-08-02T10:05:00Z'), LUXOR), sun = ecl.bodies[0];
    assert.deepEqual(openingLook(ecl), { azDeg: sun.azDeg, altDeg: sun.altDeg });
    // Every hour of a day, four seasons, five latitudes: always in range, never a body that is down or hard to see.
    for (const lat of [-34, 0, 21, 51.5, 70]) for (const d of ['2026-03-20', '2026-06-21', '2026-09-23', '2026-12-21']) for (let h = 0; h < 24; h++) {
        const s = at(`${d}T${String(h).padStart(2, '0')}:00:00Z`, lat, 10), look = openingLook(s);
        if (!look) continue;
        const b = s.bodies.find((x) => x.azDeg === look.azDeg);
        assert.ok(look.altDeg >= 15 && look.altDeg <= 20);
        assert.ok(b.id === 'sun' ? b.altDeg > -10 : b.altDeg > 5 && b.mag < 3 && seeNow(b, s) === 'eye', `${d} ${h}h ${lat}°: ${b.id}`);
    }
    assert.equal(openingLook(null), undefined);
});

test('setStreet: the default look goes down the street; landOn changes where a descent lands, or turns after it', async () => {
    const snap = snapAt(Date.parse('2026-11-03T11:00:00Z'), PARIS), h = makeRig();
    h.rig.setView('o:-20,120,5');
    h.rig.update(0, snap);
    assert.equal(h.rig.homeLook.azDeg, 180, 'no street: toward the equator');
    h.rig.setStreet({ azDeg: 130, side: 1 });
    const L = h.rig.homeLook;
    assert.ok(L.azDeg > 131 && L.azDeg < 142 && L.altDeg > 5 && L.altDeg < 20, `${L.azDeg}, ${L.altDeg}`);
    assert.equal(h.rig.landOn(L), false, 'no descent on');
    for (const wait of [64, 1500]) {
        h.rig.setMode('orbit', { animate: false });
        h.run(32, snap);
        h.rig.setMode('sky', { animate: true, look: { azDeg: 300, altDeg: 20 } });
        h.run(wait, snap);
        assert.ok(h.rig.tweening && h.rig.landOn(L, { animate: true }), `on the way down after ${wait} ms`);
        for (let i = 0; i < 4; i++) { h.run(1500, snap); await new Promise((r) => setTimeout(r)); }
        const v = h.rig.getView();
        near(v.azDeg, L.azDeg, 1e-6, `az after ${wait} ms`);
        near(v.altDeg, L.altDeg, 1e-6, 'alt');
    }
    h.rig.setStreet(null);
    assert.equal(h.rig.homeLook.azDeg, 180);
});

test('main.js: the view.mode subscriber takes its look from viewModeLook (with the store source)', () => {
    const src = fs.readFileSync(new URL('../js/main.js', import.meta.url), 'utf8');
    assert.match(src, /s\.view\.mode,\s*\(mode,[^)]*\bsource\)\s*=>/);
    assert.match(src, /viewModeLook\(\s*mode,\s*source\b/);
});

test('an eclipse jump from sky view is one sky → globe flight that lands over the shadow', () => {
    const app = makeApp({ observer: LUXOR, t0: Date.parse('2027-08-02T08:00:00Z'), view: 'sky', cam: 's:195,60,20' });
    assert.equal(app.rig.getView().mode, 'sky');
    app.actions.jumpToEvent({
        kind: 'solar-eclipse', tMs: Date.parse('2027-08-02T10:07:50Z'), select: 'sun', view: 'orbit',
        geo: { latDeg: 25.5, lonDeg: 33.2 },
    });
    assert.equal(app.store.get().view.mode, 'orbit');
    let maxR = 0;
    app.frames(2200, () => { maxR = Math.max(maxR, app.camera.position.length()); });
    assert.equal(app.rig.tweening, false, 'no second leg queued after the transition');
    const v = app.rig.getView();
    near(v.latDeg, 25.5, 0.05, 'lat');
    near(v.lonDeg, 33.2, 0.05, 'lon');
    near(v.distance, 2.6, 0.01, 'distance');
    // A detour through the 3.4 R return pose would show here.
    assert.ok(maxR < 2.65, `camera rose to ${maxR.toFixed(2)} R`);
});

test('an eclipse jump in globe view flies once, overlapping the sweep, and lands with Earth-lock off', () => {
    for (const lock of [true, false]) {
        const app = makeApp({ observer: LUXOR, t0: Date.parse('2027-08-01T20:00:00Z'), view: 'orbit' });
        app.store.set({ view: { ...app.store.get().view, earthLock: lock } });
        app.rig.setEarthLock(lock);
        app.actions.jumpToEvent({
            kind: 'solar-eclipse', tMs: Date.parse('2027-08-02T10:07:50Z'), select: 'sun', view: 'orbit',
            geo: { latDeg: 25.5, lonDeg: 33.2 },
        });
        assert.equal(app.rig.tweening, true, 'the flight starts with the sweep');
        app.frames(2200);
        assert.equal(app.rig.tweening, false);
        const v = app.rig.getView();
        near(v.latDeg, 25.5, 0.05, `lat (lock ${lock})`);
        near(v.lonDeg, 33.2, 0.05, `lon (lock ${lock})`);
    }
});

test('a sky event jump from the globe ends on the body at the event, not at the pre-sweep frame', () => {
    const t0 = Date.parse('2027-08-02T07:05:00Z');
    const tMs = Date.parse('2027-08-02T10:05:00Z');
    const before = snapAt(t0, LUXOR).bodies[BODY_INDEX.jupiter];
    const at = snapAt(tMs, LUXOR).bodies[BODY_INDEX.jupiter];
    assert.ok(before.altGeomDeg > 10 && at.altGeomDeg > 10, 'Jupiter is up at both instants');
    assert.ok(angDiff(before.azGeomDeg, at.azGeomDeg) > 10, 'and has moved');
    const app = makeApp({ observer: LUXOR, t0, view: 'orbit' });
    app.actions.jumpToEvent({ kind: 'conjunction', tMs, select: 'jupiter', view: 'sky' });
    assert.equal(app.store.get().view.mode, 'sky');
    app.frames(2200);
    assert.equal(app.rig.tweening, false, 'no second look queued after the transition');
    const v = app.rig.getView();
    assert.equal(v.mode, 'sky');
    near(angDiff(v.azDeg, at.azGeomDeg), 0, 0.05, 'az');
    near(v.altDeg, at.altGeomDeg, 0.05, 'alt');
});

test('a sky event jump inside sky view turns once to the body at the event', () => {
    const t0 = Date.parse('2027-08-02T07:05:00Z');
    const tMs = Date.parse('2027-08-02T10:05:00Z');
    const at = snapAt(tMs, LUXOR).bodies[BODY_INDEX.jupiter];
    const app = makeApp({ observer: LUXOR, t0, view: 'sky' });
    app.actions.jumpToEvent({ kind: 'conjunction', tMs, select: 'jupiter', view: 'sky' });
    app.frames(2200);
    assert.equal(app.rig.tweening, false);
    const v = app.rig.getView();
    near(angDiff(v.azDeg, at.azGeomDeg), 0, 0.05, 'az');
    near(v.altDeg, at.altGeomDeg, 0.05, 'alt');
});

// ---- eclipse-local-circumstances-and-framing ------------------------------------------------------

test('a total eclipse jump from the globe descends to the Sun, then narrows the field to 5°', () => {
    const ev = localSolarEclipseAt(LUXOR, Date.parse('2027-08-02T10:05:00Z'));
    const plan = eventFraming(ev);
    const app = makeApp({ observer: LUXOR, t0: Date.parse('2027-08-02T07:00:00Z'), view: 'orbit' });
    app.actions.jumpToEvent(ev);
    assert.equal(app.store.get().view.mode, 'sky');
    let atDescent = null;
    app.frames(5000, (ms) => {
        if (ms === 1808) atDescent = app.rig.getView();
    });
    assert.equal(app.rig.tweening, false, 'descent and zoom both done');
    // The descent still lands at the usual 56°; the zoom follows it.
    assert.equal(atDescent.mode, 'sky');
    near(atDescent.fovDeg, 56, 1, 'field at the end of the descent');
    const v = app.rig.getView();
    near(v.fovDeg, 5, 1e-6, 'framed at 5°');
    const sun = snapAt(plan.aimMs, LUXOR).bodies[BODY_INDEX.sun];
    near(angDiff(v.azDeg, sun.azGeomDeg) * Math.cos(sun.altGeomDeg * D), 0, 0.05, 'az (on the sky)');
    near(v.altDeg, sun.altGeomDeg, 0.05, 'alt');
});

test('an eclipse jump inside sky view turns and zooms in one look (lunar eclipse at 5°)', () => {
    const HANOI = { latDeg: 21.03, lonDeg: 105.85, elevM: 0, name: 'Hanoi', country: 'Vietnam', tz: 'Asia/Ho_Chi_Minh', tzApprox: false, source: 'url' };
    const ev = upcomingEvents(HANOI, Date.parse('2026-03-01T00:00:00Z'), 4).find((e) => e.kind === 'lunar-eclipse');
    assert.equal(ev.view, 'sky');
    const app = makeApp({ observer: HANOI, t0: Date.parse('2026-03-03T08:00:00Z'), view: 'sky', cam: 's:200,40,60' });
    app.actions.jumpToEvent(ev);
    app.frames(3500);
    assert.equal(app.rig.tweening, false);
    const v = app.rig.getView();
    near(v.fovDeg, 5, 1e-6, 'framed at 5°');
    const moon = snapAt(ev.visibleMs, HANOI).bodies[BODY_INDEX.moon];
    near(angDiff(v.azDeg, moon.azGeomDeg), 0, 0.05, 'az');
    near(v.altDeg, moon.altGeomDeg, 0.05, 'alt');
});

// ---- bug-center-behind-camera ---------------------------------------------------------------------

/** The actions on a rig without a loop, flights cut (reduced motion). */
function flyActions({ rig, snap, observer, layers = {} }) {
    const store = createStore({ observer, layers, view: { mode: 'orbit', earthLock: true }, status: { reducedMotion: true } });
    return createActions({
        store, clock: { pause() {}, setTime() {} }, bus: { emit() {} },
        prefs: { load: (_k, d) => d, save() {}, remove() {} }, render: { rig }, getSnap: () => snap,
    });
}

/**
 * Checks the far-side 'Center' framing of body `id`, as actions.flyToBody asks for it when the body
 * is down or its beam is off.
 * Bodies are checked where they are drawn: the Moon's mesh at snap.moonPosS (~60 R, so parallax
 * from the camera counts), the others at infinity along dirS.
 * @returns {{off:number, r:number, px:number, py:number, cx:number, cy:number}} the body's angle
 *   off the view axis, the camera distance, and the body's and free area's centre in CSS px
 */
function checkFrame({ w, h, insets, observer, iso, id }) {
    const { rig, camera, run, rc } = makeRig({ w, h });
    const snap = snapAt(Date.parse(iso), observer);
    rig.update(0, snap);
    if (insets) rig.setViewInsets(insets);
    const b = snap.bodies[BODY_INDEX[id]];
    flyActions({ rig, snap, observer, layers: { beams: false } }).flyToBody(id);
    run(32, snap);
    const dir = vec(b.dirS).normalize();
    const fwd = camera.getWorldDirection(new THREE.Vector3());
    const r = camera.position.length();
    const P = id === 'moon' ? vec(snap.moonPosS) : camera.position.clone().addScaledVector(dir, 1e3);
    const toP = P.clone().sub(camera.position);
    const radius = id === 'moon' ? Math.asin(0.2724 / toP.length()) / D : 0;
    const off = Math.acos(fwd.dot(toP.normalize())) / D;
    const limb = Math.asin(1 / r) / D;
    assert.ok(off - radius > limb + (id === 'moon' ? 0.5 : 1),
        `${id} ${off.toFixed(2)}° (radius ${radius.toFixed(2)}°) from the axis is past the ${limb.toFixed(2)}° limb`);
    near(limb, 0.85 * off, 0.02, `${id}: the limb at 0.85 of the body's angle`);
    // Inside the free area (the screen the panels leave), with a margin.
    const p = P.clone().project(camera);
    assert.ok(p.z < 1, `${id} is in front of the camera`);
    const px = (p.x + 1) / 2 * rc.size.w, py = (1 - p.y) / 2 * rc.size.h;
    const ins = { left: 0, right: 0, top: 0, bottom: 0, ...insets };
    assert.ok(px > ins.left + 20 && px < w - ins.right - 20 && py > ins.top + 20 && py < h - ins.bottom - 20,
        `${id} at (${px.toFixed(0)}, ${py.toFixed(0)}) px is inside the free area`);
    // 70% of the way from the free area's centre to its edge on the body's side, unless the globe
    // would then not fit across: its disc spans at most 75% of the free area's narrower side.
    const hx = (w - ins.left - ins.right) / 2, hy = (h - ins.top - ins.bottom) / 2;
    const cx = ins.left + hx, cy = ins.top + hy;
    const dx = Math.abs(px - cx), dy = Math.abs(py - cy), d = Math.hypot(dx, dy);
    const edge = Math.min(dx > 1e-6 ? hx * d / dx : Infinity, dy > 1e-6 ? hy * d / dy : Infinity);
    const rGlobe = Math.tan(limb * D) * (h / 2) / Math.tan(22.5 * D);
    const fit = 0.75 * Math.min(hx, hy);
    assert.ok(rGlobe < fit + 1, `${id}: the ${rGlobe.toFixed(0)} px globe fits across the free area`);
    if (rGlobe < fit - 1) near(d, 0.7 * edge, 2, `${id}: px from the centre, 70% of the way to the edge`);
    else assert.ok(d < 0.7 * edge + 2, `${id}: within 70% of the way to the edge`);
    // The observer's beam crosses the globe: from the observer's side of the disc (the far side
    // of the centre unless the body is within ~74° of the zenith) to the body past the limb.
    const toPx = (v) => ({ x: (v.x + 1) / 2 * w, y: (1 - v.y) / 2 * h });
    const o = toPx(vec(snap.observer.posS).project(camera)), c = toPx(new THREE.Vector3().project(camera)), q = toPx(p);
    const rDisc = Math.tan(limb * D) * (h / 2) / Math.tan(22.5 * D);
    assert.ok(Math.hypot(o.x - q.x, o.y - q.y) > 0.9 * rDisc, `${id}: the beam spans the globe on screen`);
    if (b.altGeomDeg < 70) {
        assert.ok((o.x - c.x) * (q.x - c.x) + (o.y - c.y) * (q.y - c.y) < 0, `${id}: observer and body on opposite sides of the globe`);
    }
    return { off, r, px, py, cx, cy };
}

test("'Center' puts the body just past the limb in view, not behind the camera (body below the horizon)", () => {
    // Mars is off to the lower left: the globe grows until it spans 75% of the screen height.
    const { r } = checkFrame({ w: 1600, h: 900, observer: HCMC, iso: '2026-11-03T14:00:00Z', id: 'mars' });
    near(r, 1 / Math.sin(Math.atan(0.75 * Math.tan(22.5 * D))), 0.01, 'distance');
});

test("'Center' on a body straight above the globe: 70% of the way to the screen edge, 4.2 R out", () => {
    // The Sun crosses the meridian at Paris at 11:34 UTC, so it sits straight above the centre.
    const { off, r, px, cx } = checkFrame({ w: 1600, h: 900, observer: PARIS, iso: '2026-11-03T11:34:00Z', id: 'sun' });
    near(px, cx, 1, 'x px');
    near(off, Math.atan(0.7 * Math.tan(22.5 * D)) / D, 0.01, 'angle from the view axis');
    near(r, 4.2, 0.01, 'distance');
});

test("'Center' frames bodies above the horizon and the Sun, with panels and on a phone", () => {
    checkFrame({ w: 1600, h: 900, observer: HCMC, iso: '2026-11-03T14:00:00Z', id: 'saturn' });
    checkFrame({ w: 1600, h: 900, insets: { right: 380, bottom: 110 }, observer: HCMC, iso: '2026-11-03T14:00:00Z', id: 'mars' });
    checkFrame({ w: 1600, h: 900, insets: { right: 380, bottom: 110 }, observer: PARIS, iso: '2026-11-03T12:00:00Z', id: 'sun' });
    checkFrame({ w: 390, h: 844, insets: { bottom: 340 }, observer: LUXOR, iso: '2027-08-02T10:05:00Z', id: 'jupiter' });
    checkFrame({ w: 390, h: 844, insets: { bottom: 340 }, observer: LUXOR, iso: '2027-08-02T10:05:00Z', id: 'sun' });
    checkFrame({ w: 390, h: 844, observer: HCMC, iso: '2026-11-03T14:00:00Z', id: 'mars' });
});

test("'Center' frames the Moon where its mesh is drawn: parallax never tucks it behind the limb", () => {
    // Its mesh sits ~60 R out; from a camera 4–9 R behind the globe it shows 1–1.5° nearer the
    // view axis than its direction, which on a phone was inside the limb (fully hidden).
    for (const c of [
        { w: 390, h: 844, observer: HCMC, iso: '2026-11-03T14:00:00Z' },
        { w: 390, h: 844, insets: { bottom: 340 }, observer: LUXOR, iso: '2027-08-02T10:05:00Z' },
        { w: 1600, h: 900, insets: { right: 380, bottom: 110 }, observer: HCMC, iso: '2026-11-03T14:00:00Z' },
        { w: 1600, h: 900, observer: LUXOR, iso: '2027-08-02T10:05:00Z' },
        { w: 1600, h: 900, insets: { right: 380, bottom: 110 }, observer: PARIS, iso: '2026-11-03T12:00:00Z' },
    ]) checkFrame({ ...c, id: 'moon' });
});

test("'Center' on a portrait phone uses the tall side for a body above or below the globe", () => {
    // The old framing sized everything from the 390 px width: 8.85 R out, the globe 60% of it.
    const { r, px, py, cx, cy } = checkFrame({ w: 390, h: 844, insets: { bottom: 340 }, observer: LUXOR, iso: '2027-08-02T10:05:00Z', id: 'sun' });
    assert.ok(Math.abs(py - cy) > 2 * Math.abs(px - cx), 'the Sun is above or below the globe');
    assert.ok(r < 7.1, `distance ${r.toFixed(2)}`);
});

/** Where the pin and the beam of body `id` are on screen (CSS px) after picking it with fly. */
function pickFrame({ w = 1440, h = 900, insets, observer, iso, id, layers }) {
    const { rig, camera, run } = makeRig({ w, h });
    const snap = snapAt(Date.parse(iso), observer);
    rig.update(0, snap);
    if (insets) rig.setViewInsets(insets);
    flyActions({ rig, snap, observer, layers }).select(id, { fly: true });
    run(32, snap);
    const ins = { left: 0, right: 0, top: 0, bottom: 0, ...insets };
    const O = vec(snap.observer.posS), D = vec(snap.bodies[BODY_INDEX[id]].dirS).normalize(), C = camera.position.clone().normalize();
    const px = (v) => { const p = v.clone().project(camera); return { x: (p.x + 1) / 2 * w, y: (1 - p.y) / 2 * h }; };
    const free = (p, m) => p.x > ins.left + m && p.x < w - ins.right - m && p.y > ins.top + m && p.y < h - ins.bottom - m;
    // The free beam: how far along it the screen point stays clear of the panels, in px from the pin.
    const pin = px(O);
    let room = 0;
    for (let d = 0.02; d < 40; d *= 1.02) {
        const P = O.clone().addScaledVector(D, d);
        if (P.clone().sub(camera.position).dot(C) > -0.05) break;
        const p = px(P);
        if (!free(p, 30)) break;
        room = Math.hypot(p.x - pin.x, p.y - pin.y);
    }
    return { alt: snap.bodies[BODY_INDEX[id]].altGeomDeg, above: snap.bodies[BODY_INDEX[id]].above, facing: C.dot(O.normalize()), toBody: C.dot(D), r: camera.position.length(), pinFree: free(pin, 12), room };
}

test('picking a world that is up shows the pin, and its beam running free across the screen', () => {
    const PHONE = { w: 390, h: 844, insets: { top: 64, bottom: 190 } }, DESK = { insets: { right: 412, bottom: 140 } };
    const HANOI = { ...HCMC, latDeg: 21.03, lonDeg: 105.85, name: 'Hanoi' };
    const NYC = { ...HCMC, latDeg: 40.71, lonDeg: -74.01, name: 'New York' };
    const POLE = { ...HCMC, latDeg: 90, lonDeg: 0, name: 'North Pole' };
    let n = 0;
    for (const [observer, isos] of [[HANOI, ['2026-12-26T14:20:00Z', '2026-12-27T04:30:00Z']], [NYC, ['2026-12-26T23:30:00Z', '2026-06-21T17:00:00Z']],
        [LUXOR, ['2027-08-02T10:05:00Z']], [POLE, ['2026-06-21T12:00:00Z']]]) {
        for (const iso of isos) {
            for (const id of ['sun', 'moon', 'mercury', 'venus', 'mars', 'jupiter', 'saturn', 'uranus', 'neptune']) {
                for (const vp of [PHONE, DESK]) {
                    const f = pickFrame({ ...vp, observer, iso, id });
                    if (!f.above) continue;
                    n++;
                    const at = `${id} from ${observer.name} ${iso} at ${f.alt.toFixed(0)}°, ${vp.w ?? 1440} px`;
                    assert.ok(f.facing > 0.4, `${at}: the pin faces the camera (${f.facing.toFixed(2)})`);
                    assert.ok(f.pinFree, `${at}: the pin is clear of the panels`);
                    assert.ok(f.room > (vp === PHONE ? 100 : 200), `${at}: ${f.room.toFixed(0)} px of beam on screen`);
                    near(f.toBody, 0.5, 1e-6, `${at}: 60° off the body`);
                    assert.ok(f.r >= 4.2 - 1e-6 && f.r < 7, `${at}: ${f.r.toFixed(2)} R out`);
                }
            }
        }
    }
    assert.ok(n > 40, `${n} framings checked`);
});

test('picking a world that is down, or with the beams off, keeps the far-side framing', () => {
    const c = { observer: HCMC, iso: '2026-11-03T14:00:00Z' };
    const mars = pickFrame({ ...c, id: 'mars' });
    assert.equal(mars.above, false);
    assert.ok(mars.toBody < -0.8, 'Mars is down: behind the globe, just past the limb');
    assert.equal(pickFrame({ ...c, id: 'saturn' }).toBody.toFixed(3), '0.500', 'Saturn is up: its beam');
    assert.ok(pickFrame({ ...c, id: 'saturn', layers: { beams: false } }).toBody < -0.8, 'no beam to show');
    assert.ok(pickFrame({ observer: PARIS, iso: '2026-11-03T12:00:00Z', id: 'sun', layers: { sunMoonBeams: false } }).toBody < -0.8);
});

test("'View from <body>' keeps the old pose: the camera on the body's direction", () => {
    const { rig, camera, run } = makeRig();
    const snap = snapAt(Date.parse('2026-11-03T14:00:00Z'), HCMC);
    rig.update(0, snap);
    const b = snap.bodies[BODY_INDEX.mars];
    rig.flyToDir(b.dirS, { animate: false });
    run(32, snap);
    near(camera.position.clone().normalize().dot(vec(b.dirS).normalize()), 1, 1e-9, 'camera on the body direction');
});

// ---- sky-zoom-to-cursor ----------------------------------------------------------------------------

test('skyLookFor inverts skyRayAzAlt', () => {
    const out = { az: 0, alt: 0 }, back = { az: 0, alt: 0 };
    let n = 0;
    for (let i = 0; i < 400; i++) {
        const az = (i * 37.3) % 360, alt = -10 + (i * 13.7) % 99;
        const cx = Math.sin(i) * 0.6, cy = Math.cos(i * 1.7) * 0.5, cz = -1;
        skyRayAzAlt(az, alt, cx, cy, cz, out);
        skyLookFor(out.az, out.alt, cx, cy, cz, back, az, alt);
        near(angDiff(back.az, az), 0, 1e-9, `az #${i}`);
        near(back.alt, alt, 1e-9, `alt #${i}`);
        n++;
    }
    assert.equal(n, 400);
});

/** A sky-view rig with a canvas, at a look, optionally with panel insets. */
function skyRig({ look = 's:150,30,60', insets } = {}) {
    const h = makeRig({ dom: true });
    const snap = snapAt(Date.parse('2026-11-03T20:00:00Z'), PARIS);
    h.rig.setView(look);
    h.rig.update(0, snap);
    if (insets) h.rig.setViewInsets(insets);
    h.run(32, snap);
    return { ...h, snap };
}

test('the wheel zooms about the cursor: the sky under it stays put on every frame', () => {
    for (const insets of [null, { right: 380, bottom: 110 }]) {
        for (const [deltaY, x, y] of [[-300, 1200, 250], [-300, 300, 700], [300, 1000, 600]]) {
            const h = skyRig({ insets });
            const ndc = { x: x / 800 - 1, y: 1 - y / 450 };
            const d0 = dirAtNdc(h.camera, ndc.x, ndc.y);
            const fov0 = h.rig.getView().fovDeg;
            const e = h.el.send('wheel', { deltaY, clientX: x, clientY: y, pointerType: 'mouse' });
            assert.equal(e.defaultPrevented, true);
            let worst = 0;
            h.run(1500, h.snap, () => {
                const p = ndcOfDir(h.camera, d0);
                worst = Math.max(worst, Math.hypot((p.x - ndc.x) * 800, (p.y - ndc.y) * 450));
            });
            assert.ok(worst < 0.01, `cursor anchor drifted ${worst.toFixed(4)} px`);
            near(h.rig.getView().fovDeg, fov0 * Math.exp(0.1 * Math.max(-3, Math.min(3, deltaY / 100))), 1e-9, 'fov');
            near(h.camera.fov, h.rig.getView().fovDeg, 1e-9, 'settled');
        }
    }
});

test('keyboard zoom stays about the centre of the view', () => {
    const h = skyRig();
    const before = h.rig.getView();
    h.rig.zoom(1 / 1.25);
    h.run(1500, h.snap);
    const v = h.rig.getView();
    near(v.azDeg, before.azDeg, 1e-9, 'az');
    near(v.altDeg, before.altDeg, 1e-9, 'alt');
    near(v.fovDeg, before.fovDeg / 1.25, 1e-9, 'fov');
});

test('zooming about sky past the zenith holds it where it can, and never swings the view', () => {
    const watch = (h, d0, x, y) => {
        const s = { drift: 0, step: 0, prev: h.camera.getWorldDirection(new THREE.Vector3()) };
        return [s, () => {
            const p = ndcOfDir(h.camera, d0);
            s.drift = Math.max(s.drift, Math.hypot((p.x - x) * 800, (p.y - y) * 450));
            const f = h.camera.getWorldDirection(new THREE.Vector3());
            s.step = Math.max(s.step, Math.acos(Math.min(1, f.dot(s.prev))) / D);
            s.prev = f;
        }];
    };
    // Zooming out about a point beyond the zenith tips the view down: the point stays put.
    let h = skyRig({ look: 's:0,75,60' });
    let d0 = dirAtNdc(h.camera, 0.2, 0.9);
    assert.ok(skyRayAzAlt(0, 75, 0.2 * 16 / 9 * Math.tan(30 * D), 0.9 * Math.tan(30 * D), -1, { az: 0, alt: 0 }).az > 90,
        'the anchor lies past the zenith');
    let [s, onFrame] = watch(h, d0, 0.2, 0.9);
    h.rig.zoomAt(1.3, 0.2, 0.9);
    h.run(1500, h.snap, onFrame);
    assert.ok(s.drift < 0.01, `anchor drifted ${s.drift.toFixed(4)} px`);
    assert.ok(s.step < 5, `the view jumped ${s.step.toFixed(1)}° in a frame`);
    // Zooming in there would tip the view over the zenith: it stops at the 89° limit instead of
    // swinging round to the other look that holds the point, without jumps or NaN.
    h = skyRig({ look: 's:0,85,90' });
    d0 = dirAtNdc(h.camera, 0, 0.95);
    [s, onFrame] = watch(h, d0, 0, 0.95);
    h.rig.zoomAt(0.2, 0, 0.95);
    h.run(1500, h.snap, onFrame);
    const v = h.rig.getView();
    assert.ok(Number.isFinite(v.azDeg) && Number.isFinite(v.altDeg));
    assert.ok(v.altDeg <= 89 && v.altDeg >= 80, `alt ${v.altDeg}`);
    near(angDiff(v.azDeg, 0), 0, 1e-9, 'az');
    assert.ok(s.step < 5, `the view jumped ${s.step.toFixed(1)}° in a frame`);
    near(v.fovDeg, 18, 1e-9, 'fov');
    assert.ok(ndcOfDir(h.camera, d0).y > 0, 'the anchored sky stays in the upper half');
});

test('a pinch zooms about the fingers and pans with their midpoint', () => {
    const h = skyRig({ insets: { bottom: 200 } });
    const a = { x: 600, y: 400 }, b = { x: 800, y: 500 };
    const mid0 = { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 };
    const d0 = dirAtNdc(h.camera, mid0.x / 800 - 1, 1 - mid0.y / 450);
    h.el.send('pointerdown', { pointerId: 1, clientX: a.x, clientY: a.y });
    h.el.send('pointerdown', { pointerId: 2, clientX: b.x, clientY: b.y });
    // Spread to twice the distance and move the midpoint 100 px right.
    h.el.send('pointermove', { pointerId: 1, clientX: 600, clientY: 350 });
    h.el.send('pointermove', { pointerId: 2, clientX: 1000, clientY: 550 });
    h.run(16, h.snap);
    const fovNow = h.rig.getView().fovDeg;
    near(fovNow, 30, 1e-6, 'fov halves');
    const p = ndcOfDir(h.camera, d0);
    near((p.x + 1) * 800, 800, 0.01, 'x px');
    near((1 - p.y) * 450, 450, 0.01, 'y px');
    h.el.send('pointerup', { pointerId: 1, clientX: 600, clientY: 350 });
    h.el.send('pointerup', { pointerId: 2, clientX: 1000, clientY: 550 });
});

test('double-click to centre: the sky under the point glides to the middle of the view', () => {
    const h = skyRig({ insets: { right: 380, bottom: 110 } });
    const x = 0.45, y = -0.3;
    const d0 = dirAtNdc(h.camera, x, y);
    const fov0 = h.rig.getView().fovDeg;
    h.rig.centerAt(x, y);
    h.run(2000, h.snap);
    assert.equal(h.rig.tweening, false);
    const fwd = h.camera.getWorldDirection(new THREE.Vector3());
    near(fwd.dot(d0), 1, 1e-9, 'centred');
    near(h.rig.getView().fovDeg, fov0 * 0.6, 1e-9, 'zoomed in a little');
});

test('centerAt is a no-op in globe view', async () => {
    const { rig, run } = makeRig();
    const snap = snapAt(Date.parse('2026-11-03T20:00:00Z'), PARIS);
    rig.update(0, snap);
    run(32, snap);
    assert.equal(await rig.centerAt(0.2, 0.2), false);
    assert.equal(rig.tweening, false);
});

// ---- eclipse-shadow-chase: follow() ---------------------------------------------------------------

/** A target sliding east along the equator of the globe's geometry frame from lon 0 at 0.5°/frame. */
function eastward() {
    let lon = 0;
    const fn = (_snap, pos, fwd) => {
        const l = lon * D;
        pos[0] = Math.cos(l); pos[1] = 0; pos[2] = -Math.sin(l);
        fwd[0] = -Math.sin(l); fwd[1] = 0; fwd[2] = -Math.cos(l);
        return true;
    };
    return { fn, step: (d = 0.5) => { lon += d; }, get lon() { return lon; } };
}

/** Earth-local vector of a world one (the snapshot's Earth rotation). */
function toLocalOf(snap, v) {
    const q = new THREE.Quaternion(...snap.earthQuat).invert();
    return v.clone().applyQuaternion(q);
}

test('follow: low orbit behind the moving point, looking at it with the limb above, horizon level', async () => {
    const h = makeRig({ dom: true });
    const snap = snapAt(Date.parse('2027-08-02T10:00:00Z'), LUXOR);
    h.rig.update(0, snap);
    h.run(32, snap);
    const tgt = eastward();
    let arrived = 0;
    const p = h.rig.follow(tgt.fn, { onArrive: () => arrived++ });
    assert.equal(h.rig.following, true);
    h.run(800, snap);
    assert.equal(arrived, 0, 'still approaching');
    h.run(1200, snap, () => tgt.step(0.05));
    assert.equal(arrived, 1, 'arrived once');
    h.run(500, snap, () => tgt.step(0.05));
    assert.equal(arrived, 1);
    const posL = toLocalOf(snap, h.camera.position);
    near(posL.length(), 1.35, 1e-6, 'altitude 0.35 R');
    // Behind the target along its motion (west of it), on its track (the equator).
    const lonCam = Math.atan2(-posL.z, posL.x) / D;
    near(tgt.lon - lonCam, 14, 0.5, 'backDeg behind');
    near(posL.y, 0, 1e-6, 'on the track');
    // The target is in view, below the centre; the limb (the horizon) is above it.
    const tL = new THREE.Vector3(Math.cos(tgt.lon * D), 0, -Math.sin(tgt.lon * D));
    const tW = tL.clone().applyQuaternion(new THREE.Quaternion(...snap.earthQuat));
    h.camera.updateMatrixWorld();
    const ndc = tW.clone().project(h.camera);
    near(ndc.x, 0, 1e-3, 'target centred horizontally');
    assert.ok(ndc.y < -0.2 && ndc.y > -0.8, `target in the lower half (ndc y ${ndc.y.toFixed(2)})`);
    // Level horizon: the camera's right vector is square to the local vertical.
    const right = new THREE.Vector3(1, 0, 0).applyQuaternion(h.camera.quaternion);
    near(right.dot(h.camera.position.clone().normalize()), 0, 1e-6, 'no roll');
    // Pointer input hands the camera back (false) and the controls take over without a snap.
    const before = h.camera.getWorldDirection(new THREE.Vector3());
    h.el.send('pointerdown', { pointerId: 1, clientX: 800, clientY: 450 });
    assert.equal(h.rig.following, false);
    assert.equal(await p, false);
    h.rig.update(16, snap);
    const after = h.camera.getWorldDirection(new THREE.Vector3());
    assert.ok(after.dot(before) > 0.995, 'no orientation snap on the hand-over');
    h.el.send('pointerup', { pointerId: 1, clientX: 800, clientY: 450 });
    h.run(600, snap);
    const centre = h.camera.position.clone().negate().normalize();
    near(h.camera.getWorldDirection(new THREE.Vector3()).dot(centre), 1, 1e-6, 'then aims at the centre like the orbit controls');
});

test('follow: stopFollow resolves true; from sky view it returns to the globe first; a flight takes over smoothly', async () => {
    const h = makeRig();
    const snap = snapAt(Date.parse('2027-08-02T10:00:00Z'), LUXOR);
    h.rig.setView('s:180,20,70');
    h.rig.update(0, snap);
    const tgt = eastward();
    const p = h.rig.follow(tgt.fn, { approachMs: 0 });
    h.run(2500, snap);
    await new Promise((r) => setTimeout(r, 0));   // the transition's promise hands over
    h.run(32, snap);
    assert.equal(h.rig.mode, 'orbit');
    assert.equal(h.rig.following, true, 'following after the transition');
    assert.equal(h.rig.stopFollow(), true);
    assert.equal(await p, true);
    assert.equal(h.rig.stopFollow(), false, 'nothing to stop');
    // A follow replaced by a flight: the first frame keeps the chase orientation.
    const p2 = h.rig.follow(tgt.fn, { approachMs: 0 });
    h.run(64, snap);
    const before = h.camera.getWorldDirection(new THREE.Vector3());
    h.rig.flyToLatLon(25.7, 32.6, { distance: 2.4 });
    assert.equal(await p2, false);
    h.rig.update(16, snap);
    assert.ok(h.camera.getWorldDirection(new THREE.Vector3()).dot(before) > 0.99, 'no snap into the flight');
    h.run(3000, snap);
    assert.equal(h.rig.tweening, false);
    const v = h.rig.getView();
    near(v.distance, 2.4, 1e-6, 'the flight lands');
});

// ---- sidereal-tracking and telescope-zoom ----------------------------------------------------------

const { liftByRefraction } = await import('../js/astro/photometry.js');

/** NDC of a direction at infinity (no parallax: telescope fields are narrower than a camera's offset). */
function ndcOfInf(camera, dir) {
    camera.updateMatrixWorld();
    return dir.clone().transformDirection(camera.matrixWorldInverse).applyMatrix4(camera.projectionMatrix);
}

/** Screen angle (degrees) at which the observer's zenith points, seen from the view centre. */
function zenithRoll(camera, snap) {
    const up = vec(snap.observer.upS);
    const q = camera.quaternion;
    const r = new THREE.Vector3(1, 0, 0).applyQuaternion(q), u = new THREE.Vector3(0, 1, 0).applyQuaternion(q);
    return Math.atan2(up.dot(r), up.dot(u)) / D;
}

const T_SAT = Date.parse('2026-11-03T20:00:00Z');   // Saturn ~36° up in the south-east from Paris

test('body tracking keeps the body centred at its refracted place as time runs; a drag offsets the aim', () => {
    const h = makeRig({ dom: true });
    const s0 = snapAt(T_SAT, PARIS);
    h.rig.setView('s:150,30,1');
    h.rig.update(0, s0);
    h.rig.setTracking('body', 'saturn');
    assert.equal(h.rig.tracking, 'body');
    h.run(800, s0);
    const off = (snap) => {
        const b = snap.bodies[BODY_INDEX.saturn];
        const p = ndcOfInf(h.camera, vec(liftByRefraction(b.dirS, snap.observer.upS, 1, new Float64Array(3))));
        return [p.x * 800, p.y * 450];   // px from the centre (1600 × 900)
    };
    let [x, y] = off(s0);
    near(x, 0, 1e-3, 'engaged x');
    near(y, 0, 1e-3, 'engaged y');
    for (let k = 1; k <= 12; k++) {
        const s = snapAt(T_SAT + k * 15 * 60e3, PARIS);
        h.run(16, s);
        [x, y] = off(s);
        near(Math.hypot(x, y), 0, 1e-3, `+${k * 15} min`);
        const right = new THREE.Vector3(1, 0, 0).applyQuaternion(h.camera.quaternion);
        near(right.dot(vec(s.observer.upS)), 0, 1e-9, 'zenith up');
    }
    // The URL's look follows the body.
    const s3 = snapAt(T_SAT + 180 * 60e3, PARIS);
    const v = h.rig.getView();
    near(angDiff(v.azDeg, s3.bodies[BODY_INDEX.saturn].azDeg), 0, 0.05, 'getView az');
    // A drag moves the tracked aim (the sky follows the finger): 90 px right at 1° on 900 px.
    h.el.send('pointerdown', { pointerId: 1, clientX: 800, clientY: 450 });
    h.el.send('pointermove', { pointerId: 1, clientX: 890, clientY: 450 });
    h.el.send('pointerup', { pointerId: 1, clientX: 890, clientY: 450 });
    h.run(16, s3);
    [x, y] = off(s3);
    near(x, 90, 0.5, 'dragged right');
    near(y, 0, 0.5, 'not up');
    const s4 = snapAt(T_SAT + 240 * 60e3, PARIS);
    h.run(16, s4);
    [x, y] = off(s4);
    near(x, 90, 0.5, 'the offset holds as time runs');
    assert.equal(h.rig.tracking, 'body');
});

test('star-lock holds the star field still, celestial north up, while the horizon swings', () => {
    const h = makeRig({ dom: true });
    const t0 = Date.parse('2026-11-03T19:00:00Z');
    const s0 = snapAt(t0, PARIS);
    h.rig.setView('s:95,15,60');
    h.rig.update(0, s0);
    h.rig.setTracking('stars');
    h.run(800, s0);
    const right = new THREE.Vector3(1, 0, 0).applyQuaternion(h.camera.quaternion);
    near(right.y, 0, 1e-9, 'pole up: screen right is square to the J2000 pole');
    const probes = [[0, 0], [0.5, 0.3], [-0.6, -0.4]].map(([x, y]) => [x, y, dirAtNdc(h.camera, x, y)]);
    const roll0 = zenithRoll(h.camera, s0);
    let s = s0;
    for (let k = 1; k <= 8; k++) {
        s = snapAt(t0 + k * 30 * 60e3, PARIS);
        h.run(16, s);
        for (const [x, y, d] of probes) {
            const p = ndcOfInf(h.camera, d);
            near(Math.hypot((p.x - x) * 800, (p.y - y) * 450), 0, 1e-3, `star at (${x}, ${y}) after ${k * 30} min`);
        }
    }
    assert.ok(Math.abs(roll0 - zenithRoll(h.camera, s)) > 20, `the horizon swings (${roll0.toFixed(1)}° → ${zenithRoll(h.camera, s).toFixed(1)}°)`);
});

test('releasing a body tracked above the 89° look limit keeps it centred; the look can then only come down', () => {
    const h = makeRig({ dom: true });
    // Latitude 15.3°: Jupiter culminates 0.34° from the zenith around 2027-02-06T17:35Z.
    const obs = { ...HCMC, latDeg: 15.3, lonDeg: 105.85 };
    let s = null;
    for (let m = -120; m <= 120; m++) {
        const c = snapAt(Date.parse('2027-02-06T17:35:00Z') + m * 60e3, obs);
        if (!s || c.bodies[BODY_INDEX.jupiter].altDeg > s.bodies[BODY_INDEX.jupiter].altDeg) s = c;
    }
    assert.ok(s.bodies[BODY_INDEX.jupiter].altDeg > 89.5);
    h.rig.setView('s:180,80,0.2');
    h.rig.update(0, s);
    h.rig.setTracking('body', 'jupiter');
    h.run(1500, s);
    const off = () => {
        const p = ndcOfInf(h.camera, vec(liftByRefraction(s.bodies[BODY_INDEX.jupiter].dirS, s.observer.upS, 1, new Float64Array(3))));
        return Math.hypot(p.x * 800, p.y * 450);
    };
    near(off(), 0, 1e-3, 'tracked');
    h.rig.setTracking('none');
    h.run(1500, s);
    near(off(), 0, 0.5, 'released: still centred');
    assert.ok(h.rig.getView().altDeg > 89.5, `alt ${h.rig.getView().altDeg}`);
    // A nudge up stays put; one down lowers the look, which cannot climb back above that after (but for the hair, 0.001″, at which a glide counts as over).
    const alt0 = h.rig.getView().altDeg;
    h.rig.nudge(0, 10);
    h.run(800, s);
    near(h.rig.getView().altDeg, alt0, 1e-9, 'no higher');
    h.rig.nudge(0, -10);
    h.run(800, s);
    const alt1 = h.rig.getView().altDeg;
    assert.ok(alt1 < alt0 - 0.01, `lowered: ${alt1}`);
    h.rig.nudge(0, 10);
    h.run(800, s);
    assert.ok(h.rig.getView().altDeg <= alt1 + 1e-6, `no climb back: ${h.rig.getView().altDeg}`);
});

test('star-lock near the celestial pole (Polaris, the pole itself) still holds the field', () => {
    const t0 = Date.parse('2026-11-03T19:00:00Z');
    const s0 = snapAt(t0, PARIS);
    const pole = new THREE.Vector3(0, 1, 0);
    const up = vec(s0.observer.upS), north = vec(s0.observer.northS), east = vec(s0.observer.eastS);
    const k = up.clone().addScaledVector(pole, -up.dot(pole)).normalize();
    for (const [offDeg, fov] of [[0.74, 60], [1.5, 0.5], [0, 1]]) {
        const h = makeRig({ dom: true });
        const F = pole.clone().multiplyScalar(Math.cos(offDeg * D)).addScaledVector(k, Math.sin(offDeg * D));
        h.rig.setView(`s:${Math.atan2(F.dot(east), F.dot(north)) / D},${Math.asin(F.dot(up)) / D},${fov}`);
        h.rig.update(0, s0);
        h.rig.setTracking('stars');
        h.run(800, s0);
        const probes = [[0.6, 0.6], [-0.5, 0.2]].map(([x, y]) => [x, y, dirAtNdc(h.camera, x, y)]);
        for (let m = 1; m <= 4; m++) {
            h.run(16, snapAt(t0 + m * 30 * 60e3, PARIS));
            for (const [x, y, d] of probes) {
                const p = ndcOfInf(h.camera, d);
                near(Math.hypot((p.x - x) * 800, (p.y - y) * 450), 0, 1e-3, `${offDeg}° from the pole: (${x}, ${y}) after ${m * 30} min`);
            }
        }
    }
});

test('tracking ends by itself when the aim sets below −8° (listeners told), and the view rights itself', () => {
    const h = makeRig({ dom: true });
    const t0 = Date.parse('2026-11-03T19:00:00Z');
    const s0 = snapAt(t0, PARIS);
    h.rig.setView('s:260,8,40');
    h.rig.update(0, s0);
    const ends = [];
    h.rig.onTrackEnd((info) => ends.push({ ...info, alt: h.rig.getView().altDeg }));
    h.rig.setTracking('stars');
    h.run(800, s0);
    let k = 0;
    while (!ends.length && k < 200) {
        k++;
        h.run(16, snapAt(t0 + k * 5 * 60e3, PARIS));
    }
    assert.equal(ends.length, 1);
    assert.equal(ends[0].reason, 'set');
    assert.equal(ends[0].kind, 'stars');
    assert.equal(h.rig.tracking, 'none');
    assert.ok(ends[0].alt < -7 && ends[0].alt > -10, `released near −8° (${ends[0].alt.toFixed(2)}°)`);
    h.run(800, snapAt(t0 + k * 5 * 60e3, PARIS));
    near(zenithRoll(h.camera, snapAt(t0 + k * 5 * 60e3, PARIS)), 0, 1e-6, 'upright again');
    // 'body' needs a body; an unknown one ends at once.
    h.rig.setTracking('body', null);
    assert.equal(h.rig.tracking, 'none');
});

test('sky view looks down to 60° below the horizon: links, looks and drags', () => {
    const h = makeRig({ dom: true });
    const s0 = snapAt(T_SAT, PARIS);
    h.rig.setView('s:150,-45,70');
    h.rig.update(0, s0);
    near(h.rig.getView().altDeg, -45, 1e-9);
    h.rig.setView({ mode: 'sky', azDeg: 150, altDeg: -80, fovDeg: 70 });
    h.rig.update(0, s0);
    near(h.rig.getView().altDeg, -60, 1e-9, 'the floor');
    h.rig.nudge(0, -30);
    h.run(500, s0);
    near(h.rig.getView().altDeg, -60, 1e-6, 'and no further');
    h.rig.nudge(0, 30);
    h.run(800, s0);
    assert.ok(h.rig.getView().altDeg > -45, 'and back up');
    near(zenithRoll(h.camera, s0), 0, 1e-6, 'level');
});

test('telescope zoom: the field reaches 0.02°, deep links keep it, and telescope() frames a tracked body', () => {
    const h = makeRig({ dom: true });
    const s0 = snapAt(T_SAT, PARIS);
    h.rig.setView('s:150,30,0.005');
    h.rig.update(0, s0);
    near(h.rig.getView().fovDeg, 0.02, 1e-12, 'the floor');
    h.rig.setView('s:150,30,60');
    h.rig.update(16, s0);
    h.rig.telescope(0.3);
    h.rig.setTracking('body', 'saturn');
    h.run(3000, s0);
    near(h.camera.fov, 0.3, 1e-6, 'zoomed in');
    near(h.rig.getView().fovDeg, 0.3, 1e-12, 'getView');
    const b = s0.bodies[BODY_INDEX.saturn];
    const p = ndcOfInf(h.camera, vec(liftByRefraction(b.dirS, s0.observer.upS, 1, new Float64Array(3))));
    near(Math.hypot(p.x * 800, p.y * 450), 0, 1e-3, 'centred');
    // The wheel zooms about the centre while tracking.
    h.el.send('wheel', { deltaY: 300, clientX: 1300, clientY: 200, pointerType: 'mouse' });
    h.run(3000, s0);
    near(h.rig.getView().fovDeg, 0.3 * Math.exp(0.3), 1e-9, 'wheel');
    const q = ndcOfInf(h.camera, vec(liftByRefraction(b.dirS, s0.observer.upS, 1, new Float64Array(3))));
    near(Math.hypot(q.x * 800, q.y * 450), 0, 1e-3, 'still centred');
    // Arrow keys step a fraction of the field, not 5°.
    h.rig.setTracking('none');
    h.run(800, s0);
    const v0 = h.rig.getView();
    h.rig.nudge(5, 0);
    h.run(1500, s0);
    const dAz = angDiff(h.rig.getView().azDeg, v0.azDeg);
    assert.ok(dAz > 0.01 && dAz < 0.1, `a narrow field nudges by a fraction of a degree (${dAz})`);
});

test('telescope zoom: at the 0.02° floor a drag still follows the finger and glides on after a flick', () => {
    const h = makeRig({ dom: true });
    const s0 = snapAt(T_SAT, PARIS);
    h.rig.setView('s:150,30,0.02');
    h.run(100, s0);
    const v0 = h.rig.getView();
    const drag = { pointerId: 1, pointerType: 'mouse', button: 0, clientY: 450 };
    h.el.send('pointerdown', { ...drag, clientX: 800 });
    for (let x = 790; x >= 700; x -= 10) {
        h.el.send('pointermove', { ...drag, clientX: x });
        h.run(16, s0);
    }
    const v1 = h.rig.getView();
    const px = 0.02 / 900;   // degrees per CSS px
    near(angDiff(v1.azDeg, v0.azDeg) * Math.cos(30 * D), 100 * px, 2 * px, 'the sky under the finger');
    h.el.send('pointerup', { ...drag, clientX: 700 });
    h.run(2000, s0);
    const glide = angDiff(h.rig.getView().azDeg, v1.azDeg) * Math.cos(30 * D);
    assert.ok(glide > 10 * px && glide < 450 * px, `glides ${(glide / px).toFixed(0)} px`);
});

// ---- ar-sky-pointing ---------------------------------------------------------------------------------

test('aiming: setSkyAim steers the look; drags, inertia and arrow keys leave it; pinch zooms about the centre', () => {
    const h = skyRig({ look: 's:150,30,60' });
    assert.equal(h.rig.setSkyAim(200, 40), true, 'works without aiming too');
    h.rig.setAiming(true);
    assert.equal(h.rig.aiming, true);
    h.rig.setSkyAim(210, 45);
    h.run(800, h.snap);
    near(h.rig.getView().azDeg, 210, 1e-6, 'az');
    near(h.rig.getView().altDeg, 45, 1e-6, 'alt');
    const fwd = new THREE.Vector3(0, 0, -1).applyQuaternion(h.camera.quaternion);
    near(Math.asin(fwd.dot(vec(h.snap.observer.upS))) / D, 45, 1e-3, 'camera follows');
    // A drag does nothing to the look.
    h.el.send('pointerdown', { pointerId: 1, clientX: 800, clientY: 450 });
    h.el.send('pointermove', { pointerId: 1, clientX: 600, clientY: 300 });
    h.el.send('pointerup', { pointerId: 1, clientX: 600, clientY: 300 });
    h.run(500, h.snap);
    near(h.rig.getView().azDeg, 210, 1e-6, 'drag ignored');
    h.rig.nudge(10, 0);
    h.run(300, h.snap);
    near(h.rig.getView().azDeg, 210, 1e-6, 'arrow keys ignored');
    // A pinch narrows the field about the centre: the look stays.
    h.el.send('pointerdown', { pointerId: 1, clientX: 300, clientY: 300 });
    h.el.send('pointerdown', { pointerId: 2, clientX: 500, clientY: 300 });
    h.el.send('pointermove', { pointerId: 2, clientX: 700, clientY: 300 });
    h.run(16, h.snap);
    near(h.rig.getView().fovDeg, 30, 1e-6, 'fov halves');
    near(h.rig.getView().azDeg, 210, 1e-6, 'no pan');
    h.el.send('pointerup', { pointerId: 1, clientX: 300, clientY: 300 });
    h.el.send('pointerup', { pointerId: 2, clientX: 700, clientY: 300 });
    // A 'Center' look tween gives way to the next aim, keeping its field.
    h.rig.setMode('sky', { look: { azDeg: 90, altDeg: 10, fovDeg: 20 } });
    h.run(48, h.snap);
    h.rig.setSkyAim(215, 45);
    assert.equal(h.rig.tweening, false);
    h.run(800, h.snap);
    near(h.rig.getView().azDeg, 215, 1e-6, 'aim wins');
    near(h.rig.getView().fovDeg, 20, 1e-6, 'the tween’s field kept');
    // Off: drags turn the view again. Tracking refuses aims.
    h.rig.setAiming(false);
    h.el.send('pointerdown', { pointerId: 1, clientX: 800, clientY: 450 });
    h.el.send('pointermove', { pointerId: 1, clientX: 700, clientY: 450 });
    h.el.send('pointerup', { pointerId: 1, clientX: 700, clientY: 450 });
    h.run(16, h.snap);
    assert.ok(angDiff(h.rig.getView().azDeg, 215) > 1, 'drag turns');
    h.rig.setTracking('stars');
    assert.equal(h.rig.setSkyAim(100, 10), false);
});
