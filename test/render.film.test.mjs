// The surroundings' film where there is no post chain (js/render/film.js), and how a new place is put in (js/render/scenery.js).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { register } from 'node:module';

register('./helpers/three-hooks.mjs', import.meta.url);
const THREE = await import('three');
const { FILM, installFilm, setFilm } = await import('../js/render/film.js');

const read = (p) => fs.readFileSync(new URL(`../js/${p}`, import.meta.url), 'utf8');

test('the film sits in three\'s own place for a custom curve, once, and is ACES until a place is on screen', () => {
    assert.equal(installFilm(), THREE.CustomToneMapping);
    installFilm();
    const c = THREE.ShaderChunk.tonemapping_pars_fragment;
    assert.equal(c.split('uniform vec4 uFilmA').length, 2);
    assert.match(c, /if \(uFilmA\.w <= 0\.0\) return ACESFilmicToneMapping\(color\);/);
    assert.ok(c.indexOf('vec3 ACESFilmicToneMapping') < c.indexOf('CustomToneMapping'), 'defined before it is called');
    assert.equal(FILM.uFilmA.value.w, 0);
    setFilm({ k: 0.5, shadow: new THREE.Vector3(0.8, 0.9, 1.2), light: new THREE.Vector3(1.1, 1, 0.9), sat: 1.3, lift: new THREE.Vector3(0.002, 0.003, 0.009), noon: 0.7 });
    assert.deepEqual(FILM.uFilmA.value.toArray(), [0.8, 0.9, 1.2, 0.5]);
    assert.deepEqual(FILM.uFilmB.value.toArray(), [1.1, 1, 0.9, 1.3]);
    assert.deepEqual(FILM.uFilmC.value.toArray(), [0.002, 0.003, 0.009, 0.7]);
    setFilm(null);
    assert.equal(FILM.uFilmA.value.w, 0, 'the final pass grades, or nothing does');
});

test('two colours of light by day: the cream goes to what the Sun lights, the sky and the shade keep their blue', () => {
    const film = read('render/film.js'), post = read('render/postfx.js');
    const [, most, a, b] = film.match(/return 1\.0 - ([\d.]+) \* noon \* smoothstep\(([\d.]+), ([\d.]+), \(c\.b - c\.r\) \/ max\(c\.b, 1e-4\)\)/).map(Number);
    const cream = (c, noon) => { const t = Math.min(1, Math.max(0, ((c[2] - c[0]) / Math.max(c[2], 1e-4) - a) / (b - a))); return 1 - most * noon * t * t * (3 - 2 * t); };
    assert.equal(cream([0.9, 0.8, 0.6], 1), 1, 'a sunlit wall');
    assert.ok(cream([0.12, 0.35, 0.75], 1) < 0.25, 'the sky');
    assert.equal(cream([0.12, 0.35, 0.75], 0), 1, 'nothing of it with a low Sun');
    // Both ways to the screen, and the function only once in a program that has three's chunk.
    assert.match(film, /\$\{CREAM_CHUNK\}vec3 CustomToneMapping/);
    assert.match(post, /#ifndef TONE_MAPPING\n\$\{CREAM_CHUNK\}#endif/);
    for (const s of [film, post]) assert.match(s, /creamOf\(c(olor)?, uFilmC\.w\)|creamOf\(c, uNoon\)/);
});

test('everything of the sky view that draws straight to the canvas shares the grade', () => {
    for (const p of ['render/ground.js', 'render/weather.js']) assert.match(read(p), /\.\.\.FILM/, p);
    assert.match(read('render/ground.js'), /Object\.assign\(su, sg, FILM\)/, 'the sky dome');
    assert.match(read('render/context.js'), /setFilm\(postfx \? null : m\)/);
});

test('a new place keeps its own jobs when it takes over, so its town and its plants come too', () => {
    const s = read('render/scenery.js');
    const change = s.slice(s.indexOf('function install('), s.indexOf('const castersOf'));
    assert.match(change, /leave\(old\);\n\s+\}\n\s+for \(const m of p\.made\) group\.add\(m\);/);
    assert.equal(change.split('drop()').length, 2, 'only what was overtaken is dropped, before its own jobs are written down');
    assert.match(change, /p\.parts\.flatMap\(\(q, i\) => \(q \? \[[^\n]*q\.take\(\)\] : \[\(\) => parts\[i\]\.clear\(\)\]\)\)/);
});

test('shadows are drawn again when the leaves have their picture and when the season changes', () => {
    assert.match(read('render/scenery.js'), /recast\(\) \{ shadows\.redo\(\); light\.nudge\(\); \}/);
    assert.equal(read('render/flora.js').split('kit.recast?.()').length, 3);
});

// The final pass on light measured round the Sun over the open sea (from its centre outwards; the hour's tint and saturation).
const SUN = {
    'high, clear': [[1.101, 1, 0.86], 1.32, [[14.4, 12.79, 10.29], [12.76, 11.39, 9.27], [3.8, 3.7, 3.68], [2.89, 2.91, 3.09], [2.34, 2.42, 2.67], [1.76, 1.89, 2.19], [0.75, 0.91, 1.27]]],
    'high, hazy': [[1.101, 1, 0.86], 1.32, [[10.34, 9.36, 7.86], [9.25, 8.42, 7.18], [3.63, 3.59, 3.65], [3.03, 3.07, 3.25], [2.15, 2.26, 2.54], [0.96, 1.13, 1.51]]],
    '10°': [[1.166, 0.981, 0.766], 1.377, [[10.06, 7.16, 4.14], [7.93, 5.87, 3.73], [4.75, 3.96, 3.11], [4.42, 3.76, 3.04], [3.93, 3.43, 2.84], [2.58, 2.22, 1.77]]],
    '6°': [[1.17, 0.978, 0.76], 1.37, [[6.7, 3.47, 1.19], [4.78, 2.59, 1.04], [2.74, 1.65, 0.85], [2.16, 1.35, 0.75], [1.79, 1.14, 0.65], [1.39, 0.9, 0.52]]],
    '3°': [[1.17, 0.972, 0.76], 1.348, [[2.05, 0.75, 0.23], [1.87, 0.69, 0.23], [1.63, 0.62, 0.21], [1.31, 0.51, 0.19], [0.96, 0.42, 0.2]]],
};
test('the Sun is never shown darker than its own glare, and ordinary colours keep their hue', () => {
    const film = read('render/film.js'), post = read('render/postfx.js');
    const [, hue, knee] = film.match(/\/ top\), ([\d.]+) \/ \(1\.0 \+ top \* top \/ ([\d.]+)\)\), vec3\(0\.992\)\);\n\}\n`;/).map(Number);
    const [, floor, a, b] = post.match(/mix\(vec3\(l\), c, uSat\), c \* ([\d.]+) \* smoothstep\(([\d.]+), ([\d.]+), l\)\)/).map(Number);
    const lum = (c) => 0.2126 * c[0] + 0.7152 * c[1] + 0.0722 * c[2], step = (x) => { const t = Math.min(1, Math.max(0, (x - a) / (b - a))); return t * t * (3 - 2 * t); };
    const shown = (c0, tint, sat, share = (top) => hue / (1 + top * top / knee), least = floor) => {
        const l0 = lum(c0), g = c0.map((v, i) => Math.max(l0 + (v - l0) * sat, v * least * step(l0), 1e-6) * tint[i]), l = lum(g);
        const c = g.map((v) => 0.18 * (v / 0.18) ** 1.12 * (l / 0.18) ** 0.14), each = c.map((v) => (1 - Math.exp(-1.45 * v)) * v / (v + 0.01)), top = Math.max(...c), k = Math.max(...each) / top;
        return each.map((v, i) => Math.min(v + (c[i] * k - v) * share(top), 0.992));
    };
    for (const [name, [tint, sat, rings]] of Object.entries(SUN)) {
        const L = rings.map((c) => lum(shown(c, tint, sat)));
        for (let i = 1; i < L.length; i++) assert.ok(L[0] >= L[i] - 0.005, `${name}: the centre ${L[0].toFixed(3)}, ring ${i} ${L[i].toFixed(3)}`);
    }
    const was = SUN['high, clear'], before = was[2].map((c) => lum(shown(c, was[0], was[1], () => 0.5, 0)));
    assert.ok(before[0] < Math.max(...before) - 0.05, 'the measure sees the spot there used to be');
    for (const c of [[0.05, 0.1, 0.2], [0.3, 0.45, 0.8], [0.8, 0.3, 0.1], [0.6, 0.06, 0.05], [0.05, 0.4, 0.08]]) {
        const [x, y] = [shown(c, was[0], 1.35), shown(c, was[0], 1.35, () => 0.5, 0)];
        x.forEach((v, i) => assert.ok(Math.abs(v - y[i]) < 0.004, `${c} stays as it was`));
    }
});
