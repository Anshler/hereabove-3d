// The light of nature in the sky view: what the low Sun, the planets at dusk, the Moon on water and in the Earth's shadow, and
// an eclipse of the Sun are drawn with. The render modules run here without a GPU: what they set is read from their uniforms.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { register } from 'node:module';
import * as P from '../js/astro/photometry.js';
import { BODIES } from '../js/astro/bodies.js';
import { createSnapshot, computeSnapshot } from '../js/astro/snapshot.js';

register('./helpers/three-hooks.mjs', import.meta.url);
const THREE = await import('three');
const { createBodies } = await import('../js/render/bodies.js');
const { skyViewExposure } = await import('../js/render/sky.js');

const read = (p) => fs.readFileSync(new URL(`../${p}`, import.meta.url), 'utf8');
const lum = (r, g, b) => 0.2126 * r + 0.7152 * g + 0.0722 * b;
const camera = new THREE.PerspectiveCamera(60, 16 / 9, 0.01, 100);
camera.position.set(0, 1, 0);
camera.updateMatrixWorld();
const rc = (extra) => ({ tier: { name: 'high', bloom: {} }, renderer: { getDrawingBufferSize: (v) => v.set(1280, 720), getPixelRatio: () => 1 }, invalidate() {}, camera, ...extra });
/** The bodies' uniforms as drawn from a place at an instant. */
function drawn(t, latDeg, lonDeg, extra) {
    const snap = createSnapshot();
    computeSnapshot(Date.parse(t), { latDeg, lonDeg, elevM: 0 }, snap, { detail: 'full' });
    const m = createBodies(rc(extra)), alt = snap.observer.sunAltDeg, obsc = snap.eclipse.obscurationAtObserver;
    m.apply(snap);
    m.update({ skyBlend: 1, camera, timeS: 0, exposure: P.exposureFor(alt, 1, null, obsc) });
    const of = (name) => m.object3d.children.find((c) => c.name === name);
    const u = (name) => Object.fromEntries(Object.entries(of(name).material.uniforms).map(([k, v]) => [k, v.value?.clone?.() ?? v.value]));
    const out = { alt, snap, sun: u('bodies.sun'), moon: u('bodies.moon'), halo: u('bodies.aureole'), planets: of('bodies.glyphs').geometry.getAttribute('iParams').array.slice(), light: of('bodies.glyphs').geometry.getAttribute('iColor').array.slice() };
    m.dispose();
    return out;
}

test('the setting Sun is brighter than the brightest sky before it at every height, and its glow only shrinks', () => {
    // What a low sky can reach: skyKnee's asymptote with uLowSun 1.
    const knee = /float k0 = mix\(0\.6, ([\d.]+), uLowSun\), kr = mix\(0\.28, ([\d.]+), uLowSun\)/.exec(read('js/render/shaders/ground.glsl.js')), most = Number(knee[1]) + Number(knee[2]);
    let before = Infinity, from = 99;
    for (const t of ['16:09:35', '16:49:35', '17:05:34', '17:19:10', '17:24:22', '17:27:30', '17:29:30']) {
        const { sun, alt } = drawn(`2026-03-20T${t}Z`, 0.3925, 9.44), c = sun.uCoreColor, g = sun.uGlowColor;
        assert.ok(alt < from); from = alt;
        const shown = lum(c.r + g.r * sun.uGlowGain, c.g + g.g * sun.uGlowGain, c.b + g.b * sun.uGlowGain);
        assert.ok(lum(c.r, c.g, c.b) > 1.2 * most && shown > 1.7 * most, `at ${alt.toFixed(1)}° the disc shows ${shown.toFixed(2)}`);
        assert.ok(c.r > c.g && c.g > c.b, 'in its own hue');
        if (alt < 9) {
            const glow = lum(g.r, g.g, g.b) * sun.uGlowGain * sun.uGlowScale;
            assert.ok(glow < before, `the glow shrinks: ${glow} after ${before} at ${alt.toFixed(1)}°`);
            assert.ok(g.g / g.r > c.g / c.r, 'gold where the disc is red');
            before = glow;
        }
    }
});

test('planets come out by the limit of sight: Venus a spark by day, Jupiter after sunset, Mercury in the last of civil twilight', () => {
    for (let a = -30; a < 60; a += 0.5) assert.ok(P.planetLimitMag(a + 0.5) <= P.planetLimitMag(a) + 1e-9, `at ${a}°`);
    assert.equal(P.planetLimitMag(-40), 6);
    assert.ok(P.planetLimitMag(30) > -4 && P.planetLimitMag(30) < -3, 'Venus alone');
    assert.ok(P.planetLimitMag(0) < -2.7 && P.planetLimitMag(-3) > -2 && P.planetLimitMag(-6) > 0);
    assert.ok(P.planetLimitMag(60, 1) === P.TOTALITY_STAR_LIMIT_MAG && P.planetLimitMag(-40, 0.5) === 6, 'an eclipse only adds');
    // Namib, 2026-06-15: Venus −3.9, Jupiter −1.9, Mercury 0.4 in the west. (w − 1: how near the edge of sight, 1.15 and more is gone.)
    const near = (t, id) => { const d = drawn(t, -24.73, 15.29); return d.planets[(BODIES.findIndex((b) => b.id === id) - 2) * 4 + 3] - 1; };
    assert.ok(near('2026-06-15T16:12:30Z', 'venus') > 0.7 && near('2026-06-15T16:12:30Z', 'venus') < 1, 'a spark at sunset');
    assert.ok(near('2026-06-15T16:12:30Z', 'jupiter') > 1.1, 'no Jupiter yet');
    assert.ok(near('2026-06-15T16:33:00Z', 'jupiter') < 1 && near('2026-06-15T16:33:00Z', 'mercury') > 1.1);
    assert.ok(near('2026-06-15T18:00:00Z', 'mercury') === 0 && near('2026-06-15T18:00:00Z', 'venus') === 0, 'at night all as ever');
    const g = read('js/render/shaders/bodies.glsl.js');
    assert.match(g, /iParams\.y \* spread \* \(1\.0 - smoothstep\(0\.98, 1\.15, day\)\)/);
});

test('the light of Jupiter and Saturn is far paler than their labels', () => {
    const c = (h) => new THREE.Color(h);
    for (const id of ['jupiter', 'saturn']) {
        const b = BODIES.find((x) => x.id === id), l = c(b.light), k = c(b.color);
        assert.ok(l.b / l.r > 0.5 && l.b / l.r > 2 * k.b / k.r, id);
    }
});

test('a solar eclipse: everything falls steadily to totality\'s level, most of it at the end, and the glare outlasts the light', () => {
    // Luxor 2027-08-02, second contact 10:01:56: the covered area by seconds before it.
    const at = [[-600, 0.86178], [-300, 0.93861], [-120, 0.98097], [-60, 0.99272], [-30, 0.99738], [-10, 0.99955], [-4, 0.99993], [1, 1]];
    let before = 1;
    const total = at.map(([, o]) => P.eclipseDayGain(o) + P.totalityShare(o) * 1e-5 ** 0.17);
    total.forEach((v, i) => { assert.ok(v < before, `brighter again at ${at[i][0]} s`); before = v; });
    assert.ok(total[2] > 0.35 && total[2] < 0.45, `two minutes before: ${total[2]}`);
    assert.ok(total[4] / total[7] > 1.6, 'the last half minute still takes a good part');
    assert.ok(P.totalityShare(0.98097) < 0.01 && P.totalityShare(0.99738) < 0.05 && P.totalityShare(1) === 1, 'no night two minutes early');
    assert.equal(P.eclipseDayGain(0), 1);
    assert.equal(P.eclipseDayGain(1), 0);
    assert.ok(Math.abs(skyViewExposure(60, 1, 0.98) - skyViewExposure(60, 1, 0)) < 0.01 && skyViewExposure(60, 1, 1) === 1);
    const glare = (t) => drawn(t, 25.6989, 32.6421).sun.uGlowGain;
    const full = glare('2027-08-02T08:00:00Z');
    assert.ok(glare('2027-08-02T09:59:56Z') > 0.9 * full, 'as dazzling as ever with 0.4 % of the light');
    assert.ok(glare('2027-08-02T10:01:49Z') < 0.2 * full && glare('2027-08-02T10:02:30Z') === 0);
});

test('a lunar eclipse to the naked eye: half covered it still dazzles, and in totality it is among the brightest things there', () => {
    const at = (t) => drawn(t, -23.7, 133.88).moon.uGlare, full = at('2025-09-07T15:00:00Z');
    assert.ok(full > 0.95);
    assert.ok(at('2025-09-07T17:00:00Z') > 0.75 * full && at('2025-09-07T18:12:00Z') >= 0.6 * full - 1e-9);
    assert.equal(drawn('2025-09-07T18:12:00Z', -23.7, 133.88).halo.uGlowGain, 0, 'no halo in the umbra');
    assert.ok(drawn('2025-09-07T15:00:00Z', -23.7, 133.88, { moonVeil: 0.99 }).moon.uGlare < 0.02, 'nor any dazzle through a deck');
});

test('the Moon\'s shader undoes the night vision that the picture is graded with', () => {
    const glsl = read('js/render/shaders/bodies.glsl.js'), post = read('js/render/postfx.js');
    const [, w, tint] = /dot\(c, vec3\(([^)]*)\)\) \* vec3\(([^)]*)\), s\)/.exec(post).map((s) => s.split(',').map(Number));
    const back = /col = max\(\(col - vec3\(([^)]*)\) \* \(s \* dot\(col, vec3\(([^)]*)\)\) \/ \(1\.0 \+ ([\d.]+) \* s\)\)\) \/ \(1\.0 - s\), 0\.0\);/.exec(glsl);
    assert.deepEqual(back[1].split(',').map(Number), tint);
    assert.deepEqual(back[2].split(',').map(Number), w);
    assert.ok(Math.abs(w[0] * tint[0] + w[1] * tint[1] + w[2] * tint[2] - 1 - Number(back[3])) < 1e-3);
    // Copper comes through it as copper.
    const c = [0.16, 0.05, 0.03], s = 0.4, dot = (a, b) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2], D = s * dot(c, w) / (1 + Number(back[3]) * s);
    const sent = c.map((v, i) => (v - tint[i] * D) / (1 - s)), shown = sent.map((v, i) => v * (1 - s) + s * dot(sent, w) * tint[i]);
    shown.forEach((v, i) => assert.ok(Math.abs(v - c[i]) < 1e-3, `${shown}`));
});

test('water mirrors the disc: no Sun behind a cloud, and the Moon\'s path in its own colour, after dusk, no brighter than the Moon', () => {
    const js = read('js/render/scenery.js');
    assert.match(js, /bare = clear\(L\.sun, s\) \* \(1 - L\.sunVeil\) \/ \(1 - 0\.94 \* thin\);/);
    assert.match(js, /uKeyGlint\.value\.copy\(own\.uKeyCol\.value\)\.multiplyScalar\(3\.5 \* bare\);/);
    assert.match(js, /uKeyGlint\.value\.set\(e\[0\], e\[1\], e\[2\]\)\.multiplyScalar\([^;]*\(1 - L\.moonVeil\) \* \(1 - smooth\(-10, -5, s\)\)\);/);
    assert.match(js, /uKeyDisc\.value\.set\(e\[0\], e\[1\], e\[2\]\)\.multiplyScalar\([^;]*L\.moonDisc\);/);
    assert.doesNotMatch(js, /uKeyDisc\.value\.setScalar\(1e3\)/);
    assert.match(js, /1 - smooth\(-2\.6, -0\.8, s\)/);
});

test('the first light on a peak is rose and weaker than the gold that follows', () => {
    const [r, g, b] = /uKeyHigh\.value\.set\(([^)]*)\)/.exec(read('js/render/scenery.js'))[1].split(',').map(Number);
    assert.ok(r / g > 3.5 && b < g && lum(r, g, b) < 1, `${[r, g, b]}`);
});
