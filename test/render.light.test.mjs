// The light of the sky view's real surroundings: cached sun shadows (js/render/sunshadow.js), the hills' own
// horizon (js/geo/scenery.js hillMap), light probes (js/render/irradiance.js) and the street texture.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { HILLS, hillMap, hillV } from '../js/geo/scenery.js';
import { DETAIL_N, detailTile } from '../js/geo/detail.js';

const read = (p) => fs.readFileSync(new URL(`../${p}`, import.meta.url), 'utf8');
const glsl = read('js/render/shaders/scenery.glsl.js'), shadow = read('js/render/sunshadow.js'), probes = read('js/render/irradiance.js'), scenery = read('js/render/scenery.js');

/** A polar terrain (as geo/scenery.js terrainMesh lays it out) with heights h(e, n). */
function terrain(h) {
    const A = 240, radii = [0, 1];
    for (let r = 1; r < 105000;) radii.push(r *= r < 300 ? 1.2 : 1.04);
    const K = radii.length, pos = new Float32Array(A * K * 3), normal = new Int8Array(A * K * 4);
    for (let k = 0; k < K; k++) {
        for (let a = 0; a < A; a++) {
            const z = a / A * 2 * Math.PI, e = Math.sin(z) * radii[k], n = Math.cos(z) * radii[k];
            pos.set([e, n, h(e, n)], 3 * (k * A + a));
        }
    }
    return { mesh: { pos, normal, A, K }, radii };
}

test('the hill map knows how high the mountains stand from every spot', () => {
    const { mesh, radii } = terrain((e, n) => 800 * Math.exp(-(((n - 4000) / 500) ** 2)));    // a ridge 4 km north
    const map = hillMap(mesh, radii);
    const at = (az, r, dir) => {
        const i = Math.floor(az / 360 * HILLS.az), j = Math.floor(hillV(r) * HILLS.r), d = Math.floor(dir / 360 * HILLS.dir);
        return (map[(d * HILLS.r + j) * HILLS.az + i] / 255) ** 2 * HILLS.mostDeg;
    };
    assert.equal(map.length, HILLS.az * HILLS.r * HILLS.dir);
    const seen = at(1, 60, 1);
    assert.ok(seen > 9 && seen < 14, `11.3° from the viewer, got ${seen}`);
    assert.ok(at(1, 60, 181) < 1, 'nothing behind the back');
    assert.ok(at(1, 2000, 1) > 18, 'higher from closer');
    assert.ok(at(1, 4000, 1) < 4 && at(1, 9000, 181) > 5, 'free on the crest, shaded beyond it');
    assert.ok(mesh.normal[3] > 115, 'the viewer sees most of the sky');
    const { mesh: plain, radii: r2 } = terrain(() => 0);
    assert.ok(hillMap(plain, r2).every((v) => v === 0) && plain.normal[3] === 127, 'a plain hides nothing');
});

test('the hill map\'s shape is the same in the shader', () => {
    assert.ok(Math.abs(Math.log2(1 + HILLS.far / HILLS.near) - Number(glsl.match(/length\(p\.xy\) \/ 40\.0, 1\.0\)\) \/ ([\d.]+);/)[1])) < 1e-3);
    assert.ok(glsl.includes(`h = h * h * ${HILLS.mostDeg}.0;`));
});

test('shadows are drawn when the light has moved, not every frame, and from the same vertex shader', () => {
    assert.match(shadow, /if \(!now\.stale && Math\.acos\(Math\.min\(1, now\.S\.dot\(dir\)\)\) \* 57\.2958 < /);
    assert.match(shadow, /vertexShader: from\.vertexShader/);
    assert.match(shadow, /defines: \{ \.\.\.from\.defines, CAST: '' \}/);
    assert.match(glsl, /#ifdef CAST[\s\S]*return uCast \* vec4\(p, 1\.0\);/);
    const range = Number(shadow.match(/CAST_RANGE = (\d+)/)[1]);
    assert.ok(glsl.includes(`+ ${range}.0;`) && glsl.includes(`/ ${2 * range}.0, edge`), 'one depth range on both sides');
});

test('the light probes: one grid on both sides, a few passes after a change, then rest', () => {
    const n = Number(glsl.match(/export const GI_N = (\d+), GI_LAYERS = (\d+), GI_BOX = (\d+)/)[1]);
    assert.ok(glsl.includes(`const int GI_N = ${n}, GI_LAYERS = 6;`) && glsl.includes('const float GI_BOX = 240.0;'));
    assert.match(probes, /s\.active = s\.pass < PASSES\[tier\];/);
    assert.match(probes, /if \(!s\.active\) return false;/);
    assert.match(scenery, /if \(light\.update\(\)\) rc\.invalidate\(\);/);
    // The layers' heights: 3·2^i − 2 m above the ground, and the look-up is its inverse.
    assert.ok(probes.includes('3.0 * exp2(float(layer)) - 2.0') && glsl.includes('+ 2.0) / 3.0, 1.0))'));
});

test('the street texture repeats without a seam and is mostly whole asphalt', () => {
    const a = detailTile(), N = DETAIL_N;
    assert.equal(a.length, N * N * 4);
    let seam = 0, inside = 0, cracked = 0;
    for (let i = 0; i < N; i++) {
        seam += Math.abs(a[4 * (i * N) + 1] - a[4 * (i * N + N - 1) + 1]);
        inside += Math.abs(a[4 * (i * N + 200) + 1] - a[4 * (i * N + 199) + 1]);
    }
    for (let i = 0; i < N * N; i++) if (a[4 * i + 2] < 128) cracked++;
    assert.ok(seam < 3 * inside + N, `${seam} across the border, ${inside} inside`);
    assert.ok(cracked / (N * N) < 0.04 && cracked > 0, `${(100 * cracked / N / N).toFixed(1)} % cracked`);
});

test('light rain wets and does not flood: water stands only from uPool on, first in a few low spots, never all over', () => {
    const line = glsl.match(/float lip = ([\d.]+) - ([\d.]+) \* smoothstep\(0\.0, 1\.0, uPool\) \+ ([\d.]+) \* \(1\.0 - smoothstep\(0\.05, 0\.2, uPool\)\);/).slice(1).map(Number);
    const step = (a, b, x) => { const t = Math.min(1, Math.max(0, (x - a) / (b - a))); return t * t * (3 - 2 * t); }, lip = (p) => line[0] - line[1] * step(0, 1, p) + line[2] * (1 - step(0.05, 0.2, p));
    // How low the ground lies, as the shader reads it from the street texture.
    assert.ok(glsl.includes('float low = d3.g * 0.6 + d2.g * 0.4 + close *'));
    const a = detailTile(), N = DETAIL_N, g = (u, v) => a[4 * ((Math.floor(v * N) & (N - 1)) * N + (Math.floor(u * N) & (N - 1))) + 1] / 255, low = [];
    for (let i = 0; i < 40000; i++) { const x = (i * 0.754877) % 1 * 244, y = (i * 0.569840) % 1 * 244; low.push(0.6 * g(x / 61 + 0.71, y / 61 + 0.71) + 0.4 * g(y / 9.7 + 0.37, x / 9.7 + 0.37)); }
    const share = (p) => low.filter((v) => v > lip(p)).length / low.length;
    assert.ok(lip(0.02) > 1, 'light rain: none, not even in the gutter');
    assert.ok(share(0.3) > 0.001 && share(0.3) < 0.06, `after a shower ${(100 * share(0.3)).toFixed(1)} %`);
    assert.ok(share(0.7) > 0.05 && share(1) < 0.45, `after hours ${(100 * share(0.7)).toFixed(0)} to ${(100 * share(1)).toFixed(0)} %`);
});

test('what drinks rain turns dark: paving and asphalt to under half, leaves and glazed tiles hardly', () => {
    const keep = glsl.match(/base = soaked\(base, film, mix\(mix\(mix\(([\d.]+), ([\d.]+),[^;]*?, ([\d.]+), lawn\), ([\d.]+), road\)/).slice(1).map(Number);
    assert.ok(keep[0] <= 0.5 && keep[3] <= 0.5, `paving ${keep[0]}, asphalt ${keep[3]}`);
    assert.ok(keep[1] > 0.7 && keep[2] > 0.7, 'grass');
    assert.match(glsl, /vec3 soaked\([^)]*\) \{\s*if \(k <= 0\.0\) return c;/, 'dry, it is the same colour as before');
});

test('a place on its way out, a lost context and a place without houses leave nothing broken behind', () => {
    // place is null between two places while the group is still on screen.
    assert.match(scenery, /\(!!place && place\.waterM < 220/);
    // What was asked for and what stands are two things: leaving while it loads must not count as loaded.
    assert.match(scenery, /key = place \? place\.key : '';/);
    assert.match(scenery, /return \{\s*key: of, partial/);
    // A lost context takes atlas and probes along; both come back without waiting for the light to move.
    assert.match(scenery, /onContextLost\?\.\(\(\) => \{\s*shadows\.release\(\);\s*light\.release\(\);/);
    assert.match(shadow, /s\.target = null;\s*s\.stale = s\.bare = true;[\s\S]*release\(\) \{ letGo\(now\);/);
    // Without casters a stale atlas is still wiped once: no towers' shadows over a desert.
    assert.match(shadow, /\|\| \(!now\.casters\.length && !now\.stale\)/);
    // The casters' shared geometry is disposed, or three keeps every city's arrays.
    assert.match(scenery, /p\.caster\?\.geometry\.dispose\(\);/);
});

test('the day\'s own colours stay out of the golden hour, and its distance under the sky behind it', () => {
    assert.match(scenery, /own\.uNoon\.value = mood\.noon = smooth\(9, 22, s\) \* L\.dayGain/);
    const rows = [...scenery.matchAll(/^ {4}\[(-?[\d.]+), ([^\]]+)\],$/gm)].map((m) => [Number(m[1]), ...m[2].split(',').map(Number)]);
    assert.deepEqual(rows.map((r) => r[0]), [-18, -9, -4, 0.5, 7, 22, 60]);
    assert.ok(rows.every((r) => r.length === 21));
    const plane = glsl.slice(glsl.indexOf('vec3 planes('), glsl.indexOf('// What the air does to a surface'));
    const v = [...plane.matchAll(/vec3\(([\d.]+), ([\d.]+), ([\d.]+)\)/g)].map((m) => m.slice(1).map(Number)), Y = [0.2126, 0.7152, 0.0722];
    const [lum, hue, near, far] = v;
    assert.deepEqual(lum, Y);
    assert.ok(hue.reduce((s, x, i) => s + x * Y[i], 0) < 1, 'bluer, not brighter');
    assert.ok([...near, ...far].every((x) => x < 1) && near.every((x, i) => x < far[i]), 'each plane paler than the one before, all under the sky');
    assert.ok(Number(plane.match(/uNoon \* ([\d.]+)/)[1]) < 0.75, 'nothing dissolves altogether');
    // What rises high fades toward the sky it stands against, never brighter than the horizon's; and comes out of that sky when a place appears.
    assert.match(plane, /vec3 there = skyAt\(d, [\d.]+\);\s+mistBack = mix\(mistBack, there \* min\(1\.0, dot\(mistBack, Y\)/);
    assert.match(glsl, /if \(uReveal < 1\.0\) \{[^}]*skyAt\(dW, 1\.0\)/);
    // (planes() reads what mistLight() left: it must have run.)
    assert.ok(glsl.indexOf('vec3 mist = mistLight(dW);') < glsl.indexOf('mix(planes('));
});

test('colours extrapolated past a triangle\'s corners cannot overflow, and probes never go black', () => {
    assert.match(glsl, /plaster\(vec3 srgb\) \{ return pow\(clamp\(srgb, 1e-4, 1\.0\)/);
    assert.match(glsl, /vec4 tone = clamp\(vTone, 0\.0, 1\.0\);/);
    const terrain = glsl.slice(glsl.indexOf('export const TERRAIN_FRAG'), glsl.indexOf('export const BUILDING_FRAG'));
    assert.equal(terrain.match(/vTone/g).length, 2, 'the raw one is read nowhere else');
    assert.match(glsl, /mean \* 0\.32\)/);
});

test('light worked out at the corners is never carried on past them: centroid on both sides', async () => {
    const shaders = {};
    for (const f of fs.readdirSync(new URL('../js/render/shaders', import.meta.url))) Object.assign(shaders, await import(`../js/render/shaders/${f}`));
    const bare = (s) => s.replace(/\/\/[^\n]*/g, ''), main = (s) => s.slice(s.indexOf('void main()')), names = Object.keys(shaders).filter((n) => /_VERT$/.test(n) && typeof shaders[n] === 'string');
    let lit = 0;
    for (const name of names) {
        const vert = bare(shaders[name]), frag = shaders[name.replace(/_VERT$/, '_FRAG')];
        for (const [, v] of main(vert).matchAll(/\b(v[A-Z]\w*)(?:\.\w+)? \+?= [^;]*\b(?:indirect|sunOver|sunAt|gildOpen|gilded|shade)\(/g)) {
            lit++;
            for (const src of [vert, bare(frag)]) {
                const said = [...src.matchAll(new RegExp(`^[ \\t]*(centroid )?varying \\w+ [^;]*\\b${v}\\b[^;]*;`, 'gm'))];
                assert.ok(said.length === 1 && said[0][1], `${name}: ${v}`);
            }
        }
    }
    assert.ok(lit >= 3, `${lit}: leaves' light and how open their sky is, wood's light`);
});

test('leaves and wood take the low Sun\'s gold pixel by pixel, and nothing takes it twice', async () => {
    const { CARD_VERT, CARD_FRAG, WOOD_VERT, WOOD_FRAG } = await import('../js/render/shaders/flora.glsl.js');
    assert.match(glsl, /thrown\(p, n\);[\s\S]{0,900}?#endif\s*#ifndef GILD_LATER\s*c \+= gilded\(p, n\);\s*#endif/);
    for (const s of [CARD_VERT, WOOD_VERT]) {
        assert.ok(s.indexOf('#define GILD_LATER') >= 0 && s.indexOf('#define GILD_LATER') < s.indexOf('vec3 indirect('));
        assert.match(s, /if \(uGold\.x > 0\.0\) vOpen = gildOpen\(vP, /);
    }
    for (const s of [CARD_FRAG, WOOD_FRAG]) {
        assert.doesNotMatch(s, /#define GILD_LATER/);
        assert.match(s, /if \(uGold\.x > 0\.0\) round \+= gild\(n0?, vOpen\)/);
    }
});

test('a shop front has its house\'s own metal, whatever kind of house stands on it', () => {
    assert.match(glsl, /vec3 metal = kind == 5 && !front \? /);
});

test('the rose at a shadow\'s edge is of what stands near by: a cloud has no edge there and only weakens it', () => {
    const rim = glsl.slice(glsl.indexOf('vec3 rimOf('), glsl.indexOf('vec3 rimOf(', glsl.indexOf('vec3 rimOf(') + 9));
    assert.match(rim, /\* gVeil, nl/);
    assert.match(rim, /s = min\(s \/ max\(gVeil, 1e-3\), 1\.0\);/);
    assert.match(glsl, /gVeil = s \* mix\(cloudShade\(p\.xy - uEye\.xy\), 1\.0, 0\.7 \* uGold\.x\);\s*return gVeil \* \(free \? 1\.0 : castShade\(p, n\)\);/);
});

test('rails and bars throw shadows on High and Max, cables and lights none', async () => {
    const { FINE_VERT, FINE_CAST_FRAG } = await import('../js/render/shaders/town.glsl.js'), cast = FINE_VERT.slice(FINE_VERT.lastIndexOf('#ifdef CAST'), FINE_VERT.lastIndexOf('#else'));
    assert.match(cast, /if \(w < 0\.04\) kind = -1;/);
    assert.match(cast, /kind == 0 \|\| kind == 2 \? sceneryClip\(p\)/);
    assert.match(FINE_CAST_FRAG, /discard;[\s\S]*gl_FragColor = vec4\(vCastH/);
});
