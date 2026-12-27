// The falling rain (js/render/rainfall.js, shaders/rain.glsl.js STREAK_*, postfx.js setRain): thin, fast, thick about the lamps,
// and in every picture only that picture's drops.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { register } from 'node:module';

register('./helpers/three-hooks.mjs', import.meta.url);
const THREE = await import('three');
const { DROPS, shareOf, speedOf, swarmsOf, createRainfall } = await import('../js/render/rainfall.js');
const { STREAK_VERT, STREAK_FRAG } = await import('../js/render/shaders/rain.glsl.js');
const read = (p) => fs.readFileSync(new URL(`../${p}`, import.meta.url), 'utf8');

/** A street's lamps, every 17 m to both sides, 5 m up. */
const STREET = Array.from({ length: 40 }, (_, i) => [(i % 2 ? -1 : 1) * (6 + 17 * (i >> 1)), 4, 5, (i * 0.37) % 1]).flat();

test('every lamp near by has its swarm, the nearest the most, and all of them have room', () => {
    for (const [, room] of Object.values(DROPS)) {
        const s = swarmsOf(STREET, room), all = s.reduce((n, l) => n + l.n, 0);
        assert.ok(all <= room && all > room * 0.8, `${all} of ${room}`);
        assert.equal(s.length, 10, 'those within 90 m');
        for (let i = 1; i < s.length; i++) assert.ok(s[i].n <= s[i - 1].n);
        assert.ok(s[0].n > 4 * s.at(-1).n && s.at(-1).n > 20);
        assert.ok(swarmsOf(STREET.slice(0, 4), room)[0].n < room * 0.25, 'one lamp alone does not take them all');
    }
    assert.deepEqual(swarmsOf(null, 1000), []);
});

test('light rain has fewer drops than a downpour but is plain to see; none falls slower than 7 m/s', () => {
    assert.equal(shareOf(0), 0);
    assert.ok(shareOf(0.1) > 0.25 && shareOf(0.1) < 0.4 && shareOf(8) === 1);
    for (let r = 0; r < 20; r += 0.5) assert.ok(speedOf(r) >= 7 && speedOf(r) <= 10 && shareOf(r + 0.5) >= shareOf(r));
});

test('a drop is 0.6 to 2 mm wide, never wider than a pixel and a half at 720 lines, and fainter where it is finer', () => {
    assert.match(STREAK_VERT, /min\(mix\(0\.0006, 0\.0020, [^;]*1\.5 \* fine\), wide = max\(px, fine\), part = sqrt\(max\(px \/ wide, 0\.0\)\)/);
    assert.match(STREAK_VERT, /smoothstep\(1\.0, 2\.2, r\)/, 'none before the very eye');
    assert.match(STREAK_FRAG, /if \(hidden\(vW\.x\)\) discard;/, 'what stands before it hides it');
    for (const [, body] of [...STREAK_FRAG.matchAll(/(void main[\s\S]*)/g)]) assert.match(body, /#include <tonemapping_fragment>\s*#include <colorspace_fragment>\s*}\s*$/);
});

function rainfall(rains = true) {
    const quad = new THREE.PlaneGeometry(2, 2), seeds = new THREE.InstancedBufferAttribute(new Float32Array(40000 * 4), 4);
    const lamps = new Float32Array(STREET), mood = { k: 1, eyeM: 1.7, mist: { x: 0.003 }, night: { value: 1 }, display: { value: 1 }, lamps };
    const rc = { rains, mood, setRain(r) { rc.set = r; }, renderer: { getDrawingBufferSize: (v) => v.set(1280, 720) } };
    const flakes = new THREE.Mesh(quad, new THREE.ShaderMaterial({ uniforms: { uTime: { value: 0 }, uSnowO: { value: new THREE.Vector3() }, uSnowV: { value: new THREE.Vector3(0, 0, -1) } } }));
    return { rc, mood, rain: createRainfall(rc, { quad, seeds, flakes }) };
}
const WET = { rate: 3, x: 4, y: 0, shown: 1 };

test('the drops are dealt out once a place: about the viewer, then about its lamps; by day the lamps\' stay away', () => {
    const { rain, mood, rc } = rainfall(), g = rain.plain.geometry, at = g.getAttribute('iLamp');
    assert.ok(rc.rain === rain && rc.set === rain);
    rain.setQuality('high');
    rain.update(WET);
    const [free, room] = DROPS.high, v = at.version, n = g.instanceCount;
    assert.ok(n > free && n <= free + room && at.array.length >= n * 4);
    assert.ok(at.array[free * 4 - 1] === -1 && at.array[free * 4] === mood.lamps[0] && at.array[free * 4 + 2] === 5);
    for (let i = 0; i < 9; i++) rain.update(WET);
    assert.equal(at.version, v, 'nothing is uploaded from frame to frame');
    mood.night.value = 0;
    rain.update(WET);
    assert.equal(g.instanceCount, free);
    mood.night.value = 1; mood.lamps = null;
    rain.update(WET);
    assert.equal(g.instanceCount, free, 'the place is gone, and its lamps');
    assert.ok(rain.dir.z < -0.9 && rain.dir.x > 0.1 && Math.abs(rain.dir.length() - 1) < 1e-9, 'it slants with the wind');
});

test('it is drawn in one place only, and falls on by the clock it is given', () => {
    for (const rains of [true, false]) {
        const { rain } = rainfall(rains);
        rain.update(WET);
        assert.ok(rain.on && rain.pass.enabled === rains && rain.plain.material.visible === !rains);
        rain.step(1); rain.step(1.02);
        const from = rain.fallen;
        rain.step(1.04);
        assert.ok(rain.fallen - from > 0.14 && rain.fallen - from < 0.2, `${rain.fallen - from} m in a fiftieth of a second`);
        rain.step(9);
        assert.ok(rain.fallen - from < 1, 'no leap after a pause');
        rain.update({ ...WET, rate: 0 });
        assert.ok(!rain.on && !rain.pass.enabled && !rain.plain.material.visible);
    }
});

test('the pass leaves the picture it is laid over as it is, hands the next passes its own, and gives that back', () => {
    const { rain } = rainfall(), p = rain.pass, drawn = [];
    let target = null;
    const renderer = { autoClear: true, setRenderTarget(t) { target = t; }, render(m) { drawn.push([m.material.name, target]); } };
    const pic = { width: 640, height: 360, texture: { type: THREE.HalfFloatType } };
    rain.update(WET);
    p.composer = { readBuffer: pic };
    p.setSize(640, 360);
    p.render(renderer, null, pic);
    assert.deepEqual(drawn.map((d) => d[0]), ['rain.copy', 'rain.over']);
    assert.ok(drawn.every((d) => d[1] === p.target && d[1] !== pic) && p.composer.readBuffer === p.target && p.from === pic && renderer.autoClear);
    const had = p.target;
    p.setSize(640, 360);
    assert.ok(p.target === had && p.from === null, 'other buffers: nothing to draw over until the next whole frame');
    p.setSize(1280, 720);
    assert.equal(p.target, null);
});

test('in the chain it comes after both history passes and before the bloom', () => {
    const s = read('js/render/postfx.js'), at = (x) => { const i = s.indexOf(x); assert.ok(i > 0, x); return i; };
    assert.ok(at('composer.addPass(ssPass)') < at('composer.addPass(rain.pass)') && at('composer.addPass(accumPass)') < at('composer.addPass(rain.pass)') && at('composer.addPass(rain.pass)') < at('composer.addPass(bloomPass)'));
    assert.match(s, /if \(rain\?\.pass\.target && !rain\.pass\.enabled\) rain\.pass\.release\(\);/, 'dry weather keeps no target');
    assert.match(s, /if \(rains\(\)\) for \(const m of rain\.pass\.materials\) out\.push\(m, false\);/, 'compiled with the rest');
});
