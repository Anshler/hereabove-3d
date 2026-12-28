// The Earth's first look (shaders/earth.glsl.js FIRST_LOOK, render/earth.js `complete`): the surface program a plain globe
// opens with leaves out what it does not show, keeps every line it does, and gives way to the whole one.
import test from 'node:test';
import assert from 'node:assert/strict';
import { register } from 'node:module';

register('./helpers/three-hooks.mjs', import.meta.url);
const { createEarth } = await import('../js/render/earth.js');
const { EARTH_SHADER } = await import('../js/render/shaders/earth.glsl.js');

/** The fragment as compiled with or without FIRST_LOOK; the other #ifs stay in. */
function variant(first) {
    const out = [], stack = [];
    for (const line of EARTH_SHADER.fragment.split('\n')) {
        const m = /^\s*#(ifdef|ifndef|if|else|endif)\b\s*(\w*)/.exec(line), own = stack.at(-1);
        if (m && /^if/.test(m[1])) {
            const mine = m[2] === 'FIRST_LOOK';
            stack.push(mine ? { mine, on: (m[1] === 'ifdef') === first } : { mine, on: true });
            if (mine) continue;
        } else if (m && own?.mine) {
            if (m[1] === 'else') own.on = !own.on; else stack.pop();
            continue;
        } else if (m?.[1] === 'endif') stack.pop();
        if (stack.every((s) => s.on)) out.push(line);
    }
    assert.equal(stack.length, 0, 'every #if is closed');
    return out.join('\n');
}
const main = (src) => src.split('\nvoid main()')[1].replace(/\/\/.*$/gm, '');

test('first look: only what a globe at its usual distance never shows is left out', () => {
    const first = main(variant(true)), whole = main(variant(false));
    for (const s of ['seasons(', 'uFoot.w', 'throughCloud(']) {
        assert.ok(whole.includes(s), `the whole program: ${s}`);
        assert.ok(!first.includes(s), `not in the first look: ${s}`);
    }
    // Everything else is the same text: the picture cannot change when the whole program takes over.
    const lines = new Set(whole.split('\n').map((l) => l.trim()));
    const own = first.split('\n').map((l) => l.trim()).filter((l) => l && !lines.has(l));
    assert.deepEqual(own, []);
    // The flat map is one press away and shows its edges, lines and overhead points at once.
    for (const s of ['mapView(', 'twilightLines(', 'mapClipped(', 'uSubOn']) assert.ok(first.includes(s), s);
    for (const s of ['dayMap(uv)', 'nightLights(uv', 'cloudAt(uClouds, uv)', 'atmAerial(', 'auroraFace(', 'uEclipse.x', 'glint', 'col *= uFade']) assert.ok(first.includes(s), s);
});

const rc = { tier: 'medium', invalidate() {} };

test('first look: the whole program takes its place once it is linked, with the same uniforms', async () => {
    const earth = createEarth(rc, { firstLook: true }), before = earth.mesh.material;
    assert.ok('FIRST_LOOK' in before.defines);
    let disposed = 0, linked = null, done;
    before.addEventListener('dispose', () => disposed++);
    const wait = earth.complete((only) => { linked = only.root.material; return new Promise((r) => { done = r; }); });
    assert.equal(earth.mesh.material, before, 'the first look draws until then');
    assert.ok(linked && !('FIRST_LOOK' in linked.defines));
    done();
    await wait;
    assert.equal(earth.mesh.material, linked);
    assert.equal(linked.uniforms, before.uniforms);
    assert.equal(disposed, 1);
    await earth.complete(() => assert.fail('once is enough'));
    earth.dispose();
});

test('first look: a tier switch on the way brings the whole program itself; a failed link can be tried again', async () => {
    const earth = createEarth(rc, { firstLook: true }), before = earth.mesh.material;
    await assert.rejects(earth.complete(() => Promise.reject(new Error('no'))));
    assert.equal(earth.mesh.material, before);
    let done;
    const wait = earth.complete(() => new Promise((r) => { done = r; }));
    earth.setQuality('high');
    assert.ok(!('FIRST_LOOK' in before.defines), 'its defines are the new tier\'s');
    done();
    await wait;
    assert.equal(earth.mesh.material, before);
    earth.dispose();
    const plain = createEarth(rc);
    assert.ok(!('FIRST_LOOK' in plain.mesh.material.defines), 'nobody else gets it');
    plain.dispose();
});
