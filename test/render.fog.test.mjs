// The fog of the sky view: its own light, its banks (js/render/shaders/fog.glsl.js) and what keeps both out of every other weather.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { FOG_LIGHT_CHUNK, BANKS_CHUNK } from '../js/render/shaders/fog.glsl.js';
import { LOOKS, weigh, lookAt, createLook } from '../js/render/moods.js';

const read = (p) => readFileSync(new URL(`../${p}`, import.meta.url), 'utf8');
const scenery = read('js/render/scenery.js'), air = read('js/render/air.js'), ground = read('js/render/shaders/ground.glsl.js'), glsl = read('js/render/shaders/scenery.glsl.js');
const W = { visM: 20000, humidity: 0.6, low: 0, mid: 0, high: 0, rainMmH: 0, snowCmH: 0, snowDepthM: 0, tempC: 15, wet: 0 };

test('what was measured says how far one sees: 90 m, 220 m and 900 m are three fogs', () => {
    const seen = (visM) => { const k = weigh({ ...W, visM, humidity: 1 }, {}), l = lookAt(k, 25, createLook()); return 1 / (l.mist * (2.6 / visM - 1 / 4000)); };
    const [a, b, c] = [90, 220, 900].map(seen);
    assert.ok(a < 25 && b > 1.8 * a && c > 3 * b, `${a.toFixed(0)}, ${b.toFixed(0)}, ${c.toFixed(0)} m for the light to fall to a third`);
    assert.ok(3 * b > 60 && 3 * b < 150, 'at 220 m the houses are gone within 60 to 150 m');
});

test('fog is dark, has no Sun in it, and is darker overhead than along the street', () => {
    assert.ok(LOOKS.fog.day.sun <= 0.1 && LOOKS.fog.day.expo < 0.7 && Math.max(...LOOKS.fog.day.sky) < 0.6);
    const [up, down] = [...FOG_LIGHT_CHUNK.matchAll(/vec3\(([\d.]+), ([\d.]+), ([\d.]+)\)/g)].map((m) => m.slice(1).map(Number));
    assert.ok(up.every((v) => v < 0.5) && down.every((v) => v < 0.6), 'a low lid');
    assert.match(scenery, /mood\.beam\.multiplyScalar\(1 - fogK\);/);
});

test('one light for all that looks into the fog, and none of it in other weather', () => {
    assert.match(ground, /return mix\(c, fogLight\(dot\(d, uUp\)\), uFogL\.a\) \+ uFlash\.rgb \*/, 'what a window mirrors and the far land fades into');
    assert.match(ground, /if \(uFogL\.a < 1\.0\) c = hazeLight\(d\);\n\s+if \(uFogL\.a > 0\.0\)/);
    assert.match(air, /if \(uFog\.x > 0\.0\) \{/, 'no banks, no march');
    assert.match(scenery, /const share = on && f\.map\?\.value \? uFogL\.value\.w \* mood\.k \* smooth\(0, 1, Math\.max\(gathered, 0\.02\)\) : 0;/);
    assert.match(scenery, /gathered = !on \? 0 : reducedMotion \? 1 : Math\.min\(1, gathered \+ dt \/ 0\.6\);/, 'they gather after the way down, not in its last frame');
    assert.match(scenery, /const fogK = weights\.fog \* /);
    for (const w of [{}, { low: 1, mid: 1 }, { rainMmH: 9, wet: 1, visM: 4000, low: 1 }, { snowDepthM: 0.4, tempC: -9, visM: 1800 }]) assert.equal(weigh({ ...W, ...w }, {}).fog, 0);
});

test('the banks drift only while things may move, in real seconds', () => {
    assert.match(scenery, /if \(!reducedMotion\) f\.gone\.set\(/);
    assert.match(scenery, /mood\.fog\.thick > 0 \|\| /, 'they ask for frames through `alive`, which the loop gates');
    assert.match(scenery, /drift\(fi\.timeS \|\| 0, /);
});

test('the shaders are whole', () => {
    for (const s of [FOG_LIGHT_CHUNK, BANKS_CHUNK]) for (const [a, b] of ['{}', '()']) assert.equal(s.split(a).length, s.split(b).length);
    // One window high up, not a lit front: every other goes nearly dark, and this one is out now and then.
    assert.match(glsl, /if \(!front\) some \*= 1\.0 - 0\.95 \* uFogL\.a;/);
    assert.match(glsl, /step\(0\.22, fract\(floor\(uSignal\) \/ 41\.0 \+ who \* 9\.0\)\)/);
});
