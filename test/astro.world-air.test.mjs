// The air of the other worlds (js/astro/world-air.js): slant paths against an exact integral, what gets through, how long dusk lasts, and that the
// table the renderers read (astro/bodies.js worldTraits) and the shaders (world-sky.glsl.js) say the same.
import test from 'node:test';
import assert from 'node:assert/strict';
import { AIR, AGAIN, againOf, exposureAt, extinctionOf, hasAir, meanSky, phase, skyAt, skyLight, slant, through } from '../js/astro/world-air.js';
import { worldTraits } from '../js/astro/bodies.js';
import { AIR_CHUNK } from '../js/render/shaders/world-sky.glsl.js';

const DEG = Math.PI / 180, lum = (c) => 0.2126 * c[0] + 0.7152 * c[1] + 0.0722 * c[2];
const GIANTS = ['jupiter', 'saturn', 'uranus', 'neptune'];

/** The same path added up in small steps. */
function added(R, H, z, mu) {
    const far = -(R + z) * mu + Math.sqrt(((R + z) * mu) ** 2 + 2 * R * 14 * H + (14 * H) ** 2), n = 40000;
    let sum = 0;
    for (let i = 0; i < n; i++) { const t = (i + 0.5) / n * far, r = Math.sqrt((R + z) ** 2 + t * t + 2 * (R + z) * t * mu); sum += Math.exp(-(r - R) / H) * far / n; }
    return sum / H;
}

test('slant paths: Chapman’s function in closed form is within 2 % of the path added up, from the zenith to below the horizon', () => {
    for (const id of ['mars', ...GIANTS]) {
        const { R, layers: [{ H }] } = AIR[id];
        for (const alt of [90, 30, 10, 3, 1, 0, -0.5]) {
            const mu = Math.sin(alt * DEG), a = slant(R, H, 2 * H, mu), b = added(R, H, 2 * H, mu);
            assert.ok(Math.abs(a / b - 1) < 0.02, `${id} at ${alt}°: ${a} against ${b}`);
        }
    }
});

test('what gets through: less the lower it stands, nothing through the planet, blue first where there is haze', () => {
    for (const id of GIANTS) {
        let last = 1.1;
        for (const alt of [90, 40, 15, 5, 2, 0.5]) { const t = through(id, 0, Math.sin(alt * DEG)); assert.ok(lum(t) < last && t.every((v) => v >= 0 && v <= 1), `${id} ${alt}`); last = lum(t); }
        assert.ok(lum(through(id, 0, Math.sin(-8 * DEG))) < 1e-9);
    }
    const [r, , b] = through('jupiter', 0, Math.sin(5 * DEG));
    assert.ok(r > 2 * b, 'a low Sun over Jupiter is red');
    const u = through('uranus', 0, Math.sin(5 * DEG));
    assert.ok(u[1] > u[0], 'methane takes the red out of it on Uranus');
});

test('dusk: the light only ever falls as the Sun sinks, longest on dusty Mars, and the eye makes up for most of it', () => {
    const at = (id, s) => skyLight(id, s) / skyLight(id, 20);
    for (const id of ['mars', ...GIANTS]) {
        for (let s = 20, last = Infinity; s > -12; s -= 1) { const l = skyLight(id, s); assert.ok(l <= last * 1.02 && Number.isFinite(l), `${id} ${s}`); last = l; }
        assert.ok(exposureAt(id, -3) > exposureAt(id, 20));
        const day = skyLight(id, 20) * exposureAt(id, 20), dusk = skyLight(id, -2) * exposureAt(id, -2);
        assert.ok(dusk > 0.25 * day && dusk < 1.1 * day, `${id}: ${dusk / day}`);
    }
    for (const id of GIANTS) assert.ok(at('mars', -8) > 3 * at(id, -8), id);
});

test('the colours: pale blue over Jupiter, cyan on Uranus, deepest blue on Neptune, warm toward a low Sun on Saturn', () => {
    const ratio = (id, alt, az, s) => { const c = skyAt(id, alt, az, s); return [c[0] / c[1], c[2] / c[1]]; };
    assert.ok(ratio('jupiter', 65, 90, 30)[1] > 1.15);
    const u = ratio('uranus', 65, 90, 30), n = ratio('neptune', 65, 90, 30);
    assert.ok(u[0] < 0.7 && u[1] > 1.2, `uranus ${u}`);
    assert.ok(n[0] < u[0] && n[1] > u[1], `neptune ${n}`);
    const s = ratio('saturn', 5, 10, 2);
    assert.ok(s[0] > 1.05 && s[1] < 0.9, `saturn ${s}`);
    // At dusk the horizon is never black: the low air scatters the light of the whole sky.
    for (const id of GIANTS) assert.ok(lum(skyAt(id, 0.5, 0, -2)) > 0.03 * lum(skyAt(id, 20, 0, -2)), id);
});

test('phase functions: mean 1 over all directions; the mean sky lies between its darkest and its brightest', () => {
    for (const id of ['mars', ...GIANTS]) for (const l of AIR[id].layers) {
        let sum = 0;
        for (let i = 0; i < 4000; i++) sum += phase(l, -1 + (i + 0.5) / 2000) / 4000;
        assert.ok(Math.abs(sum - 1) < 0.01, `${id} ${sum}`);
    }
    const m = lum(meanSky('jupiter', 20));
    assert.ok(m > 0.005 && m < lum(skyAt('jupiter', 20, 0, 20)));
});

test('one table: the traits dim the stars by these depths, and the shader scatters with these numbers', () => {
    for (const id of GIANTS) assert.deepEqual(worldTraits(id, 'ground').ext.map((v) => v.toFixed(2)), extinctionOf(id).map((v) => v.toFixed(2)), id);
    assert.equal(extinctionOf('moon'), null);
    assert.equal(worldTraits('moon', 'ground').ext, null);
    assert.ok(hasAir('venus') && !hasAir('mercury'));
    assert.ok(AIR_CHUNK.includes(`AGAIN_K = ${AGAIN.k.toFixed(3)}, AGAIN_UP = ${AGAIN.up.toFixed(3)}`));
    for (const id of GIANTS) assert.ok(AIR[id].layers.length === 3 && againOf(id).every((v) => v > 0 && v < AGAIN.gain));
    // From under sixty kilometres of cloud nothing in the sky is ever seen.
    assert.equal(worldTraits('venus', 'ground').veiled, true);
    for (const id of ['moon', 'mercury', 'mars', ...GIANTS]) assert.ok(!worldTraits(id, 'ground').veiled, id);
});
