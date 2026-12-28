// The aurora over the sky view as a module (js/render/aurora-sky.js): it comes out although nothing else asks for frames, lets a
// still picture rest where no curtain is to be seen, and tells the light probe when it comes and goes.
import { test, mock } from 'node:test';
import assert from 'node:assert/strict';
import { register } from 'node:module';

register('./helpers/three-hooks.mjs', import.meta.url);
const THREE = await import('three');
const { createAuroraSky } = await import('../js/render/aurora-sky.js');
const { createSnapshot, computeSnapshot } = await import('../js/astro/snapshot.js');
const { computeAurora } = await import('../js/astro/geomag.js');
const { createHorizon, setSkyline, HORIZON_SAMPLES } = await import('../js/geo/horizon.js');

const T0 = Date.parse('2026-01-18T21:30:00Z');
/** Over Tromsø, looking north and up; `wall`: the skyline's height (degrees). time.s: the real clock. */
async function over({ activity = 'typical', wall = 0, deps = {} } = {}) {
    const snap = createSnapshot(), time = { s: 10 }, draws = [], horizon = createHorizon();
    computeSnapshot(T0, { latDeg: 69.65, lonDeg: 18.96, elevM: 0 }, snap, { detail: 'frame' });
    computeAurora(snap, activity, snap.aurora);
    horizon.enabled = true;
    setSkyline(horizon, new Float32Array(HORIZON_SAMPLES).fill(wall));
    const camera = new THREE.PerspectiveCamera(65, 16 / 9, 0.1, 100), o = snap.observer, up = new THREE.Vector3().fromArray(o.upS), north = new THREE.Vector3().fromArray(o.northS);
    const turn = (alt) => { camera.up.copy(up); camera.position.set(0, 0, 0); camera.lookAt(north.clone().multiplyScalar(Math.cos(alt)).addScaledVector(up, Math.sin(alt))); camera.updateMatrixWorld(); };
    turn(0.6);
    let target = null, asked = 0;
    const renderer = {
        extensions: { has: () => true }, properties: { get: () => ({ currentProgram: { isReady: () => true } }) }, autoClear: true,
        getRenderTarget: () => target, setRenderTarget(t) { target = t; }, compile() {}, render(m) { draws.push(m.material.name); },
    };
    const rc = { tier: { name: 'medium' }, renderer, camera, covered: true, invalidate() { asked++; } };
    const a = createAuroraSky(rc, { horizon, ...deps }), clock = mock.method(performance, 'now', () => time.s * 1000);
    await a.link();
    a.apply(snap);
    const frame = (dt = 1 / 30) => { time.s += dt; asked = 0; draws.length = 0; a.update({ timeS: time.s, tMs: T0, simRate: 0, skyBlend: 1, camera }); return asked; };
    return { a, frame, time, draws, turn, horizon, gain: () => a.object3d.material.uniforms.uGain.value, done: () => clock.mock.restore() };
}

test('its coming out asks for its frames itself, and then for no more', async () => {
    const { a, frame, gain, done } = await over();
    let n = 0;
    while (frame() && n < 200) n++;
    assert.ok(n > 60 && n < 90 && gain() > 0.9, `${n} frames, ${gain()}`);
    for (let i = 0; i < 20; i++) assert.equal(frame(), 0);
    done();
    a.dispose();
});

test('curtains in the picture keep it moving; behind houses it rests, looks up every few seconds, and wakes with them', async () => {
    const o = await over(), run = (s) => { let n = 0; for (let i = 0; i < s * 60; i++) { o.time.s += 1 / 60; if (o.a.alive) { n++; o.time.s -= 1 / 60; o.frame(1 / 60); } } return n / s; };
    for (let i = 0; i < 100; i++) o.frame();
    assert.ok(run(4) > 50, 'over Tromsø');
    setSkyline(o.horizon, new Float32Array(HORIZON_SAMPLES).fill(89));
    run(2);
    const rest = run(20);
    assert.ok(rest > 0.15 && rest < 0.5, `${rest} frames a second in a courtyard`);
    setSkyline(o.horizon, new Float32Array(HORIZON_SAMPLES).fill(0));
    run(5);
    assert.ok(run(4) > 50, 'and again');
    o.done();
    o.a.dispose();
});

test('the light probe hears of it when it is switched off and on', async () => {
    const { a, frame, done } = await over();
    for (let i = 0; i < 100; i++) frame();
    const was = a.serial;
    a.setLayers({ atmosphere: false });
    assert.ok(frame() > 0 && !a.object3d.visible && a.serial !== was, 'a frame more, for the probe is drawn before it');
    assert.equal(frame(), 0);
    const off = a.serial;
    a.setLayers({ atmosphere: true });
    assert.ok(frame() > 0 && a.object3d.visible && a.serial !== off);
    done();
    a.dispose();
});

test('reduced motion: it is there at once, holds still and asks for nothing', async () => {
    const { a, frame, gain, done } = await over({ deps: { reducedMotion: true } });
    frame();
    assert.ok(gain() > 0.9);
    for (let i = 0; i < 10; i++) assert.equal(frame(), 0);
    assert.equal(a.alive, false);
    done();
    a.dispose();
});
