// Sky view 2.0 ground (procedural-landscape, twilight-lit-ground, sky-view-refraction): the GLSL
// mirrors of the pure JS (refraction, Bennett's inverse, the profile lookup) and the wiring that
// keeps the drawn sky, picking, the flare and the labels on one geometry. Render modules import
// three, so like render.transition.test.mjs these checks read source text; the shader modules are
// plain strings and are imported.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { HORIZON_SAMPLES } from '../js/geo/horizon.js';
import { liftByRefraction, refractionDeg } from '../js/astro/photometry.js';

const ROOT = fileURLToPath(new URL('..', import.meta.url));
const read = (rel) => fs.readFileSync(path.join(ROOT, rel), 'utf8');
const shader = (f) => import(pathToFileURL(path.join(ROOT, 'js/render/shaders', f)).href);
const strip = (g) => g.replace(/\/\*[\s\S]*?\*\//g, '').replace(/\/\/.*$/gm, '');
const sky = await shader('sky.glsl.js');
const bodies = await shader('bodies.glsl.js');
const ground = await shader('ground.glsl.js');

test('REFRACT_CHUNK is photometry.refractionDeg (Saemundsson, clamped at −1°, tapered to the nadir)', () => {
    const g = strip(sky.REFRACT_CHUNK);
    assert.match(g, /float hd = max\(h, -1\.0\);/);
    assert.match(g, /1\.02 \/ \(60\.0 \* tan\(radians\(hd \+ 10\.3 \/ \(hd \+ 5\.11\)\)\)\)/);
    assert.match(g, /h < -1\.0 \? r \* \(h \+ 90\.0\) \/ 89\.0 : r/);
    assert.match(g, /float e = radians\(uRefrK \* refractionDeg\(degrees\(atan\(s, l\)\)\)\);/, 'strength = the view blend');
    const js = read('js/astro/photometry.js');
    assert.match(js, /\(1\.02 \/ Math\.tan\(\(hd \+ 10\.3 \/ \(hd \+ 5\.11\)\) \* DEG\)\) \/ 60/);
    assert.match(js, /if \(altDeg < -1\) r \*= \(altDeg \+ 90\) \/ 89;/);
});

// The telescope (fields down to 0.02°, 0.08″ a pixel): through sin and cos of asin(s) + R, a GPU's
// asin (good to ~1e-4 rad) drew Venus 14″ below its label. refractLift turns the direction by R itself.
test('refractLift is liftByRefraction to 0.01″, even when the altitude comes from a rough arctangent', () => {
    const g = strip(sky.REFRACT_CHUNK);
    assert.match(g, /float ce = 1\.0 - 0\.5 \* e \* e, se = e \* \(1\.0 - e \* e \/ 6\.0\);/);
    assert.match(g, /return hz \* \(ce - s \* se \/ l\) \+ uRefrUp \* \(s \* ce \+ l \* se\);/);
    const DEG = Math.PI / 180, ARCSEC = DEG / 3600;
    const up = [0, 0, 1], want = new Float64Array(3);
    for (const [err, tol] of [[0, 0.01], [1e-5, 0.4]]) {   // 1e-5 rad: a shader's atan
        for (let alt = -89; alt <= 89.9; alt += 0.7) {
            for (const k of [0.4, 1]) {
                const s = Math.sin(alt * DEG), l = Math.cos(alt * DEG);
                const e = k * refractionDeg(alt + err / DEG) * DEG;
                const ce = 1 - 0.5 * e * e, se = e * (1 - e * e / 6);
                const x = l * (ce - s * se / l), z = s * ce + l * se;
                liftByRefraction([l, 0, s], up, k, want);
                const off = Math.hypot(x - want[0], z - want[2]) / ARCSEC;
                assert.ok(off < tol, `${alt.toFixed(1)}°, k ${k}, error ${err}: ${off.toFixed(4)}″`);
            }
        }
    }
});

test('every at-infinity element is lifted in the vertex shader; the Moon per vertex, about the camera', () => {
    assert.match(strip(sky.INFINITY_VERT_CHUNK), /mat3\(viewMatrix\) \* refractLift\(dirW\)/);
    const line = strip(sky.LINE_VERT);
    assert.match(line, /vec3 a0 = mat3\(viewMatrix\) \* refractLift\(normalize\(M \* iA\)\);/);
    assert.match(line, /vec3 b0 = mat3\(viewMatrix\) \* refractLift\(normalize\(M \* iB\)\);/);
    const moon = strip(bodies.MOON_VERT);
    assert.ok(moon.indexOf('vPw = pw.xyz;') < moon.lastIndexOf('refractLift('), 'lighting and the umbra use the true position');
    assert.match(moon, /pw\.xyz = cameraPosition \+ refractLift\(rel \/ L\) \* L;/);
});

test('DISC_FRAG flattens the Sun with Bennett (photometry.refractionFromApparentDeg), relative to its centre', () => {
    const g = strip(bodies.DISC_FRAG);
    assert.match(g, /1\.0 \/ \(60\.0 \* tan\(radians\(hd \+ 7\.31 \/ \(hd \+ 4\.4\)\)\)\)/);
    assert.match(g, /ha - uRefrV\.w \* bennettDeg\(ha\) - \(uRefrV\.z - uRefrV\.w \* bennettDeg\(uRefrV\.z\)\)/);
    assert.match(g, /float disc = 1\.0 - smoothstep\(uCoreR - uEdge, uCoreR \+ uEdge, rt\);/, 'the disc uses true-altitude radii');
    assert.match(g, /exp\(-r \/ uGlowScale\)/, 'the glow stays round');
    assert.match(read('js/astro/photometry.js'), /1 \/ Math\.tan\(\(h \+ 7\.31 \/ \(h \+ 4\.4\)\) \* DEG\) \/ 60/);
});

test('materials sharing a program all declare the lift; the alt-az grid passes none (apparent already)', () => {
    const skyJs = read('js/render/sky.js');
    assert.match(skyJs, /uRefrUp: refr\.uRefrUp,\s*uRefrK: refr\.uRefrK,/, 'createLineLayer always declares both');
    const layer = (name) => skyJs.slice(skyJs.indexOf(`name: '${name}'`), skyJs.indexOf('});', skyJs.indexOf(`name: '${name}'`)));
    for (const n of ['sky.constellations', 'sky.eqgrid', 'sky.ecliptic']) assert.match(layer(n), /refraction: refr/, n);
    assert.doesNotMatch(layer('sky.altaz'), /refraction/);
    assert.equal((skyJs.match(/\.\.\.refr,/g) || []).length, 2, 'stars and the Milky Way');
    const bodiesJs = read('js/render/bodies.js');
    assert.equal((bodiesJs.match(/\.\.\.refr,/g) || []).length, 6, 'Sun, aureole, glyphs, reticle, Moon and its depth pass');
    assert.match(bodiesJs, /name: 'bodies\.moon\.depth', vertexShader: MOON_VERT, uniforms: \{ \.\.\.refr, uNearZ: moonNearZ \}/);
    assert.match(read('js/render/trails.js'), /refraction: refr/);
    assert.match(read('js/render/totality.js'), /uRefrK: \{ value: 0 \}/);
});

test("time-lapse ghosts take the live planet glyph's exposure, the daytime display factor included", () => {
    const trails = read('js/render/trails.js');
    assert.match(trails, /gUniforms\.uExposure\.value = planetsExp \* skyViewExposure\(sunAltDeg, refr\.uRefrK\.value, obscuration\);/);
    assert.match(read('js/render/bodies.js'), /glyphUniforms\.uExposure\.value = planetsExp \* display;/);
    assert.match(read('js/render/bodies.js'), /const display = skyViewExposure\(sunAltDeg, skyBlend, obscuration\);/);
});

test('the profile texture is read exactly like horizonAltDeg (two texels, linear in azimuth)', () => {
    const g = strip(ground.LANDSCAPE_CHUNK);
    assert.match(g, /float x = azDeg \/ 360\.0 \* fn;/);
    assert.match(g, /x -= floor\(x \/ fn\) \* fn;/);
    assert.match(g, /mix\(texelFetch\(uHorizon, ivec2\(a, 0\), 0\), texelFetch\(uHorizon, ivec2\(b, 0\), 0\), x - i0\)/);
    assert.ok(HORIZON_SAMPLES <= 2048, 'WebGL2 guarantees 2048-texel textures');
    const groundJs = read('js/render/ground.js');
    assert.match(groundJs, /new THREE\.DataTexture\(hData, HORIZON_SAMPLES, 1, THREE\.RGBAFormat, THREE\.FloatType\)/);
    assert.match(groundJs, /hData\[i \* 4 \+ 2\] = horizon\.sea\[i\];\s*hData\[i \* 4 \+ 3\] = horizon\.far\[i\];/, 'sea sectors, and the ridge the plain ground draws');
    assert.match(groundJs, /THREE\.NearestFilter/);
});

test('the plain ground: a pixel-wide edge at any field, sea sectors, and mist behind the real surroundings', () => {
    const g = strip(ground.GROUND_FRAG);
    assert.match(g, /float w = clamp\(0\.75 \* fwidth\(hDeg\), 0\.003, 0\.3\);/);
    assert.match(g, /float a = 1\.0 - smoothstep\(-w, w, hDeg - top\);/);
    assert.match(g, /if \(uLandscape > 0\.5\) \{[\s\S]*#ifdef LANDSCAPE_DETAIL[\s\S]*seaColor\(/);
    // One air for the land and the sky: haze gives back the very sky behind it, and the same mist lies over both.
    assert.match(g, /ground = mix\(ground, mix\(skyAt\(d, 1\.6 \+ 2\.6 \* below\(d\)\), mist, low\), uVeil\);/);
    assert.match(g, /veil = low \* 0\.94 \* uVeil \* \(1\.0 - a\);/);
    assert.match(g, /return c \* T \+ skyAt\(d, 1\.6 \+ 2\.6 \* below\(d\)\) \* \(1\.0 - T\);/, 'never brighter than the sky it stands before');
    assert.match(g, /float below\(vec3 d\) \{ return smoothstep\(0\.0, 0\.10, -dot\(d, uUp\)\); \}/, 'the very sky down to the horizon; under it no gap in the clouds hangs as a curtain');
    const groundJs = read('js/render/ground.js');
    assert.match(groundJs, /c && c\.name !== 'low' \? \{ LANDSCAPE_DETAIL: '', LANDSCAPE_GLINT: '' \} : \{\}/);
    assert.match(groundJs, /layerOn = horizon\.enabled = l\.landscape !== false;/);
});

test('the real surroundings share the ground\'s light, load on demand and only when wanted', async () => {
    const sc = await shader('scenery.glsl.js');
    for (const f of [sc.TERRAIN_FRAG, sc.BUILDING_FRAG, ground.GROUND_FRAG]) assert.ok(f.includes(ground.LAND_LIGHT_CHUNK));
    const groundJs = read('js/render/ground.js');
    assert.doesNotMatch(groundJs, /^import .*scenery/m, 'no static import: the boot does not pay for it');
    assert.match(groundJs, /import\('\.\/scenery\.js'\)/);
    assert.match(groundJs, /const wish = inSky && layerOn && !marsHost && [^;]*, need = wish && online;/);
    // The tier picks the shader variants, so it is set before they compile in the background (else the first draw links them: 1 s); so do the hour, the weather and the place, by which the first set is made.
    assert.match(groundJs, /scenery\.setQuality\(cfg\);[^\n]*\n\s*group\.add\(scenery\.object3d\);\s*stepper = walks\.createSteps\([^\n]*\n\s*clouds\?\.\(\)\?\.standIn\(\);\s*[^\n]*createSkyCube[^\n]*standIns\);\n[^\n]*\n\s*scenery\.setEye\(eyeM\);\s*scenery\.setWeather\(weather\);\s*scenery\.setLight\(light\);\s*syncScenery\(\);\s*scenery\.warm\(\);/);
    // Depth: the scenery fills the front of the range, before anything the sky wrote (z/w in [-1, -0.1]).
    const n = Number(sc.TERRAIN_VERT.match(/S_NEAR = ([\d.]+)/)[1]), f = Number(sc.TERRAIN_VERT.match(/S_FAR = ([\d.]+)/)[1]);
    const zw = (w) => (0.45 * ((f + n) * w - 2 * f * n) / (f - n) - 0.55 * w) / w;
    assert.ok(Math.abs(zw(n) + 1) < 1e-9 && Math.abs(zw(f) + 0.1) < 1e-9 && zw(10) < zw(1000));
});

test('twilight-lit ground: tied to the dome\'s twilight factor and kept under the brightened haze band', () => {
    const g = strip(ground.GROUND_FRAG);
    assert.match(g, /tw = smoothFall\(4\.0, -1\.0, uSunAltDeg\) \* exp\(-max\(-uSunAltDeg, 0\.0\) \/ 5\.5\)/);
    // Display-referred levels: the twilight term at −3°, −6° and −12° (its luminance).
    const smoothFall = (e0, e1, x) => { const t = Math.min(1, Math.max(0, (x - e0) / (e1 - e0))); return t * t * (3 - 2 * t); };
    const smoothstep = (e0, e1, x) => smoothFall(e0, e1, x);
    const tw = (a) => smoothFall(4, -1, a) * Math.exp(-Math.max(-a, 0) / 5.5) * smoothstep(-17, -10, a) * (1 - smoothstep(2, 12, a));
    // The Earth palette (GROUND_FRAG's #else branch; #define MARS swaps in the Martian one).
    assert.match(g, /\+ G_TWI \* tw \+/);
    const m = g.match(/#else[\s\S]*?const vec3 G_TWI = vec3\(([\d.]+), ([\d.]+), ([\d.]+)\);/);
    assert.ok(m, 'twilight ground colour');
    const lum = 0.2126 * Number(m[1]) + 0.7152 * Number(m[2]) + 0.0722 * Number(m[3]);
    const at = (a) => lum * tw(a);
    assert.ok(at(-3) > 0.02 && at(-3) < 0.035, `−3°: ${at(-3)}`);
    assert.ok(at(-6) > 0.01 && at(-6) < 0.025, `−6°: ${at(-6)}`);
    assert.ok(at(-12) < 0.006 && at(-17) === 0, `−12°: ${at(-12)}`);
    // The haze band gets more twilight light than the land (×0.25 at the horizon line, on top of the sky).
    assert.match(g, /hazeCol \+= \(H_TWI \* tw/);
    const h = g.match(/#else[\s\S]*?const vec3 H_TWI = vec3\(([\d.]+), ([\d.]+), ([\d.]+)\);/);
    assert.ok(h);
    const hl = 0.2126 * Number(h[1]) + 0.7152 * Number(h[2]) + 0.0722 * Number(h[3]);
    assert.ok(hl > 1.5 * lum, `haze ${hl} vs land ${lum}`);
});

test('one air: the mist is held to the sky behind it, and the sky gets the land\'s fog and lamplight', () => {
    const g = read('js/render/shaders/ground.glsl.js'), s = read('js/render/shaders/scenery.glsl.js'), js = read('js/render/scenery.js');
    assert.match(g, /back = skyAt\(f, 2\.0 \+ 3\.0 \* below\(d\)\)/);
    assert.match(g, /return mix\(held, mix\(m, /);
    assert.match(g, /mist = mistLight\(d\);[\s\S]*mistToSky\(abs\(edge\)\)/);
    assert.match(s, /vec4\(lampAir\(e, 380\.0\)/);
    // Once the place stands the air pass has the lamplight for walls and sky alike: nowhere twice, and in the mirrors too.
    const air = read('js/render/air.js'), loop = (t, n) => new RegExp(`for \\(int i = 0; i < ${n}[\\s\\S]*?a = b;`).exec(t)[0];
    assert.match(s, /if \(uNightK <= 0\.0 \|\| uFogL\.a >= 1\.0 \|\| uBeams > 0\.5\) return vec3\(0\.0\);/);
    assert.match(js, /glowMat\.visible = own\.uNightK\.value > 0 && AIR\[tier\] > 0 && !opaque;/);
    assert.match(js, /mood\.lampK = opaque && tier !== 'low' \? 5 \* Math\.min\(uMist\.value\.x, 0\.006\) \* own\.uNightK\.value/);
    assert.match(s, /LAMP \* sum \* min\(uMist\.x, 0\.006\) \* 5\.0 \* uNightK/);
    assert.equal((air.match(/lampHaze\(/g) ?? []).length, 3);
    for (const k of [/3\.5\)\)\.a/, /0\.8\)\)\.a/, /exp\(-max\([^;]*- 2\.0, 0\.0\) \/ 7\.0 - uMist\.x \* b\) \* \(b - a\)/, /, 1\.6\)/]) for (const t of [loop(s, 'AIR_STEPS'), loop(air, 'LAMP_STEPS')]) assert.match(t, k);
    assert.match(js, /for \(const m of p\.made\) group\.remove\(m\);/, 'only what is the place\'s own goes with it: the glow survives');
    // Whole decimetres: a wall on the edge of one more window must not flicker between two layouts.
    assert.match(s, /L = floor\(vWall\.w \* 10\.0 \+ 0\.5\) \* 0\.1/);
});

test('one horizon for everything: the flare, picking and labels test the shared profile with the lift', () => {
    assert.match(read('js/render/flare.js'), /clearanceDeg\(horizon, sunA, upA, northA, eastA, skyBlend\)/);
    assert.match(read('js/render/bodies.js'), /clearanceDeg\(horizon, d, upS, northS, eastS, skyBlend\) < -0\.3/);
    const labels = read('js/render/labels.js');
    assert.match(labels, /liftByRefraction\(d, upS, refrK, LIFT\)/);
    assert.match(labels, /horizonAltDeg\(landscape, azimuthDeg\(d, northS, eastS\)\)/);
    assert.match(read('js/app/labels-feed.js'), /labelBelow\(snap\.bodies\[i\], sky, view && view\.horizon\)/);
    const main = read('js/main.js');
    for (const m of ['createBodies(rc, { textures, horizon })', 'textures, horizon, reducedMotion: rm, online: !env.saveData', 'createFlare(rc, { horizon, clouds })']) {
        assert.ok(main.includes(m), m);
    }
    assert.match(main, /getTierCfg: \(\) => currentCfg, horizon,/);
});

test('the way down leads through cloud, never seen from where the globe can be looked at, and the land waits under mist', async () => {
    const earth = await shader('earth.glsl.js'), rig = read('js/camera/rig.js'), js = read('js/render/ground.js');
    const [, full, none] = earth.EARTH_SHADER.fragment.match(/dive = 1\.0 - smoothstep\(([\d.]+), ([\d.]+), alt\)/).map(Number);
    const least = Number(rig.match(/const MIN_DIST = ([\d.]+);/)[1]) - 1, from = Number(rig.match(/const ABOVE_R = ([\d.]+);/)[1]) - 1, eye = Number(rig.match(/const EYE_R = ([\d.]+);/)[1]) - 1;
    assert.ok(none < least && full < none, 'not a wisp at the nearest zoom');
    // All of it is there before the ground has covered the globe (skyBlend 0.5, groundCover).
    const k = Math.log(full / from) / Math.log(eye / from) / 0.9;
    assert.ok(k * k * (3 - 2 * k) < 0.5, `whole at skyBlend ${(k * k * (3 - 2 * k)).toFixed(2)}`);
    assert.match(js, /scenery\.state === 'loading' \|\| \(scenery\.state === 'ready' && scenery\.veil < 0\.999\)/);
    assert.match(js, /uFall\.value = marsHost \? 0 : Math\.max\(blend >= 1 \? 0 : /);
});

test('indirect light: walls throw back their own colour, shops light the street, and both reach the probes', () => {
    const gi = read('js/render/irradiance.js'), sc = read('js/render/scenery.js');
    assert.match(gi, /own = house\.a > 0\.25 \? plaster\(house\.rgb\)/);
    assert.match(gi, /shop = smoothstep\(0\.7, 0\.95, house\.a\)[^;]*\* uLit\.z;/);
    assert.match(sc, /\.\.\.\(site\.walls && \{ uWalls: /);
    assert.match(sc, /function leave\(p\) \{[\s\S]*?for \(const t of Object\.values\(p\.maps\)\) t\.dispose\(\);/, 'and is let go of with the place');
    assert.match(read('js/geo/scenery-worker.js'), /s\.walls \? \[s\.walls\.buffer\]/);
});

test('a try nobody asked for changes nothing on screen until it succeeds', () => {
    const js = read('js/render/scenery.js');
    assert.match(js, /if \(wanted && problem\) \{ hushed = true; retry\(\); \}/);
    assert.match(js, /if \(!hush \|\| state === 'off'\) setState\('loading'\)/);
    assert.match(js, /if \(news\) \{\s*state = '';[^\n]*\n\s*setState\(now\);\s*rc\.invalidate\(\);/, 'the same bad news again draws no frame');
    assert.match(js, /else if \(data\.skyline\) \{/, 'word that nothing is being built is no skyline');
});
