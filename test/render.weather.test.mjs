// The weather in the sky view (render/weather.js, shaders/weather.glsl.js): the clouds cover as much
// of the sky as the sample says, drift with its wind, and nothing is drawn without a sample. GLSL
// numerics are render.shaders.test.mjs's job.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { register } from 'node:module';
import { createSkyglow } from '../js/astro/skyglow.js';

register('./helpers/three-hooks.mjs', import.meta.url);
const W = await import('../js/render/weather.js');
const C = await import('../js/render/cloudscape.js');
const G = await import('../js/render/shaders/weather.glsl.js');

const strip = (g) => g.replace(/\/\/.*$/gm, '');
const smooth = (a, b, x) => { const t = Math.min(1, Math.max(0, (x - a) / (b - a))); return t * t * (3 - 2 * t); };
const SAMPLE = {
    ok: true, kind: 'past', tempC: 12, humidity: 0.7, cloud: 0, low: 0, mid: 0, high: 0, visM: 24000, rainMmH: 0, snowCmH: 0,
    snowDepthM: 0, wet: 0, windMs: 0, windDeg: 270, code: 3,
};
const SNAP = {
    observer: { latDeg: 48.9, lonDeg: 2.3, sunAltDeg: 40, upS: [0, 1, 0], northS: [0, 0, -1], eastS: [1, 0, 0] },
    bodies: [{ dirS: [0, Math.SQRT1_2, Math.SQRT1_2] }, { dirS: [0, 1, 0] }],
    sunDirS: [0, Math.SQRT1_2, Math.SQRT1_2], eclipse: { obscurationAtObserver: 0 }, skyglow: createSkyglow(),
};
const T0 = Date.UTC(2026, 5, 20, 10);

/** A renderer that counts what is drawn into which target, and compiles nothing. */
function fakeRenderer() {
    let target = null;
    const r = {
        draws: [], autoClear: true, properties: { get: () => ({}) }, compile() {}, getRenderTarget: () => target, setRenderTarget(t) { target = t; },
        render(mesh) { r.draws.push({ pass: mesh.material.name, target, at: target.viewport.toArray() }); },
        getDrawingBufferSize: (v) => v.set(1280, 720), getPixelRatio: () => 1,
    };
    return r;
}

/** A module with its noise built, and a frame(dt s, sim ms); gpu: with a renderer that takes the clouds' map. */
async function layer(tier = 'high', deps = {}, gpu = false) {
    let asked = 0;
    const restored = new Set();
    const rc = {
        tier: { name: tier }, camera: { fov: 70 }, invalidate() { asked++; }, onContextRestored(cb) { restored.add(cb); return () => restored.delete(cb); },
        renderer: gpu ? fakeRenderer() : { getDrawingBufferSize: (v) => v.set(1280, 720), getPixelRatio: () => 1 },
    };
    const w = W.createWeatherLayer(rc, deps);
    const [clouds, fall] = w.object3d.children;
    const fi = { skyBlend: 1, timeS: 0, tMs: T0, simRate: 0, camera: rc.camera };
    const frame = (dt = 0.03, tMs = fi.tMs) => { fi.timeS += dt; fi.tMs = tMs; asked = 0; w.update(fi); return asked; };
    w.apply(SNAP);
    w.setWeather({ ...SAMPLE });
    // (Before the billows are there, a sky without low clouds has no veil even when it is asked for some.)
    const built = () => { w.setWeather({ ...SAMPLE, low: 1 }); frame(); return clouds.material.uniforms.uNoise.value && w.sunVeil > 0.5; };
    for (let i = 0; i < 900 && !built(); i++) await new Promise((r) => setTimeout(r, 4));
    assert.ok(built(), 'the noise was built');
    if (gpu) await new Promise((r) => setTimeout(r, 60));   // the passes are linked a moment later
    w.setWeather(null);
    w.setWeather({ ...SAMPLE });
    return { w, clouds, fall, fi, frame, u: clouds.material.uniforms, rc, r: rc.renderer, restored };
}

/** Share of the sky above 10° that the middle or the high layer covers, from the uniforms the shader gets. */
function covered(u, l) {
    const L = u.uLay.value[l], N = 1500, F = { noise: u.uNoise.value.image.data, mats: u.uTapM.value, offs: u.uTapO.value };
    let n = 0;
    for (let i = 0; i < N; i++) {
        const z = 0.17 + 0.83 * (i + 0.5) / N, r = Math.sqrt(1 - z * z), t = W.shellKm(z, L.w), ph = i * 2.399963;
        const v = W.fieldAt(F, l, Math.cos(ph) * r * t, Math.sin(ph) * r * t);
        n += L.z > 0 && smooth(L.x - L.y, L.x + L.y, v) > 0.5 ? 1 : 0;
    }
    return n / N;
}
/** … and that the heaps hide: the Sun put into every part of it. */
function hidden(w) {
    const N = 260, dir = [0, 0, 0], snap = { ...SNAP, bodies: [{ dirS: dir }, SNAP.bodies[1]], sunDirS: dir };
    let sum = 0;
    for (let i = 0; i < N; i++) {
        const z = 0.17 + 0.83 * (i + 0.5) / N, r = Math.sqrt(1 - z * z), ph = i * 2.399963;
        dir[0] = Math.cos(ph) * r; dir[1] = z; dir[2] = -Math.sin(ph) * r;
        w.apply(snap);
        sum += w.sunVeil;
    }
    w.apply(SNAP);
    return sum / N;
}

test('the middle and the high layer cover their share of the sky, whatever part of the noise is overhead', async () => {
    const { w, u, frame } = await layer();
    ['mid', 'high'].forEach((key, k) => {
        for (const c of [0, 0.15, 0.4, 0.6, 0.85, 1]) {
            let sum = 0;
            const skies = 12;
            for (let i = 0; i < skies; i++) {
                w.setWeather(null);
                w.setWeather({ ...SAMPLE, [key]: c });
                frame(0.03, T0 + i * 3.6e6);              // another hour, another sky
                sum += covered(u, k + 1);
            }
            assert.ok(Math.abs(sum / skies - c) < 0.08, `${key} ${c}: ${(sum / skies).toFixed(3)} covered`);
        }
    });
});

test('the heaps hide what was measured, in every sky and in every kind of weather', async () => {
    const { w, frame } = await layer();
    const kinds = [{}, { tempC: 27, humidity: 0.5 }, { tempC: 1, humidity: 0.9, windMs: 9 }, { rainMmH: 2, code: 63 }, { code: 95, tempC: 28 }];
    kinds.forEach((kind, k) => {
        for (const c of [0.15, 0.4, 0.7, 0.9]) {
            w.setWeather(null);
            w.setWeather({ ...SAMPLE, ...kind, low: c });
            frame(0.03, T0 + (k * 7 + c * 100) * 3.6e6);
            const seen = hidden(w);
            assert.ok(Math.abs(seen - c) < 0.09, `${JSON.stringify(kind)} ${c}: ${seen.toFixed(3)} hidden`);
        }
    });
    w.setWeather({ ...SAMPLE, low: 1 });
    frame();
    assert.ok(hidden(w) > 0.95, 'a full deck has no holes');
    w.setWeather({ ...SAMPLE, low: 0 });
    frame();
    assert.equal(hidden(w), 0);
});

test('the clouds are marched a few tiles a frame; paused and finished, nothing is drawn and no frame asked for', async () => {
    const { w, u, frame, r } = await layer('high', {}, true);
    w.setWeather({ ...SAMPLE, low: 0.4 });
    let most = 0, frames = 0, first = 0;
    const settle = () => {
        for (let still = 0; still < 6 && frames < 900; frames++) {
            const n = r.draws.length, asked = frame();
            most = Math.max(most, r.draws.length - n);
            if (!first && u.uMapK.value.x) first = frames + 1;
            still = r.draws.length === n && !asked ? still + 1 : 0;
        }
    };
    settle();
    assert.ok(first > 0 && first < 25, `a quick map after ${first} frames`);
    assert.ok(most <= 8, `${most} draws in one frame`);
    const size = u.uMapB.value.image.width, done = r.draws.length;
    assert.equal(size, 2048);
    assert.equal(u.uSlotB.value.z, 1, 'the last map is a full one');
    const tiles = r.draws.filter((d) => d.pass === 'weather.march');
    assert.equal(tiles.reduce((a, d) => a + d.at[2] * d.at[3], 0), size * size * 1.25, 'a quarter-size map, then the whole');
    for (let i = 0; i < 100; i++) assert.equal(frame(), 0);
    assert.equal(r.draws.length, done);
    // The wind of a minute moves the map; a new one follows once it has gone far enough.
    w.setWeather({ ...SAMPLE, low: 0.4, windMs: 5 });
    settle();
    const n = r.draws.length;
    frame(0.03, T0 + 10000);
    assert.ok(Math.abs(u.uShiftB.value.x - 0.08) < 1e-6 && r.draws.length === n);
    frame(0.03, T0 + 90000);
    assert.ok(r.draws.length > n);
});

test('a jump in time: the old sky stands still until a quick map takes over, and no map is drawn over one in use', async () => {
    const { w, u, frame, r, fi } = await layer('medium', {}, true);
    w.setWeather({ ...SAMPLE, low: 0.4, windMs: 8 });
    for (let i = 0; i < 260; i++) frame();
    const n0 = r.draws.length;
    frame(0.03, T0 + 7.2e6);
    assert.equal(u.uShiftB.value.length(), 0);
    let frames = 1;
    const was = u.uRaysX.value.y;
    while (u.uRaysX.value.y === was && frames < 60) { frame(); frames++; }
    assert.ok(frames < 25, `${frames} frames to the new sky`);
    assert.ok(r.draws.length > n0);
    // An hour in ten seconds, watched: every tile goes where nothing shown lies.
    fi.simRate = 360;
    for (let i = 0; i < 300; i++) {
        const n = r.draws.length;
        frame(0.033, fi.tMs + 12000);
        const shown = [[u.uMapA.value, u.uSlotA.value, u.uMapK.value.y < 1], [u.uMapB.value, u.uSlotB.value, true]];
        for (const d of r.draws.slice(n)) {
            if (d.pass !== 'weather.march') continue;
            for (const [map, s, on] of shown) {
                if (!on || map !== d.target.texture) continue;
                const N = map.image.width, [x, y] = d.at, sx = s.x * N, sy = s.y * N, sn = s.z * N;
                assert.ok(x + d.at[2] <= sx || x >= sx + sn || y + d.at[3] <= sy || y >= sy + sn, `frame ${i}: a tile over the map shown`);
            }
        }
    }
});

test('a restored context and another tier march the clouds afresh', async () => {
    const { w, u, frame, r, restored } = await layer('low', {}, true);
    w.setWeather({ ...SAMPLE, low: 0.4 });
    for (let i = 0; i < 200; i++) frame();
    assert.equal(u.uMapB.value.image.width, 768);
    for (const cb of restored) cb();
    frame();
    assert.equal(u.uMapK.value.x, 0, 'the lost maps are not shown');
    await new Promise((f) => setTimeout(f, 60));
    const n = r.draws.length;
    for (let i = 0; i < 200; i++) frame();
    assert.ok(r.draws.length > n && u.uMapK.value.x === 1);
    w.setQuality({ name: 'max' });
    for (let i = 0; i < 300; i++) frame();
    assert.equal(u.uMapB.value.image.width, 3072);
    w.dispose();
    assert.equal(restored.size, 0);
});

test('a cloud has a flat base at its height, a top that its depth allows, and round billows that tile', async () => {
    const gen = C.billowSteps(16);
    let r;
    do r = gen.next(); while (!r.done);
    const N = 16, at = (x, y, z) => r.value[(((z % N) * N + y % N) * N + x % N) * 2];
    const step = (a) => { let s = 0; for (let y = 0; y < N; y++) for (let z = 0; z < N; z++) s += Math.abs(at(a, y, z) - at(a + 1, y, z)); return s; };
    assert.ok(step(N - 1) < 2.5 * step(7) + N * N, 'the last column runs on into the first');
    // All noise at one value: a plain dome.
    const flat = { noise: new Uint8Array(4 * 256 * 256).fill(128), mats: W.tapMatrices(), offs: W.TAPS.map(() => ({ x: 0, y: 0 })), weights: W.TAPS.map((t) => t[2]), billows: new Uint8Array(2 * 64 ** 3).fill(255), billO: { x: 0, y: 0, z: 0 } };
    const h = { base: 1, depth: 2, thr: 0.35, slope: 4.4, full: 0.2, lump0: 0.1, lump: 0.4, edge: 0.03, anvil: 0, sigma: 40, top: 4, rough: 0, fine: 1, even: 0, wide: 1, leanX: 0, leanY: 0 };
    assert.ok(C.bodyAt(flat, h, 0, 0, 0.95) < 0 && C.bodyAt(flat, h, 0, 0, 1.6) > 0.1, 'nothing below the base');
    assert.ok(C.bodyAt(flat, h, 0, 0, h.top + 0.5) < 0, 'nothing above the top');
    assert.ok(C.bodyAt(flat, { ...h, thr: 0.9 }, 0, 0, 1.6) < 0, 'nothing where the field is below the threshold');
});

test('the shadow on the land: its chunk asks for the uniforms the module gives', async () => {
    const { w, frame } = await layer();
    w.setWeather({ ...SAMPLE, low: 1 });
    frame();
    assert.ok(w.sunVeil > 0.8 && w.sunThin === 0 && w.moonThin === 0, 'the heaps are not counted twice');
    w.setWeather({ ...SAMPLE, high: 1 });
    frame();
    assert.ok(w.sunThin > 0.2 && w.sunThin === w.sunVeil);
    const names = [...w.shade.chunk.matchAll(/uniform \w+ (\w+);/g)].map((m) => m[1]);
    assert.ok(names.length === 4 && names.every((n) => n in w.shade.uniforms), names.join());
    assert.match(w.shade.chunk, /float cloudShade\(vec2 p\)/);
    assert.equal(w.shade.uniforms.uShadeK.value.y, 0, 'full sun until there are clouds');
});

test('contrails are rare and never cross the Sun or the Moon', () => {
    const sun = { x: 0.3, y: -0.6, z: 0.74 }, moon = { x: -0.7, y: 0.2, z: 0.68 };
    let n = 0;
    for (let slot = 600000; slot < 603000; slot++) {
        const t = W.trailOf(slot, 52.8, [sun, moon]);
        if (!t) continue;
        n++;
        assert.deepEqual(t, W.trailOf(slot, 52.8, [sun, moon]), 'the same for the same place and time');
        for (let s = -150; s <= 150; s += 3) {
            const x = t.x + t.dx * s, y = t.y + t.dy * s, z = 10.6 - (x * x + y * y) / 12742, l = Math.hypot(x, y, z);
            for (const d of [sun, moon]) assert.ok((x * d.x + y * d.y + z * d.z) / l < Math.cos(15 * Math.PI / 180));
        }
    }
    assert.ok(n > 100 && n < 3000 * 0.25, `${n} of 3000`);
});

/** Drawn: the meshes come with the first weather and hide through their materials. */
const shows = (m) => m.visible && m.material.visible;

test('the noise tiles: its last row and column run on into the first', () => {
    const N = W.NOISE_N, gen = W.noiseSteps();
    let r;
    do r = gen.next(); while (!r.done);
    const a = r.value;
    const step = (at) => { let s = 0; for (let i = 0; i < N; i++) s += Math.abs(at(i, 0) - at(i, 1)); return s / N; };
    for (let c = 0; c < 3; c++) {
        const px = (x, y) => a[((y % N) * N + x % N) * 4 + c];
        assert.ok(step((i, j) => px(N - 1 + j, i)) < 2.5 * step((i, j) => px(N / 2 + j, i)) + 1, `channel ${c}, columns`);
        assert.ok(step((i, j) => px(i, N - 1 + j)) < 2.5 * step((i, j) => px(i, N / 2 + j)) + 1, `channel ${c}, rows`);
    }
});

test('rain that starts later uploads nothing new', async () => {
    const { w, fall, frame } = await layer();
    w.setWeather({ ...SAMPLE, low: 0.5 });
    frame();
    assert.ok(fall.visible && !fall.material.visible);
    w.setWeather({ ...SAMPLE, low: 0.5, rainMmH: 3 });
    frame();
    assert.ok(shows(fall));
});

test('a west wind carries the clouds east at its own speed', async () => {
    const { w, u, frame } = await layer();
    w.setWeather({ ...SAMPLE, low: 0.5, windMs: 10, windDeg: 270 });
    frame();
    const M = u.uTapM.value, O = u.uTapO.value[0];
    // Where the point x km east and y km north is cut from the noise (the low layer's first tap).
    const cut = (x, y) => [M[0] * x + M[2] * y + O.x, M[1] * x + M[3] * y + O.y];
    const before = cut(3, 1);
    frame(0.03, T0 + 60000);                               // a minute: 0.6 km at the ground, 1.6 times that aloft
    cut(3 + 0.96, 1).forEach((v, i) => {
        const d = v - before[i];
        assert.ok(Math.abs(d - Math.round(d)) < 1e-5, `axis ${i}: ${d}`);
    });
});

test('no sample: nothing is drawn, nothing moves', async () => {
    const { w, clouds, fall, frame } = await layer();
    w.setWeather({ ...SAMPLE, low: 1, rainMmH: 2 });
    frame();
    assert.ok(shows(clouds) && shows(fall) && w.animating && w.veil > 0.8 && w.sunVeil > 0.8);
    for (const off of [() => w.setWeather(null), () => w.setHost('mars'), () => w.setLayers({ weather: false })]) {
        off();
        frame();
        assert.ok(!shows(clouds) && !shows(fall) && !w.animating && w.veil === 0 && w.sunVeil === 0);
        w.setHost('earth'); w.setLayers({ weather: true }); w.setWeather({ ...SAMPLE, low: 1, rainMmH: 2 });
        frame();
        assert.ok(shows(clouds));
    }
});

test('rain follows its rate, snow is snow, and reduced motion has neither', async () => {
    const { w, fall, frame } = await layer();
    const count = (s) => { w.setWeather({ ...SAMPLE, cloud: 1, low: 1, ...s }); frame(); return shows(fall) ? fall.geometry.instanceCount : 0; };
    const drizzle = count({ rainMmH: 0.2 }), rain = count({ rainMmH: 2 }), pour = count({ rainMmH: 12 });
    assert.ok(count({}) === 0 && drizzle > 0 && drizzle < rain && rain < pour, `${drizzle} ${rain} ${pour}`);
    assert.equal(fall.material.uniforms.uSnowK.value, 0);
    assert.ok(count({ snowCmH: 1 }) > 0);
    assert.equal(fall.material.uniforms.uSnowK.value, 1);
    const still = await layer('high', { reducedMotion: true });
    still.w.setWeather({ ...SAMPLE, low: 1, rainMmH: 5 });
    still.frame();
    assert.ok(shows(still.clouds) && !shows(still.fall) && !still.w.animating);
});

test('fog hides the sky by the measured visibility; an unknown one adds none', async () => {
    const { w, frame } = await layer();
    const veil = (visM) => { w.setWeather({ ...SAMPLE, visM }); frame(); return w.veil; };
    assert.equal(veil(null), 0);
    assert.equal(veil(24000), 0);
    assert.ok(veil(200) > 0.99 && veil(4000) < 0.4 && veil(4000) > 0.05);
});

test('clouds draw over the stars, the Moon and the Sun and under the ground; rain over the town', async () => {
    const { clouds, fall } = await layer();
    assert.ok(clouds.renderOrder > -55 && clouds.renderOrder < -50 && fall.renderOrder > -47 && fall.renderOrder < 0);
    for (const m of [clouds.material, fall.material]) assert.ok(m.transparent && !m.depthTest && !m.depthWrite);
    for (const [name, g] of [['CLOUD_FRAG', G.CLOUD_FRAG], ['FALL_FRAG', G.FALL_FRAG]]) {
        assert.match(strip(g), /#include <tonemapping_fragment>\s*#include <colorspace_fragment>\s*}\s*$/, name);
    }
    assert.match(strip(G.CLOUD_FRAG), /min\(S\.a, uCap\)/, 'bright planets glimmer through');
});
