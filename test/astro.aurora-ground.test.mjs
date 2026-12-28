// The aurora from the ground: when and where it stands in the sky, how bright, how it lives (astro/geomag.js auroraSeen, astro/aurora-ground.js).
import test from 'node:test';
import assert from 'node:assert/strict';
import { createSnapshot, computeSnapshot } from '../js/astro/snapshot.js';
import { AURORA_KR, AURORA_PERIOD_S, auroraSeen, auroraText, computeAurora } from '../js/astro/geomag.js';
import { GROUND, SHOW, createLife, curtainsAt, eveningDark, landLight, periodic, shown, stand, strengthAt, twilightR } from '../js/astro/aurora-ground.js';

const at = (lat, lon, iso, activity = 'typical') => {
    const s = createSnapshot();
    computeSnapshot(Date.parse(iso), { latDeg: lat, lonDeg: lon, elevM: 0 }, s, { detail: 'frame' });
    computeAurora(s, activity, s.aurora);
    return s;
};

test('it stands over Tromsø by night, not by day, not over Hanoi, and from Mars there is none', () => {
    assert.equal(auroraSeen(at(69.65, 18.96, '2026-01-18T21:00:00Z')), 1);
    assert.equal(auroraSeen(at(69.65, 18.96, '2026-06-18T21:00:00Z')), 0, 'the midnight Sun');
    assert.equal(auroraSeen(at(21, 105.8, '2026-01-18T17:00:00Z', 'storm')), 0);
    const mars = at(69.65, 18.96, '2026-01-18T21:00:00Z');
    mars.host = 'mars';
    assert.equal(auroraSeen(mars), 0);
    assert.equal(auroraSeen(null), 0);
});

test('from the south of the oval: a storm is seen 13 degrees away, a quiet arc 8; from inside it lies toward the equator', () => {
    const paris = '2026-12-21T23:00:00Z';
    assert.ok(auroraSeen(at(48.85, 2.35, paris, 'storm')) > 0.1 && auroraSeen(at(48.85, 2.35, paris, 'storm')) < 0.6);
    assert.equal(auroraSeen(at(48.85, 2.35, paris, 'typical')), 0);
    assert.equal(auroraSeen(at(40.4, -3.7, paris, 'storm')), 0, 'Madrid');
    assert.ok(auroraSeen(at(78.2, 15.6, '2026-01-18T21:00:00Z', 'storm')) < 0, 'Svalbard: the storm lies south of it');
    assert.ok(auroraSeen(at(-54.8, 158.9, '2026-07-14T13:00:00Z', 'storm')) === 1, 'Macquarie Island');
});

test('the twilight: gone above 8 degrees, all there at 12; what is drawn and what the panel says begin together', () => {
    assert.equal(eveningDark(-7.9), 0);
    assert.equal(eveningDark(-12), 1);
    assert.ok(twilightR(-18.1) === 0 && twilightR(-12) > 4 && twilightR(-12) < 15 && twilightR(-8.5) > 90 && twilightR(-6.5) > 700);
    for (let h = 13; h < 18; h++) for (const m of ['00', '20', '40']) {
        const s = at(69.65, 18.96, `2026-01-18T${h}:${m}:00Z`, 'storm'), sun = s.observer.sunAltDeg;
        assert.equal(auroraSeen(s) !== 0, sun < -8, `${sun}`);
        if (eveningDark(sun) === 0) assert.equal(auroraText(s), '');
        if (sun < -9) assert.match(auroraText(s), /^Under the aurora oval \(modelled Kp 7/);
        assert.ok(auroraSeen(s, 4) || sun > -4, 'the module is asked for early');
    }
});

test('too faint for the sky that is there: the panel says so', () => {
    const s = at(69.65, 18.96, '2026-01-18T21:00:00Z', 'quiet');
    assert.match(auroraText(s), /^Under the aurora oval \(modelled Kp 1/);
    s.skyglow.zenithR = 60;
    assert.match(auroraText(s), /too faint to see in this sky/);
    const storm = at(69.65, 18.96, '2026-01-18T21:00:00Z', 'storm');
    storm.skyglow.zenithR = 60;
    assert.match(auroraText(storm), /^Under the aurora oval \(modelled Kp 7/);
});

test('brightness: a quiet arc outshines the Milky Way, a storm more than ten times; the Moon and a town take their share', () => {
    assert.ok(AURORA_KR.quiet > 1 && AURORA_KR.quiet < AURORA_KR.typical && AURORA_KR.typical < AURORA_KR.storm);
    const dark = (a) => shown(1.1 * AURORA_KR[a], 1);
    assert.ok(dark('quiet') > shown(1, 1) * 2 && dark('storm') > 2 * dark('typical') && dark('storm') < 0.6, `${dark('storm')}`);
    assert.ok(shown(10, 40) < 0.5 * shown(10, 1) && shown(10, 150) < 0.25 * shown(10, 1));
    assert.equal(shown(0, 5), 0);
    assert.ok(SHOW > 0);
});

test('the rays point along the field: 12 degrees south of the zenith over Tromsø, north of it over Macquarie Island', () => {
    const s = at(69.65, 18.96, '2026-01-18T21:00:00Z'), h = stand(s.observer, s.aurora);
    assert.ok(Math.abs(h.magLatDeg - 67.5) < 0.6);
    const lean = Math.atan(Math.hypot(h.east, h.north)) * 180 / Math.PI;
    assert.ok(lean > 10.5 && lean < 13, `${lean}`);
    assert.ok(h.north < 0 && Math.abs(h.turn) < 0.1);
    const m = at(-54.8, 158.9, '2026-07-14T13:00:00Z'), g = stand(m.observer, m.aurora);
    assert.ok(g.north > 0 && g.magLatDeg < -55);
    assert.ok(g.kmPerTurn > 14000 && g.kmPerTurn < 24000);
});

test('its clock: the globe’s phase at the real pace, a slower life while time stands, no faster than an eye follows, another picture after a jump', () => {
    const L = createLife(), t0 = Date.parse('2026-01-18T21:00:00Z');
    assert.ok(Number.isNaN(L.step(t0, 0.016, 1)));
    const phase = at(69.65, 18.96, '2026-01-18T21:00:00Z').aurora.phase;
    assert.ok(Math.abs(L.phase - phase) < 1e-9);
    for (let i = 1; i <= 60; i++) L.step(t0 + i * 16.667, 0.016667, 1);
    assert.ok(Math.abs(L.phase - (phase + 1 / AURORA_PERIOD_S)) < 1e-7, 'live: with the globe');
    const s = L.s;
    for (let i = 0; i < 60; i++) L.step(t0 + 1000, 0.016667, 0);
    assert.ok(L.s - s > 0.5 && L.s - s < 1, `paused: ${L.s - s}`);
    const by = L.step(t0 + 1000 + 600 * 16.667, 0.016667, 600);
    assert.ok(by > 0.016667 && by < 0.016667 * 25, `at 600 times ${by / 0.016667}`);
    assert.ok(L.step(t0 + 1000, 0.016667, -600) < 0, 'backward');
    assert.ok(Number.isNaN(L.step(t0 + 86400e3, 0.016, 0)));
    assert.ok(L.s >= 0 && L.s < AURORA_PERIOD_S);
});

test('the light on the land: green, none from a quiet arc worth speaking of, stronger in a storm, less under the Moon', () => {
    let quiet = 0, storm = 0, moon = 0;
    for (let h = 0; h < 6; h++) {
        const iso = new Date(Date.parse('2026-01-18T18:00:00Z') + h * 3600e3).toISOString(), q = at(69.65, 18.96, iso, 'quiet'), s = at(69.65, 18.96, iso, 'storm');
        quiet += landLight(q.observer, q.aurora, q.aurora.phase, 1, [])[1];
        const l = landLight(s.observer, s.aurora, s.aurora.phase, 1, []);
        assert.ok(l[1] > l[2] && l[2] > l[0] && l[0] >= 0);
        storm += l[1];
        moon += landLight(s.observer, s.aurora, s.aurora.phase, 40, [])[1];
    }
    assert.ok(storm > 5 * quiet && storm / 6 > 0.02 && storm / 6 < 0.18, `${quiet} ${storm}`);
    assert.ok(moon < 0.75 * storm);
    const day = at(69.65, 18.96, '2026-03-18T12:00:00Z', 'storm');
    assert.deepEqual(landLight(day.observer, day.aurora, 0, 1, []), [0, 0, 0]);
});

test('what is seen to move: curtains, not the glow; less in a town\'s light; none by day, behind houses or a look the other way', () => {
    const all = () => true, of = (s, R, sees = all) => curtainsAt(s.observer, s.aurora, s.aurora.phase, R, sees), iso = '2026-01-18T21:30:00Z';
    const quiet = at(69.65, 18.96, iso, 'quiet'), here = at(69.65, 18.96, iso), storm = at(69.65, 18.96, iso, 'storm');
    assert.ok(of(quiet, 1) > 10 && of(here, 1) > of(quiet, 1) && of(storm, 1) > of(here, 1));
    assert.ok(of(here, 40) < 0.7 * of(here, 1) && of(here, 2000) < 3);
    const south = at(51.04, -114.07, '2026-01-18T06:30:00Z');       // (Calgary: only the glow, low in the north)
    assert.ok(auroraSeen(south) > 0 && of(south, 44) < 2.5);
    assert.equal(of(here, 1, () => false), 0);
    assert.equal(of(at(69.65, 18.96, '2026-03-18T12:00:00Z', 'storm'), 1), 0);
    // strengthAt with and without the glow
    const n = here.observer.posS;
    assert.ok(strengthAt(n, here.aurora, 0.3, 0) <= strengthAt(n, here.aurora, 0.3));
});

test('the arcs are the globe’s: periodic round the oval and in time, between 0 and about 1', () => {
    assert.ok(Math.abs(periodic(0.9999999, 24, 1) - periodic(0, 24, 1)) < 1e-4);
    const s = at(69.65, 18.96, '2026-01-18T21:00:00Z', 'storm');
    let max = 0;
    for (let i = 0; i < 400; i++) {
        const a = i * 0.7, z = Math.cos(i * 0.31), r = Math.sqrt(1 - z * z), n = [r * Math.cos(a), z, r * Math.sin(a)], v = strengthAt(n, s.aurora, i / 400);
        assert.ok(v >= 0 && v < 2.6);
        max = Math.max(max, v);
    }
    assert.ok(max > 0.5);
    for (const k of Object.keys(GROUND)) assert.ok(GROUND[k].wild > 0 && GROUND[k].wild <= 1);
});
