// The shared visibility rules (astro/visibility.js). The first job is safety: nothing may send
// anyone's eyes or binoculars toward the Sun, whatever the place, date or missing data. Then the
// plain words of Up now, checked against real skies and against tonight's verdicts.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import {
    seeNow, sunIsRisk, sunSepDeg, eyeLimitMag, equipmentFor, glareLimitDeg, DAYTIME_MIN_ELONG_DEG,
} from '../js/astro/visibility.js';
import { guideRefs } from '../js/astro/sky-guide.js';
import { createSnapshot, computeSnapshot } from '../js/astro/snapshot.js';
import { tonight } from '../js/astro/almanac.js';
import { whyNotLook } from '../js/ui/body-card.js';

const HANOI = { latDeg: 21.0285, lonDeg: 105.8542, elevM: 15 };
const at = (iso, obs = HANOI, detail = 'full') => computeSnapshot(typeof iso === 'number' ? iso : Date.parse(iso), obs, createSnapshot(), { detail });
const body = (snap, id) => snap.bodies.find((b) => b.id === id);
/** A made-up sky: the Sun's altitude and azimuth, a body by its distance from the Sun. */
const sky = (sunAltDeg, sunAz = 90, extra = {}) => ({ observer: { sunAltDeg }, bodies: [{ id: 'sun', altGeomDeg: sunAltDeg, azGeomDeg: sunAz }], ...extra });
const see = (snap, id, elongDeg, mag, altDeg = 45) => seeNow({ id, elongDeg, mag, altDeg }, snap);
/** Answers after which the card says where to look ('Find it'). */
const GUIDED = new Set(['eye', 'day', 'binoculars', 'telescope']);

test('the audit case: Mercury 3.5° from the Sun at 11:30 in Hanoi is never something to look for', () => {
    const snap = at('2026-12-27T04:30:00Z'), mercury = body(snap, 'mercury');
    assert.ok(mercury.above && Math.abs(sunSepDeg(mercury, snap) - 3.5) < 0.2, `${sunSepDeg(mercury, snap)}°`);
    assert.equal(seeNow(mercury, snap), 'glare');
    assert.match(whyNotLook('glare'), /never point your eyes or binoculars there/);
    for (const id of ['jupiter', 'saturn', 'mars', 'uranus', 'neptune']) {
        if (body(snap, id).above) assert.equal(seeNow(body(snap, id), snap), 'daylight', id);
    }
    assert.equal(seeNow(body(snap, 'sun'), snap), null, 'the Sun itself gets no word');
});

test('whyNotLook: the Sun always warns, daylight names the time, and only a safe body has none', () => {
    assert.equal(whyNotLook('sun'), 'Never look at the Sun without a proper solar filter.');
    assert.equal(whyNotLook('daylight', '18:05'), 'Hidden by daylight now. Look for it from 18:05.');
    assert.equal(whyNotLook('daylight'), 'Hidden by daylight now.');
    for (const s of GUIDED) assert.equal(whyNotLook(s, '18:05'), '', s);
    assert.equal(whyNotLook(null), '');
});

test('body-card.js asks findIt only through showFind, after seeNow', () => {
    const src = fs.readFileSync(new URL('../js/ui/body-card.js', import.meta.url), 'utf8').replace(/\s+/g, ' ');
    const body = src.slice(src.indexOf('export function mountBodyCard'));
    assert.equal(body.match(/\bfindIt\(/g).length, 2);
    assert.equal(body.match(/\(\) => findIt\(/g).length, 2, 'as a callback, for showFind to call');
    assert.equal(body.match(/= see && !why \? guide\?\.\(\) : null/g).length, 1, 'only when there is no reason not to look');
    assert.match(body, /showFind\(near \? null : id === 'sun' \? 'sun' : up && Number\.isFinite\(alt\) \? seeNow\(b, snap\) : null,/);
    assert.match(body, /const see = st\.above && [^;]+ \? seeNow\(st, snap\) : null; showFind\(!near && \(st\.mag < 6 \|\| see === 'glare'\) \? see : null,/);
});

test('safety sweep: no place, season or hour points at anything within 15° of a Sun that is or may come up', () => {
    let near = 0, checked = 0;
    const snap = createSnapshot();
    for (const latDeg of [-78, -34, 0, 21, 51.5, 68, 89]) {
        for (let day = 0; day < 365; day += 5) {
            for (let h = 0; h < 24; h += 2) {
                computeSnapshot(Date.UTC(2026, 0, 1 + day, h), { latDeg, lonDeg: 40, elevM: 0 }, snap, { detail: 'frame' });
                const sunAlt = snap.observer.sunAltDeg;
                for (const b of snap.bodies) {
                    if (b.id === 'sun' || !b.above) continue;
                    const s = seeNow(b, snap), sep = sunSepDeg(b, snap);
                    checked++;
                    if (sunAlt > -3 && sep < 15) {
                        near++;
                        assert.equal(s, 'glare', `${b.id} ${sep.toFixed(1)}° from the Sun at ${sunAlt.toFixed(1)}°, ${latDeg}° day ${day} ${h}h`);
                    }
                    // Up in full daylight: the Moon and Venus alone, 20° clear of the Sun.
                    if (sunAlt > 0 && GUIDED.has(s)) assert.ok((b.id === 'moon' || b.id === 'venus') && sep >= DAYTIME_MIN_ELONG_DEG, `${b.id} ${s} ${sep}`);
                }
                // Nor may a signpost ('1 fist left of the Moon') lead there.
                if (sunAlt > -3) for (const r of guideRefs(snap, null)) {
                    const b = body(snap, r.id);
                    if (b) assert.ok(sunSepDeg(b, snap) >= 15, `signpost ${r.id}`);
                }
            }
        }
    }
    assert.ok(near > 500 && checked > 10000, `${near} near-Sun cases of ${checked}`);
});

test('sunIsRisk: up, all of civil dawn, and at dusk until it is well down; unknown counts as up', () => {
    for (const [alt, az, risk] of [[40, 90, true], [0.1, 260, true], [-0.9, 250, true], [-2.9, 250, true], [-3.1, 250, false], [-5, 250, false],
        [-0.9, 110, true], [-5.9, 110, true], [-6.1, 110, false], [-40, 0, false]]) {
        assert.equal(sunIsRisk(sky(alt, az)), risk, `Sun ${alt}° at azimuth ${az}°`);
    }
    assert.equal(sunIsRisk(null), true);
    assert.equal(sunIsRisk({ observer: {}, bodies: [] }), true);
    assert.equal(sunIsRisk({ observer: { sunAltDeg: NaN }, bodies: [{ id: 'sun', altGeomDeg: -20 }] }), false, 'from the body when the observer has none');
    assert.equal(sunIsRisk({ observer: { sunAltDeg: -5 }, bodies: [{ id: 'sun' }] }), true, 'unknown side of the meridian');
    // The 15° itself, for a planet the daylight would hide anyway.
    for (const snap of [sky(50), sky(-2, 260), sky(-5, 110)]) {
        assert.deepEqual([14.9, 15.1].map((e) => see(snap, 'mercury', e, 0)), ['glare', 'daylight']);
    }
    // Unknown distance from the Sun, by day or in the dark of missing data: never a guide.
    for (const snap of [sky(30), null, { observer: {}, bodies: [] }]) for (const e of [undefined, NaN, 0]) assert.equal(see(snap, 'venus', e, -4.4), 'glare');
    assert.equal(see(null, 'venus', 40, -4.4), 'day', 'no Sun altitude reads as daylight');
});

test('daylight: the Moon by its distance from the Sun, Venus hard to see, everything else hidden', () => {
    const noon = sky(50);
    assert.deepEqual([8, 14.9, 19, 25, 41, 120].map((e) => see(noon, 'moon', e, -9)), ['glare', 'glare', 'glare', 'day', 'eye', 'eye']);
    assert.deepEqual([8, 14.9, 19, 25, 45].map((e) => see(noon, 'venus', e, -4.3)), ['glare', 'glare', 'glare', 'day', 'day']);
    assert.equal(see(noon, 'jupiter', 150, -2.9), 'daylight');
    assert.equal(see(noon, 'star:32349', 60, -1.46), 'daylight');
    assert.equal(see(noon, 'guest:sn1006', 100, -7.5), 'day', 'a supernova brighter than Venus');
    assert.equal(see(noon, 'neptune', 100, 7.8), 'daylight');
});

test('twilight brings them out by brightness, and never dims as the Sun sinks', () => {
    const dusk = (sunAlt, id, elong, mag) => see(sky(sunAlt, 260), id, elong, mag);
    assert.equal(dusk(-1, 'jupiter', 100, -2.4), 'daylight');
    assert.equal(dusk(-3.5, 'jupiter', 100, -2.4), 'eye');
    assert.equal(dusk(-3.5, 'venus', 40, -4.2), 'eye');
    assert.equal(dusk(-3.5, 'saturn', 100, 0.8), 'daylight');
    assert.equal(dusk(-8, 'saturn', 100, 0.8), 'eye');
    assert.equal(dusk(-8, 'uranus', 100, 5.7), 'binoculars');
    // The young Moon after sunset (Danjon limit 7°), and Mercury at its best.
    assert.deepEqual([6, 10, 14].map((e) => dusk(-5, 'moon', e, -5)), ['glare', 'binoculars', 'eye']);
    assert.equal(dusk(-7, 'mercury', 18, -0.6), 'eye');
    assert.equal(dusk(-7, 'mercury', 10, -0.6), 'glare');
    let last = -Infinity;
    for (let a = 5; a > -30; a -= 0.25) {
        const lim = eyeLimitMag(sky(a));
        assert.ok(lim >= last, `${a}°: ${lim} after ${last}`);
        last = lim;
    }
    assert.equal(last, 6.5);
    assert.equal(eyeLimitMag(sky(-30, 0, { skyglow: { limitMag: 3.2 } })), 3.2, 'a city sky');
    assert.equal(eyeLimitMag(null), -Infinity);
});

test('night: gear by brightness, the sky and the haze near the horizon', () => {
    const dark = sky(-40), city = sky(-40, 0, { skyglow: { limitMag: 3.2 } });
    assert.equal(see(dark, 'uranus', 140, 5.6), 'binoculars');
    assert.equal(see(dark, 'neptune', 140, 7.8), 'telescope');
    assert.equal(see(dark, 'saturn', 90, 0.9, 4), 'eye');
    assert.equal(see(city, 'saturn', 90, 0.9), 'eye');
    assert.equal(see(city, 'saturn', 90, 0.9, 2), 'binoculars', 'low in a bright sky');
    assert.equal(see(city, 'star:1', 90, 4.5), 'binoculars');
    assert.equal(equipmentFor('comet:x', 11), 'telescope');
    assert.equal(glareLimitDeg('mars'), 12);
});

test('totality: the bright planets come out, but not beside the Sun', () => {
    const total = sky(60, 180, { eclipse: { obscurationAtObserver: 1 } });
    assert.equal(see(total, 'jupiter', 30, -1.8), 'eye');
    assert.equal(see(total, 'venus', 40, -4), 'eye');
    assert.equal(see(total, 'mercury', 10, -1), 'glare', 'the Sun is back in minutes');
    assert.equal(see(sky(60, 180, { eclipse: { obscurationAtObserver: 0.6 } }), 'jupiter', 30, -1.8), 'daylight');
});

test('agrees with tonight: what the almanac calls good is easy to see at its best, with the same gear', () => {
    let n = 0;
    for (const obs of [HANOI, { latDeg: 51.5074, lonDeg: -0.1278, elevM: 0 }, { latDeg: -33.87, lonDeg: 151.2, elevM: 0 }]) {
        for (const iso of ['2026-03-10T15:00:00Z', '2026-08-01T15:00:00Z', '2026-12-26T15:00:00Z']) {
            for (const r of tonight(obs, Date.parse(iso), { tz: 'UTC' }).reports) {
                if (r.verdict !== 'excellent' && r.verdict !== 'good') continue;
                const snap = at(r.bestMs, obs), s = seeNow(body(snap, r.id), snap);
                assert.equal(s, r.equipment === 'naked-eye' ? 'eye' : r.equipment, `${r.id} ${iso} (${r.sentence})`);
                n++;
            }
        }
    }
    assert.ok(n >= 25, `${n} verdicts`);
});

test('from Mars the Earth’s Moon is one more point of light, and the Sun is no safer', () => {
    const snap = sky(-40, 0, { host: 'mars' });
    assert.equal(see(snap, 'moon', 30, 1.5), 'eye');
    assert.equal(see(sky(40, 90, { host: 'mars' }), 'moon', 30, 1.5), 'daylight');
    assert.equal(see(sky(40, 90, { host: 'mars' }), 'mars', 9, -2), 'glare');
});
