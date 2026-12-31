// The air pass of the sky view's real surroundings (js/render/air.js, postfx.js): it reads the depth the
// scenery writes, never lights a pixel from under a building, and keeps occlusion soft and faint.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';

const read = (p) => fs.readFileSync(new URL(`../${p}`, import.meta.url), 'utf8');
const air = read('js/render/air.js'), scenery = read('js/render/shaders/scenery.glsl.js'), postfx = read('js/render/postfx.js');

test('metres() inverts sceneryClip: the depth buffer gives back the distance along the view', () => {
    const near = Number(scenery.match(/S_NEAR = ([\d.]+)/)[1]), far = Number(scenery.match(/S_FAR = ([\d.]+)/)[1]);
    assert.ok(air.includes(`(160000.0 + 0.25) / (160000.0 - 0.25)`) && near === 0.25 && far === 160000, 'the same planes');
    const A = (far + near) / (far - near), B = 2 * far * near / (far - near);
    for (const w of [0.3, 1.7, 40, 900, 30000]) {
        const zn = ((far + near) * w - 2 * far * near) / (far - near), d = ((0.45 * zn - 0.55 * w) / w + 1) / 2;
        assert.ok(d >= 0 && d <= 0.4501, `scenery depth ${d}`);
        const back = B / (A - ((d * 2 - 1) + 0.55) / 0.45);
        assert.ok(Math.abs(back - w) < w * 1e-6, `${w} → ${back}`);
    }
});

test('reflections come from the screen only where a surface mirrors and the ray really meets something', () => {
    assert.match(air, /float mirrorK = 1\.0 - texture\(tScene, vUv\)\.a;/);
    assert.match(air, /vec3 seen = min\(pcFinite\(texture\(tScene, at\)\.rgb\), vec3\(4\.0\)\);/);
    assert.match(air, /add \+= mix\(uMiss \* lid, seen, hit \* edge\.x \* edge\.y\) \* mirrorK;/, 'what it meets, and past the picture\'s edge a dim guess, no black hole');
    assert.match(air, /abs\(dot\(n, uUpV\)\) > 0\.955 \* length\(n\)\) \{ hit = 0\.0; lid = 0\.3; \}/, 'a ray that rises never meets the upper side of what lies flat');
    assert.match(air, /if \(i == 0\) step = t;/, 'and it looks from the water itself on: a wall\'s foot stands right in it');
    const guess = Number(/uMiss\.value\.copy\(mood\.miss\.value\)\.multiplyScalar\(([\d.]+) \* mood\.display\.value\)/.exec(air)[1]);
    assert.ok(guess > 0.08 && guess < 0.25, 'the light of a whole sky is some ten times what a wall gives back: more, and a wet street uphill is white as snow');
    // Dry streets mirror nothing: the strength is water or what the weather left (rain, or the damp of fog).
    assert.match(scenery, /if \(water > 0\.01 \|\| uWet > 0\.0 \|\| uFogL\.a > 0\.0\) \{/);
    assert.match(scenery, /float still = max\(water, stand \* \(1\.0 - snow\)\), k = max\(still, max\(damp \* 0\.42, film \* hard \*/);
    assert.match(scenery, /float damp = 0\.7 \* uFogL\.a \*/);
    // What a wet street changes in this pass stays behind its wetness; dry, only water mirrors, and its ripples draw the lights out long.
    // (A river does not turn into a clear mirror while the streets dry: its own smear goes out only as the film's comes in, and so does what the picture itself shows.)
    const [, from, to] = air.match(/float matte = uWet <= 0\.0 \? 0\.0 :[^;]*dry = 1\.0 - smoothstep\(([\d.]+), ([\d.]+), uWet\), sway = min\(uSway,[^;]*\* dry;/).map(Number), wider = Number(air.match(/if \(matte > max\(0\.02, ([\d.]+) \* sway\) && hit > 0\.0\) \{/)[1]);
    for (let wet = 0; wet <= 1; wet += 0.01) { const x = Math.min(Math.max((wet - from) / (to - from), 0), 1), sway = 0.048 * (1 - x * x * (3 - 2 * x)); assert.ok(Math.max(wet, wider * sway) > 0.3, `wet ${wet.toFixed(2)}: ${Math.max(wet, wider * sway)}`); }
    assert.match(scenery, /soaking = smoothstep\(0\.0, 0\.4, uWet\);[\s\S]*?uOpaque \* mix\(1\.0, keeps \* soaking, water\) : 0\.0;[\s\S]*?far1 = uNightK > 0\.0 \? 1\.0 : max\(smoothstep\(0\.02, 0\.1, clean\), soaking\);/);
    assert.match(air, /if \(hit < 0\.5 && lid == 1\.0 && D\.z < -0\.05\) \{[^\n]*\n[^\n]*\n[^\n]*metres\(far\) > 9e5\) \{ at = far; hit = 1\.0; t = 1e4; \}/, 'past everything the sky, wherever the picture shows it');
    assert.match(scenery, /float keeps = max\(clean, 0\.4 \+ 0\.4 \* uNightK\);/, 'and none of them is lost on a rough river');
});

test('ambient occlusion stays faint, soft, and off surfaces the Sun lights', () => {
    const most = Number(air.match(/AO_MOST = ([\d.]+)/)[1]);
    assert.ok(most <= 0.35, `at most ${most}`);
    assert.match(air, /1\.0 - 0\.75 \* smoothstep\(0\.10, 0\.60, dot\(texture\(tScene, vUv\)\.rgb/);
    assert.doesNotMatch(scenery, /contact line/i, 'no painted lines at the foot of walls');
});

test('nothing after the air draws into what it reads: no settling, no copies, and the depth resolved only for who asks', () => {
    for (const f of ['js/render/accum.js', 'js/render/supersample.js']) { assert.match(read(f), /this\.composer\.readBuffer = \w/, f); assert.doesNotMatch(read(f), /setRenderTarget\(readBuffer\)/, f); }
    assert.match(postfx, /for \(const p of \[ssPass, accumPass\]\) if \(p\) p\.composer = composer;/);
    assert.match(postfx, /resolveDepthBuffer = !!airPass\?\.enabled \|\| !!rain\?\.pass\.enabled \|\| n > 0;\n\s+firstBuffers\(\);/);
    // The bloom's light: UnrealBloomPass adds rgb times alpha, and so does the final pass; between two frames the rain has it in its picture already.
    assert.match(postfx, /c \+= glow\.rgb \* \(glow\.a \* uGlow\) \/ \(1\.0 \+ uSpill \* dot\(c, /);
    assert.match(postfx, /uGlow\.value = fades \? 1 : 0;/);
    const body = /function renderBloom\([\s\S]*?\n\}/.exec(postfx)[0];
    assert.doesNotMatch(body, /clear\(|blendMaterial/);
});

test('the pass sits before the averaging and the bloom and settles the multisampled scene once; its code comes with the surroundings', () => {
    assert.doesNotMatch(postfx, /import [^\n]*air\.js/);
    assert.match(postfx, /Air = m\.Air;\s*makeAir\(tierName\);\s*rebuildPasses\(\);/);
    assert.match(read('js/render/scenery.js'), /Air: AirPass,[\s\S]*?rc\.setMood\?\.\(mood\);[\s\S]*?warm\(\) \{/);
    assert.ok(postfx.indexOf('composer.addPass(airPass)') < postfx.indexOf('composer.addPass(accumPass)'));
    assert.match(air, /gl_FragColor = vec4\(c, 1\.0\);/, 'the mirror strength in the alpha goes no further');
    // Into the composer's plain buffer, where the later passes stay: no second resolve.
    assert.match(air, /this\.needsSwap = true;/);
    assert.match(postfx, /composer\.renderTarget1 = new THREE\.WebGLRenderTarget\(target\.width, target\.height, \{ type: target\.texture\.type, depthBuffer: false, stencilBuffer: false \}\);/);
    assert.match(postfx, /firstBuffers\(\);\n[^\n]*\n\s+composer\.render\(0\);/);
});

test('the film: middle grey stays put, darks open, lights keep their hue; three\'s ACES then shows exactly that', () => {
    // The same arithmetic as FINAL_FRAG's filmOf and beforeAces, and three's ACESFilmicToneMapping (exposure 1).
    const mul = (m, v) => [0, 1, 2].map((r) => m[r] * v[0] + m[r + 3] * v[1] + m[r + 6] * v[2]);
    const film = (c) => {
        const l = 0.2126 * c[0] + 0.7152 * c[1] + 0.0722 * c[2], g = (l / 0.18) ** 0.14, x = c.map((v) => 0.18 * (v / 0.18) ** 1.12 * g);
        const f = (v) => (1 - Math.exp(-1.45 * v)) * v / (v + 0.010), m = Math.max(...x);
        return x.map((v) => Math.min(0.992, 0.5 * f(v) + 0.5 * v * f(m) / m));
    };
    const num = (name) => postfx.match(new RegExp(`const mat3 ${name} = mat3\\(([^)]*)\\)`))[1].split(',').map(Number);
    const OUT = num('OUT'), IN = num('IN');
    const before = (t) => {
        const v = mul(OUT, t).map((y0) => { const y = Math.min(y0, 0.9985), a = 0.983729 * y - 1, b = 0.4329510 * y - 0.0245786, k = 0.238081 * y + 0.000090537; return (-b - Math.sqrt(b * b - 4 * a * k)) / (2 * a); });
        return mul(IN, v).map((x) => Math.max(0, x * 0.6));
    };
    const aces = (c) => {
        const v = mul([0.59719, 0.07600, 0.02840, 0.35458, 0.90834, 0.13383, 0.04823, 0.01566, 0.83777], c.map((x) => x / 0.6)).map((x) => (x * (x + 0.0245786) - 0.000090537) / (x * (0.983729 * x + 0.4329510) + 0.238081));
        return mul([1.60475, -0.10208, -0.00327, -0.53108, 1.10813, -0.07276, -0.07367, -0.00605, 1.07602], v).map((x) => Math.min(1, Math.max(0, x)));
    };
    for (const c of [[0.18, 0.18, 0.18], [0.02, 0.03, 0.05], [0.4, 0.7, 1.3], [2.2, 1.0, 0.3], [0.9, 0.85, 0.8]]) {
        const want = film(c), got = aces(before(want));
        for (let i = 0; i < 3; i++) assert.ok(Math.abs(want[i] - got[i]) < 0.004, `${c}: ${want} shown as ${got}`);
    }
    assert.ok(Math.abs(film([0.18, 0.18, 0.18])[0] - 0.2175) < 0.005);
    // The final pass spares a colour that way there and back only where it changes nothing: within 1.2 of 255 on the screen.
    const [, dark, a, b] = postfx.match(/there = uMood >= 1\.0 && min\(min\(film\.r, film\.g\), film\.b\) >= most \* max\(([\d.]+), ([\d.]+) \* most - ([\d.]+)\);/).map(Number);
    const code = (v) => 255 * (v <= 0.0031308 ? 12.92 * v : 1.055 * v ** (1 / 2.4) - 0.055);
    let spared = 0, all = 0;
    for (let r = 0; r < 0.99; r += 0.047) for (let g = 0; g < 0.99; g += 0.047) for (let u = 0; u < 0.99; u += 0.047) {
        const t = [r, g, u], most = Math.max(...t);
        all++;
        if (Math.min(...t) < most * Math.max(dark, a * most - b)) continue;
        spared++;
        aces(before(t)).forEach((v, i) => assert.ok(Math.abs(code(v) - code(t[i])) < 1.2, `${t}: ${v}`));
    }
    assert.ok(spared > 0.2 * all, `${spared} of ${all}`);
    const sky = film([0.4, 0.7, 1.3]), old = aces([0.4, 0.7, 1.3]);
    assert.ok(sky[2] / sky[0] > old[2] / old[0] * 1.2, 'a bright blue stays blue');
});
