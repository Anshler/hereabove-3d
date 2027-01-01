// Where to stand on another world so that the Earth is in its sky (js/astro/world-site.js).
import test from 'node:test';
import assert from 'node:assert/strict';
import { siteForEarth } from '../js/astro/world-site.js';
import { computeGroundSnapshot } from '../js/astro/host-common.js';
import { createSnapshot } from '../js/astro/snapshot.js';
import { earthSlot } from '../js/astro/bodies.js';
import { MARS_SITES } from '../js/astro/mars-clock.js';

const WORLDS = ['moon', 'mercury', 'venus', 'mars', 'jupiter', 'saturn', 'uranus', 'neptune'], GIANTS = WORLDS.slice(4);
const TIMES = Array.from({ length: 18 }, (_, i) => Date.UTC(2026, 0, 3 + 41 * i, (7 * i) % 24, 11));
const snap = createSnapshot();

test('the Earth is up, and what is promised of it and the Sun is what the sky there shows', () => {
    for (const id of WORLDS) for (const t of TIMES) {
        const s = siteForEarth(id, t);
        computeGroundSnapshot(t, { id, latDeg: s.latDeg, lonDeg: s.lonDeg }, snap, { detail: 'frame' });
        const e = snap.bodies[earthSlot(id)], near = id === 'moon' ? 1.1 : 0.05;       // (the Moon's surface is some way from its middle)
        assert.ok(Math.abs(e.altDeg - s.earthAltDeg) < near, `${id}: ${e.altDeg} against ${s.earthAltDeg}`);
        assert.ok(Math.abs(snap.observer.sunAltDeg - s.sunAltDeg) < 0.05, `${id} Sun`);
        assert.ok(Math.abs(s.latDeg) <= 60 && s.lonDeg >= -180 && s.lonDeg <= 180);
        // (It is seen in front of the Sun or behind it for a few days: there no place shows it in the dusk.)
        const apart = Math.acos(Math.min(1, e.dirS.reduce((a, v, i) => a + v * snap.bodies[0].dirS[i], 0))) * 180 / Math.PI;
        assert.ok(e.altDeg > Math.min(0.4, 0.3 * apart), `${id} ${new Date(t).toISOString()}: ${e.altDeg}`);
    }
});

test('over the giants it stands in the dusk: above the horizon with the larger part of its angle from the Sun, which is down', () => {
    for (const id of GIANTS) for (const t of TIMES) {
        const s = siteForEarth(id, t);
        computeGroundSnapshot(t, { id, latDeg: s.latDeg, lonDeg: s.lonDeg }, snap, { detail: 'frame' });
        const e = snap.bodies[earthSlot(id)], apart = e.elongDeg;
        if (apart < 0.35) continue;
        assert.ok(s.sunAltDeg < 0.35 && s.sunAltDeg > -4.6, `${id}: Sun ${s.sunAltDeg}`);
        assert.ok(s.earthAltDeg > 0.35 * Math.min(apart, 6), `${id}: ${s.earthAltDeg} of ${apart}`);
    }
});

test('Saturn from where its rings stand open, on the side the Sun shines on; Mars from where somebody has been, if it is evening there', () => {
    for (const t of TIMES) {
        const s = siteForEarth('saturn', t);
        assert.ok(Math.abs(s.latDeg) > 18 && Math.abs(s.latDeg) < 36, `${s.latDeg}`);
        const m = siteForEarth('mars', t);
        if (m.name) assert.ok(MARS_SITES.some((p) => p.name === m.name) && m.sunAltDeg < -3 && m.sunAltDeg > -11 && m.earthAltDeg > 6);
    }
});

test('it is found in no time', () => {
    const t0 = performance.now();
    for (const id of WORLDS) siteForEarth(id, TIMES[3]);
    assert.ok(performance.now() - t0 < 400);
});
