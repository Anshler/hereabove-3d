// The journey between the globe, the places beside the planets and the grounds (js/app/world-host.js), with the real camera and the
// real skies, frame by frame: one looks at the Earth wherever two places meet, arrives in the composed picture and comes home.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { register } from 'node:module';
import { createSnapshot, computeSnapshot } from '../js/astro/snapshot.js';
import { earthSlot } from '../js/astro/bodies.js';
import { siteForEarth } from '../js/astro/world-site.js';
import { WORLDS } from '../js/astro/host-worlds.js';

register('./helpers/three-hooks.mjs', import.meta.url);
const THREE = await import('three');
const { createRig } = await import('../js/camera/rig.js');
const { createWorldHost } = await import('../js/app/world-host.js');
// (What the host loads on the way is loaded now: the clock here does not wait for a busy disk, as the app does.)
await Promise.all(['../js/render/near-world.js', '../js/render/world-place.js', '../js/render/world-ground.js', '../js/render/world-sky.js', '../js/astro/host-common.js', '../js/astro/host-mars.js'].map((m) => import(m)));

const HANOI = { latDeg: 21.03, lonDeg: 105.85, elevM: 0, name: 'Hanoi', tz: 'Asia/Ho_Chi_Minh' }, T = Date.UTC(2027, 2, 1), D = Math.PI / 180;

// (`flush`: an import goes through a thread of its own here, even of what is long loaded, and a busy machine takes its time over it. Each frame waits for one, so that whatever the app asked for before is there.)
/** The app in little: a store, a loop that computes what the camera stands in, the camera. `slow`: what has to be made ready first. */
function setup(ctx, { slow = null } = {}) {
    let now = 1000;
    ctx.mock.method(performance, 'now', () => now);
    const frames = [];
    globalThis.requestAnimationFrame = (f) => frames.push(f);
    const camera = new THREE.PerspectiveCamera(45, 16 / 9, 0.01, 4000), size = { w: 1600, h: 900, insets: { left: 0, right: 0, top: 0, bottom: 0 } };
    camera.position.set(0, 0, 3.4);
    const rc = { camera, size, scene: new THREE.Scene(), invalidate() {}, compile: () => slow ?? Promise.resolve(), tier: { name: 'high' }, renderer: null };
    const rig = createRig(rc, { dom: null, reducedMotion: false, now: () => now });
    const state = { host: { id: 'earth' }, view: { mode: 'orbit', vantage: 'none' }, status: { reducedMotion: false }, display: {} };
    const snap = createSnapshot(), loop = {
        host: null, snap, setHost(h) { this.host = h; }, broadcast() {}, replaceModule() {}, callModule: () => true, invalidate() {}, redraw: () => false,
    };
    const R = { rc, rig, mods: {}, earthGroups: [], textures: null }, w = createWorldHost({ store: { get: () => state }, clock: { tMs: T }, loop, R });
    const log = [], flush = () => import('three').then(() => new Promise((r) => setImmediate(r)));
    const frame = async () => {
        now += 16;
        if (loop.host) loop.host.compute(T, snap, { detail: 'frame' }); else computeSnapshot(T, HANOI, snap, { detail: 'frame' });
        rig.update(16, snap);
        const f = new THREE.Vector3(0, 0, -1).applyQuaternion(camera.quaternion), away = state.host.id !== 'earth';
        const e = away ? new THREE.Vector3(...snap.bodies[earthSlot(state.host)].dirS) : camera.position.clone().negate();
        log.push({ at: away ? `${state.host.id}/${state.host.at}` : 'earth', off: f.angleTo(e) / D, r: camera.position.length(), fov: camera.fov, planet: away && snap.near ? snap.near.distR : 0, vantage: rig.vantage });
        for (const g of frames.splice(0)) g(now);
        await flush();
    };
    const run = async (ms) => { for (let k = 0; k < ms / 16; k++) await frame(); };
    /** Animation frames in which the card is still busy: nothing is computed or drawn. */
    const idle = async (n) => { for (let k = 0; k < n; k++) { now += 16; for (const g of frames.splice(0)) g(now); await flush(); } };
    /** What the actions do when one has arrived. */
    const go = (h) => w.depart(h).then(async (there) => { if (there) { state.host = h; state.view = { mode: 'sky', vantage: 'none' }; await w.enter(); } return there; });
    const home = (view = { mode: 'orbit', vantage: 'none' }) => w.homeward(() => { const own = state.host.id === view.vantage; state.host = { id: 'earth' }; state.view = own ? view : { mode: 'orbit', vantage: 'none' }; w.leave(); },
        () => { state.view = view; if (view.vantage !== 'none') rig.setVantage(view.vantage); });
    return { w, rig, camera, state, loop, log, run, idle, go, home };
}
/** The last frame before and the first after every change of place. */
const seams = (log) => log.flatMap((f, i) => (i && f.at !== log[i - 1].at ? [[log[i - 1], f]] : []));

test('from the globe beside a planet, on to another, and home to where one was', async (ctx) => {
    const { rig, run, go, home, log, state } = setup(ctx);
    await run(50);
    const start = rig.getView();
    go({ id: 'saturn', at: 'orbit' });
    await run(6000);
    assert.equal(state.host.id, 'saturn');
    assert.ok(Math.abs(log.at(-1).planet - WORLDS.saturn.dist) < 1e-9, 'at the place itself');
    assert.ok(log.at(-1).off > 2, 'in the composed look, the Earth aside');
    go({ id: 'uranus', at: 'orbit' });
    await run(5000);
    assert.equal(state.host.id, 'uranus');
    home();
    await run(7500);
    const s = seams(log);
    assert.deepEqual(s.map(([a, b]) => `${a.at} ${b.at}`), ['earth saturn/orbit', 'saturn/orbit uranus/orbit', 'uranus/orbit earth']);
    for (const [a, b] of s) {
        assert.ok(a.off < 0.5 && b.off < 0.5, `${a.at} → ${b.at}: the Earth in the middle of both (${a.off}, ${b.off})`);
        assert.ok(Math.abs(a.fov / b.fov - 1) < 0.02, `${a.at} → ${b.at}: as wide (${a.fov}, ${b.fov})`);
    }
    // Nothing jumps between: no frame turns further than a flight does.
    for (let i = 1; i < log.length; i++) if (log[i].at === log[i - 1].at) assert.ok(Math.abs(log[i].off - log[i - 1].off) < 2.5, `frame ${i} at ${log[i].at}: ${log[i - 1].off} → ${log[i].off}`);
    // The Earth keeps the middle from the globe to the hand-over and back.
    for (const f of log) if (f.at === 'earth') assert.ok(f.off < 0.5, `${f.off}° off the middle, ${f.r} radii out`);
    const end = rig.getView();
    for (const k of ['latDeg', 'lonDeg', 'distance']) assert.ok(Math.abs(end[k] - start[k]) < 1e-6, `${k}: ${start[k]} → ${end[k]}`);
    assert.equal(rig.vantage, 'none');
});

test('a page opened beside a planet: home is over one\'s own place', async (ctx) => {
    const { rig, w, run, home, state } = setup(ctx);
    state.host = { id: 'uranus', at: 'orbit' };
    state.view = { mode: 'sky', vantage: 'none' };
    await w.enter();
    await run(200);
    assert.equal(rig.mode, 'sky');
    home();
    await run(8000);
    const v = rig.getView();
    assert.ok(Math.abs(v.latDeg - HANOI.latDeg) < 0.2 && Math.abs(v.lonDeg - HANOI.lonDeg) < 1e-6 && Math.abs(v.distance - 3.4) < 1e-6, JSON.stringify(v));
});

test('the Moon: from its orbit down to the ground and up again, home from either', async (ctx) => {
    ctx.mock.method(console, 'error', () => {});
    const { rig, w, run, go, home, log, state } = setup(ctx), site = siteForEarth('moon', T), ground = { id: 'moon', at: 'ground', latDeg: site.latDeg, lonDeg: site.lonDeg };
    // (What is under one's feet there needs a graphics card; the way does not.)
    const enter = w.enter;
    w.warm = async () => {};
    w.enter = () => enter.call(w).catch(() => {});
    await run(50);
    rig.setVantage('moon');
    await run(5000);
    go(ground);
    await run(3500);
    assert.equal(state.host.id, 'moon');
    home({ mode: 'orbit', vantage: 'moon' });
    await run(2500);
    assert.equal(rig.vantage, 'moon');
    for (const [a, b] of seams(log)) assert.ok(a.off < 0.5 && b.off < 0.5 && Math.abs(a.fov / b.fov - 1) < 0.02, `${a.at} → ${b.at}: ${JSON.stringify([a, b])}`);
    go(ground);
    await run(3500);
    home();
    await run(7000);
    assert.equal(rig.vantage, 'none');
    assert.ok(Math.abs(rig.getView().distance - 3.4) < 1e-6, 'over one\'s own place, not beside the Moon');
});

test('one arrives only when the place is ready, and not at all after a change of mind', async (ctx) => {
    let ready;
    const { rig, w, run, go, state } = setup(ctx, { slow: new Promise((r) => { ready = r; }) });
    await run(50);
    go({ id: 'jupiter', at: 'orbit' });
    await run(4000);
    assert.deepEqual([state.host.id, rig.vantage], ['earth', 'away'], 'waiting out there');
    ready();
    // (A busy machine takes real time for what hangs on a promise, however little of the clock here goes by.)
    for (let i = 0; i < 300 && state.host.id === 'earth'; i++) await run(16);
    assert.equal(state.host.id, 'jupiter');
    await run(4000);
    const off = go({ id: 'mars', at: 'orbit' });
    await run(500);
    w.comeBack();
    await run(4000);
    assert.equal(await off, false);
    assert.deepEqual([state.host.id, rig.mode], ['jupiter', 'sky'], 'where one was');
});

test('a slow machine: the way home begins out there, however long the first picture of the Earth takes', async (ctx) => {
    const { rig, w, run, idle, home, state, log, camera } = setup(ctx);
    state.host = { id: 'saturn', at: 'orbit' };
    state.view = { mode: 'sky', vantage: 'none' };
    await w.enter();
    await run(200);
    home();
    while (state.host.id !== 'earth') await run(16);
    await idle(12);
    assert.ok(camera.position.length() < 1.1, 'nothing has been drawn yet');
    const n = log.length;
    await run(7000);
    assert.ok(log[n].r > 40 && log[n + 3].r > 30, `begins at ${log[n].r}, ${log[n + 3].r}`);
    assert.equal(rig.vantage, 'none');
    assert.ok(Math.abs(rig.getView().distance - 3.4) < 1e-6);
});

test('a change of mind while one still climbs out of the sky, or on the way to the ground of the Moon: back at the globe', async (ctx) => {
    for (const [h, view, ms] of [[{ id: 'saturn', at: 'orbit' }, 's:180,20,60', 600], [{ id: 'moon', at: 'ground', latDeg: 10, lonDeg: 20 }, 'o:21,105,3.4', 1500]]) {
        const { w, rig, run, go, state } = setup(ctx);
        w.warm = async () => {};
        await run(50);
        rig.setView(view);
        await run(50);
        rig.setMode('orbit');
        go(h);
        await run(ms);
        w.comeBack();
        await run(9000);
        assert.deepEqual([state.host.id, rig.vantage, rig.mode, rig.tweening], ['earth', 'none', 'orbit', false], h.id);
        assert.ok(Math.abs(rig.getView().distance - 3.4) < 1e-6, `${h.id}: ${rig.getView().distance}`);
    }
});

test('the globe chosen on the way home keeps the camera: nothing turns back to the planet', async (ctx) => {
    const { w, rig, run, home, state } = setup(ctx);
    state.host = { id: 'saturn', at: 'orbit' };
    state.view = { mode: 'sky', vantage: 'none' };
    await w.enter();
    await run(200);
    home();
    await run(800);
    // (The store's subscribers: the Earth is the host again, the rig goes up to the globe; then the actions call the journey off.)
    state.host = { id: 'earth' };
    state.view = { mode: 'orbit', vantage: 'none' };
    rig.setMode('orbit');
    w.comeBack();
    w.leave();
    await run(5000);
    assert.deepEqual([rig.mode, rig.vantage, rig.tweening], ['orbit', 'none', false]);
});
