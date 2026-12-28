// The meteors drawn in sky view (render/meteors.js): a stopped clock is an instant, with none of them, except on a
// shower's night and in a long exposure, where the last hour's stand in one picture that says what it is.
import test from 'node:test';
import assert from 'node:assert/strict';
import { register } from 'node:module';
import { createSnapshot, computeSnapshot } from '../js/astro/snapshot.js';
import { SHOWERS, SHOWER_INDEX, pictured } from '../js/astro/meteors.js';

register('./helpers/three-hooks.mjs', import.meta.url);
const THREE = await import('three');
const { createMeteors } = await import('../js/render/meteors.js');

const rc = { invalidate() {}, tier: { name: 'high' } };
const TENERIFE = { latDeg: 28.2, lonDeg: -16.6, elevM: 0 };

/** The module on one night: run(seconds, {rate, expose}) draws frames and returns its stats. */
function night(iso, deps = {}) {
    const clock = { tMs: Date.parse(iso), playing: false, rate: 0 }, ui = { expose: null }, told = [];
    const store = { get: () => ({ ui, status: {} }) };
    const m = createMeteors(rc, { clock, store, onPicture: () => told.push(1), ...deps });
    const snap = computeSnapshot(clock.tMs, TENERIFE, createSnapshot(), { detail: 'frame' }) ?? createSnapshot();
    const camera = new THREE.PerspectiveCamera(80, 1.6, 0.1, 100);
    let s = 0;
    return {
        m, told,
        run(seconds, { rate = 0, expose = null } = {}) {
            Object.assign(clock, { playing: rate !== 0, rate });
            ui.expose = expose;
            for (const end = s + seconds; s < end; s += 1 / 30) {
                clock.tMs += rate * 1000 / 30;
                snap.tMs = clock.tMs;
                m.apply(snap);
                m.update({ snap, camera, skyBlend: 1, exposure: { stars: 1 }, tMs: clock.tMs, timeS: s });
            }
            return m.stats();
        },
        alpha: () => m.object3d.children[0].material.uniforms.uAlpha.value,
    };
}

test('a stopped clock on an ordinary night: an empty sky; a long exposure gathers its hour', () => {
    const n = night('2026-11-08T02:00:00Z');
    assert.equal(n.run(2).composite, 0);
    assert.deepEqual(n.told, []);
    assert.ok(n.run(2, { expose: 'free' }).composite > 2, 'sporadics of an hour');
    assert.equal(n.run(1).composite, 0);
    n.m.dispose();
});

test('the Geminids: stopped, an hour of them comes up and is named; running, they fall one by one', () => {
    const n = night('2026-12-14T02:00:00Z');
    const s = n.run(0.2);
    assert.ok(s.composite > 40, `${s.composite} meteors`);
    assert.ok(n.alpha() < 0.5, 'it comes up softly');
    n.run(1.5);
    assert.equal(n.alpha(), 1);
    assert.equal(n.told.length, 1);
    const text = () => n.m.anchors().find((a) => a.id === 'radiant:GEM').text;
    assert.match(text(), /an hour of meteors in one picture/);
    const live = n.run(20, { rate: 60 });
    assert.equal(live.composite, 0);
    assert.ok(live.launched > 5, `${live.launched} launched`);
    assert.doesNotMatch(text(), /one picture/);
    n.m.dispose();
});

test('which nights are worth a picture', () => {
    const s = (id) => SHOWERS[SHOWER_INDEX[id]];
    assert.ok(pictured(s('GEM'), 150, 90) && pictured(s('QUA'), 12, 6), 'the Quadrantids half a day off their short peak');
    assert.ok(pictured(s('URS'), 6, 4) && !pictured(s('URS'), 4, 3.5));
    assert.ok(!pictured(s('GEM'), 150, 1), 'the radiant low or the sky bright');
    assert.ok(!pictured(s('STA'), 5, 4), 'the Taurids, a few an hour for weeks');
});
