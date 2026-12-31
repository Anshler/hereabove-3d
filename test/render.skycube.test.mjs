// The sky and the mist out of small cubes (js/render/sky-cube.js): drawn again when, and only when, something in them changed.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { register } from 'node:module';

register('./helpers/three-hooks.mjs', import.meta.url);
const THREE = await import('three');
const { stampOf, canCube } = await import('../js/render/sky-cube.js');

test('the stamp follows every number, vector and list among the uniforms, and nothing else', () => {
    const u = [{ value: 1 }, { value: new THREE.Vector3(1, 2, 3) }, { value: new THREE.Vector4(1, 2, 3, 4) }, { value: new Float32Array([5, 6]) }, { value: null }], s = stampOf(u);
    assert.equal(stampOf(u), s, 'the same twice');
    for (const [change, back] of [[() => { u[0].value = 1.001; }, () => { u[0].value = 1; }], [() => { u[1].value.z = 3.001; }, () => { u[1].value.z = 3; }], [() => { u[2].value.w = 0; }, () => { u[2].value.w = 4; }], [() => { u[3].value[1] = 7; }, () => { u[3].value[1] = 6; }]]) {
        change(); assert.notEqual(stampOf(u), s); back(); assert.equal(stampOf(u), s);
    }
    assert.notEqual(stampOf(u, 8), s, 'how often the light probe was drawn counts too');
});

test('without half-float targets both go on being drawn directly', () => {
    const having = (...l) => ({ extensions: { has: (k) => l.includes(k) } });
    assert.ok(canCube(having('EXT_color_buffer_float')) && canCube(having('EXT_color_buffer_half_float')));
    assert.ok(!canCube(having()) && !canCube(null));
});

test('the cube has the land\'s smooth part, and the edge is the same sum where it is looked up', () => {
    const read = (p) => fs.readFileSync(new URL(`../js/render/${p}`, import.meta.url), 'utf8'), land = read('shaders/ground.glsl.js'), cube = read('sky-cube.js'), ground = read('ground.js');
    assert.match(land, /#ifdef TO_CUBE\n\s*gl_FragColor = vec4\(\(edge < 0\.0 \? ground : mist\) \* uDisplay, 1\.0\);/);
    // Kept in step with GROUND_FRAG: how much mist lies over the sky, and its lid in fog.
    assert.match(land, /float mistToSky\(float s\) \{ return uMist\.x \* uMist\.y \* exp\(-uEyeM \/ uMist\.y\) \/ \(max\(s, 0\.0\) \+ 0\.015\); \}/);
    assert.match(cube, /1\.0 - exp\(-uMist\.x \* uMist\.y \* exp\(-uEyeM \/ uMist\.y\) \/ \(abs\(h\) \+ 0\.015\)\)/);
    const lid = 'low = mix(low, 1.0, uFogL.a * (0.85 + 0.15 * pow(max(uFogL.a, 0.0), 8.0)));';
    assert.ok(land.includes(lid) && cube.includes(lid));
    // Sky first, then the probe that looks at it, then the mist that has the probe's light in it.
    assert.match(ground, /cube\.updateSky\(cam\.position\);[\s\S]{0,200}updateProbe\(cam, blend\);\s*if \(cubed\) cube\.updateMist\(cam\.position, probed\);/);
});

test('nothing drawn into a cube is compiled in the frame that needs it, and the direct materials stay among the compiled', async () => {
    const { createSkyCube } = await import('../js/render/sky-cube.js');
    const U = (o) => Object.fromEntries(Object.entries(o).map(([k, value]) => [k, { value }])), mesh = (name, uniforms) => new THREE.Mesh(new THREE.SphereGeometry(1, 4, 3), new THREE.ShaderMaterial({ name, uniforms, vertexShader: '', fragmentShader: '' }));
    const sky = mesh('sky', U({ uDisplay: 1 })), ground = mesh('ground', U({ uUp: new THREE.Vector3(0, 1, 0), uMist: new THREE.Vector3(), uEyeM: 2, uFogL: new THREE.Vector4(), uCover: 1 })), dome = new THREE.ShaderMaterial({ name: 'dome' });
    let target = null, done = false, back = null;
    const compiled = [], rc = {
        lost: false, invalidate() {}, onContextRestored(cb) { back = cb; return () => { back = null; }; },
        renderer: { getRenderTarget: () => target, setRenderTarget(t) { target = t; }, compile(m) { compiled.push([m.material.name, !!target]); }, properties: { get: () => ({ currentProgram: { isReady: () => done } }) } },
    };
    const cube = createSkyCube(rc, { sky, ground });
    const there = cube.standIns.children.map((m) => m.material);
    assert.ok(there.includes(sky.material) && there.includes(ground.material), 'another tier\'s defines are compiled with the switch, not on the way out');
    assert.equal(cube.ready, false);
    cube.link([dome]);
    assert.ok(compiled.length === 5 && compiled.every(([, into]) => into) && compiled.some(([n]) => n === 'dome'), JSON.stringify(compiled));
    assert.ok(target === null && !cube.ready, 'until they are linked the sky is drawn directly');
    done = true;
    await new Promise((r) => setTimeout(r, 60));
    assert.ok(cube.ready);
    done = false;
    back();
    assert.ok(!cube.ready && compiled.length === 10, 'a restored context compiles them again');
    // On the low tier the picture goes to the canvas: the two that show the cubes are compiled for that, and nothing twice.
    rc.direct = true;
    back();
    assert.deepEqual(compiled.slice(10).filter(([, into]) => !into).map(([n]) => n).sort(), ['ground.mist.look', 'ground.sky.look']);
    assert.ok(cube.standIns.children.find((m) => m.material.name === 'ground.cube').material.userData.offscreen, 'context.js compiles it for a target, too');
    cube.dispose();
    assert.equal(back, null);
});

test('at the horizon each side of the mist reads its own texels', () => {
    const cube = fs.readFileSync(new URL('../js/render/sky-cube.js', import.meta.url), 'utf8');
    assert.match(cube, /vec3 from = d \+ uUp \* \(\(h < 0\.0 \? min\(h, -EDGE\) : max\(h, EDGE\)\) - h\);\s*gl_FragColor = vec4\(\(texture\(uCube, from\)\.rgb \+ uFlash\.rgb \* uDisplay \* [^;]+\) \* a, a\);/);
});

test('what only draws into a target of its own says so, and is compiled and first drawn for one', () => {
    const src = (f) => fs.readFileSync(new URL(`../js/render/${f}`, import.meta.url), 'utf8');
    for (const f of ['sunshadow.js', 'irradiance.js', 'cloudscape.js', 'sky-cube.js']) assert.match(src(f), /\.userData\.offscreen = true;/, f);
    assert.match(src('context.js'), /units\.push\(o, cam, sc, toCanvas && !o\.material\.userData\?\.offscreen\)/);
    assert.match(src('context.js'), /const units = compileUnits\(!postfx\?\.inputTarget, only, but\);/, 'object by object where the scene goes to the canvas');
    assert.match(src('scenery.js'), /const seen = \(o\) => o\.material && !\(rc\.direct && o\.material\.userData\.offscreen\);/);
    assert.match(src('scenery.js'), /soon\(all\) \{ for \(const o of all\.children\) if \(!\(rc\.direct && o\.material\.userData\.offscreen\)\) dry\.push\(o\);/, 'a first set too');
    // The gate that counts a resting picture's frames waits until that is over.
    assert.match(src('scenery.js'), /get warming\(\) \{ return warming \|\| dry\.length > 0 \|\| rehearsed \|\| tide\.length > 0; \}/);
    assert.match(src('ground.js'), /status\.warming = !!scenery && scenery\.warming;/);
    assert.match(fs.readFileSync(new URL('../scripts/lib/perf-gates.mjs', import.meta.url), 'utf8'), /s\.warming === true/);
});
