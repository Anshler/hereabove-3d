// Drawing the plants (js/render/flora.js, flora-atlas.js, shaders/flora.glsl.js): the pictures on the cards,
// the season's colours, and that nothing moves by itself or under reduced motion.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { register } from 'node:module';
import { CELLS, PLANTS, PLANT_IDS, Sprigs, growFine, Wood } from '../js/geo/flora.js';
import { KIND_ID } from '../js/geo/sprigs.js';
import { atlasSteps } from '../js/render/flora-atlas.js';

register('./helpers/three-hooks.mjs', import.meta.url);
const THREE = await import('three');
const { createFlora } = await import('../js/render/flora.js');
const S = await import('../js/render/shaders/flora.glsl.js'), LEAF = await import('../js/render/shaders/leaf.glsl.js');
const H = await import('../js/render/shaders/scenery.glsl.js');

const run = (steps) => { let r; do r = steps.next(); while (!r.done); return r.value; };
const UNIT = 64, atlas = run(atlasSteps(UNIT));
const share = (level, c, u, from = 127) => { const w = 8 * u, data = atlas.levels[level]; let n = 0; for (let y = c.y * u; y < (c.y + c.h) * u; y++) for (let x = c.x * u; x < (c.x + c.w) * u; x++) if (data[4 * (y * w + x) + 3] > from) n++; return n / (c.w * c.h * u * u); };

test('the atlas: every picture is there, inside its own cell, and none overlaps another', () => {
    const used = new Set();
    for (const c of CELLS) {
        const s = share(0, c, UNIT);
        assert.ok(s > 0.03 && s < 0.95, `${c.name}: ${(s * 100).toFixed(0)} % covered`);
        for (let y = c.y * 2; y < (c.y + c.h) * 2; y++) for (let x = c.x; x < c.x + c.w; x++) { assert.ok(!used.has(`${x},${y}`) && x < 8 && y < 8, `${c.name} overlaps`); used.add(`${x},${y}`); }
        // An empty border, so no picture shows a line of its neighbour.
        for (let x = c.x * UNIT; x < (c.x + c.w) * UNIT; x++) for (const y of [c.y * UNIT, (c.y + c.h) * UNIT - 1]) assert.equal(atlas.levels[0][4 * (y * 8 * UNIT + x) + 3], 0, `${c.name} touches its edge`);
    }
});

test('foliage does not thin out with distance: the mipmaps keep each picture\'s covered share', () => {
    assert.equal(atlas.levels.length, Math.log2(UNIT / 8) + 1);
    for (const c of CELLS) for (const l of [1, 2]) {
        const a = share(0, c, UNIT), b = share(l, c, UNIT >> l);
        assert.ok(Math.abs(b - a) < 0.35 * a + 0.05, `${c.name} level ${l}: ${a.toFixed(2)} → ${b.toFixed(2)}`);
    }
});

test('the atlas is the same every time', () => assert.deepEqual(run(atlasSteps(16)).levels, run(atlasSteps(16)).levels));

test('shaders: the scenery\'s light and air, every position through sceneryClip last, shadows cut out by the leaves', () => {
    for (const f of [S.CARD_FRAG, S.WOOD_FRAG, S.DRIFT_FRAG, LEAF.LEAF_FRAG]) {
        assert.ok(f.includes(H.FRAG_HEAD) && f.includes(H.VIEW_CHUNK));
        assert.match(f, /finish\(/);
        assert.match(f, /#include <tonemapping_fragment>\s*#include <colorspace_fragment>\s*\}\s*$/);
    }
    for (const v of [S.CARD_VERT, S.WOOD_VERT, S.DRIFT_VERT, LEAF.LEAF_VERT]) assert.match(v, /gl_Position = [^;]*sceneryClip\((p|vP)\)[^;]*;\s*\}\s*$/);
    assert.match(S.CARD_CAST_FRAG, /discard;/);
    assert.match(S.CARD_VERT, /#ifdef CAST/);
});

/** The part in a scenery that draws nothing; the atlas is set by hand (there are no workers in Node). */
async function part({ reducedMotion = false, tier = 'high', life = { green: 1, water: 0, blossom: 1, leaves: 1 }, sprigs = null } = {}) {
    const V = (x, y, z) => ({ value: new THREE.Vector3(x, y, z) });
    const uniforms = { uEye: { value: new THREE.Vector4(0, 0, 1.7, 0) }, uOpaque: { value: 1 }, uSunAltDeg: { value: 40 }, uKeyCol: V(5, 4.6, 4), uSunDir: V(0.6, 0.64, 0.48), uUp: V(0, 1, 0), uNorth: V(0, 0, -1), uEast: V(1, 0, 0) }, made = [];
    const rc = { tier: { name: tier, composer: true, msaa: 4 }, invalidate() {}, camera: new THREE.PerspectiveCamera(60, 16 / 9), renderer: {} };
    const f = createFlora({ rc, uniforms, reducedMotion, geometry: (g = new THREE.BufferGeometry()) => g, tier: () => tier, material(name, vertexShader, fragmentShader, more) { const m = new THREE.ShaderMaterial({ name, vertexShader, fragmentShader, ...more }); made.push(m); return m; } });
    const n = 14, groups = Array.from({ length: 7 }, (_, i) => [2 * i, 2]), cards = { n, groups, pos: new Float32Array(3 * n), axis: new Int8Array(4 * n), crown: new Int8Array(4 * n), look: new Uint8Array(4 * n), tint: new Uint8Array(4 * n) };
    f.install({ lat: 35.66, lon: 139.7, groundM: 30, tier, flora: { cards, cast: { ...cards, n: 3 }, sprigs, wood: null, life, counts: {} } });
    const u = made[0].uniforms;
    for (let i = 0; i < 400 && !u.uAtlas.value; i++) await new Promise((r) => setTimeout(r, 5));
    assert.ok(u.uAtlas.value, 'without a worker the atlas is drawn here');
    let timeS = 5;
    return { f, u, made, frame: (iso, dtMs = 16) => f.update({ tMs: Date.parse(iso), dtMs: 6, timeS: timeS += dtMs / 1000, camera: rc.camera }, 1.7) };
}
const W = { windMs: 6, windDeg: 270, rainMmH: 0, snowCmH: 0, tempC: 15 };

test('the season dresses the trees: pink in blossom, bare in winter, golden in autumn; evergreens never change', async () => {
    const { f, u, frame } = await part({ tier: 'low' }), i = (n) => PLANT_IDS.indexOf(n);
    frame('2026-04-02T03:00:00Z');
    const pink = u.uLight.value[i('cherry')].clone();
    assert.ok(u.uBloom.value > 0.9 && pink.r > pink.g && pink.b > pink.g && pink.g > 0.6 && u.uSeason.value[i('cherry')].x > 0.9);
    frame('2026-07-20T03:00:00Z');
    const green = u.uLight.value[i('cherry')], pine = u.uLight.value[i('pine')].clone();
    assert.ok(green.g > green.r && u.uBloom.value === 0);
    frame('2026-01-20T03:00:00Z');
    assert.equal(u.uSeason.value[i('broad')].x, 0);
    assert.equal(u.uSeason.value[i('pine')].x, 1);
    assert.ok(pine.equals(u.uLight.value[i('pine')]));
    f.dispose();
});

test('wind: only in drawn frames, the real one\'s way; petals in the air; reduced motion keeps all of it still', async () => {
    const { f, u, frame } = await part({ tier: 'low' });
    f.setWeather(W);
    frame('2026-04-05T03:00:00Z', 5000);
    const w = u.uWind.value;
    assert.ok(w.x > 0.99 && Math.abs(w.y) < 1e-6 && w.z > 0.1, 'a west wind blows to the east');
    assert.ok(w.w > 0 && w.w < 0.11, 'a long pause does not make it jump');
    assert.ok(f.animating && u.uShare.value.x > 0.1, 'petals');
    f.setWeather({ ...W, windMs: 0 });
    frame('2026-08-05T12:00:00Z');
    assert.equal(f.animating, false, 'a calm day: nothing asks for frames');
    f.dispose();
    const still = await part({ tier: 'low', reducedMotion: true });
    still.f.setWeather(W);
    still.frame('2026-04-05T03:00:00Z', 40);
    assert.ok(still.u.uWind.value.z === 0 && still.u.uWind.value.w === 0 && !still.f.animating);
    assert.ok(still.f.object3d.children.every((m) => m.name !== 'scenery.drift' || !m.visible));
    still.f.dispose();
});

test('the wind keeps its own time, whatever the screen, and a gale lays the crowns and the grass over', async () => {
    const { f, u, frame } = await part(), iso = '2026-07-05T03:00:00Z', clock = () => u.uWind.value.w;
    f.setWeather({ ...W, windMs: 4 });
    frame(iso);
    const from = clock();
    for (let i = 0; i < 30; i++) frame(iso, 33);             // (drawn thirty times a second on a screen of 165 Hz: fi.dtMs is one of its ticks)
    assert.ok(Math.abs(clock() - from - 0.99 * 0.95) < 0.01, `${clock() - from} in a second`);
    const far = (windMs) => { f.setWeather({ ...W, windMs }); frame(iso); return u.uWind.value.z; };
    assert.ok(far(0) === 0 && far(1.2) > 0.5 && far(2.3) < 1 && far(8) > 1.6 && far(16) > 2 && far(40) < 2.3, 'how far a loose tip moves (m)');
    assert.match(S.CARD_VERT, /v \+= uWind\.xy \* \(min\(uWind\.z, 1\.2\) \* 0\.40 \+ 0\.9 \* B/, 'it leans, the more the harder it blows, and with every gust');
    // The gusts are those of the sound (core/gusts.js); in a calm, when nothing is drawn for them, there are none.
    let most = 0;
    f.setWeather({ ...W, windMs: 9 });
    for (let i = 0; i < 2400; i++) { frame(iso, 33); most = Math.max(most, u.uGustV.value.x + u.uGustV.value.y); assert.ok(u.uWind.value.z > 0.2 && Number.isFinite(u.uGustAt.value.x)); }
    assert.ok(most > 0.4);
    f.setWeather({ ...W, windMs: 0.3 }); frame(iso);
    assert.ok(u.uGustV.value.length() === 0 && !f.animating);
    f.setWeather({ ...W, windMs: 1 }); frame(iso);
    assert.ok(f.animating, 'a light air moves something: one hears it, too');
    assert.match(S.CARD_VERT, /sqrt\(max\(1\.0 - dot\(h, h\), 0\.0\)\) - 1\.0/, 'grass bends, it does not stretch');
    f.dispose();
});

test('no more than eight draw calls, only the sectors in view, and the shadow meshes are nobody\'s children', async () => {
    const { f, frame } = await part({ tier: 'low' });
    frame('2026-07-05T03:00:00Z');
    const drawn = f.object3d.children.filter((m) => m.visible).length;
    assert.ok(drawn >= 2 && drawn <= 6, `${drawn} draws`);
    for (const { mesh } of f.casters) assert.equal(mesh.parent, null);
    f.clear();
    assert.ok(f.object3d.children.every((m) => !m.visible));
    f.dispose();
    const js = fs.readFileSync(new URL('../js/render/flora.js', import.meta.url), 'utf8'), update = js.slice(js.indexOf('function update(fi)'), js.indexOf('return {\n        object3d'));
    assert.doesNotMatch(update, /new THREE|new Float32Array/, 'no allocation per frame');
});

test('leaf by leaf: green in summer, blossom in April, bare twigs in winter, each drawn only when it hangs there, and the same in the shadows', async () => {
    const all = new Sprigs(60000, 23), wood = new Wood(90000);
    ['cherry', 'broad', 'evergreen'].forEach((name, i) => { const S = PLANTS[name], h = 9; growFine({ x: 9 * i - 9, y: 12, z: 0, id: PLANT_IDS.indexOf(name), h, r: h * S.r, seed: 0.2 + 0.1 * i, d: 14 }, all, wood); });
    const { f, frame } = await part({ sprigs: all.laid() }), leaves = () => f.object3d.children.filter((m) => /^scenery\.leaves/.test(m.name)), kinds = (list) => new Set(list.map((m) => m.name.split('.')[2]));
    const shown = () => kinds(leaves().filter((m) => m.visible || !m.userData.idle));
    frame('2026-07-05T03:00:00Z');
    assert.deepEqual([...shown()].sort(), ['cherry', 'laurel', 'ovate']);
    frame('2026-04-03T03:00:00Z');
    assert.ok(shown().has('blossom') && shown().has('laurel'));
    frame('2026-01-15T03:00:00Z');
    assert.deepEqual([...shown()].sort(), ['bare', 'laurel']);
    for (const m of leaves()) {
        const g = m.geometry, n = g.attributes.position.count;
        assert.ok(g.instanceCount > 0 && g.attributes.aPos.count === g.instanceCount && g.attributes.aBase.count === n && g.attributes.aTurn.count === n && m.userData.sector <= 6);
        for (const a of ['aAxis', 'aCrown', 'aLook', 'aTint']) assert.ok(g.attributes[a].normalized && g.attributes[a].isInstancedBufferAttribute, 'whole numbers are normalized (scenery.js speck)');
    }
    // Only what one looks at: a leaf's mesh behind the viewer is not drawn, but throws its shadow.
    assert.ok(leaves().some((m) => !m.userData.idle));
    f.clear();
    assert.equal(leaves().length, 0, 'nothing is left of a place');
    f.dispose();
    assert.ok(f.casters.some(({ mesh }) => mesh.material.name === 'scenery.leaves'), 'the program of their shadow is linked in time');
});

test('in winter leaves go by the plants that carry them: a birch\'s are not drawn unseen, the shrub in a pot keeps its own', async () => {
    const leaf = (name, plant) => {
        const all = new Sprigs(50, 23);
        for (let i = 0; i < 8; i++) all.set(KIND_ID[name], 3, 9 + i, 2, 0, 1, 0, 0, PLANT_IDS.indexOf(plant), 0.3, 0.5, 0.5, 0.5, 0);
        return all.laid();
    };
    for (const [name, plant, inWinter] of [['small', 'birch', 'bare'], ['ovate', 'shrub', 'ovate'], ['ovate', 'broad', 'bare']]) {
        const { f, frame } = await part({ sprigs: leaf(name, plant) }), hung = () => [...new Set(f.object3d.children.filter((m) => /^scenery\.leaves/.test(m.name) && !m.userData.idle).map((m) => m.name.split('.')[2]))].join();
        frame('2026-07-05T03:00:00Z');
        assert.equal(hung(), name, `${plant} in July`);
        frame('2026-01-15T03:00:00Z');
        assert.equal(hung(), inWinter, `${plant} in January`);
        f.dispose();
    }
});
