// Lean programs for the moment (js/render/lean.js): the surroundings' shaders without the weathers and hours that are not now.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { register } from 'node:module';

register('./helpers/three-hooks.mjs', import.meta.url);
const THREE = await import('three');
const { KINDS, leanOf, createLean } = await import('../js/render/lean.js');
const [{ TERRAIN_FRAG, BUILDING_FRAG }, { TOWN_FRAG, FINE_FRAG }, { CARD_FRAG, WOOD_FRAG }, { SEA_FRAG }] = await Promise.all(['scenery', 'town', 'flora', 'sea'].map((f) => import(`../js/render/shaders/${f}.glsl.js`)));

const read = (p) => fs.readFileSync(new URL(`../${p}`, import.meta.url), 'utf8');
const ALL = Object.assign({}, ...KINDS.map((k) => k.is)), FRAGS = { TERRAIN_FRAG, BUILDING_FRAG, TOWN_FRAG, FINE_FRAG, CARD_FRAG, WOOD_FRAG, SEA_FRAG };

/** Uniforms of a clear noon with nothing on the ground. */
function noon() {
    const n = (v) => ({ value: v }), v4 = (...a) => ({ value: new THREE.Vector4(...a) });
    return {
        uWet: n(0), uPool: n(0), uRain: { value: new THREE.Vector2(0, 12.5) }, uStreaks: n(0), uSnow: n(0), uFrost: v4(0, 0, 0, -35), uHoar: v4(0, 3200, 0, 0), uBlow: v4(1, 0, 40, 0),
        uFogL: v4(0.3, 0.4, 0.5, 0), uFlash: v4(0, 0, 0, 1), uNightK: n(0), uSgDome: n(0), uNoon: n(1), uGold: { value: new THREE.Vector2(0, 1) }, uOver: n(0), uBeams: n(1),
    };
}
const FAR = 1300, keyOf = (u, flash = false) => KINDS.filter((k) => k.off(u, FAR, flash)).map((k) => k.id).join(' ');

test('a kind is out only while every number its constants stand for is neutral', () => {
    assert.equal(keyOf(noon()), 'wet winter fog flash night gold over');
    const change = (f) => { const u = noon(); f(u); return keyOf(u); };
    for (const f of [(u) => { u.uWet.value = 0.01; }, (u) => { u.uPool.value = 0.01; }, (u) => { u.uRain.value.x = 0.01; }]) assert.doesNotMatch(change(f), /wet/);
    for (const f of [(u) => { u.uSnow.value = 0.01; }, ...'xyz'.split('').map((c) => (u) => { u.uFrost.value[c] = 0.01; }), (u) => { u.uHoar.value.x = 0.01; }, (u) => { u.uHoar.value.z = 0.01; }, (u) => { u.uHoar.value.y = FAR; }, (u) => { u.uBlow.value.w = 0.01; }]) assert.doesNotMatch(change(f), /winter/);
    assert.doesNotMatch(change((u) => { u.uFogL.value.w = 0.01; }), /fog/);
    assert.doesNotMatch(change((u) => { u.uSgDome.value = 0.01; }), /night/);
    assert.doesNotMatch(keyOf(noon(), true), /flash/);
    // Snow lies from 260 m under its line on, over the hill's height and the Earth's curve as far as the land is drawn.
    assert.match(read('js/render/shaders/scenery.glsl.js'), /up = vP\.z \+ r \* r \/ 1\.2742e7 - uHoar\.y, lies = uSnow;\s*if \(uHoar\.y < 9e4 && up > -260\.0\)/, 'and a compiler can tell when none lies');
    const more = Number(read('js/render/scenery.js').match(/place\.peak \+ (\d+), rc\.rain\?\.flash\?\.on/)[1]);
    assert.ok(more > 260 + 100000 ** 2 / 1.2742e7, `${more} m over the highest hill`);
});

test('the shaders take the constants: nothing of those kinds is asked for any more, and what goes on goes on', () => {
    for (const [name, src] of Object.entries(FRAGS)) {
        const lean = leanOf(src, ALL);
        for (const k of Object.keys(ALL)) {
            if (k.includes('.')) assert.ok(!new RegExp(`\\b${k.replace('.', '\\.')}\\b`).test(lean), `${name}: ${k}`);
            else assert.ok(!new RegExp(`uniform \\w+ [^;]*\\b${k}\\b`).test(lean), `${name}: ${k} is still a uniform`);
        }
        assert.match(lean, /uniform vec4 uFrost;/, 'the sea\'s level is in it');
        // A vector some of whose numbers are taken for granted is never read whole: its other numbers would come with the wrong ones.
        for (const v of new Set(Object.keys(ALL).filter((k) => k.includes('.')).map((k) => k.split('.')[0]))) {
            for (const m of src.matchAll(new RegExp(`(?<!uniform vec[234] )\\b${v}\\b(\\.(\\w+))?`, 'g'))) {
                assert.ok(m[2], `${name}: ${v} read whole`);
                if (m[2].length > 1) for (const c of m[2]) assert.ok(!(`${v}.${c}` in ALL) , `${name}: ${m[0]} holds ${v}.${c}`);
            }
        }
    }
    assert.match(leanOf(TERRAIN_FRAG, ALL), /const float uWet = 0\.0;/);
    assert.match(leanOf(TERRAIN_FRAG, ALL), /const int uStreaks = 0;/);
    assert.match(leanOf(TERRAIN_FRAG, ALL), /uRain\.y/, 'the ripples\' sparks go on');
});

test('twins come beside the drawing, one after the other, and only for a light that stays; anything new puts the full programs back at once', async () => {
    const u = noon(), standIns = new THREE.Group(), drawn = [], compiled = [];
    const rc = { renderer: { extensions: { has: (n) => n === 'KHR_parallel_shader_compile' } }, compile: async () => { compiled.push(standIns.children.map((o) => o.material.name)); } };
    const full = [new THREE.ShaderMaterial({ name: 'a', uniforms: u, fragmentShader: 'uniform float uWet;', side: THREE.DoubleSide, defines: { SUN_TAPS: 6 } }), new THREE.ShaderMaterial({ name: 'b', uniforms: u, fragmentShader: 'uniform float uNoon;' })];
    const lean = createLean(rc, u, { materials: () => full, standIns, later: (o, wanted, done) => { if (wanted()) drawn.push(o.material.name); done(); } });
    const rest = async () => { for (let i = 0; i < 12; i++) await null; };
    assert.equal(lean.pick(true, FAR, false, 0), null);
    assert.equal(lean.pick(true, FAR, false, 1), null, 'not yet');
    assert.equal(lean.pick(true, FAR, false, 2), null);
    await rest();
    assert.deepEqual(compiled, [['a.lean'], ['b.lean']]);
    assert.deepEqual(drawn, ['a.lean', 'b.lean'], 'each drawn once before it is used');
    assert.equal(standIns.children.length, 0);
    const twins = lean.pick(true, FAR, false, 2.1), t = twins.get(full[0]);
    assert.ok(t.uniforms === u && t.side === THREE.DoubleSide && t.defines.SUN_TAPS === 6 && t.fragmentShader === 'const float uWet = 0.0;');
    // Rain: these know nothing of it.
    u.uWet.value = 1;
    assert.equal(lean.pick(true, FAR, false, 2.2), null);
    assert.equal(compiled.length, 2);
    for (let s = 2.2; s < 4; s += 0.5) lean.pick(true, FAR, false, s);
    lean.pick(true, FAR, false, 4);
    await rest();
    assert.ok(lean.pick(true, FAR, false, 4.1) && !lean.out.includes('wet'));
    // Dry again: the first set is still there, and of two that would do the leaner is taken.
    u.uWet.value = 0;
    assert.equal(lean.pick(true, FAR, false, 4.2), twins);
    // While the place is still coming, or gone: never.
    assert.equal(lean.pick(false, FAR, false, 4.3), null);
    lean.clear();
    assert.equal(lean.pick(true, FAR, false, 4.4), null);
});

/** A lean set-up whose links are finished by hand: `links` holds one function per compile. */
function openable({ matter = 0, khr = true } = {}) {
    const u = { ...noon(), uMatterK: { value: matter } }, links = [], roots = [], soon = [];
    const rc = { renderer: { extensions: { has: () => khr }, properties: { get: (m) => ({ currentProgram: { isReady: () => m.userData.linked === true } }) } }, compile: ({ only } = {}) => new Promise((done) => { roots.push(only?.root ?? null); links.push(done); }) };
    const full = [new THREE.ShaderMaterial({ name: 'a', uniforms: u, fragmentShader: 'uniform float uReveal; uniform float uWet;', defines: { MATTER: 2, WALLS: 1 } }), new THREE.ShaderMaterial({ name: 'b', uniforms: u, fragmentShader: 'uniform float uNoon;' })];
    const lean = createLean(rc, u, { materials: () => full, standIns: new THREE.Group(), later: (o, wanted, done) => done(), troupe: (twins) => { const g = new THREE.Group(); for (const m of full) g.add(new THREE.Mesh(new THREE.BufferGeometry(), twins.get(m))); return g; }, soon: (root) => soon.push(root) });
    return { u, links, roots, soon, full, lean, rest: async () => { for (let i = 0; i < 12; i++) await null; } };
}

test('a place\'s first set: all at once, for the hour and weather it is, without the photographed surfaces, the walls\' relief and the signs\' writing, and with nothing taken for granted of the mist', async () => {
    const { links, roots, soon, full, lean, rest } = openable();
    const p = lean.open(FAR, false);
    assert.ok(p && roots.length === 1 && roots[0].children.length === 2, 'one link for all of them');
    assert.equal(lean.open(FAR, false), p, 'what is on its way is not made again');
    assert.ok(!lean.opens(FAR, false) && lean.pick(false, FAR, false, 0, false) === null && lean.twin(full[0]) === null, 'not before it is linked');
    assert.equal(lean.share, 0);
    roots[0].children[0].material.userData.linked = true;
    assert.ok(lean.share > 0.5 && lean.share < 1, 'by the length of the programs');
    links[0]();
    await p; await rest();
    assert.ok(lean.opens(FAR, false) && soon.length === 1);
    const twins = lean.pick(false, FAR, false, 0, false), t = twins.get(full[0]);
    assert.ok(t.fragmentShader === 'uniform float uReveal; const float uWet = 0.0;' && !('MATTER' in t.defines) && t.defines.WALLS === 0 && 'UNREAD' in t.defines, JSON.stringify([t.fragmentShader, t.defines]));
    assert.ok(full[0].defines.MATTER === 2 && full[0].defines.WALLS === 1 && !('UNREAD' in full[0].defines) && lean.twin(full[0]) === t);
});

test('until the full programs are linked nothing is drawn with them: what does not fit any more goes on for a moment', async () => {
    const { u, links, lean, rest } = openable();
    lean.open(FAR, false); links[0](); await rest();
    const day = lean.pick(true, FAR, false, 0, false);
    assert.ok(day);
    u.uNightK.value = 1;                                     // night falls: this set knows nothing of it
    assert.ok(!lean.opens(FAR, false));
    assert.equal(lean.pick(true, FAR, false, 1, false), day, 'held on to');
    for (let s = 1; s < 9; s++) lean.pick(true, FAR, false, s, false);
    assert.equal(links.length, 1, 'and no other kind of set is begun meanwhile');
    lean.open(FAR, false); links[1](); await rest();
    const night = lean.pick(true, FAR, false, 9, false);
    assert.ok(night && night !== day);
    u.uNightK.value = 0;
    assert.ok(lean.pick(true, FAR, false, 10, false), 'one that knows more than it needs still serves');
    // The full ones are here: a first set, with its blank signs, is let go of, whether there are photographed surfaces or not, and its leaner successor begun at once.
    const before = links.length;
    assert.equal(lean.pick(true, FAR, false, 11, true), null);
    lean.pick(true, FAR, false, 11.02, true);
    assert.ok(links.length > before, 'not after a while of steady light');
});

test('the weather comes after the first set is made and before anything is drawn: even then not with the full programs', async () => {
    const { u, links, full, lean, rest } = openable();
    lean.open(FAR, false); links[0](); await rest();
    u.uWet.value = 1;
    assert.ok(!lean.opens(FAR, false));
    const twins = lean.pick(false, FAR, false, 0, false);
    assert.ok(twins?.get(full[0]), 'a moment of the wrong weather, not seconds of a picture that stands still');
    assert.equal(lean.pick(false, FAR, false, 0, true), null, 'with the full ones here: those');
});

test('what comes late (the sea) is in no first set, and in every other', async () => {
    const { links, full, lean, rest, roots } = openable();
    full[1].userData.late = true;
    lean.open(FAR, false); links[0](); await rest();
    const twins = lean.pick(false, FAR, false, 0, false);
    assert.ok(twins.has(full[0]) && !twins.has(full[1]));
    assert.equal(roots.length, 1);
});

test('while the hour runs away no more than two first sets are begun; a browser that links in the way of the drawing has none', async () => {
    const { u, links, lean } = openable();
    lean.open(FAR, false); u.uNightK.value = 1; lean.open(FAR, false); u.uWet.value = 1; u.uNoon.value = 0;
    assert.ok(lean.open(FAR, false) instanceof Promise);
    assert.equal(links.length, 2);
    assert.equal(openable({ khr: false }).lean.open(FAR, false), null);
});

test('who opens on a street sees it before all its programs are there, and never waits for one that is still being linked', () => {
    const js = read('js/render/scenery.js');
    // One after the other: the first set and what is not the place\'s own, then all of it.
    assert.match(js, /fullP = \(first \? Promise\.all\(\[first, besideP\]\)\.then\(\(\) => Promise\.all\(\(rc\.unseen \?\? \[\]\)\.map\([^\n]*\.then\(\(\) => link\(\{ gently: !!first \}\)\)/);
    assert.match(js, /if \(first\) besideP \?\?= link\(\{ but: \[standIns, /, 'also when it is begun later');
    assert.match(js, /if \(mine !== links\) \{ done\(\); return; \}/, 'who waits for another tier looks again');
    assert.match(js, /while \(!full\) await fullP;\s*tide\.push\(\.\.\.s\.standIns/, 'the sea after them');
    // What is sent to the card is drawn (without area) by a program that is linked.
    assert.match(js, /sending\(attrs, index, full \? terrainMat : lean\.twin\(terrainMat\) \?\? terrainMat\)/);
    assert.match(js, /if \(full && matter\.update\(/);
    assert.match(js, /get can\(\) \{ return full && shown/);
    assert.match(js, /rc\.rain\?\.flash\?\.on === true, fi\.timeS \|\| 0, full\)\);/);
    assert.match(js, /if \(warming\) linkAll\(true\);/, 'another tier meanwhile: its own programs');
    // The back of a quay\'s wall shows through the ground only while that is see-through, and must not be there then.
    assert.match(read('js/render/shaders/town.glsl.js'), /gl_FragColor = vec4\(plaster\(vTone\) \* uAmbient \* 0\.2, uOpaque\); return; \}/);
});

test('the full programs hang in the scene again before the lean ones go and before another tier\'s are linked', () => {
    const js = read('js/render/scenery.js');
    assert.match(js, /function undress\(\) \{ dress\(null\); lean\.clear\(\); \}/);
    assert.match(js, /m\.needsUpdate = true;\s*\}\s*undress\(\);[\s\S]{0,260}else if \(wanted && !afoot\) want\(wanted\);/);
    assert.match(js, /onContextLost\?\.\(\(\) => \{\s*shadows\.release\(\);\s*light\.release\(\);\s*undress\(\);/);
    assert.equal((js.match(/lean\.clear\(\)/g) ?? []).length, 1);
});

test('who never stops turning gets them too: the wait for a camera at rest is counted in time, and once for a whole set', () => {
    const js = read('js/render/scenery.js'), [, rest, next] = js.match(/const REST_MS = (\d+), NEXT_MS = (\d+);/).map(Number);
    assert.match(js, /waited = still \? 0 : waited \+ Math\.min\(fi\.dtMs \|\| 16, 100\);/);
    assert.match(js, /if \(!waited \|\| waited >= REST_MS\) tide\.shift\(\)\(\);/);
    assert.match(js, /later\(o, wanted, done\) \{[\s\S]{0,200}waited = Math\.min\(waited, REST_MS - NEXT_MS\);/);
    assert.ok(rest + 8 * next < 8000 && next >= 300, 'eight programs in some seconds, and never two hitches in a row');
});

test('a browser that would link them in the way of the drawing has none', () => {
    const lean = createLean({ renderer: { extensions: { has: () => false } }, compile: () => assert.fail() }, noon(), { materials: () => [], standIns: new THREE.Group(), later() {} });
    for (let s = 0; s < 9; s++) assert.equal(lean.pick(true, FAR, false, s), null);
});

test('whole numbers go to the shaders normalized: plain ones make Direct3D compile the vertex shader again in the first frame that has them', () => {
    const js = read('js/render/scenery.js') + read('js/render/town.js') + read('js/render/flora.js');
    assert.match(js, /aWall: attribute\(b\.wall, 4, true\), aTone: attribute\(b\.tone, 4, true\), aFace: attribute\(b\.face, 4, true\)/);
    assert.match(js, /part\('aPos', 3, false\); part\('aAxis', 4, true\); part\('aCrown', 4, true\); part\('aLook', 4, true\); part\('aTint', 4, true\);/);
    assert.match(js, /aUv: new THREE\.BufferAttribute\(part\.uv, 2, true\)/);
    // … and come out as they went in: Int16 decimetres and centimetres, bytes.
    const f = Math.fround;
    for (const v of [-10, 0, 7, 1234, 32767]) assert.ok(Math.abs(f(f(v / 32767) * f(3276.7)) - v / 10) < 2e-4 && Math.abs(f(f(v / 32767) * f(327.67)) - v / 100) < 2e-5);
    for (let v = 0; v < 256; v++) assert.equal(Math.trunc(f(f(v / 255) * 255) + 0.5), v);
});
