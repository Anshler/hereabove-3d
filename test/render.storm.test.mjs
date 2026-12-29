// Lightning, hail (js/render/storm.js) and the rainbow (shaders/bow.glsl.js, weather.js bowAt): a flash is there only in the frames it
// lights, never in the running mean, never in other weather; a bow stands where optics put it.
import { test, mock } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { register } from 'node:module';

register('./helpers/three-hooks.mjs', import.meta.url);
const THREE = await import('three');
const { createStorm, growBolt, crooked, GLOW, KEY } = await import('../js/render/storm.js');
const { createFlash, levelAt } = await import('../js/core/storm.js');
const { bowAt } = await import('../js/render/weather.js');
const { BOW_CHUNK } = await import('../js/render/shaders/bow.glsl.js');
const { SupersamplePass } = await import('../js/render/supersample.js');
const S = await import('../js/render/shaders/storm.glsl.js');
const read = (p) => fs.readFileSync(new URL(`../${p}`, import.meta.url), 'utf8');

test('a bolt runs from the cloud to the ground, crooked at every scale; its branches are finer and end in the air', () => {
    for (const seed of [1, 7, 99, 123456]) {
        const a = new Float32Array(400 * 9), b = new Float32Array(400 * 9), n = growBolt(a, { x: 2, y: -1, seed }, 1000);
        assert.ok(n > 300 && n <= 400 && growBolt(b, { x: 2, y: -1, seed }, 1000) === n && a.every((v, i) => v === b[i]), 'the same flash, the same bolt');
        const main = [], twigs = [];
        for (let i = 0; i < n; i++) (a[i * 9 + 8] ? twigs : main).push([...a.subarray(i * 9, i * 9 + 9)]);
        assert.ok(main[0][2] > 1000 && main.at(-1)[6] < 0 && Math.hypot(main.at(-1)[4] - 2000, main.at(-1)[5] + 1000) < 1);
        for (let i = 1; i < main.length; i++) for (let c = 0; c < 3; c++) assert.equal(main[i][c], main[i - 1][4 + c], 'in one piece');
        assert.ok(twigs.every((t) => t[3] < 0.6 && t[7] < t[3] && t[6] > -40));
        // How far the way turns from one stretch to the next, looked at in long stretches and in short ones.
        for (const step of [4, 16]) {
            let turn = 0, k = 0;
            for (let i = step; i + step < main.length; i += step, k++) {
                const [p, q, r] = [main[i - step], main[i], main[i + step]], u = [0, 1, 2].map((c) => q[c] - p[c]), v = [0, 1, 2].map((c) => r[c] - q[c]);
                turn += Math.acos(Math.min(1, u.reduce((s, x, c) => s + x * v[c], 0) / Math.hypot(...u) / Math.hypot(...v))) * 57.3;
            }
            assert.ok(turn / k > 7 && turn / k < 40, `${turn / k}° over ${step} pieces`);
        }
    }
    const p = crooked(8, [0, 0, 0], [0, 0, 100], 0, () => 0.3);
    for (let i = 0; i <= 8; i++) assert.ok(Math.abs(p[i * 3 + 2] - i * 12.5) < 1e-9 && p[i * 3] === 0);
});

function storm(over = {}) {
    const group = new THREE.Group(), quad = new THREE.PlaneGeometry(2, 2), seen = [];
    const clouds = { uFlash: { value: new THREE.Vector4(0, 0, 0, 1) }, uFlashL: { value: new THREE.Vector3() }, uDisplay: { value: 1 } };
    const rain = { res: { value: new THREE.Vector2() }, depth: { value: null }, col: new THREE.Vector3(0.01, 0.01, 0.01), pass: { enabled: true, meshes: [], add(m) { this.meshes.push(m); } }, still() {} };
    const rc = { mood: null, covered: false, group, renderer: { getDrawingBufferSize: (v) => v.set(1280, 720) } };
    rc.invalidate = () => { rc.asked = (rc.asked ?? 0) + 1; };
    const s = createStorm(rc, { group, quad, seeds: new THREE.InstancedBufferAttribute(new Float32Array(4000 * 4), 4), clouds, rain, heaps: { base: 1 }, onFlash: (f) => seen.push(f), ...over });
    const camera = new THREE.PerspectiveCamera(), fi = { tMs: Date.UTC(2026, 6, 15, 14), simRate: 0, camera };
    const w = { code: 95, kind: 'past', windDeg: 240, windMs: 4, visM: 12000, rainMmH: 4 };
    let t = 10;
    const frame = (mean = true, dt = 1 / 30) => { t += dt; s.update(w, { lat: 48, lon: 12 }, fi); s.step(t); const a = s.begin(mean), flash = clouds.uFlash.value.x, m = group.children[0].material, bolt = m.visible ? m.uniforms.uBolt.value.x : 0; s.end(); return { a, flash, bolt, k: s.k, aside: s.aside }; };
    return { s, rc, rain, clouds, fi, w, seen, frame, step: (dt) => { t += dt; s.step(t); return s.k; } };
}
const FLASH = (over = {}) => Object.assign(createFlash(), { seed: 5, n: 2, t: new Float64Array([0, 0.15, 0, 0, 0]), a: new Float64Array([1, 0.7, 0, 0, 0]), x: 2, y: 1, km: 2.236, bolt: true, ends: 1 }, over);

test('a flash is drawn beside the mean, three frames a stroke, and is gone from every uniform once a frame is drawn', () => {
    const { s, clouds, rain, frame, step, seen } = storm(), sky = rain.col.clone();
    assert.deepEqual(frame(), { a: 1, flash: 0, bolt: 0, k: 0, aside: 0 });
    s.fire(FLASH());
    const f = [frame(), frame(), frame(), frame()];
    assert.deepEqual(f.map((x) => x.aside), [1, 1 / 2, 1 / 3, 0]);
    assert.ok(f.slice(0, 3).every((x) => x.flash === f[0].flash && x.flash > 0.1 && x.bolt === 1), 'always at its brightest: what shows of it is k');
    assert.ok(f[3].a === 0 && f[3].flash === 0, 'no more frames for the same picture');
    assert.ok(f[0].k === 1 && f[3].k < f[2].k && f[2].k < 1);
    assert.ok(clouds.uFlash.value.x === 0 && rain.col.equals(sky) && seen.length === 1);
    let up = 0, was = s.k;
    for (let i = 0; i < 90; i++) { const k = step(0.0125); if (k > was + 0.1) up++; was = k; }
    assert.ok(up === 1 && s.k === 0 && s.flash === null, 'the second stroke, and then night again');
});

test('where nothing is averaged the scene has the light of the moment, and the rain mixes nothing in', () => {
    const { s, frame } = storm();
    frame();
    s.fire(FLASH());
    const a = frame(false), b = frame(false);
    assert.ok(a.aside === 0 && a.k === 0 && b.k === 0 && a.flash > b.flash && b.flash > 0 && b.bolt < 1);
});

test('its light is bounded and cold; a flash in the cloud has no bolt and is no key light', () => {
    assert.ok(GLOW <= 0.5 && KEY <= 0.5, 'far from white');
    const { s, rc, frame } = storm(), keys = [];
    rc.mood = { k: 1, display: { value: 0.15 }, eyeM: 1.7, miss: { value: new THREE.Vector3() }, ground: { value: null }, strike: (f, d, key) => keys.push(key * 0.15), calm() { keys.push('calm'); }, expect() {} };
    frame();
    keys.length = 0;
    s.fire(FLASH({ bolt: false }));
    const cloud = frame();
    assert.ok(cloud.bolt === 0 && cloud.flash * 0.15 <= GLOW && cloud.flash * 0.15 > 0.1);
    assert.deepEqual(keys, [0, 'calm']);
    const near = storm(), far = storm();
    near.frame(); far.frame();
    near.s.fire(FLASH({ km: 1.5 })); far.s.fire(FLASH({ x: 9, y: 0, km: 9 }));
    assert.ok(near.frame().flash > 1.8 * far.frame().flash);
});

test('no storm, no flash: other weather, a running clock, a world that is to keep still', () => {
    for (const set of [(o) => { o.w.code = 82; }, (o) => { o.fi.simRate = 60; }, (o) => { o.fi.simRate = -3600; }]) {
        const o = storm();
        set(o);
        for (let i = 0; i < 40; i++) assert.equal(o.frame(true, 0.25).flash, 0);
        assert.ok(!o.s.on && !o.seen.length);
    }
    const still = storm({ lively: () => false });
    still.frame();
    assert.ok(!still.s.on);
    const o = storm();
    for (let i = 0; i < 60 * 30; i++) o.frame();
    assert.ok(o.seen.length >= 2 && o.seen.length <= 8 && o.s.on, `${o.seen.length} in a minute, though the clock stands`);
    assert.match(read('js/render/weather.js'), /if \(sample && !reducedMotion && !storm && isStorm\(sample\.code\)\) wantStorm\(\);/, 'loaded with the first storm only');
});

test('a mean that would begin with a flash waits for its end, and the flash is in the scene meanwhile', () => {
    const { s, rc, clouds, frame, step } = storm(), fresh = () => { step(1 / 30); const a = s.begin(false, true), lit = clouds.uFlash.value.x > 0; s.end(); return lit ? a : 0; };
    frame();
    s.fire(FLASH());
    assert.ok(s.burns && s.throws, 'due with the next frame');
    const a = fresh();
    assert.ok(a === 1 && s.k === 0 && s.aside === 0, 'nothing beside the mean of another view');
    let was = a, n = 0;
    while (s.burns && n++ < 60) { const l = fresh(); assert.ok(l <= 1 && s.k === 0); was = l; }
    assert.ok(n > 10 && was < 0.03 && !s.throws, `${n} ${was}`);
    for (let i = 0; i < 20; i++) frame();
    assert.ok(s.flash === null && rc.asked === 1, 'then one word, so that the mean has all its frames');
    s.fire(FLASH());
    for (let i = 0; i < 60; i++) frame();
    assert.equal(rc.asked, 1, 'none after one that had its own picture');
    assert.match(read('js/render/context.js'), /waits = !!jitter && !!flash\?\.burns && \(jitter\.weight >= 1 \|\| !postfx\.supersample\.samples\);\s*if \(waits\) \{ postfx\.supersample\.samples = 0; jitter = null; \}/);
});

test('however time is stepped, the light never rises more than three times in a second', () => {
    for (const [hop, every] of [[36e5, 1], [36e5, 0.5], [6e5, 1], [6e5, 0.1], [0, 1]]) {
        const { s, fi, w, clouds } = storm(), rises = [];
        let t = 10, low = 0, high = 0, up = false, next = t + every;
        for (; t < 10 + 1800; t += 1 / 60) {
            if (hop && t >= next) { fi.tMs += hop; next += every; }
            s.update(w, { lat: 48, lon: 12 }, fi); s.step(t);
            const l = s.begin(false), lit = clouds.uFlash.value.x > 0 ? l : 0;
            s.end();
            if (up) { if (lit > high) high = lit; else if (lit < high - 0.1) { up = false; low = lit; } } else if (lit < low) low = lit;
            else if (lit > low + 0.1) { up = true; high = lit; rises.push(t); }
        }
        let worst = 0;
        for (let i = 0; i < rises.length; i++) { let n = 1; while (i + n < rises.length && rises[i + n] - rises[i] <= 1) n++; worst = Math.max(worst, n); }
        assert.ok(rises.length > 20 && worst <= 3, `${worst} of ${rises.length}, ${hop / 6e4} min every ${every} s`);
    }
});

test('a storm that somebody asked for stands where he looks, also without surroundings while the clock runs, and during a real one', () => {
    const near = (live, was) => {
        let all = 0, seen = 0;
        for (let k = 0; k < 12; k++) {
            const o = storm(), dir = new THREE.Vector3(), t0 = Date.UTC(2026, 6, 15, k);
            // (Looks east: local x.)
            o.fi.camera.lookAt(1, 0, 0);
            o.fi.camera.updateMatrixWorld();
            o.fi.tMs = t0;
            const go = (n) => { for (let i = 0; i < n; i++) { if (live) o.fi.tMs += 1000 / 30; o.frame(); } };
            if (was) { go(60); }
            o.w.kind = 'imagined';
            go(150);
            o.seen.length = 0;
            go(30 * 110);
            for (const f of o.seen) { all++; dir.set(f.x, f.y, 0).normalize(); if (dir.x > Math.SQRT1_2) seen++; }
        }
        return seen / all;
    };
    for (const [live, was] of [[false, false], [true, false], [true, true]]) assert.ok(near(live, was) > 0.6, `${near(live, was)}`);
});

test('between two flashes a storm asks for no frames, and for one in time for the next', () => {
    const { s, w, frame, seen } = storm();
    let t = 10;
    const clock = mock.method(performance, 'now', () => t * 1000);
    w.rainMmH = 0;
    frame();
    const o = { lat: 48, lon: 12 }, fi = { tMs: Date.UTC(2026, 6, 15, 14), simRate: 0, camera: new THREE.PerspectiveCamera() };
    let drawn = 0, ticks = 0, late = 0;
    for (; t < 10 + 600; t += 1 / 60, ticks++) {
        if (!s.stirs) continue;
        drawn++;
        const n = seen.length;
        s.update(w, o, fi); s.step(t); s.begin(true); s.end();
        if (seen.length > n) late = Math.max(late, levelAt(s.flash, 0) < 0.3 ? 1 : 0);
    }
    clock.mock.restore();
    assert.ok(seen.length >= 20 && seen.length <= 80 && !late, `${seen.length} flashes in ten minutes`);
    assert.ok(drawn / ticks < 0.25, `${drawn} of ${ticks}`);
    assert.match(read('js/render/rainfall.js'), /get falls\(\) \{ return rain\.on && \(over\.visible \|\| snow\.visible \|\| rain\.flash\?\.stirs === true\); \}/);
    assert.match(read('js/render/weather.js'), /get animating\(\) \{ return fall\.visible && rain\.falls; \}/);
    assert.match(read('js/render/context.js'), /if \(!rain\?\.falls \|\|/);
});

test('a bolt stands before the hills behind it: over the land, tested against its depth', () => {
    const { s, rc, frame } = storm(), order = () => { let b; rc.group.traverse((m) => { if (m.name === 'storm.bolt') b = m; }); return [b.renderOrder, b.material.depthTest]; };
    frame();
    assert.deepEqual(order(), [-51, false], 'no surroundings: the ground hides it below the horizon');
    rc.covered = true;
    frame();
    const [at, tested] = order();
    assert.ok(tested && at > -46.8 && at < -46.5, 'after houses, trees, water and lamps');
    assert.ok(!s.burns);
    // (While it burns the atlas is its own: the Sun's is not drawn between its strokes.)
    assert.match(read('js/render/scenery.js'), /if \(!jobs\.length && !rc\.rain\?\.flash\?\.throws\) \{[^}]{0,120}if \(!shadows\.update\([^;]+shadows\.sway\([^;]*\);\s+\}/);
});

test('the bloom of a flash fades with it in the frames of the rain', () => {
    assert.match(read('js/render/postfx.js'), /const fades = !!bloomPass && !!p\.mean\?\.lit && p\.flash\?\.k > 0;\s*p\.glow = fades \? null : [^;]*;\s*p\.render\(renderer, null, p\.from\);\s*p\.glow = null;\s*if \(fades\) bloomPass\.render\(/);
});

test('the mean waits while a flash has a picture of its own', () => {
    const p = new SupersamplePass(THREE.HalfFloatType), at = [];
    p.composer = {};
    let target = null;
    const r = { autoClear: true, setRenderTarget(t) { target = t; }, render(m) { at.push([m.material.name, target?.texture?.name ?? 'pic', m.material.uniforms.uWeight?.value]); } };
    const pic = { width: 64, height: 32, texture: { name: 'pic' } };
    p.setSize(64, 32);
    p.render(r, null, pic);
    p.weight = 0.5;
    p.render(r, null, pic);
    p.aside = 1; p.render(r, null, pic);
    p.aside = 0.5; p.render(r, null, pic);
    assert.equal(p.samples, 2);
    p.aside = 0; p.render(r, null, pic);
    assert.deepEqual(at.filter((a) => a[0] === 'supersample.blend').map((a) => [a[1], a[2]]), [['supersample.history', 1], ['supersample.history', 0.5], ['supersample.lit', 1], ['supersample.lit', 0.5], ['supersample.history', 0.5]]);
    // Begun anew while the sampler counts on: its frames still count alike.
    p.samples = 0; at.length = 0;
    for (const w of [0.2, 0.2, 0.2]) { p.weight = w; p.render(r, null, pic); }
    assert.deepEqual(at.filter((a) => a[0] === 'supersample.blend').map((a) => a[2]), [1, 1 / 2, 1 / 3]);
    assert.ok(p.lit);
    assert.equal(p.composer.readBuffer.texture.name, 'supersample.history', 'the passes after it read the mean where it stands, flash or no');
    p.dropLit();
    assert.equal(p.lit, null);
    assert.match(read('js/render/rainfall.js'), /c\.uLit\.value = c\.tLit\.value && this\.flash \? this\.flash\.k : 0;/);
    assert.match(read('js/render/context.js'), /flash\?\.begin\(!!jitter, waits\) === 0 && postfx\.renderRain\(shows\)[\s\S]*finally \{\s*flash\?\.end\(\);/);
});

test('fragments of the storm end as all do; a bolt is at least a pixel and at most a few wide', () => {
    for (const f of [S.BOLT_FRAG, S.HAIL_FRAG]) assert.match(f, /#include <tonemapping_fragment>\s*#include <colorspace_fragment>\s*}\s*$/);
    assert.match(S.BOLT_VERT, /wide = clamp\(px, 1\.0, 4\.5\) \* fine/);
    assert.match(read('js/render/storm.js'), /blendEquation: THREE\.MaxEquation/);
});

// ---- the rainbow ----------------------------------------------------------------------------------

/** bow() at an angle from the antisolar point, without the rain's curtains (the same arithmetic). */
function bow(a) {
    const n = (re) => re.exec(BOW_CHUNK).slice(1).map(Number), step = (lo, hi, x) => { const t = Math.min(1, Math.max(0, (x - lo) / (hi - lo))); return t * t * (3 - 2 * t); };
    const c1 = n(/one = lobes\(a - vec3\(([\d.]+), ([\d.]+), ([\d.]+)\)/), c2 = n(/two = lobes\(a - vec3\(([\d.]+), ([\d.]+), ([\d.]+)\)/), i1 = n(/one = lobes\([^;]*?\), vec3\(([\d.]+), ([\d.]+), ([\d.]+)\), vec3\(0\.38\)/);
    const o2 = n(/two = lobes\([^;]*vec3\(0\.60\), vec3\(([\d.]+), ([\d.]+), ([\d.]+)\)\);/), lobe = (x, inward, out) => Math.exp(-((x / (x <= 0 ? inward : out)) ** 2));
    const one = c1.map((c, k) => lobe(a - c, i1[k], 0.38)), two = c2.map((c, k) => lobe(a - c, 0.60, o2[k]));
    one[0] += 0.22 * one[2] * (1 - step(40.6, 41.1, a));
    const all = (0.10 + 0.07 * a / 42) * (1 - step(41.4, 42.2, a)) + 0.045 * step(51.5, 53, a) * (1 - step(53.5, 57, a));
    return one.map((v, k) => v + 0.40 * two[k] + all);
}
const lum = (c) => 0.3 * c[0] + 0.46 * c[1] + 0.24 * c[2];
/** The angle where channel k is strongest between two others. */
const peak = (k, from, to) => { let best = from, most = -1; for (let a = from; a <= to; a += 0.01) if (bow(a)[k] > most) { most = bow(a)[k]; best = a; } return best; };

test('the first bow is red outside at 42.4°, violet inside at 40.6°; the second the other way round at 50.4° to 53.5° and fainter', () => {
    const [r, g, b] = [0, 1, 2].map((k) => peak(k, 39, 44)), [r2, g2, b2] = [0, 1, 2].map((k) => peak(k, 48, 56));
    assert.ok(r > g && g > b && r > 41.9 && r < 42.4 && b > 40.6 && b < 41.2, `${r} ${g} ${b}`);
    assert.ok(r2 < g2 && g2 < b2 && r2 > 50.4 && r2 < 51.2 && b2 > 52.4 && b2 < 53.5, `${r2} ${g2} ${b2}`);
    // Soft: red is half gone at 42.4°, and nowhere is one colour alone but at the rims.
    assert.ok(bow(42.42)[0] > 0.3 && bow(42.42)[0] < 0.75 && bow(43)[0] < 0.02);
    const most = Math.max(...[...Array(50)].map((_, i) => lum(bow(40 + i * 0.06)))), second = Math.max(...[...Array(80)].map((_, i) => lum(bow(50 + i * 0.06))));
    assert.ok(second / most > 0.3 && second / most < 0.5, `${second / most}`);
    // Alexander's dark band between them, and the sky within the first a little brighter than without.
    for (let a = 43.2; a < 49; a += 0.2) assert.ok(lum(bow(a)) < 0.004, `${a}`);
    assert.ok(lum(bow(30)) > 0.1 && lum(bow(30)) < 0.25 && lum(bow(56)) < 0.05);
});

test('a bow needs rain and the Sun on it at once', () => {
    const W = { rainMmH: 2, code: 80 };
    assert.ok(bowAt(W, 15, 0) > 0.9);
    assert.equal(bowAt({ rainMmH: 0, code: 2 }, 15, 0), 0);
    assert.equal(bowAt(W, 15, 1), 0, 'the Sun is behind a cloud');
    assert.equal(bowAt(W, -2, 0), 0, 'it has set');
    assert.ok(bowAt({ rainMmH: 0, code: 81 }, 15, 0) > 0.4, 'a shower\'s edge');
    assert.ok(bowAt(W, 15, 0.5) < 0.5 && bowAt({ rainMmH: 25, code: 82 }, 15, 0) < 0.5, 'half hidden; and drowned in a downpour');
});

test('it stands before what is far, not before what is near, and a mirror has that of the mirrored ray', () => {
    const air = read('js/render/air.js');
    const far = Number(/exp\(-dist \/ ([\d.]+)\)/.exec(BOW_CHUNK)[1]);
    assert.ok(1 - Math.exp(-15 / far) < 0.06 && 1 - Math.exp(-1500 / far) > 0.95);
    assert.ok(air.indexOf('c = sheets(c, vUv') < air.indexOf('c += bow(e, uUpV, metres(vUv) * length(ray))'));
    assert.match(air, /if \(uBow\.w > 0\.0\) add \+= bow\(D, uUpV, metres\(at\) > 9e5 \? 1e5 : t\) \* mirrorK/);
    assert.match(read('js/render/weather.js'), /cam\.layers\.mask === 1 << PROBE_LAYER \|\| !\(wets\(\) && rc\.rains\)/, 'in the clouds\' dome only for the light probe, or without that pass');
});

test('a context lost in the middle of a frame leaves neither its target nor the clearing off behind; a flash before there is a place costs nothing', () => {
    const src = (f) => fs.readFileSync(new URL(`../js/render/${f}`, import.meta.url), 'utf8'), context = src('context.js');
    assert.match(context, /function settle\(\) \{\s+renderer\.setRenderTarget\(null\);\s+renderer\.autoClear = clears;/);
    assert.match(context, /const onLost = [\s\S]{0,160}settle\(\);/);
    // (Before the new post chain, and whatever draws into it.)
    assert.match(context, /const onRestored = [\s\S]{0,330}settle\(\);\s+ensurePostFx\(\);/);
    assert.match(src('scenery.js'), /function strike\(flash, dir, key\) \{\s+if \(!mood\.east\) return;/);
});
