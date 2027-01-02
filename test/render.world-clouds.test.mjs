// The sea of clouds of the giant planets (render/world-clouds.js, shaders/world-clouds.glsl.js).
import test from 'node:test';
import assert from 'node:assert/strict';
import { register } from 'node:module';

register('./helpers/three-hooks.mjs', import.meta.url);
const THREE = await import('three');
const { createWorldClouds } = await import('../js/render/world-clouds.js');
const { CLOUD_FRAG, HEAPS_FRAG, SEA_FRAG } = await import('../js/render/shaders/world-clouds.glsl.js');

const GIANTS = ['jupiter', 'saturn', 'uranus', 'neptune'];
/** The clouds over a renderer that only counts what it is asked to draw. */
function hang(id, tier = 'low') {
    const drawn = [], rc = { renderer: { autoClear: true, getRenderTarget: () => null, setRenderTarget() {}, render() { drawn.push('noise'); } } };
    const axes = Object.fromEntries(['uEast', 'uNorth', 'uUp', 'uSun'].map((k) => [k, { value: new THREE.Vector3(0, 0, 1) }]));
    const clouds = createWorldClouds(rc, id, { axes, film: { uLight: { value: 1 }, uTint: { value: new THREE.Vector3(1, 1, 1) }, uFade: { value: 1 } }, sky: { layers: {}, look: {}, lit: {} }, pass: (m, to) => drawn.push([m, to, m.uniforms.uSteps.value.toArray()]) });
    clouds.setQuality(tier);
    const at = (sunAltDeg) => { clouds.apply({ observer: { sunAltDeg, latDeg: 10, lonDeg: 20 } }, new THREE.Vector3(1, 0, 0.1)); axes.uSun.value.set(Math.cos(sunAltDeg * Math.PI / 180), 0, Math.sin(sunAltDeg * Math.PI / 180)); };
    const materials = [];
    clouds.object3d.traverse((o) => { if (o.material && !materials.includes(o.material)) materials.push(o.material); });
    return { clouds, drawn, at, materials, march: materials.find((m) => m.name === 'place.clouds'), sea: materials.find((m) => m.name === 'place.sea').uniforms };
}
const tiles = (drawn) => drawn.filter((d) => Array.isArray(d));

test('one program draws the quick map and the fine ones, and the compiler unrolls nothing', () => {
    for (const id of GIANTS) assert.deepEqual(hang(id).materials.map((m) => m.name).sort(), ['place.clouds', 'place.heaps', 'place.sea']);
    for (const f of [CLOUD_FRAG, HEAPS_FRAG]) {
        assert.doesNotMatch(f, /\bSTEPS\b|\bSUNWARD\b|\bCOARSE\b/);
        // Each loop over a large function ends at a uniform; those left over count to 3 or 8.
        for (const [, to] of f.matchAll(/for \(int \w+ = [^;]+; \w+ <=? ([^;]+);/g)) assert.ok(/uMany|uSteps/.test(to) || +to <= 8, `a loop to ${to}`);
    }
    assert.ok(CLOUD_FRAG.match(/bodyAt\(/g).length <= 3, 'defined once, called twice: every further call is pasted in whole');
    const loop = CLOUD_FRAG.slice(CLOUD_FRAG.indexOf('i < uSteps.x'));
    assert.doesNotMatch(loop, /dFd[xy]|fwidth/, 'no derivative within a loop that ends here and there');
});

test('what is laid over the sky goes through the curve, the colour space and the scrubbing', () => {
    assert.match(SEA_FRAG, /gl_FragColor = vec4\(pcFinite\(l\), c\.a \* uFade\);\s*#include <tonemapping_fragment>\s*#include <colorspace_fragment>\s*gl_FragColor\.rgb \*= gl_FragColor\.a;\s*}\s*$/);
});

test('a look starts before all that may stand in its way: over the tops, and before the nearest tower', () => {
    // (It went straight to the sea once wherever it looked a little down, and cut a slit through the towers.)
    const line = CLOUD_FRAG.match(/float t = (max\(0\.25, min\(.+?\)\)), far/)?.[1];
    assert.ok(line, 'where the march starts');
    const js = new Function('d', 'high', 'uTower', `const { min, max } = Math; return ${line};`);
    const nearest = +CLOUD_FRAG.match(/smoothstep\(uTower\.z \* ([\d.]+), uTower\.z \* [\d.]+, near\)/)[1];
    for (const id of GIANTS) {
        const { uDeck, uTower } = hang(id).march.uniforms, D = uDeck.value, high = D.x + 1.8 * D.y + D.w;
        for (let z = -1; z <= 1; z += 0.01) {
            const t = js({ z }, high, uTower.value);
            assert.ok(t >= 0.25 && t <= Math.max(0.25, nearest * uTower.value.z), `${id} at ${z.toFixed(2)}: ${t}`);
            if (z < 0 && high < 0) assert.ok(t <= Math.max(0.25, high / z), `${id} at ${z.toFixed(2)} starts within the sea`);
        }
    }
});

test('every sea is shut: nothing shines through it, and it is not a wall at its skin', () => {
    for (const id of GIANTS) {
        const f = hang(id).march.uniforms.uForm.value, D = hang(id).march.uniforms.uDeck.value;
        assert.ok(f.z * 1.0 >= 5, `${id}: a kilometre of it lets through less than a hundredth`);
        assert.ok(f.y >= 0.08 && f.y * f.z >= 1, `${id}: a soft skin`);
        assert.ok(D.x + D.y + D.w < 0, `${id}: one hangs over it, not in it`);
    }
    // No towers where none have been seen.
    for (const id of ['uranus', 'neptune']) assert.ok(hang(id).march.uniforms.uTower.value.x < -1, id);
});

test('first a quick map, then the fine one; then nothing until the Sun has gone on', () => {
    const { clouds, drawn, at } = hang('jupiter');
    at(20);
    let n = 0;
    while (clouds.ahead(50)) assert.ok(++n < 500);
    const made = tiles(drawn), widths = [...new Set(made.map((d) => d[1].width))];
    assert.deepEqual(widths, [384, 1536], 'quick, then fine');
    assert.ok(made[0][2][0] < made.at(-1)[2][0], 'the fine one with more steps');
    assert.ok(clouds.ready);
    const before = drawn.length, rest = () => clouds.update(null, 1, { dtMs: 16 });
    for (let i = 0; i < 50; i++) assert.equal(rest(), false, 'nothing to do while the Sun rests');
    at(20.05);
    rest();
    assert.equal(drawn.length, before, 'nor for a twentieth of a degree');
    at(20.3);
    for (let i = 0; i < 400 && rest(); i++);
    const again = tiles(drawn.slice(before));
    assert.ok(again.length && again.every((d) => d[1].width === 1536), 'another fine one, no quick one between');
    assert.ok(again[0][1] !== made.at(-1)[1], 'beside the one that is shown');
});

test('while hours run by, each map belongs to one Sun: the quick one is made whole in its frame', () => {
    const { clouds, drawn, at } = hang('saturn');
    at(5);
    while (clouds.ahead(50));
    for (const alt of [8, 12, 30]) {
        const before = drawn.length;
        at(alt);
        clouds.update(null, 1, { dtMs: 16 });
        const now = tiles(drawn.slice(before));
        assert.ok(now.length === 2 && now.every((d) => d[1].width === 384), `at ${alt}°`);
    }
});

test('another quality and leaving free every map', () => {
    for (const end of ['setQuality', 'rest', 'dispose']) {
        const { clouds, drawn, at } = hang('neptune');
        at(30);
        while (clouds.ahead(50));
        at(30.3);
        for (let i = 0; i < 400 && clouds.update(null, 1, { dtMs: 16 }); i++);
        const maps = new Set(tiles(drawn).map((d) => d[1]));
        let freed = 0;
        for (const m of maps) m.addEventListener('dispose', () => freed++);
        if (end === 'setQuality') clouds.setQuality('medium'); else clouds[end]();
        assert.equal(freed, maps.size, end);
        assert.equal(maps.size, 3);
    }
});

test('time running: nothing is ever drawn into a map that shows, and none is put up before the last has come in', () => {
    for (const [tier, step] of [['low', 0.01], ['high', 0.01], ['max', 0.01], ['high', 0.16]]) {
        const { clouds, drawn, at, sea } = hang('jupiter', tier);
        let alt = 10, shown = 0, most = 0;
        at(alt);
        while (clouds.ahead(50));
        for (let i = 0; i < 900; i++) {
            at(alt -= step);
            const before = drawn.length, was = sea.uWas.value, now = sea.uSea.value, mix = sea.uMix.value.x;
            clouds.update(null, 1, { dtMs: 16 });
            const made = tiles(drawn.slice(before)), fine = made.filter((d) => d[1].width > 1100);
            for (const [, to] of fine) assert.ok(to.texture !== now && (mix >= 1 || to.texture !== was), `${tier}, ${step}° a frame: frame ${i}`);
            if (sea.uSea.value !== now) { shown++; assert.ok(mix >= 1 || made.some((d) => d[1].width < 1100), 'the one before had come in'); }
            most = Math.max(most, new Set(tiles(drawn).map((d) => d[1])).size);
        }
        // (×60 is 0.01° a frame. Where hours run by, the quick one is made over itself, whole.)
        if (step < 0.1) assert.ok(shown > 5, `${tier}: new ones come, ${shown}`);
        assert.ok(most <= 4, 'the quick one and three fine ones at most');
    }
});

test('the third fine map goes again when time rests, and not the one that shows', () => {
    const { clouds, drawn, at, sea } = hang('jupiter', 'high');
    let alt = 10;
    at(alt);
    while (clouds.ahead(50));
    for (let i = 0; i < 400; i++) { at(alt -= 0.01); clouds.update(null, 1, { dtMs: 16 }); }
    const maps = [...new Set(tiles(drawn).map((d) => d[1]))], gone = [];
    assert.equal(maps.length, 4);
    for (const m of maps) m.addEventListener('dispose', () => gone.push(m));
    for (let i = 0; i < 400 && clouds.update(null, 1, { dtMs: 16 }); i++);
    clouds.update(null, 1, { dtMs: 16 });
    assert.equal(gone.length, 1);
    assert.ok(gone[0].texture !== sea.uSea.value && gone[0].texture !== sea.uWas.value && clouds.ready);
    assert.equal(clouds.update(null, 1, { dtMs: 16 }), false);
});

test('another place: no map holds tiles of two of them, and the first place counts, be it 0, 0', (ctx) => {
    let now = 0;
    ctx.mock.method(performance, 'now', () => now);
    const { clouds, drawn, march } = hang('jupiter'), frame = () => { now += 16; return clouds.update(null, 1, { dtMs: 16 }); };
    const go = (latDeg, lonDeg, home) => clouds.apply({ observer: { sunAltDeg: 20, latDeg, lonDeg } }, home);
    go(0, 0, new THREE.Vector3(-1, 0, 0.3));
    assert.equal(march.uniforms.uClear.value.x, -1, 'the way home is kept clear where home is');
    while (clouds.ahead(50));
    go(5, 5, new THREE.Vector3(-1, 0, 0.3));
    for (let i = 0; i < 24; i++) frame();
    assert.ok(!clouds.ready, 'in the middle of it');
    drawn.length = 0;
    const here = [];
    go(-30, 90, new THREE.Vector3(1, 0, 0.3));
    for (let i = 0; i < 400 && frame(); i++);
    for (const d of tiles(drawn)) if (!here.includes(d[1].width)) here.push(d[1].width);
    assert.deepEqual(here, [384, 1536], 'quick and fine again, whole');
    assert.equal(tiles(drawn).filter((d) => d[1].width === 1536).length, 12);
});

test('a night is kept bright enough for half a float, and is shown as dark as it is', () => {
    for (const id of GIANTS) for (const alt of [50, 2, -5, -40]) {
        const { clouds, at, march, sea } = hang(id);
        at(alt);
        while (clouds.ahead(50));
        const u = march.uniforms, most = Math.max(...u.uSkyUp.value.toArray(), ...u.uGlow.value.toArray());
        assert.ok(most * u.uGain.value > 0.1 && u.uGain.value >= 1, `${id} at ${alt}°: ${most} × ${u.uGain.value}`);
        assert.ok(Math.abs(sea.uDim.value.x * u.uGain.value - 1) < 1e-9);
    }
});

test('made ahead, the clouds are seen through the air of that place (js/render/world-place.js)', async () => {
    // (They stood before a black horizon, in black outlines, for whoever had flown there.)
    const { readFileSync } = await import('node:fs');
    const ahead = readFileSync(new URL('../js/render/world-place.js', import.meta.url), 'utf8').match(/async ahead\(snap\) \{[\s\S]*?\n {8}\}/)[0];
    assert.ok(ahead.indexOf('sky?.update(') > ahead.lastIndexOf('apply(snap)') && ahead.indexOf('sky?.update(') < ahead.indexOf('.ahead('), ahead);
});

test('a body is left uncarved only where no head can reach it', () => {
    const [, out, in_] = CLOUD_FRAG.match(/if \(d < (-[\d.]+) \|\| d > ([\d.]+)\) return d;/).map(Number);
    for (const id of GIANTS) {
        const { uDeck, uForm } = hang(id).march.uniforms, S0 = Math.min(0.5 * uDeck.value.z, 3.2);
        let carved = 1.15 * S0, amp = 0.66 * Math.max(uForm.value.w, 1);
        for (let i = 0, S = S0; i < 5; i++, S *= 0.33) { carved += amp * S; amp *= i ? 0.8 : 0.95; }
        assert.ok(in_ > carved, `${id}: ${carved.toFixed(1)} km are carved, ${in_} km left alone`);
        assert.ok(out < -1);
    }
});

test('the rings: what stands behind them is taken away after the curve (by day a trace of light burned on Low)', async () => {
    const { DOME_FRAG } = await import('../js/render/shaders/world-sky.glsl.js');
    assert.match(DOME_FRAG, /#include <tonemapping_fragment>\s*#include <colorspace_fragment>\s*#ifdef RINGS[\s\S]*toneMapping\(sky\.rgb\)[\s\S]*- \(1\.0 - ring\.a\) \* linearToOutputTexel\(sky\)\.rgb, ring\.a\) \* uFade;\s*#endif\s*}\s*$/);
});
