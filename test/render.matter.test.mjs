// Photographed surfaces and rooms (js/render/matter.js, shaders/matter.glsl.js, data/matter/): every file is there and small, the shader counts as the files do, and the eye opens in the shade.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { register } from 'node:module';

register('./helpers/three-hooks.mjs', import.meta.url);
const { LAYERS, ROOMS, MATTER_CHUNK, GRAIN_CHUNK } = await import('../js/render/shaders/matter.glsl.js');
const { MATTER_N } = await import('../js/render/matter.js');
const { EYE, opens } = await import('../js/render/eye.js');
const DIR = new URL('../data/matter/', import.meta.url), index = JSON.parse(fs.readFileSync(new URL('index.json', DIR), 'utf8')), read = (f) => fs.readFileSync(new URL(`../js/render/${f}`, import.meta.url), 'utf8');

test('the files: two to a surface, one to a room, in both sizes; the shader knows them in the same order and size', () => {
    assert.deepEqual(index.layers.map(([name, , wide]) => [name, wide]), LAYERS.map(([name, wide]) => [name, wide]));
    assert.equal(index.rooms.length, ROOMS.reduce((a, n) => a + n, 0));
    const want = [...LAYERS.flatMap((_, i) => [`${i + 1}c.webp`, `${i + 1}n.avif`]), ...index.rooms.map((_, i) => `r${i + 1}.webp`)].sort();
    for (const [tier, most] of [['high', 6e6], ['max', 22e6]]) {
        const d = new URL(`${MATTER_N[tier]}/`, DIR), files = fs.readdirSync(d).sort();
        assert.deepEqual(files, want, tier);
        assert.ok(files.reduce((a, f) => a + fs.statSync(new URL(f, d)).size, 0) < most, tier);
    }
    for (const [name] of LAYERS) assert.match(MATTER_CHUNK, new RegExp(`#define M_${name} \\d+`));
    assert.equal(Object.keys(MATTER_N).join(), 'high,max');
});

test('no shader needs a texture more: the noise lies in the stack, as fine as it was', () => {
    assert.match(GRAIN_CHUNK, /#ifdef MATTER[\s\S]*sampler2DArray uMatter[\s\S]*#else\s+uniform sampler2D uGrain/);
    assert.match(GRAIN_CHUNK, /textureLod\(uMatter, vec3\(q, 0\.0\), \(l\) \+ float\(MATTER\)\)/);
    for (const f of ['scenery', 'town', 'winter']) assert.doesNotMatch(read(`shaders/${f}.glsl.js`), /\buGrain\b/, f);
});

test('the surfaces come late or not at all, and nothing waits for them', () => {
    const js = read('matter.js');
    assert.match(js, /catch \{ \/\* it looks as it did without them \*\/ \}/);
    assert.match(js, /k\.value = Math\.min\(1, k\.value \+ dt \/ FADE_S\)/);
    // (A tier change, another place or a lost context while they load: what comes back late is thrown away.)
    assert.ok(js.match(/mine === job/g).length >= 2 && /b\.close\(\)/.test(js));
});

test('after a lost context the surfaces come back, though the pictures are there before the rest of the picture is restored', async () => {
    const { createMatter, MATTER_N } = await import('../js/render/matter.js'), THREE = await import('three');
    const on = {}, gl = new Proxy({}, { get: (_, k) => (/^[A-Z]/.test(String(k)) ? String(k) : (...a) => { if (k === 'texSubImage3D') put.push(a[4]); }) }), kept = new Map(), put = [], fetched = [];
    const rc = { lost: false, invalidate() {}, onContextLost: (f) => { on.lost = f; }, onContextRestored: (f) => { on.back = f; },
        renderer: { getContext: () => gl, capabilities: { getMaxAnisotropy: () => 4 }, properties: { get: (t) => kept.get(t) ?? {} }, state: { bindTexture() {}, unbindTexture() {} }, initTexture: (t) => kept.set(t, { __webglTexture: {} }) } };
    const was = [globalThis.fetch, globalThis.createImageBitmap], u = {}, settle = () => new Promise((r) => setTimeout(r, 30));
    globalThis.fetch = async (url) => { fetched.push(String(url)); return { ok: true, blob: async () => ({}) }; };
    globalThis.createImageBitmap = async () => ({ close() {} });
    try {
        const noise = new THREE.DataTexture(new Uint8Array(128 * 128), 128, 128, THREE.RedFormat), m = createMatter(rc, u, noise);
        assert.equal(m.setQuality('high'), Math.log2(MATTER_N.high / 128));
        await settle();
        const all = fetched.length;
        assert.ok(m.here && all > 60 && new Set(put).size > all);
        while (m.update(0.5));
        assert.equal(u.uMatterK.value, 1);
        rc.lost = true; on.lost(); kept.clear(); put.length = 0;
        on.back(); await settle(); rc.lost = false;      // (js/render/context.js: lost until all have done their part)
        assert.ok(m.here && fetched.length === 2 * all && new Set(put).size > all, `${m.here}, ${new Set(put).size} layers`);
        assert.equal(m.update(2), true);
        assert.equal(u.uMatterK.value, 1);
    } finally { [globalThis.fetch, globalThis.createImageBitmap] = was; }
});

// The shade of a film's noon is blue; three to four times as much blue as red in its light is what makes it so once pavement and plaster, which are warm, have thrown it back. More, and every street is a swimming pool.
test('by day the shade is lit blue, and not without end', () => {
    const js = read('scenery.js'), day = js.split('\n').filter((l) => /^ {4}\[(22|60), /.test(l)).map((l) => l.match(/-?[\d.]+/g).map(Number)), cool = /mix\(vec3\(1\.0\), vec3\(([\d.]+), [\d.]+, ([\d.]+)\), uNoon\)/.exec(read('shaders/scenery.glsl.js')).slice(1).map(Number);
    assert.equal(day.length, 2);
    for (const r of day) { const k = (r[3] / r[1]) * (cool[1] / cool[0]) * (r[12] / r[10]); assert.ok(k > 2.5 && k < 4.2, `${r[0]}°: ${k.toFixed(2)}`); }
});

test('the eye: opens in the shade, closes a little in the Sun, and the sky does not decide', () => {
    const picture = (ground, sky, share) => Array.from({ length: 200 }, (_, i) => Math.log2(i < 200 * share ? sky : ground));
    const shade = opens(picture(0.035, 1.2, 0.25)), sun = opens(picture(0.4, 1.2, 0.25));
    assert.ok(shade > 0.8 && shade <= EYE.most, `${shade}`);
    assert.equal(sun, EYE.least);
    assert.equal(opens(picture(0.035, 0.3, 0.25)), opens(picture(0.035, 30, 0.25)));
});
