// The light between near things (js/render/ambient.js): it shades the soft light alone, comes only with high and max, and needs no frame before.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';

const read = (p) => fs.readFileSync(new URL(`../${p}`, import.meta.url), 'utf8');
const src = read('js/render/ambient.js'), air = read('js/render/air.js'), scenery = read('js/render/shaders/scenery.glsl.js');

test('the soft share of a pixel survives in the alpha, apart from what mirrors and from the leaves', () => {
    const [a, b] = /float softAlpha\(float s\) \{ return ([\d.]+) - ([\d.]+) \* s; \}/.exec(scenery).slice(1).map(Number);
    const [lo, hi, a2, b2] = /if \(a > ([\d.]+) && a < ([\d.]+)\) return clamp\(\(([\d.]+) - a\) \/ ([\d.]+), 0\.0, 1\.0\);/.exec(scenery).slice(1).map(Number);
    assert.deepEqual([a, b], [a2, b2]);
    for (const s of [0, 0.3, 1]) { const x = a - b * s; assert.ok(x > lo && x < hi, `${x}`); assert.ok(Math.abs((a - x) / b - s) < 1e-9); }
    // (Half floats step by 1/1024 above 1: a hundred shades and more.)
    assert.ok(b * 1024 > 100);
    // What mirrors keeps its alpha below 1, and what tells nothing counts as not told.
    assert.match(scenery, /uOpaque <= 0\.5 \? A : mirrorK > 0\.004 \? 1\.0 - clamp\(mirrorK \* clear, 0\.0, 0\.98\) : softAlpha\(soft \* clear\)/);
    // Both go in the air before them, and in the mist a place arrives in, or water would shine through it.
    assert.match(scenery, /float clear = exp\(-low - haze\);[\s\S]{0,500}?c = mix\([^;]+, c, come\);\s+clear \*= come;/);
    assert.ok(lo > 1 && a - b > lo);
    // Every solid surface says what of its light is hard before its air is laid on.
    for (const [file, n] of [['scenery', 2], ['town', 1], ['flora', 1]]) assert.ok([...read(`js/render/shaders/${file}.glsl.js`).matchAll(/^ {4}harden\(/gm)].length >= n, file);
});

test('only high and max have it, the air pass then leaves its own shade out, and what hides light gives some back', () => {
    const looks = /const LOOKS = \{([^\n]*)\};/.exec(src)[1];
    assert.match(looks, /high: \[\d, \d, 0\], max: \[\d, \d, 1\]/);
    assert.doesNotMatch(looks, /low|medium/);
    assert.match(air, /if \(this\._near\) this\._airMat\.defines\.AO_TAPS = 0;/);
    assert.match(air, /c = nearby\(c, own\.a, metres\(vUv\)\);[\s\S]*c = c \* a\.a \+ a\.rgb;/, 'before the air lies over it');
    assert.match(src, /max\(1\.0 - \([^)]*\) \* hidden, 0\.12\) \+ light/, 'no corner is black');
    assert.match(src, /if \(uNearby\.w <= 0\.0 \|\| w > 1e5\) return c;/, 'the sky stays as it is');
});

test('the directions repeat every four pixels, and the filter is exactly the mean over them', () => {
    const k = [0.5, 1, 1, 1, 0.5];
    assert.match(src, /\(abs\(x\) == 2 \? 0\.5 : 1\.0\) \* \(abs\(y\) == 2 \? 0\.5 : 1\.0\)/);
    const turn = (x, y) => ((((x + y) & 3) << 2) + (x & 3)) / 16, want = 7.5 / 16;
    for (let y0 = 0; y0 < 4; y0++) for (let x0 = 0; x0 < 4; x0++) {
        let sum = 0, all = 0;
        k.forEach((ky, j) => k.forEach((kx, i) => { sum += kx * ky * turn(x0 + i, y0 + j); all += kx * ky; }));
        assert.ok(Math.abs(sum / all - want) < 1e-9);
    }
    assert.match(src, /float turn = fract\(float\(\(\(\(px\.x \+ px\.y\) & 3\) << 2\) \+ \(px\.x & 3\)\) \/ 16\.0 \+ uSeed\)/);
});

test('a flat square lies in nobody\'s shade; a wall takes about half the sky from its foot', () => {
    // The sectors of LOOK_FRAG: angles from the eye's ray in one half circle, n how far the surface leans in it.
    const bit = (f, n) => { const l = Math.hypot(...f) || 1, x = f[0] / l, y = f[1] / l; return x * n[0] + y * n[1] < 0 ? (x >= 0 ? 1 : 0) : 0.5 + 0.5 * (x * n[1] - y * n[0]); };
    const hidden = (points, n) => {
        const full = new Set();
        for (const p of points) {
            const far = Math.hypot(...p), back = [p[0], p[1] - Math.min(0.12 + 0.45 * far, 0.9)], a = bit(p, n), b = bit(back, n);
            for (let i = Math.floor(Math.min(a, b) * 32 + 0.5); i < Math.floor(Math.max(a, b) * 32 + 0.5); i++) full.add(i);
        }
        return full.size / 32;
    };
    // (Looked at from 30° above the ground: the eye's ray is (0, 1), the ground's normal leans away from it.)
    const lean = Math.PI / 3, n = [Math.sin(lean), Math.cos(lean)], along = [Math.cos(lean), -Math.sin(lean)];
    const at = (g, h) => [along[0] * g + n[0] * h, along[1] * g + n[1] * h], steps = [...Array(24)].map((_, i) => 0.05 + 0.1 * i);
    assert.ok(hidden([...steps, ...steps.map((s) => -s)].map((s) => at(s, 0)), n) <= 1 / 32);
    const wall = hidden([...steps.map((s) => at(-s, 0)), ...steps.map((h) => at(0.05, h))], n);
    assert.ok(wall > 0.35 && wall < 0.65, `${wall}`);
});
