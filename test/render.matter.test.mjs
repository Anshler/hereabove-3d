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

/** The module on a card that only counts: `answer(url)` false is a 404. */
async function stack(answer, run) {
    const { createMatter } = await import('../js/render/matter.js'), THREE = await import('three');
    const on = {}, put = [], fetched = [], said = [], kept = new Map(), u = {};
    const gl = new Proxy({}, { get: (_, k) => (/^[A-Z]/.test(String(k)) ? String(k) : (...a) => { if (k === 'texSubImage3D') put.push(a[4]); }) });
    const rc = { lost: false, invalidate() {}, onContextLost: (f) => { on.lost = f; }, onContextRestored: (f) => { on.back = f; },
        renderer: { getContext: () => gl, capabilities: { getMaxAnisotropy: () => 4 }, properties: { get: (t) => kept.get(t) ?? {} }, state: { bindTexture() {}, unbindTexture() {} }, initTexture: (t) => kept.set(t, { __webglTexture: {} }) } };
    const was = [globalThis.fetch, globalThis.createImageBitmap, globalThis.setTimeout], later = globalThis.setTimeout;
    globalThis.fetch = async (url) => { fetched.push(String(url).split('/').pop()); const ok = answer(fetched.at(-1), fetched); return { ok, status: ok ? 200 : 404, blob: async () => ({}) }; };
    globalThis.createImageBitmap = async () => ({ close() {} });
    globalThis.setTimeout = (f, ms) => later(f, ms / 500);
    try {
        const m = createMatter(rc, u, new THREE.DataTexture(new Uint8Array(128 * 128), 128, 128, THREE.RedFormat), () => said.push(m.problem));
        await run({ m, u, on, rc, put, fetched, said, kept, until: async (done) => { for (let i = 0; i < 2000 && !done(); i++) await new Promise((r) => later(r, 5)); } });      // (however long the machine takes)
        m.dispose();
    } finally { [globalThis.fetch, globalThis.createImageBitmap, globalThis.setTimeout] = was; }
}
const ALL = 2 * LAYERS.length + ROOMS.reduce((a, n) => a + n, 0);

test('the surfaces come late, and nothing waits for them; after a lost context they come back, though the pictures are there before all else is restored', () => stack(() => true, async ({ m, u, on, rc, put, fetched, kept, until }) => {
    assert.equal(m.setQuality('high'), Math.log2(MATTER_N.high / 128));
    assert.deepEqual([m.here, u.uMatterK.value, put.length], [false, 0, 1], 'only the noise is there at once');
    await until(() => m.here);
    assert.deepEqual([m.here, m.problem, fetched.length, new Set(put).size], [true, null, ALL, ALL + 1]);
    while (m.update(0.5));
    assert.equal(u.uMatterK.value, 1);
    rc.lost = true; on.lost(); kept.clear(); put.length = 0;
    on.back(); await until(() => m.here); rc.lost = false;              // (js/render/context.js: lost until all have done their part)
    assert.deepEqual([m.here, fetched.length, new Set(put).size], [true, 2 * ALL, ALL + 1]);
    assert.equal(m.setQuality('medium'), 0);
    assert.deepEqual([m.here, u.uMatter.value, u.uMatterK.value], [false, null, 0]);
}));

test('one picture that fails is asked for again, and done without; only where most are missing the surfaces stay away, and it is said', async () => {
    await stack((name, all) => name !== 'r3.webp' || all.filter((x) => x === name).length > 1, async ({ m, put, fetched, until }) => { m.setQuality('high'); await until(() => m.here); assert.deepEqual([m.here, fetched.length, new Set(put).size], [true, ALL + 1, ALL + 1]); });
    await stack((name) => name !== 'r3.webp' && name !== '5n.avif', async ({ m, put, said, until }) => { m.setQuality('high'); await until(() => m.here); assert.deepEqual([m.here, said.length, new Set(put).size], [true, 0, ALL + 1], 'every layer has something'); });
    let up = false;
    await stack(() => up, async ({ m, u, said, until }) => {
        m.setQuality('high'); await until(() => m.problem);
        assert.deepEqual([m.here, m.problem, u.uMatterK.value, said], [false, 'surfaces', 0, ['surfaces']]);
        up = true; await until(() => m.here);
        assert.deepEqual([m.here, m.problem], [true, null], 'later they are there after all');
    });
});

// The shade of a film's noon is blue; three to four times as much blue as red in its light is what makes it so once pavement and plaster, which are warm, have thrown it back. More, and every street is a swimming pool.
test('by day the shade is lit blue, and not without end', () => {
    const js = read('scenery.js'), day = js.split('\n').filter((l) => /^ {4}\[(22|60), /.test(l)).map((l) => l.match(/-?[\d.]+/g).map(Number)), cool = /mix\(vec3\(1\.0\), RIM_TAPS > 0 \? vec3\(([\d.]+), [\d.]+, ([\d.]+)\) : /.exec(read('shaders/scenery.glsl.js')).slice(1).map(Number);
    assert.equal(day.length, 2);
    for (const r of day) { const k = (r[3] / r[1]) * (cool[1] / cool[0]) * (r[12] / r[10]); assert.ok(k > 2.5 && k < 4.2, `${r[0]}°: ${k.toFixed(2)}`); }
});

test('Medium and Low keep the day they had: no eye makes up there for a deeper shade', () => {
    const js = read('scenery.js'), glsl = read('shaders/scenery.glsl.js');
    assert.match(js, /const EVEN = \[\[22, 0\.510, 0\.630, 1\.060,.*\[60, 0\.515, 0\.645, 1\.100,/);
    assert.match(js, /hourAt\(s, hour, rich \? 1 - weights\.fog : 0\)/);
    assert.match(js, /\* \(rich \? 1 \+ 0\.6 \* noon : 1\), warm/);
    for (const old of ['vec3(1.26, 1.33, 1.50)', 'vec3(0.58, 0.72, 0.86)', 'vec3(0.082, 0.105, 0.140)']) assert.ok(glsl.includes(`: ${old}`) || glsl.includes(`: mix(${old}`), old);
});

test('the eye: opens in the shade, closes a little in the Sun, and the sky does not decide', () => {
    const picture = (ground, sky, share) => Array.from({ length: 200 }, (_, i) => Math.log2(i < 200 * share ? sky : ground));
    const shade = opens(picture(0.035, 1.2, 0.25)), sun = opens(picture(0.4, 1.2, 0.25));
    assert.ok(shade > 0.8 && shade <= EYE.most, `${shade}`);
    assert.equal(sun, EYE.least);
    assert.equal(opens(picture(0.035, 0.3, 0.25)), opens(picture(0.035, 30, 0.25)));
});
