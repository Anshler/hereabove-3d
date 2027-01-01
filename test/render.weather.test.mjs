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
const { FALL_VERT, FALL_FRAG } = await import('../js/render/shaders/rain.glsl.js');
const { GROUND_VERT } = await import('../js/render/shaders/ground.glsl.js');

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
        render(mesh) { r.draws.push({ pass: mesh.material.name, target, at: target.viewport.toArray(), deck: mesh.material.uniforms?.uDeck?.value }); },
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
    const [clouds, fall, rain] = w.object3d.children;
    const fi = { skyBlend: 1, timeS: 0, tMs: T0, simRate: 0, camera: rc.camera };
    const frame = (dt = 0.03, tMs = fi.tMs) => { fi.timeS += dt; fi.tMs = tMs; asked = 0; w.update(fi); return asked; };
    w.apply(SNAP);
    w.setWeather({ ...SAMPLE });
    // (Before the billows are there, a sky without low clouds has no veil even when it is asked for some.)
    const built = () => { w.setWeather({ ...SAMPLE, low: 1 }); frame(); return clouds.material.uniforms.uNoise.value && w.sunVeil > 0.5; };
    for (let i = 0; i < 4000 && !built(); i++) await new Promise((r) => setTimeout(r, 4));
    assert.ok(built(), 'the noise was built');
    if (gpu) await new Promise((r) => setTimeout(r, 150));  // the passes are linked a moment later
    w.setWeather(null);
    w.setWeather({ ...SAMPLE });
    return { w, clouds, fall, rain, fi, frame, u: clouds.material.uniforms, rc, r: rc.renderer, restored };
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

test('the light probe hears of clouds that are switched off and on; under a closed deck no star is seen', async () => {
    const { w, frame } = await layer();
    for (let i = 0; i < 90; i++) frame();
    assert.equal(w.shut, false);
    const was = w.serial;
    w.setWeather(null);
    assert.ok(frame() > 0 && (w.serial >> 2) !== (was >> 2), 'and it is asked for a frame more: the probe is drawn before the clouds go');
    assert.equal(frame(), 0);
    w.setWeather({ ...SAMPLE, low: 1 });
    frame();
    assert.ok(w.shut && (w.serial >> 2) !== (was >> 2));
});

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
    const tiles = r.draws.filter((d) => d.pass === 'weather.march' && d.at[3] <= 128);
    assert.equal(tiles.reduce((a, d) => a + d.at[2] * d.at[3], 0), size * size * 1.25, 'a quarter-size map, then the whole');
    const strips = r.draws.filter((d) => d.pass === 'weather.far');
    assert.ok(strips.length > 4 && strips.length < 60, `${strips.length} strips of the band about the horizon, only where a cloud stands`);
    assert.ok(strips.every((d) => d.at[1] >= size && d.at[1] + d.at[3] <= u.uMapB.value.image.height), 'below the map');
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

test('a sky belongs to its place and its moment, however one came there: by a link, by a jump, by hand', async () => {
    const S = { ...SAMPLE, low: 0.4, windMs: 5, windDeg: 220 }, end = T0 + 3.6e6 + 9e5, tap = (u) => u.uTapO.value.flatMap((v) => [v.x, v.y]);
    /** Off by so much, the noise being the same after each whole number. */
    const off = (a, b) => Math.max(...a.map((v, i) => { const d = Math.abs(v - b[i]); return Math.min(d, 1 - d); }));
    const sky = async (go) => { const { w, u, frame } = await layer(); w.setWeather(S); go(frame); for (let i = 0; i < 40; i++) frame(0.03, end); return tap(u); };
    const link = await sky((frame) => frame(0.03, end)), jump = await sky((frame) => { frame(0.03, T0); frame(0.03, end); }), hand = await sky((frame) => { for (let t = end - 1.2e6; t <= end; t += 1e4) frame(0.03, t); });
    const near = await sky((frame) => { frame(0.03, end - 4e5); for (let t = end - 4e5; t <= end; t += 2e4) frame(0.03, t); }), other = await sky((frame) => frame(0.03, end)), hour = await layer();
    assert.ok(off(link, jump) < 1e-6 && off(link, near) < 1e-6 && off(link, other) < 1e-9, `${off(link, jump)} ${off(link, near)}`);
    assert.ok(off(link, hand) < 1e-6, `drawn by hand out of another hour: ${off(link, hand)}`);
    // The day's wind comes a moment after the first clouds.
    const late = await layer();
    late.w.setWeather({ ...S, windMs: 3, windDeg: 40 }); late.frame(0.03, end); late.frame(0.03, end + 500); late.w.setWeather(S); for (let i = 0; i < 9; i++) late.frame(0.03, end);
    assert.ok(off(link, tap(late.u)) < 1e-6, `the wind arrives late: ${off(link, tap(late.u))}`);
    hour.w.setWeather(S); hour.frame(0.03, end + 3.6e6);
    assert.ok(off(link, tap(hour.u)) > 0.02, 'another hour has another sky');
});

test('time drawn by hand: the map shown is never far from its place, paused or not, and the sky at rest is the moment\'s own', async () => {
    const S = { ...SAMPLE, low: 0.4, windMs: 5, windDeg: 230 }, tap = (u) => u.uTapO.value.flatMap((v) => [v.x, v.y]);
    const off = (a, b) => Math.max(...a.map((v, i) => { const d = Math.abs(v - b[i]); return Math.min(d, 1 - d); }));
    // (A minute a frame, then twelve, as a hand crosses the bar; there and back. Each was wrong in its own way: the map slid into streaks, or every frame had another sky.)
    for (const [rate, min] of [[0, 1], [0, 12], [1, 1]]) {
        const { w, u, frame, r, fi } = await layer('high', {}, true);
        w.setWeather(S);
        for (let i = 0; i < 400; i++) frame();
        assert.ok(u.uMapK.value.x === 1 && r.draws.length > 0);
        let most = 0, leap = 0, t = T0, from = 0, was = null;
        fi.simRate = rate;
        for (let i = 0; i < 180; i++) {
            t += (i < 100 ? 1 : -1) * min * 6e4;
            frame(1 / 60, t);
            if (i === 20) from = r.draws.length;
            if (i > 1) leap = Math.max(leap, off(tap(u), was));
            was = tap(u);
            most = Math.max(most, Math.hypot(u.uShiftB.value.x, u.uShiftB.value.y), u.uMapK.value.y < 1 ? Math.hypot(u.uShiftA.value.x, u.uShiftA.value.y) : 0);
        }
        assert.ok(most < 1, `${min} min a frame at rate ${rate}: the map lies ${most.toFixed(2)} km off`);
        assert.ok(leap < 0.01, `${min} min a frame at rate ${rate}: another sky from one frame to the next (${leap})`);
        assert.ok(r.draws.length - from > 100, 'new maps are made all the while');
        for (let i = 0; i < 400; i++) frame(1 / 60, rate ? t += 1000 / 60 : t);
        const link = await layer();
        link.w.setWeather(S);
        link.frame(0.03, t);
        assert.ok(off(tap(u), tap(link.u)) < 2e-3, `${min} min at rate ${rate}: ${off(tap(u), tap(link.u))} from what a link shows`);
    }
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

test('low banks far off hang together no worse than towers: no row of beads on the horizon', () => {
    const out = { n: 0, a: new Float32Array(W.TURRETS * 8), high: 0 };
    /** Clouds of a single turret in a sky, on average; two are one where their flanks meet, cut by the billows as they are. */
    const beads = (grow, many) => {
        let lone = 0;
        for (let seed = 1; seed <= 150; seed++) {
            W.turretsOf(out, seed, { grow, many, hours: 5, x: 0, y: 0, sunAz: 1, sunAlt: 0.8, at: 1 });
            const t = Array.from({ length: out.n }, (_, i) => out.a.subarray(i * 8, i * 8 + 3));
            lone += t.filter((a) => !t.some((b) => b !== a && Math.hypot(a[0] - b[0], a[1] - b[1]) < 0.8 * (a[2] + b[2]))).length;
        }
        return lone / 150;
    };
    for (const many of [0.4, 0.7, 1]) for (const grow of [0, 0.3, 0.6]) assert.ok(beads(grow, many) <= beads(1, many), `${beads(grow, many)} at ${grow}, ${beads(1, many)} among towers`);
});

test('far off the rows of a closed deck are bent, or its billows, which repeat, run together in rays on the horizon', async () => {
    const { BODY_CHUNK } = await import('../js/render/shaders/cloudscape.glsl.js');
    const [, far, from, to, kx, ky, ax, ay] = /if \(uDeck > 0\.0\) q\.xy \+= ([\d.]+) \* uDeck \* smoothstep\(([\d.]+), ([\d.]+), length\(q\.xy\)\) \* sin\(q\.yx \* vec2\(([\d.]+), ([\d.]+)\) \+ vec2\(([\d.]+), ([\d.]+)\)\);/.exec(BODY_CHUNK).map(Number);
    const tile = 1 / Number(/q \* vec3\(([\d.]+), /.exec(BODY_CHUNK)[1]);
    for (let az = 0; az < 360; az += 45) {
        const X = Math.sin(az / 57.29578), Y = Math.cos(az / 57.29578);
        let lo = 9, hi = -9;
        for (let r = to; r < 45; r += 0.5) {
            const dx = far * Math.sin(Y * r * kx + ax), dy = far * Math.sin(X * r * ky + ay), aside = dx * Y - dy * X;
            lo = Math.min(lo, aside); hi = Math.max(hi, aside);
        }
        assert.ok(hi - lo > 0.6 * tile, `toward ${az}: ${(hi - lo).toFixed(2)} km of ${tile.toFixed(2)}`);
    }
    assert.ok(from >= 5, 'the near sky, and every sky with gaps in it, stays as it is');
    // A thunderstorm's deck too, and a downpour's.
    const { w, frame, r } = await layer('low', {}, true);
    for (const [kind, closed] of [[{ low: 1 }, 1], [{ low: 0.95, mid: 0.9, code: 95 }, 1], [{ low: 1, code: 81 }, 1], [{ low: 1, rainMmH: 12, code: 65 }, 1], [{ low: 0.4 }, 0], [{ low: 0.4, code: 95 }, 0]]) {
        w.setWeather(null);
        w.setWeather({ ...SAMPLE, ...kind });
        r.draws.length = 0;
        for (let i = 0; i < 30; i++) frame();
        const decks = r.draws.filter((d) => d.pass === 'weather.march').map((d) => d.deck);
        assert.ok(decks.length && Math.abs(decks.at(-1) - closed) < 0.05, `${JSON.stringify(kind)}: ${decks.at(-1)}`);
    }
});

test('the clouds far off stand in groups with open sky between, never before the Sun, and come and go smoothly', () => {
    const out = { n: 0, a: new Float32Array(W.TURRETS * 8), high: 0 }, base = { grow: 1, many: 1, hours: 5, x: 0, y: 0, sunAz: 1, sunAlt: 0.8, at: 1 };
    const heads = (o) => {
        W.turretsOf(out, o.seed, { ...base, ...o });
        return Array.from({ length: out.n }, (_, i) => {
            const [x, y, r0, r1, lx, ly, z] = out.a.subarray(i * 8), d = Math.hypot(x, y);
            assert.ok(r0 > 0 && r1 > 0 && z > 0 && Math.hypot(lx, ly) < 0.3);
            return { az: Math.atan2(x, y), d, alt: Math.atan2(z + r1, d) * 57.3, w: r0 / d };
        });
    };
    for (let seed = 1; seed < 60; seed++) {
        const h = heads({ seed }), top = Math.max(...h.map((t) => t.alt));
        assert.ok(h.length <= W.TURRETS && h.every((t) => t.d > 12 && t.d < 92), 'far off');
        assert.ok(top > 12 && top < 24.5, `seed ${seed}: heads ${top.toFixed(1)} degrees up`);
        let open = 0;
        for (let a = 0; a < 360; a += 2) if (!h.some((t) => Math.abs(Math.atan2(Math.sin(a / 57.3 - t.az), Math.cos(a / 57.3 - t.az))) < t.w)) open += 2;
        assert.ok(open > 90 && open < 300, `seed ${seed}: ${open} degrees of open horizon`);
        const low = heads({ seed, grow: 0 }), bank = Math.max(...low.map((t) => t.alt));
        assert.ok(bank > 3.5 && bank < 14.5, `seed ${seed}: a bank ${bank.toFixed(1)} degrees high`);
        assert.equal(heads({ seed, many: 0 }).length, 0);
        for (const t of heads({ seed, sunAlt: 0.25, at: 1.4 })) if (Math.cos(t.az - 1) > 0.95) assert.ok(t.alt < 0.25 * 57.3 - 3, 'under the Sun');
        const later = Math.max(...heads({ seed, hours: 5.05, x: 0.9 }).map((t) => t.alt));
        assert.ok(Math.abs(later - top) < 1.2, 'three minutes on the wind change little');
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
    await new Promise((f) => setTimeout(f, 150));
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

test('nothing falls out of a blue hole: under rain, snow and a nearly closed deck the lowest layer closes; a shower keeps its gaps', async () => {
    const c = (o) => W.closed({ ...SAMPLE, ...o }, o.low ?? 0, o.mid ?? 0);
    assert.ok(c({ cloud: 0.95, low: 0.8, mid: 0.6, rainMmH: 1.5, code: 61 }) === 1 && c({ cloud: 1, low: 0.3, mid: 0.9, snowCmH: 1, code: 73 }) === 1);
    assert.ok(c({ cloud: 1, low: 0.9, mid: 0.7 }) === 1, 'overcast is overcast');
    assert.equal(c({ cloud: 0.55, low: 0.42, mid: 0.12 }), 0.42, 'broken cloud stays as it was measured');
    assert.equal(c({ cloud: 0.7, low: 0.6, rainMmH: 2, code: 80 }), 0.6, 'the Sun may shine into a shower');
    let last = 0.8;
    for (let r = 0; r <= 1; r += 0.05) { const v = c({ cloud: 0.95, low: 0.8, rainMmH: r, code: 61 }); assert.ok(v >= last - 1e-9 && v - last < 0.06, `no step at ${r}`); last = v; }
    const { w, frame } = await layer();
    w.setWeather({ ...SAMPLE, cloud: 0.95, low: 0.8, mid: 0.6, rainMmH: 1.5, code: 61 });
    frame();
    assert.ok(w.sunVeil > 0.9, 'the Sun is behind it');
});

test('at the end of the way down the rain sets in over half a second, not in one frame', async () => {
    const { w, frame, rc } = await layer();
    w.setWeather({ ...SAMPLE, cloud: 1, low: 1, rainMmH: 6, wet: 1, code: 63 });
    rc.mood = { k: 1, opaque: false, eyeM: 1.7, mist: { x: 0.003 }, display: { value: 1 }, night: { value: 0 }, map: { value: { x: 512 } }, ground: { value: null } };
    frame(0.033);
    assert.ok(rc.rain.k === 0 && rc.rain.on, 'on the way down only its drops are there');
    rc.mood.opaque = true;
    let last = 0, most = 0;
    for (let i = 0; i < 30; i++) { frame(0.033); most = Math.max(most, rc.rain.k - last); assert.ok(rc.rain.k >= last); last = rc.rain.k; }
    assert.ok(last > 0.9 && most < 0.12, `${last} ${most}`);
});

test('snow: true sizes, small in the cold and clusters near a thaw, drawn after the mean and no longer than two and a half times its width', async () => {
    const { w, fall, frame, rc } = await layer(), f = fall.material.uniforms, at = (tempC, snowCmH = 1) => { w.setWeather({ ...SAMPLE, low: 1, tempC, snowCmH }); frame(0.033); return f.uFlakeM.value; };
    assert.ok(at(-12) < 0.007 && at(0) >= 0.018 && at(0) <= 0.02);
    at(-12, 0.2); const few = fall.geometry.instanceCount;
    at(-12, 2); const many = fall.geometry.instanceCount;
    at(0, 2);
    assert.ok(few > 5000 && many > 2 * few && fall.geometry.instanceCount < many, `${few} ${many}`);
    assert.match(strip(FALL_VERT), /way = \(uSnowV \*[^;]*cos\(a\)\) \* 0\.010;/);
    assert.match(strip(FALL_VERT), /l = min\(l, 2\.5 \* w\);/);
    // In a chain the pass has it, the scene nothing; crystals stay in the scene.
    assert.ok(shows(fall) && rc.rain.on && !rc.rain.pass.enabled && w.animating);
    rc.rains = true;
    at(-12);
    assert.ok(!shows(fall) && rc.rain.pass.enabled);
    const [drops, snow] = rc.rain.pass.meshes;
    assert.ok(snow.visible && !drops.visible && snow.material.uniforms.uSnowV === f.uSnowV && 'OVER' in snow.material.defines);
    assert.ok(rc.rain.pass.materials.includes(snow.material), 'compiled with the rest');
    w.setWeather({ ...SAMPLE, tempC: -20, snowDepthM: 0.4 }); w.apply(SNAP); frame();
    assert.ok(shows(fall) && !rc.rain.pass.enabled && !w.animating);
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
    const { w, fall, rain, frame } = await layer();
    w.setWeather({ ...SAMPLE, low: 0.5 });
    frame();
    for (const m of [fall, rain]) assert.ok(m.visible && !m.material.visible);
    w.setWeather({ ...SAMPLE, low: 0.5, rainMmH: 3 });
    frame();
    assert.ok(shows(rain) && !shows(fall));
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

test('high cloud alone fades in by night too, when no map is marched for the far clouds', async () => {
    const { w, u, frame, r } = await layer('medium', {}, true);
    const at = (sunAltDeg) => w.apply({ ...SNAP, observer: { ...SNAP.observer, sunAltDeg } });
    for (const alt of [-20, 40]) {
        w.setWeather(null);
        at(alt);
        const n = r.draws.length;
        w.setWeather({ ...SAMPLE, tempC: 28, high: 0.7 });
        for (let i = 0; i < 200; i++) frame();
        assert.equal(u.uFade.value, 1, `Sun at ${alt} degrees`);
        assert.equal(u.uFar.value.w, alt > 0 ? 1 : 0);
        assert.equal(r.draws.length > n, alt > 0, 'the far clouds are for the day');
    }
});

test('no sample: nothing is drawn, nothing moves', async () => {
    const { w, clouds, rain, frame } = await layer();
    w.setWeather({ ...SAMPLE, low: 1, rainMmH: 2 });
    frame();
    assert.ok(shows(clouds) && shows(rain) && w.animating && w.veil > 0.8 && w.sunVeil > 0.8);
    for (const off of [() => w.setWeather(null), () => w.setHost('mars'), () => w.setLayers({ weather: false })]) {
        off();
        frame();
        assert.ok(!shows(clouds) && !shows(rain) && !w.animating && w.veil === 0 && w.sunVeil === 0);
        w.setHost('earth'); w.setLayers({ weather: true }); w.setWeather({ ...SAMPLE, low: 1, rainMmH: 2 });
        frame();
        assert.ok(shows(clouds));
    }
});

test('rain follows its rate, snow is snow, and reduced motion has neither', async () => {
    const { w, fall, rain: streaks, frame } = await layer();
    const count = (s) => { w.setWeather({ ...SAMPLE, cloud: 1, low: 1, ...s }); frame(); return shows(streaks) ? streaks.geometry.instanceCount * streaks.material.uniforms.uRainK.value.z : 0; };
    const drizzle = count({ rainMmH: 0.2 }), rain = count({ rainMmH: 2 }), pour = count({ rainMmH: 12 });
    assert.ok(count({}) === 0 && drizzle > 0 && drizzle < rain && rain < pour, `${drizzle} ${rain} ${pour}`);
    assert.ok(!shows(fall));
    assert.ok(count({ snowCmH: 1 }) === 0 && shows(fall));
    assert.ok(count({ snowCmH: 1, rainMmH: 1 }) > 0 && shows(fall), 'sleet is both');
    const still = await layer('high', { reducedMotion: true });
    still.w.setWeather({ ...SAMPLE, low: 1, rainMmH: 5 });
    still.frame();
    assert.ok(shows(still.clouds) && !shows(still.fall) && !shows(still.rain) && !still.w.animating);
});

test('over a frozen town: a ring round the Sun, crystals in the air that ask for no frames, and no towers left over', async () => {
    const { w, fall, frame, u } = await layer(), cold = { ...SAMPLE, tempC: -20, snowDepthM: 0.4, high: 0.3, windMs: 2 };
    w.setWeather({ ...SAMPLE, tempC: 27, humidity: 0.7 });
    w.apply(SNAP); frame();
    assert.ok(u.uFar.value.w > 0 && u.uHalo.value === 0 && u.uCold.value === 0 && fall.material.uniforms.uDust.value === 0, 'summer');
    w.setWeather(cold);
    w.apply(SNAP); frame();
    assert.ok(u.uFar.value.w === 0, 'the map of the summer sky is not shown any more');
    assert.ok(u.uHalo.value > 0.5 && u.uCold.value === 1 && fall.material.uniforms.uDust.value > 0.2 && shows(fall) && !w.animating);
    w.setWeather({ ...cold, low: 1, snowCmH: 1 });
    w.apply(SNAP); frame();
    assert.ok(u.uHalo.value === 0 && fall.material.uniforms.uDust.value === 0 && shows(fall) && w.animating, 'snow falls instead');
    const still = await layer('high', { reducedMotion: true });
    still.w.setWeather(cold);
    still.frame();
    assert.ok(!shows(still.fall));
});

test('fog hides the sky by the measured visibility; an unknown one adds none', async () => {
    const { w, frame } = await layer();
    const veil = (visM) => { w.setWeather({ ...SAMPLE, visM }); frame(); return w.veil; };
    assert.equal(veil(null), 0);
    assert.equal(veil(24000), 0);
    assert.ok(veil(200) > 0.99 && veil(4000) < 0.4 && veil(4000) > 0.05);
});

test('clouds draw over the stars, the Moon and the Sun and under the ground; rain over the town', async () => {
    const { w, clouds, fall } = await layer();
    assert.ok(clouds.renderOrder > -55 && clouds.renderOrder < -50 && fall.renderOrder > -47 && fall.renderOrder < 0);
    // (Over real land they are depth-tested, and the Moon has a depth: what lies before it must not be cut by its disc.)
    assert.match(strip(G.CLOUD_VERT), /gl_Position\.z = 0\.0;/);
    assert.match(strip(GROUND_VERT), /gl_Position = infinityClip\(vDir\) \* vec4\(1\.0, 1\.0, 0\.0, 1\.0\);/, 'nor the mist');
    for (const m of [clouds.material, fall.material]) assert.ok(m.transparent && !m.depthTest && !m.depthWrite);
    for (const [name, g] of [['CLOUD_FRAG', G.CLOUD_FRAG], ['FALL_FRAG', FALL_FRAG]]) {
        assert.match(strip(g), /#include <tonemapping_fragment>\s*#include <colorspace_fragment>\s*}\s*$/, name);
    }
    // By night cloud is deeper to what shines behind it: a deck hides every star, a full middle sheet all but the brightest.
    assert.match(strip(G.CLOUD_FRAG), /if \(uCap > 1\.0\) S \*= \(1\.0 - pow\(max\(1\.0 - S\.a, 0\.0\), uCap\)\) \/ S\.a;/);
    assert.match(strip(G.CLOUD_FRAG), /min\(S\.a, uCap\)/);
    const cap = (sunAltDeg) => { w.apply({ ...SNAP, observer: { ...SNAP.observer, sunAltDeg } }); return clouds.material.uniforms.uCap.value; };
    assert.deepEqual([cap(30), cap(0), cap(-6)], [1, 1, 1], 'the day and the dusk keep their thin sheets');
    assert.deepEqual([cap(-12), cap(-40)], [W.NIGHT_DEPTH, W.NIGHT_DEPTH]);
});
