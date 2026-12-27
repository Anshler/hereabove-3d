// The sky view's horizon (js/geo/horizon.js): flat on Earth unless a real skyline is installed, a low
// deterministic ridge on Mars, sea sectors, and one query that every JS horizon test uses.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
    HORIZON_SAMPLES, FAR_RIDGE_MAX_DEG, SEA_SECTORS,
    createHorizon, buildHorizon, setSkyline, openAzimuth, goldenAzimuth, horizonSeed, horizonAltDeg, azimuthDeg, clearanceDeg, seaSectors,
} from '../js/geo/horizon.js';
import { refractionDeg } from '../js/astro/photometry.js';

const close = (a, b, tol, msg) => assert.ok(Math.abs(a - b) <= tol, `${msg ?? ''} expected ${b} ± ${tol}, got ${a}`);
const PARIS = [48.8566, 2.3522];
const UP = [0, 1, 0], NORTH = [0, 0, -1], EAST = [1, 0, 0];
/** Unit vector at (alt, az) in the frame above (degrees). */
function dir(altDeg, azDeg) {
    const h = (altDeg * Math.PI) / 180, A = (azDeg * Math.PI) / 180;
    return [Math.sin(A) * Math.cos(h), Math.sin(h), -Math.cos(A) * Math.cos(h)];
}

test('an empty profile is flat and disabled: every query is the mathematical horizon', () => {
    const h = createHorizon();
    assert.equal(h.n, HORIZON_SAMPLES);
    for (const a of [h.far, h.sea, h.alt]) assert.ok(a instanceof Float32Array && a.length === HORIZON_SAMPLES);
    assert.equal(h.enabled, false);
    h.alt.fill(1);
    assert.equal(horizonAltDeg(h, 123), 0, 'disabled');
    assert.equal(horizonAltDeg(null, 123), 0);
    h.enabled = true;
    assert.equal(horizonAltDeg(h, 123), 1);
    assert.equal(horizonAltDeg(h, NaN), 0);
});

test('nothing on Earth is invented: without map data the horizon is flat everywhere', () => {
    for (const [lat, lon] of [[48.86, 2.35], [39.74, -104.99], [64.1, -21.9], [-90, 0]]) {
        const h = buildHorizon(createHorizon(), lat, lon, {});
        assert.ok(h.alt.every((a) => a === 0) && h.far.every((a) => a === 0), `${lat},${lon}`);
    }
});

test('Mars: a low ridge, deterministic per place (rounded to 0.1°), different between places', () => {
    const at = (lat, lon) => buildHorizon(createHorizon(), lat, lon, { ridge: true });
    const a = at(18.44, 77.45);
    assert.deepEqual(a.alt, at(18.4447, 77.4508).alt, 'same 0.1° cell, same horizon');
    assert.notDeepEqual(a.alt, at(18.6, 77.45).alt);
    assert.equal(horizonSeed(10, 180), horizonSeed(10, -180), 'the date line is one place');
    assert.notEqual(horizonSeed(10, 20), horizonSeed(20, 10));
    assert.ok(a.alt.every((v) => v > 0 && v <= FAR_RIDGE_MAX_DEG + 1e-6) && Math.max(...a.alt) > 0.1);
});

test('setSkyline installs the real skyline for every query and puts the plain one back', () => {
    const h = buildHorizon(createHorizon(), 48.86, 2.35, {});
    h.enabled = true;
    const v = h.version;
    setSkyline(h, new Float32Array(HORIZON_SAMPLES).fill(12));
    assert.equal(horizonAltDeg(h, 200), 12);
    assert.equal(h.version, v + 1, 'a change bumps the version');
    setSkyline(h, null);
    assert.equal(horizonAltDeg(h, 200), 0);
});

test('sea sectors: flat (no hills, no trees) where the far ground is water, land elsewhere', () => {
    // Water east of the observer's meridian (a north–south coast through the observer).
    const lon0 = 151.21;
    const water = (la, lo) => (lo > lon0 + 0.02 ? 1 : 0);
    const h = buildHorizon(createHorizon(), -33.87, lon0, { water });
    h.enabled = true;
    const at = (az) => h.sea[Math.round((az / 360) * h.n) % h.n];
    assert.ok(at(90) > 0.99 && at(60) > 0.99 && at(120) > 0.99, 'east is sea');
    assert.ok(at(270) < 0.01 && at(240) < 0.01, 'west is land');
    assert.equal(horizonAltDeg(h, 90), 0, 'a flat sea horizon');
    close(h.seaFrac, 0.5, 0.08);
    // Without water information the whole horizon is land.
    assert.equal(buildHorizon(createHorizon(), -33.87, lon0, {}).seaFrac, 0);
    // A failing sampler is treated as land, not an exception.
    assert.equal(buildHorizon(createHorizon(), 0, 0, { water: () => { throw new Error('x'); } }).seaFrac, 0);
    const sec = seaSectors(-33.87, lon0, water);
    assert.equal(sec.length, SEA_SECTORS);
});

test('horizonAltDeg is linear between samples and wraps at north', () => {
    const h = createHorizon();
    h.enabled = true;
    const n = h.n, step = 360 / n;
    h.alt[0] = 1; h.alt[1] = 2; h.alt[n - 1] = 3;
    close(horizonAltDeg(h, 0), 1, 1e-12);
    close(horizonAltDeg(h, step), 2, 1e-12);
    close(horizonAltDeg(h, step / 4), 1.25, 1e-9);
    close(horizonAltDeg(h, 360 - step / 2), 2, 1e-9, 'between the last sample and the first');
    close(horizonAltDeg(h, -step / 2), 2, 1e-9, 'negative azimuth');
    close(horizonAltDeg(h, 360 + step / 4), 1.25, 1e-9);
});

test('azimuthDeg and clearanceDeg: north 0°, east 90°; clearance = refracted altitude − silhouette', () => {
    close(azimuthDeg(dir(10, 0), NORTH, EAST), 0, 1e-9);
    close(azimuthDeg(dir(10, 90), NORTH, EAST), 90, 1e-9);
    close(azimuthDeg(dir(10, 250), NORTH, EAST), 250, 1e-9);
    assert.equal(azimuthDeg([0, 1, 0], NORTH, EAST), 0, 'zenith');
    const h = createHorizon();
    h.alt.fill(0.4);
    h.enabled = true;
    const d = dir(0.2, 247);
    close(clearanceDeg(h, d, UP, NORTH, EAST, 1), 0.2 + refractionDeg(0.2) - 0.4, 1e-6, 'float32 profile');
    close(clearanceDeg(h, d, UP, NORTH, EAST, 0), 0.2 - 0.4, 1e-6, 'k = 0: geometric');
    close(clearanceDeg(null, d, UP, NORTH, EAST, 1), 0.2 + refractionDeg(0.2), 1e-9, 'no landscape: the mathematical horizon');
    h.enabled = false;
    close(clearanceDeg(h, d, UP, NORTH, EAST, 1), 0.2 + refractionDeg(0.2), 1e-9, 'layer off');
});

test('goldenAzimuth: into the fire where a street opens toward it, else at the walls it reaches, else down the street', () => {
    const h = createHorizon(), n = h.n, off = (a, b) => Math.abs(((a - b) % 360 + 540) % 360 - 180);
    const line = (f) => { h.enabled = true; setSkyline(h, Float32Array.from({ length: n }, (_, i) => f(i * 360 / n))); };
    line(() => 1);
    assert.ok(off(goldenAzimuth(h, 255, 4), 255) <= 6, 'open land: the Sun');
    line((a) => (off(a, 240) < 14 || off(a, 60) < 14 ? 3 : 35));
    assert.ok(off(goldenAzimuth(h, 255, 4, 60), 240) <= 10, 'the end of the street that runs toward it');
    // A wall before the Sun, low houses behind the viewer: those are lit.
    line((a) => (off(a, 255) < 70 ? 9 : off(a, 75) < 60 ? 14 : 40));
    assert.ok(off(goldenAzimuth(h, 255, 11), 255) < 70 || off(goldenAzimuth(h, 255, 11), 75) < 60);
    line((a) => (off(a, 340) < 14 ? 4 : 50));
    assert.ok(off(goldenAzimuth(h, 255, 3, 340), 340) <= 8, 'shut in: down the street');
});

test('openAzimuth keeps an open view, turns from a wall to the nearest gap, and does nothing without a skyline', () => {
    const h = createHorizon(), n = HORIZON_SAMPLES;
    h.enabled = true;
    assert.equal(openAzimuth(h, 200), 200, 'flat');
    // A street running 40° / 220° between walls 60° high.
    setSkyline(h, Float32Array.from({ length: n }, (_, i) => { const az = i * 360 / n; return Math.min(Math.abs(az - 40), Math.abs(az - 220)) < 28 ? 8 : 60; }));
    assert.equal(openAzimuth(h, 42), 42, 'already down the street');
    const turned = openAzimuth(h, 170);
    assert.ok(Math.abs(turned - 220) <= 25, `the nearer end of the street (${turned})`);
    h.enabled = false;
    assert.equal(openAzimuth(h, 170), 170, 'layer off');
    assert.equal(openAzimuth(null, 170), 170);
});
