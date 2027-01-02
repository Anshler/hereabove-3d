// The planet one floats beside (render/near-world.js, shaders/near.glsl.js) and the way there and back (app/world-host.js).
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { register } from 'node:module';
import { createSnapshot, computeSnapshot } from '../js/astro/snapshot.js';
import { computeWorldSnapshot, WORLDS } from '../js/astro/host-worlds.js';
import { BODY_INDEX, hostAt, worldTraits } from '../js/astro/bodies.js';

register('./helpers/three-hooks.mjs', import.meta.url);
const THREE = await import('three');
const { NEAR_FRAG, NEAR_MOON_FRAG } = await import('../js/render/shaders/near.glsl.js');
const { createNearWorld } = await import('../js/render/near-world.js');
const { createBodies } = await import('../js/render/bodies.js');
const { createWorldHost } = await import('../js/app/world-host.js');
const { worldKeysFor, ASSETS, setMaxTextureSize } = await import('../js/core/texture-plan.js');

const fakeRc = (w = 1600, h = 900) => ({
    tier: { name: 'high', finalPass: true, bloom: {} }, size: { w, h, insets: {} }, invalidate() { this.asked = (this.asked ?? 0) + 1; },
    renderer: { getDrawingBufferSize: (v) => v.set(w, h), getPixelRatio: () => 1, domElement: { width: w, height: h } }, scene: new THREE.Scene(),
});
/** A camera looking along the scene direction `d`. */
function cameraAt(d, fov = 34, aspect = 16 / 9) {
    const c = new THREE.PerspectiveCamera(fov, aspect, 0.01, 4000);
    c.lookAt(d[0], d[1], d[2]);
    c.updateMatrixWorld();
    return c;
}

test('both fragments end with the tonemapping and colorspace includes, and scrub what they write', () => {
    for (const f of [NEAR_FRAG, NEAR_MOON_FRAG]) {
        assert.match(f.trim(), /#include <tonemapping_fragment>\s*#include <colorspace_fragment>\s*}\s*$/);
        assert.match(f, /gl_FragColor = vec4\(pcFinite\(/);
    }
    // A derivative within a branch is undefined (and an error on some drivers): all of them are taken before the first.
    const main = NEAR_FRAG.slice(NEAR_FRAG.indexOf('void main()')), body = main.slice(main.indexOf('if (globe > 0.0)'), main.indexOf('// --- its air'));
    assert.doesNotMatch(body, /dFd[xy]|fwidth/);
    assert.doesNotMatch(main.slice(main.indexOf('if (uRingSpan.y > 0.0')), /dFd[xy]|fwidth/);
});

test('every world dresses the quad: finite uniforms, its rings, its map asked for, a fade out of the dark', async () => {
    const asked = [], ready = new Map(), dropped = [];
    const textures = { drop: (keys) => { dropped.push(...keys); }, onReady: (k, cb) => { ready.set(k, cb); return () => ready.delete(k); }, load: async (keys) => { asked.push(...keys); } };
    const rc = fakeRc(), m = createNearWorld(rc, { textures }), snap = createSnapshot(), globe = m.object3d.children[0], u = globe.material.uniforms;
    for (const id of Object.keys(WORLDS)) {
        computeWorldSnapshot(Date.UTC(2028, 6, 10), id, snap);
        m.apply(snap);
        await new Promise((r) => setTimeout(r, 0));
        const fi = { skyBlend: 1, dtMs: 100, camera: cameraAt(snap.near.dirS) };
        m.update(fi);
        assert.equal(globe.visible, true, id);
        assert.equal(m.stats().id, id);
        assert.ok(u.uFade.value > 0 && u.uFade.value < 0.1, `${id} comes up out of the dark`);
        for (let k = 0; k < 20; k++) m.update(fi);
        assert.equal(u.uFade.value, 1);
        for (const [name, { value }] of Object.entries(u)) {
            const nums = typeof value === 'number' ? [value] : value?.toArray ? value.toArray() : [];
            assert.ok(nums.every(Number.isFinite), `${id}: ${name}`);
        }
        // The frame is right-handed with z ahead, so the vectors in it keep their handedness: pole × prime is east for all.
        const [r, up, a] = [u.uRight, u.uUp, u.uAhead].map((x) => x.value.clone());
        assert.ok(r.cross(up).sub(a).length() < 1e-6, 'right × up = ahead');
        assert.ok(Math.abs(u.uPole.value.length() - 1) < 1e-6 && Math.abs(u.uPole.value.dot(u.uPrime.value)) < 1e-6);
        assert.equal(u.uRingSpan.value.y > 0, ['jupiter', 'saturn', 'uranus', 'neptune'].includes(id), `${id}: rings`);
        assert.equal(u.uMapK.value, 0, 'the schematic belts until the map is there');
        ready.get(worldKeysFor(id, rc.tier)[0])(new THREE.Texture());
        for (let k = 0; k < 12; k++) m.update(fi);
        assert.equal(u.uMapK.value, 1);
    }
    assert.deepEqual(asked, Object.keys(WORLDS).map((id) => worldKeysFor(id, rc.tier)[0]), 'each world its own map, when one comes there');
    // Home again: nothing is drawn.
    computeSnapshot(Date.UTC(2028, 6, 10), { latDeg: 0, lonDeg: 0 }, snap);
    m.apply(snap);
    m.update({ skyBlend: 1, dtMs: 16, camera: cameraAt([1, 0, 0]) });
    assert.equal(globe.visible, false);
    m.dispose();
});

test('the ring lines: half floats with mip levels of their own, each the mean of the one above', () => {
    const rc = fakeRc(), m = createNearWorld(rc), snap = createSnapshot();
    computeWorldSnapshot(Date.UTC(2028, 6, 10), 'saturn', snap);
    m.apply(snap);
    const tex = m.object3d.children[0].material.uniforms.uRings.value, at = (l, i) => THREE.DataUtils.fromHalfFloat(tex.mipmaps[l].data[i]);
    assert.deepEqual([tex.format, tex.type, tex.generateMipmaps, tex.mipmaps.length, tex.mipmaps.at(-1).width], [THREE.RGFormat, THREE.HalfFloatType, false, 12, 1]);
    for (const i of [300, 700, 900]) assert.ok(Math.abs(at(1, 2 * i) - (at(0, 4 * i) + at(0, 4 * i + 2)) / 2) < 2e-3);
    assert.ok(at(11, 0) > 0.3, 'dense on the whole');
    m.dispose();
});

test('maps: 2048 px on every tier, the finer one on max after it, none for the Earth', () => {
    setMaxTextureSize(16384);
    assert.deepEqual(worldKeysFor('saturn', { name: 'max' }), ['saturn2k', 'saturn4k']);
    assert.deepEqual(worldKeysFor('saturn', { name: 'low' }), ['saturn2k']);
    assert.deepEqual(worldKeysFor('uranus', { name: 'max' }), ['uranus1k']);
    assert.deepEqual(worldKeysFor('earth', { name: 'max' }), []);
    for (const id of Object.keys(WORLDS)) for (const k of worldKeysFor(id, { name: 'max' })) assert.ok(ASSETS[k].url.startsWith('assets/textures/'), k);
});

test('bodies: the Earth is blue in the host\'s slot, and the slot gets its own colour back', () => {
    const rc = fakeRc(), b = createBodies(rc), snap = createSnapshot(), glyphs = b.object3d.children.find((c) => c.name === 'bodies.glyphs');
    const colour = (slot) => [...glyphs.geometry.getAttribute('iColor').array.slice((slot - 2) * 3, (slot - 2) * 3 + 3)];
    const draw = (host) => {
        if (host === 'earth') computeSnapshot(Date.UTC(2028, 6, 10), { latDeg: 0, lonDeg: 0 }, snap); else computeWorldSnapshot(Date.UTC(2028, 6, 10), host, snap);
        rc.world = worldTraits(snap.host, snap.hostAt);
        b.setHost(snap.host, snap.hostAt);
        b.apply(snap);
        b.update({ skyBlend: host === 'earth' ? 0 : 1, camera: cameraAt(snap.bodies[6].dirS), dtMs: 16 });
    };
    draw('earth');
    const saturn = colour(6), jupiter = colour(5);
    draw('saturn');
    const blue = colour(6);
    assert.ok(blue[2] > 2 * blue[0], 'blue, and no air takes any of it');
    assert.deepEqual(colour(5), jupiter);
    draw('jupiter');
    assert.deepEqual(colour(5), blue);
    assert.deepEqual(colour(6), saturn);
    // What the planet hides cannot be tapped.
    const picks = b.pickCandidates().map((c) => c.id);
    for (const [i, s] of snap.bodies.entries()) assert.equal(picks.includes(s.id), s.above, `${i} ${s.id}`);
    assert.equal(glyphs.geometry.instanceCount, 8, 'the Moon is a point as well');
    draw('earth');
    assert.deepEqual([colour(5), colour(6)], [jupiter, saturn]);
    assert.equal(glyphs.geometry.instanceCount, 7);
});

test('world-host: there and back, the camera aimed once, left alone once somebody turns it', async () => {
    const calls = [], views = [], subs = [], state = { host: { id: 'saturn', at: 'orbit' }, view: { mode: 'sky' }, status: { reducedMotion: true }, layers: {} };
    let view = { mode: 'sky', azDeg: 180, altDeg: 15, fovDeg: 56 };
    const rig = { mode: 'sky', tracking: 'none', getView: () => view, setView: (v) => { view = { ...v }; views.push('cut'); }, setMode: (_m, o) => { view = { mode: 'sky', ...o.look }; views.push('turn'); return Promise.resolve(true); } };
    const rc = { ...fakeRc(), compile: async () => { calls.push('compile'); } };
    const loop = {
        host: null, snap: createSnapshot(), setHost(h) { this.host = h; calls.push(h ? 'host' : 'home'); }, broadcast: (...a) => calls.push(a.join(' ')),
        replaceModule: (_p, m, name) => calls.push(name), callModule: () => true, invalidate() {},
    };
    const clock = { tMs: Date.UTC(2027, 2, 1) }, R = { rc, rig, mods: {}, earthGroups: [{ visible: true }], textures: null };
    const w = createWorldHost({ store: { get: () => state }, bus: { on: (_t, f) => { subs.push(f); } }, clock, loop, R });
    await w.enter();
    assert.deepEqual(calls.slice(0, 2), ['host', 'setHost saturn orbit']);
    assert.ok(calls.indexOf('compile') < calls.indexOf('nearWorld'), 'compiled before it is ever drawn');
    assert.equal(R.earthGroups[0].visible, false);
    assert.deepEqual(views, ['cut']);
    const snap = createSnapshot();
    loop.host.compute(clock.tMs, snap, { detail: 'frame' });
    assert.equal(snap.near.id, 'saturn');
    // Time goes on and the planet swings round: the untouched view follows; a turned one stays.
    subs[0]();
    assert.deepEqual(views, ['cut'], 'nothing has moved');
    clock.tMs = Date.UTC(2027, 8, 1);
    subs[0]();
    assert.deepEqual(views, ['cut', 'turn']);
    view = { ...view, azDeg: view.azDeg + 9 };
    clock.tMs = Date.UTC(2028, 2, 1);
    subs[0]();
    assert.equal(views.length, 2, 'his own view');
    // The next world is composed again, unless a link brought a look.
    state.host = { id: 'uranus', at: 'orbit' };
    await w.enter();
    assert.deepEqual(views, ['cut', 'turn', 'cut']);
    state.host = { id: 'venus', at: 'orbit' };
    const there = w.enter();
    w.keepLook();
    await there;
    assert.equal(views.length, 3);
    w.leave();
    assert.deepEqual(calls.slice(-2), ['home', 'setHost earth ground']);
    assert.equal(R.earthGroups[0].visible, true);
    assert.equal(hostAt(state.host), 'orbit');
});

test('on the way there: the Earth stands still, the planet comes from behind, past the camera, and hides the Sun at last', () => {
    const rc = fakeRc(), m = createNearWorld(rc), snap = createSnapshot(), globe = m.object3d.children[0], u = globe.material.uniforms, t = Date.UTC(2027, 2, 1);
    const ang = (a, b) => Math.acos(Math.min(1, a[0] * b[0] + a[1] * b[1] + a[2] * b[2])) * 180 / Math.PI;
    for (const id of Object.keys(WORLDS)) {
        const D = WORLDS[id].dist, slot = (s) => s.bodies.find((b) => b.id === id) ?? s.bodies[BODY_INDEX[id]];
        computeWorldSnapshot(t, id, snap);
        const home = Float64Array.from(slot(snap).dirS), look = { ...snap.near.look };
        for (const back of [D + 5, D, 0.8 * D, 0.3 * D, 0]) {
            computeWorldSnapshot(t, id, snap, { detail: 'frame' }, back);
            const n = snap.near;
            assert.ok(ang(home, slot(snap).dirS) < 0.02, `${id} ${back}: the Earth stays where it is`);
            assert.ok(n.distR > 1.01 && Number.isFinite(n.angRadius) && Number.isFinite(n.gapDeg), `${id} ${back}: never in the planet (${n.distR})`);
            m.apply(snap);
            m.update({ skyBlend: 1, dtMs: 100, camera: cameraAt(home) });
            assert.equal(globe.visible, back < D + 5, `${id} ${back}: drawn once it can be seen`);
            assert.equal(u.uWide.value, back > 0 && n.distR < 0.97 * D ? 1 : 0, `${id} ${back}`);
        }
        assert.equal(snap.near.distR.toFixed(9), D.toFixed(9));
        assert.ok(Math.abs(snap.near.look.azDeg - look.azDeg) < 1e-9);
    }
});

test('on the way one never comes into the air of a planet, on any day', () => {
    const snap = createSnapshot();
    for (const id of Object.keys(WORLDS)) {
        for (let d = 0; d < 1000; d += 23) {
            let least = Infinity, last = null;
            for (let b = 0; b <= WORLDS[id].dist + 5; b += 0.25) {
                computeWorldSnapshot(Date.UTC(2026, 0, 1) + d * 864e5, id, snap, { detail: 'frame' }, b);
                const n = snap.near, s = 1 / (1 - n.flattening), c = n.dirS, k = c[0] * n.poleS[0] + c[1] * n.poleS[1] + c[2] * n.poleS[2];
                least = Math.min(least, n.distR * Math.sqrt(1 + (s * s - 1) * k * k));
                if (last) assert.ok(Math.abs(n.distR - last) < 0.27, `${id} day ${d}: no jump at ${b}`);
                last = n.distR;
            }
            assert.ok(least > 1.0799, `${id} day ${d}: ${least}`);
        }
    }
});

test('the maps of a world one did not come to go back to the card, whatever is chosen instead', async () => {
    const live = new Set(), textures = { drop: (keys) => keys.forEach((k) => live.delete(k)), onReady: () => () => {}, load: async (keys) => { await null; keys.forEach((k) => live.add(k)); } };
    const m = createNearWorld(fakeRc(), { textures }), snap = createSnapshot(), at = (id) => { computeWorldSnapshot(Date.UTC(2027, 2, 1), id, snap); return snap; }, settled = () => new Promise((r) => setTimeout(r, 0));
    m.ahead(at('saturn'));
    m.ahead(at('jupiter'));                 // called off before Saturn's map was here
    await settled();
    assert.deepEqual([...live], ['jupiter2k']);
    m.setHost('jupiter', 'orbit');
    m.apply(at('jupiter'));
    await settled();
    assert.deepEqual([...live], ['jupiter2k'], 'shown');
    m.ahead(at('mars'));
    m.setHost('earth', 'ground');
    await settled();
    assert.deepEqual([...live], ['jupiter2k'], 'Mars goes, Jupiter stays until one leaves it');
});

test('no per-frame allocation (R5)', () => {
    const src = readFileSync(new URL('../js/render/near-world.js', import.meta.url), 'utf8');
    const body = src.slice(src.indexOf('    function apply(snap)'), src.indexOf('    return {\n        object3d: group'));
    assert.doesNotMatch(body, /new (THREE\.|Float|Uint)/);
});
