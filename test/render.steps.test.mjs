// Steps from place to place in the sky view: the way there, the rings, and what the app is promised (js/render/steps.js); patterns that stay where they are (shaders).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { register } from 'node:module';

register('./helpers/three-hooks.mjs', import.meta.url);
const THREE = await import('three');
const { createSteps, goesAt, paceAt, ringR, tilted, wayTo } = await import('../js/render/steps.js');
const { seenFrom } = await import('../js/render/town.js');
const { groundAt, offsetToLatLon, latLonToOffset } = await import('../js/geo/stepping.js');
const { skyline } = await import('../js/geo/scenery.js');
const S = await import('../js/render/shaders/scenery.glsl.js'), T = await import('../js/render/shaders/town.glsl.js'), F = await import('../js/render/shaders/flora.glsl.js'), W = await import('../js/render/shaders/sea.glsl.js'), G = await import('../js/render/shaders/step.glsl.js');
const read = (p) => fs.readFileSync(new URL(`../${p}`, import.meta.url), 'utf8');

/** Level open ground, 60 m each way, but for the cells `shut` says. */
function field(shut = () => false, high = () => 0) {
    const n = 200, cell = 0.64, u = n / 2, v = n / 2, z = new Float32Array(n * n), top = new Float32Array(n * n), ok = new Uint8Array(n * n);
    for (let j = 0; j < n; j++) for (let i = 0; i < n; i++) { const x = (i + 0.5 - u) * cell, y = (j + 0.5 - v) * cell, k = j * n + i; z[k] = high(x, y); top[k] = z[k]; ok[k] = shut(x, y) ? 0 : 1; }
    return { n, cell, u, v, z, top, ok, hang: new Float32Array(0) };
}

test('the way goes off gently, is fastest after a third of it and arrives softly', () => {
    assert.equal(goesAt(0), 0);
    assert.equal(goesAt(1), 1);
    let most = 0, at = 0;
    for (let t = 0; t < 1; t += 0.01) {
        const v = (goesAt(t + 0.01) - goesAt(t)) / 0.01;
        assert.ok(v >= 0, 'never back');
        assert.ok(Math.abs(v - paceAt(t + 0.005)) < 0.01, 'and its pace is the slope of it');
        if (v > most) { most = v; at = t; }
    }
    assert.ok(at > 0.28 && at < 0.38 && most < 1.9);
    assert.ok(paceAt(0.95) < 0.05, 'no jolt at the end');
});

test('one goes straight, but round a trunk and never into what is shut', () => {
    const free = wayTo(field(), 0, 0, 12, 5);
    for (let i = 0; i < free.length; i += 2) assert.ok(Math.abs(free[i] * 5 - free[i + 1] * 12) < 1e-6, 'straight');
    const open = field((x, y) => Math.hypot(x - 10, y - 0.2) < 0.75), way = wayTo(open, 0, 0, 20, 0);
    assert.deepEqual([way[0], way[1], way.at(-2), way.at(-1)], [0, 0, 20, 0]);
    let near = 9, turn = 0;
    for (let i = 0; i < way.length; i += 2) near = Math.min(near, Math.hypot(way[i] - 10, way[i + 1] - 0.2));
    for (let i = 2; i < way.length - 2; i += 2) turn = Math.max(turn, Math.abs(way[i + 3] - 2 * way[i + 1] + way[i - 1]));
    assert.ok(near > 0.45, `${near.toFixed(2)} m from its middle`);
    assert.ok(turn < 0.35, `a bow, not a corner (${turn.toFixed(2)})`);
});

test('a "no" is as large as the light under the mouse, stays a quarter of a second and draws together; on one\'s way it is small', async () => {
    const real = globalThis.performance;
    try {
        const { steps, pass, api, camera, walk } = staged(), some = () => Array.from({ length: 3 }, () => ({ value: new THREE.Vector4() }).value), u = { uStepP: { value: new THREE.Vector4() }, uStreak: { value: new THREE.Vector4() }, uRingC: { value: some() }, uRingN: { value: some() }, uRingY: { value: some() }, uRingK: { value: some() } };
        // (The tap's ring is the third: how much light it has, its radius.)
        const seen = () => { api.over.aim(camera, 640, 360, u, 0, 0); return [u.uRingC.value[2].w, u.uRingN.value[2].w]; };
        seen();
        const hit = steps.look(0, -0.2, {});
        steps.flash(hit, false);
        await pass(230);
        const [a, R] = seen();
        assert.ok(a > 0.75 && R > 0.8 * ringR(hit.dist) && R <= ringR(hit.dist) + 1e-9, `${a}, ${R}`);
        await pass(300);
        const [b, r] = seen();
        assert.ok(b > 0.02 && b < 0.5 * a && r < 0.75 * R, `going: ${b}, ${r}`);
        await pass(1200);
        assert.equal(seen()[0], 0);
        steps.begin(hit); steps.charge(0.2); steps.flash(hit, false);
        await pass(100);
        assert.ok(seen()[1] < 0.6 * ringR(hit.dist));
        assert.ok(walk.coming);
    } finally { globalThis.performance = real; }
});

test('a ring grows with distance', () => { assert.ok(ringR(0) < 0.5 && ringR(100) > 2.5 && ringR(100) < 4); });

test('from beside the middle all is drawn that a look from there can meet, and from the middle no more than ever', () => {
    const DEG = Math.PI / 180, out = [0, 0], off = (a, b) => Math.abs(((a - b) % 360 + 540) % 360 - 180);
    assert.deepEqual(seenFrom({ x: 0, y: 0 }, 77, 41, out), [77, 41]);
    let all = 0;
    for (let q = 0; q < 400; q++) {
        const eye = { x: 60 * Math.sin(q * 2.4), y: 60 * Math.cos(q * 1.7) }, az = q * 47 % 360, half = 20 + q % 50, [mid, wide] = seenFrom(eye, az, half, out);
        if (wide === 180) all++;
        for (let a = az - half; a <= az + half; a += half / 6) for (const r of [0.5, 5, 40, 100, 300, 5000]) {
            const x = eye.x + Math.sin(a * DEG) * r, y = eye.y + Math.cos(a * DEG) * r;
            assert.ok(off(Math.atan2(x, y) / DEG, mid) <= wide + 1e-6, `${q}: ${a.toFixed(0)}° ${r} m`);
        }
    }
    assert.ok(all > 20 && all < 250, `${all} of 400 look back over the middle and see both sides`);
});

test('the skyline from another spot is that of a place about the spot', () => {
    // One house on a plain with a hill far off.
    const A = 256, K = 40, plan = (cx, cy) => { const pos = new Float32Array(3 * A * K); for (let k = 0; k < K; k++) for (let a = 0; a < A; a++) { const r = 0.5 * 1.3 ** k, x = Math.sin(a / A * 2 * Math.PI) * r, y = Math.cos(a / A * 2 * Math.PI) * r, i = 3 * (k * A + a), X = x + cx, Y = y + cy; pos[i] = x; pos[i + 1] = y; pos[i + 2] = 300 * Math.exp(-(((X - 3000) / 900) ** 2) - ((Y - 500) / 900) ** 2); } return { pos, A, K }; };
    const wall = [10, 30, 25, 30, 12], from = skyline({ terrain: plan(0, 0), edges: Float32Array.from(wall) }, 1.7, new Float32Array(720), { e: 20, n: 10, z: 0 }), own = skyline({ terrain: plan(20, 10), edges: Float32Array.from([-10, 20, 5, 20, 12]) }, 1.7, new Float32Array(720));
    for (let i = 0; i < 720; i++) assert.ok(Math.abs(from[i] - own[i]) < 0.35, `${i / 2}°: ${from[i].toFixed(2)} and ${own[i].toFixed(2)}`);
    assert.ok(Math.max(...from) > 20);
});

/** The module with a place that is only a field, and a clock that is turned by hand. */
function staged({ reducedMotion = false, high = () => 0 } = {}) {
    const V3 = (...v) => ({ value: new THREE.Vector3(...v) }), at = { lat: 35.66, lon: 139.7, mpp: Math.cos(35.66 * Math.PI / 180) * 2 * Math.PI * 6378137 }, log = [], eye = new THREE.Vector4(0, 0, 1.7, 0);
    const place = (a) => ({ at: a, home: {}, open: field(() => false, high) }), walk = {
        can: true, place: place(at), coming: null, eye, eyeM: 1.7, group: null, axes: { uEast: V3(1, 0, 0), uNorth: V3(0, 0, -1), uUp: V3(0, 1, 0), uEye: { value: eye } },
        ask(spot) { log.push('ask'); walk.coming = { at: spot, ok: false, off: false, done: 0.1 }; return walk.coming; }, work: () => false, forget() { log.push('forget'); walk.coming = null; }, settle() { log.push('settle'); }, afoot: false, stay() { log.push('stay'); },
        cross(told) { const to = walk.coming.at, o = [0, 0]; latLonToOffset(walk.place.at, to.lat, to.lon, o); walk.coming = null; walk.place = place({ ...to, mpp: at.mpp }); eye.set(eye.x - o[0], eye.y - o[1], 1.7, 0); log.push('cross'); told(); },
        standAt(e, n, z) { eye.set(e, n, z + 1.7, z); },
    };
    const camera = new THREE.PerspectiveCamera(60, 16 / 9, 0.01, 4000), rafs = [], steps = { shown: true, onSwap: (s) => log.push(['swap', s.lat, s.lon]) };
    camera.lookAt(0, -0.35, -1); camera.updateMatrixWorld();
    let now = 1000, over = null;
    globalThis.performance = { now: () => now };
    const renderer = { autoClear: true, getDrawingBufferSize: (v) => v.set(64, 36), setRenderTarget() {}, render() {}, copyFramebufferToTexture() { log.push('kept'); } };
    const rc = { camera, renderer, direct: false, invalidate() { rc.dirty = true; }, renderOver() { over.after(renderer, camera); rc.overs = (rc.overs ?? 0) + 1; return true; }, setOver(o) { over = o; }, onContextLost: () => () => {} };
    const api = createSteps(rc, { walk, reducedMotion, steps, group: new THREE.Group(), raf: (f) => rafs.push(f) });
    /** So many ms go by, in frames of 16: the loop draws where something asks for it, then the module's own tick comes. */
    const pass = async (ms) => { for (let t = 0; t < ms; t += 16) { now += 16; if (rc.dirty) { rc.dirty = false; api.update({ camera }); over.after(renderer, camera); } for (const f of rafs.splice(0)) f(now); await null; await null; } };
    return { steps, walk, log, rc, pass, api, camera, rafs, eye };
}

test('one step: the spot to six decimals, the light, the way there, the change in one frame told to the app, and nothing left moving', async () => {
    const real = globalThis.performance, { steps, walk, log, pass, rafs, eye, rc } = staged();
    try {
        assert.equal(steps.busy, 'idle');
        const hit = steps.look(0, -0.2, {});
        assert.ok(hit.open && hit.dist > 2 && hit.dist < 20 && hit.n > 1, JSON.stringify(hit));
        const spot = steps.begin(hit);
        assert.equal(+spot.lat.toFixed(6), spot.lat);
        assert.equal(steps.busy, 'charge');
        assert.equal(steps.begin(hit), null, 'one step at a time');
        steps.charge(0.5); await pass(100);
        walk.coming.done = 1; walk.coming.ok = true;
        assert.equal(steps.ready, 1);
        steps.charge(1);
        let there = 0, done = null;
        steps.go(320).then(() => { there = 1; });
        steps.arrive().then((r) => { done = r; });
        await pass(200);
        assert.equal(steps.busy, 'glide');
        // (Metres of the new place, whose middle he goes to, count by now.)
        assert.ok(eye.y < -0.5 && eye.y > -hit.n && !there && walk.afoot, `on the way: ${eye.y}`);
        await pass(260);
        assert.deepEqual(log.filter((l) => l !== 'ask' && l !== 'stay'), ['kept', 'cross', ['swap', spot.lat, spot.lon]], 'the last picture is kept before the change');
        assert.ok(there && Math.hypot(eye.x, eye.y) < 1e-6 && Math.abs(eye.w) < 1e-9);
        await pass(700);
        assert.deepEqual(done, { ok: true });
        assert.deepEqual(await steps.arrive(), { ok: true }, 'also for who asks late');
        assert.deepEqual([steps.busy, walk.afoot], ['idle', false]);
        await pass(1500);
        assert.equal(rafs.length, 0, 'at rest nobody asks for a tick');
        const n = rc.overs;
        steps.hover(steps.look(0.2, -0.3, {})); await pass(2000);
        assert.equal(rafs.length, 0, 'nor with a ring that has its light');
        assert.ok(rc.overs > n && !rc.dirty, 'which needed no frame of the scene');
        steps.hover(steps.look(0.25, -0.3, {})); await pass(32);
        assert.ok(rc.overs > n + 1);
    } finally { globalThis.performance = real; }
});

/** Where he is on the old place's map, whichever counts. */
const from0 = (walk, eye, at0) => { const o = [0, 0]; latLonToOffset(at0, walk.place.at.lat, walk.place.at.lon, o); return [o[0] + eye.x, o[1] + eye.y]; };

test('the places change over where one goes fastest, without a jump of the eye or of the light one goes to; a place that is late waits for him to stand', async () => {
    const real = globalThis.performance;
    try {
        for (const slope of [0, 0.1]) {
            const { steps, walk, log, pass, eye, api } = staged({ high: (x, y) => slope * y + 0.02 * Math.sin(y) }), at0 = walk.place.at, hit = steps.look(0, -0.12, {});
            // (The new place counts its heights from its own middle.)
            const cross = walk.cross;
            walk.cross = (told) => { const w = groundAt(walk.place.open, hit.e, hit.n), was = eye.w; cross(() => { walk.place.open = field(() => false, (x, y) => slope * (y + hit.n) + 0.02 * Math.sin(y + hit.n) - w + 0.03); eye.w = was - w; eye.z = eye.w + 1.7; told(); }); };
            steps.begin(hit); walk.coming.ok = true; steps.charge(1);
            steps.go(960); steps.arrive();
            let was = null, most = 0, crossed = 0, up = 0, wasUp = null, z0 = 0;
            for (let i = 0; i < 64; i++) {
                await pass(16);
                const p = from0(walk, eye, at0);
                if (log.includes('cross') && !crossed) { crossed = i / 60; z0 = groundAt(field(() => false, (x, y) => slope * y + 0.02 * Math.sin(y)), hit.e, hit.n); }
                const z = eye.w + (crossed ? z0 : 0);
                if (was) { most = Math.max(most, Math.hypot(p[0] - was[0], p[1] - was[1])); up = Math.max(up, Math.abs(z - wasUp)); }
                was = p; wasUp = z;
            }
            assert.ok(crossed > 0.2 && crossed < 0.5, `at ${crossed}`);
            assert.ok(most < 1.95 * hit.n / 60 + 0.01, `never faster than its pace: ${most}`);
            assert.ok(up < 0.05 + 2 * slope * hit.n / 60, `nor a jolt upward: ${up}`);
            assert.ok(Math.hypot(eye.x, eye.y) < 1e-6 && Math.abs(eye.w) < 1e-9, 'and he stands in its middle, on its ground');
            assert.equal(api.over.moves, false);
        }
        const { steps, walk, log, pass, eye } = staged(), hit = steps.look(0, -0.2, {});
        steps.begin(hit); steps.charge(1); steps.go(480); steps.arrive();
        await pass(420); walk.coming.ok = true; await pass(32);
        assert.ok(!log.includes('cross') && !log.includes('kept') && eye.y > 0.9 * hit.n, 'too late for the way');
        await pass(120);
        assert.ok(log.includes('cross') && Math.hypot(eye.x, eye.y) < 0.02);
    } finally { globalThis.performance = real; }
});

test('a picture kept for a place that has gone back to work is not shown any more; a way that nobody draws ends all the same', async () => {
    const real = globalThis.performance;
    try {
        const { steps, walk, log, pass } = staged(), hit = steps.look(0, -0.2, {});
        steps.begin(hit); walk.coming.ok = true; steps.charge(1); steps.go(960); steps.arrive();
        await pass(180);
        // (Another quality, asked for in the very frame between the two.)
        while (!log.includes('kept')) await pass(16);
        walk.coming.ok = false;
        await pass(100);
        walk.coming.ok = true;
        await pass(48);
        assert.equal(log.filter((l) => l === 'kept').length, 2, 'the last one, not that old one');
        for (const changed of [true, false]) {
            const b = staged(), h = b.steps.look(0, -0.2, {});
            b.steps.begin(h); if (changed) b.walk.coming.ok = true; b.steps.charge(1);
            let r = null;
            b.steps.go(960); b.steps.arrive().then((v) => { r = v; });
            await b.pass(400);
            assert.equal(b.log.includes('cross'), changed);
            // The globe: the street is not drawn, and what was asked for is let go of.
            b.api.update = () => {};
            if (!changed) b.walk.coming = null;
            await b.pass(2400);
            assert.deepEqual([b.steps.busy, r?.ok, b.rafs.length], ['idle', changed, 0]);
            assert.ok(changed ? Math.hypot(b.eye.x, b.eye.y) < 1e-6 : Math.abs(b.eye.y - h.n) < 0.08);
        }
    } finally { globalThis.performance = real; }
});

test('a ring seen too flat leans toward the eye on its near edge: never a line, whatever the ground does; near by and from above it lies as the ground does', () => {
    const focal = 623, high = (d, h, slope) => {
        // The eye h over the foot of a slope, the ring d off along it.
        const l = Math.hypot(1, slope), n = { x: 0, y: -slope / l, z: 1 / l }, way = { x: 0, y: 1 / l, z: slope / l }, C = [0, d, slope * d - h], dist = Math.hypot(d, C[2]), R = ringR(dist), down = -(n.y * C[1] + n.z * C[2]) / dist, y0 = { ...way };
        const s = tilted(n, way, down, dist, R, focal), M = [0, C[1] + R * (way.y - y0.y), C[2] + R * (way.z - y0.z)];
        assert.ok(Math.abs(Math.hypot(n.x, n.y, n.z) - 1) < 1e-9 && Math.abs(n.y * way.y + n.z * way.z) < 1e-9);
        const at = (k) => (M[2] + k * R * way.z) / (M[1] + k * R * way.y) * focal, near = [M[1] - R * way.y, M[2] - R * way.z];
        assert.ok(Math.hypot(near[0] - (C[1] - R * y0.y), near[1] - (C[2] - R * y0.z)) < 1e-9, 'its near edge stays on the ground');
        return { px: at(1) - at(-1), s };
    };
    for (const d of [20, 45, 64, 95]) for (const slope of [0, 0.06, -0.02, -1.7 / d, -0.05]) { const { px } = high(d, 1.7, slope); assert.ok(px > 7.5 && px < 12, `${d} m, slope ${slope.toFixed(3)}: ${px.toFixed(1)} px high`); }
    for (const [d, h] of [[2, 1.7], [8, 1.7], [12, 1.7], [40, 12], [95, 60]]) assert.equal(high(d, h, 0).s, 0, `${d} m from ${h} m up`);
});

test('called off one stays; failed or late one stands on the new spot, may go on, and the late place comes by itself', async () => {
    const real = globalThis.performance, { steps, walk, log, pass, eye } = staged();
    try {
        const hit = steps.look(0, -0.2, {});
        steps.begin(hit); steps.charge(0.4); await pass(60); steps.cancel();
        assert.deepEqual([steps.busy, ...log.slice(-2), eye.x, eye.y], ['idle', 'forget', 'stay', 0, 0]);
        // Failed.
        steps.begin(hit); walk.coming.off = true; steps.charge(1);
        let r = null;
        steps.go(100); steps.arrive().then((v) => { r = v; }); await pass(300);
        assert.deepEqual(r, { ok: false });
        assert.ok(Math.abs(eye.y - hit.n) < 0.08 && steps.busy === 'idle' && log.includes('settle'));
        // From there on, late.
        r = null;
        let there = false;
        const next = steps.look(0, -0.2, {}), y0 = eye.y;
        steps.begin(next); steps.charge(1); steps.go(100).then(() => { there = true; }); steps.arrive().then((v) => { r = v; });
        await pass(300);
        assert.ok(there && r === null && steps.busy === 'settle', `one stands there and waits: ${there} ${JSON.stringify(r)} ${steps.busy} ${JSON.stringify(next)}`);
        await pass(4200);
        assert.deepEqual(r, { ok: false, late: true });
        assert.equal(steps.busy, 'idle');
        assert.ok(eye.y > y0 + 1);
        walk.coming.ok = true; walk.coming.done = 1;
        await pass(900);
        assert.ok(log.includes('cross') && steps.busy === 'idle' && Math.hypot(eye.x, eye.y) < 0.05, `${JSON.stringify(log)} ${steps.busy} ${eye.x} ${eye.y}`);
        // Somebody else asked for another place meanwhile.
        r = null;
        steps.begin(steps.look(0, -0.2, {})); steps.charge(1); steps.go(600); steps.arrive().then((v) => { r = v; });
        await pass(100); walk.coming = null; await pass(60);
        assert.deepEqual(r, { ok: false });
        assert.equal(steps.busy, 'idle');
    } finally { globalThis.performance = real; }
});

test('without motion a step is a plain dissolve: no way, no wider field, no streaks', async () => {
    const real = globalThis.performance, { steps, walk, log, pass, camera, api, eye } = staged({ reducedMotion: true });
    try {
        const hit = steps.look(0, -0.2, {});
        steps.begin(hit); walk.coming.ok = true; steps.charge(1);
        const seen = new Set();
        steps.go(900);
        for (let i = 0; i < 20; i++) { await pass(16); seen.add(eye.y.toFixed(2)); assert.equal(camera.fov, 60); assert.equal(api.over.streaks, 0); }
        assert.ok(seen.size <= 3 && log.includes('cross'), [...seen].join(' '));
    } finally { globalThis.performance = real; }
});

test('the ground\'s patterns lie on the map: a whole number of each in its 500 m, whatever the region\'s stones', () => {
    const main = S.TERRAIN_FRAG.slice(S.TERRAIN_FRAG.indexOf('void main()'));
    const every = [...main.matchAll(/\bmap(?:\.yx)? \* ([\d.]+)/g)].map((m) => Number(m[1]));
    assert.ok(every.length >= 5);
    for (const f of every) assert.ok(Math.abs(f * 500 - Math.round(f * 500)) < 1e-9, `${f}`);
    assert.match(main, /course = abs\(fract\(map \* 0\.166[^;]*\* 6\.024;/);
    assert.match(main, /vec2 slab = mod\(floor\(sq\), floor\(500\.0 \/ uPave\.xy \+ 0\.5\)\);/);
    assert.doesNotMatch(main, /hash1\(vec3\(floor\(sq\)|rnd2\(floor\(sq\)/);
    // Nothing drawn on the ground hangs on the metres of one place, which begin anew with every step.
    for (const [name, src] of Object.entries({ TERRAIN: main, SEA: W.SEA_FRAG, ROOF: S.BUILDING_FRAG, PAINT: T.FINE_FRAG })) assert.doesNotMatch(src.replace(/\/\/.*/g, ''), /(uDetail|uGrain), vP\.xy|rough\(vP\.xy|grain\(vP\.|fract\(vP\.xy/, name);
    const js = read('js/render/scenery.js');
    const fitted = (0, eval)(js.match(/const fitted = (\(size, m\) => [^;]+);/)[1]);
    for (const s of [0.1, 0.15, 0.22, 0.6, 1.2, 0.3]) { const v = fitted(s, 2); assert.ok(Math.abs(500 / v / 2 - Math.round(500 / v / 2)) < 1e-9 && Math.abs(v / s - 1) < 0.01, `${s} → ${v}`); }
});

test('no shader names a uniform twice, whatever chunks it is put together from', () => {
    const all = { ...Object.fromEntries(Object.entries(S).filter(([k]) => /_(VERT|FRAG)$/.test(k))), ...T, ...F, ...W, ...G };
    for (const [name, src] of Object.entries(all)) {
        if (typeof src !== 'string' || !/void main\(\)/.test(src)) continue;
        for (const cast of [false, true]) {
            // (What only the shadow pass, or only the picture, is compiled with.)
            const lines = [], open = [];
            for (const l of src.split('\n')) {
                const m = /^\s*#(ifdef|ifndef|if|elif|else|endif)\b\s*(.*)/.exec(l);
                if (!m) { if (open.every(Boolean)) lines.push(l); continue; }
                if (m[1] === 'endif') open.pop();
                else if (m[1] === 'else' || m[1] === 'elif') open.push(!open.pop());
                else open.push(m[1] === 'ifdef' && m[2].trim() === 'CAST' ? cast : m[1] === 'ifndef' && m[2].trim() === 'CAST' ? !cast : m[1] !== 'ifdef' || !/^(PC_FXAA|GI_PASS)/.test(m[2]));
            }
            const seen = new Set();
            for (const m of lines.join('\n').replace(/\/\/.*/g, '').matchAll(/uniform (?:highp |mediump )?\w+ ([^;]+);/g)) for (const u of m[1].split(',')) { const k = u.trim().replace(/\[.*/, ''); assert.ok(!seen.has(k), `${name}${cast ? ' (shadow)' : ''}: ${k}`); seen.add(k); }
        }
    }
});

test('a new place throws its shadows before any of its meshes is drawn: a program that reads shadows is refused without them, and nothing would have been made ready', () => {
    const js = read('js/render/scenery.js'), jobs = js.slice(js.indexOf('c.jobs = ['), js.indexOf('c.all = c.jobs.length'));
    assert.ok(jobs.indexOf('shadows.part(i') > 0 && jobs.indexOf('shadows.part(i') < jobs.indexOf('touched(p)'), 'in a step');
    const warm = js.slice(js.indexOf('else if (dry.length || rehearsed)'), js.indexOf('dry.splice(0, 3)'));
    assert.ok(warm.indexOf('shadows.ready()') > 0 && warm.indexOf('shadows.ready()') < warm.indexOf('light.rehearse()'), 'and before there is a place');
    assert.match(read('scripts/smoke.mjs'), /entry\.source === 'rendering' && \/GL_INVALID_\(FRAMEBUFFER_\)\?OPERATION\//, 'the gate hears of refused draws');
});

test('no other place comes in under somebody who is on his way: what was asked for is put off, and asked for again if he stays', () => {
    const js = read('js/render/scenery.js'), of = (name) => js.slice(js.indexOf(`function ${name}(`), js.indexOf('\n    }', js.indexOf(`function ${name}(`)));
    assert.match(of('ask'), /if \(due\) \{ owed = true; due = false; id = \+\+asks; key = place\.key; \}/);
    assert.match(of('retry'), /if \(coming\) \{ owed = true; return; \}/);
    assert.match(of('want'), /due = owed = false;[\s\S]*due = true;\s*step = 0;\s*const mine = id/);
    assert.match(of('setQuality'), /else if \(wanted && !afoot\) want\(wanted\);/);
    assert.match(js, /if \(data\.site && place && moved\(\) && poor\(data\.missing\)\) \{ failed\(\); return; \}/, 'nor half a one in the stead of the whole one he walks about in');
    assert.match(of('cull'), /risen = eyeM > STREET_EYE - 0\.3 \|\| moved\(\);/, 'and he sees all the houses of that');
});

test('the light of a place nobody stands in yet is worked out once, however fast time runs; where one stands it follows', async () => {
    const { createIrradiance } = await import('../js/render/irradiance.js'), v = (...q) => ({ value: new THREE.Vector3(...q) });
    const rc = { renderer: { extensions: { has: () => true }, autoClear: true, getRenderTarget: () => null, setRenderTarget() {}, render() {} } };
    const u = { uReliefN: { value: {} }, uKeyDir: v(0, 0, 1), uKeyCol: v(5, 5, 4), uAmbient: v(1, 1, 1), uNightK: { value: 0 } }, light = createIrradiance(rc, u);
    const run = (anew, most = 200) => { let n = 0, a = 0; do { a += 0.05; u.uKeyDir.value.set(Math.sin(a), 0, Math.cos(a)); light.update(anew); n++; } while (light.done < 1 && n < most); return n; };
    light.reset();
    const n = run(false);
    assert.ok(n > 15 && n < 40, `${n} passes`);
    light.reset();
    assert.equal(run(true), 200, 'followed it would never be done');
    // Then one stands there: what the light has become since is seen at once.
    light.reset(); run(false);
    u.uKeyDir.value.set(1, 0, 0);
    light.update();
    assert.ok(light.done < 1);
});

test('the eye that comes out of a lane settles: the shade alone, not what the light probes gather', () => {
    const src = S.TERRAIN_FRAG, at = src.indexOf('#ifdef GI_PASS'), [pass, seen] = src.slice(at, src.indexOf('vec3 tinge(', at)).split('#else');
    assert.ok(!pass.includes('uSettle') && (src.match(/c \*= uSettle;/g) ?? []).length === 1);
    assert.ok(src.indexOf('c *= uSettle;') < src.indexOf('c = c * cool() + thrown(p, n);'), 'sunlight stays as it is');
    assert.ok(seen.length > 0);
    const js = read('js/render/scenery.js');
    assert.match(js, /adjust\(own\.uSettle\.value \* wide \/ opened\);/, 'a step taken meanwhile goes on from there');
    assert.match(js, /if \(settling\) settle\(/);
});

test('rings and streaks are a program of their own, drawn only where and when there are any; none in a picture, a video or a long exposure', () => {
    const post = read('js/render/postfx.js'), ctx = read('js/render/context.js');
    assert.match(post, /#ifdef STEP\n\s+c = streaked\(c, vUv\);\n\s+#endif/);
    assert.match(post, /#ifdef STEP\n\s+c = ringed\(c, vUv\);\n\s+#endif/);
    assert.doesNotMatch(post, /from '[^']*step/, 'the page opens without it');
    assert.match(G.STEP_CHUNK, /^\s*#ifdef STEP[\s\S]*#endif\s*$/);
    assert.match(post, /renderer\.setScissor\(r\[0\], r\[1\], r\[2\], r\[3\]\);/);
    assert.match(ctx, /const overs = \(\) => over !== null && !session && !picturing && !postfx\?\.accum;/);
    assert.match(ctx, /for \(const m of over\?\.materials \?\? \[\]\) units\.push\(m, null, null, true\);/, 'the dissolve is linked with all the others');
});

test('two places at most: the worker knows the skylines of both, and the old one goes from the card as soon as the new one stands', () => {
    const worker = read('js/geo/scenery-worker.js'), js = read('js/render/scenery.js');
    assert.match(worker, /if \(sites\.length > 2\) sites\.shift\(\);/);
    assert.match(js, /function ask\(at\) \{\s*forget\(\);/, 'a second step lets go of the first one\'s place');
    const cross = js.slice(js.indexOf('function cross('), js.indexOf('// ---- what to show'));
    assert.match(cross, /gone\.push\(\(\) => \{ for \(const t of Object\.values\(old\.maps\)\) t\.dispose\(\); shadows\.letGo\(old\.shadow\); light\.letGo\(old\.probes\); \}/);
    assert.ok(cross.indexOf('told();') < cross.indexOf("setState('ready')"), 'the observer stands there before anybody hears of the new place');
    assert.doesNotMatch(cross, /revealing|uReveal/, 'no mist');
});
