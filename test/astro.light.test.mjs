// The light of the day as places in time (js/astro/light.js).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { AE } from '../js/astro/ae.js';
import { LIGHTS, chaseLight, lightNow, nextLight, sunAlt } from '../js/astro/light.js';

const T0 = Date.parse('2026-04-05T03:00:00Z'), TOKYO = { latDeg: 35.66, lonDeg: 139.7 };
const exact = (t, lat, lon) => {
    const time = AE.MakeTime(new Date(t)), o = new AE.Observer(lat, lon, 0), q = AE.Equator(AE.Body.Sun, time, o, true, true);
    return AE.Horizon(time, o, q.ra, q.dec, null).altitude;
};

test('the quick Sun agrees with Astronomy Engine to a few hundredths of a degree', () => {
    for (const [lat, lon] of [[35.66, 139.7], [-33.9, 151.2], [64.1, -21.9], [0, 0]]) {
        for (let k = 0; k < 24; k++) {
            const t = T0 + k * 11.3 * 86400000 / 3;
            assert.ok(Math.abs(sunAlt(t, lat, lon) - exact(t, lat, lon)) < 0.05, `${lat},${lon} ${new Date(t).toISOString()}`);
        }
    }
});

test('each light comes within a day, at its altitude and on its side of the day', () => {
    for (const L of LIGHTS) {
        const t = nextLight(L.id, TOKYO, T0), a = sunAlt(t, 35.66, 139.7);
        assert.ok(t > T0 && t <= T0 + 86400000 + 400000, L.id);
        if (L.dir) {
            assert.ok(Math.abs(a - L.altDeg) < 0.05, `${L.id} at ${a}`);
            assert.equal(Math.sign(sunAlt(t + 60000, 35.66, 139.7) - a), L.dir, L.id);
        }
    }
    // Shibuya, 5 April: golden hour a little after 17:35 local, the day's top close to 11:44.
    assert.equal(new Date(nextLight('golden', TOKYO, T0) + 9 * 3600000).getUTCHours(), 17);
    assert.ok(Math.abs(nextLight('noon', TOKYO, T0 - 6 * 3600000) - Date.parse('2026-04-05T02:44:00Z')) < 4 * 60000);
    assert.ok(Number.isNaN(nextLight('brunch', TOKYO, T0)));
});

test('where the Sun does not go that low, the closest it comes', () => {
    const june = Date.parse('2026-06-21T12:00:00Z'), tromso = { latDeg: 69.65, lonDeg: 18.96 };
    const t = nextLight('dusk', tromso, june), a = sunAlt(t, 69.65, 18.96);
    assert.ok(a > 0 && a < 4, `the midnight Sun, ${a}`);
});

test('the light now has a name at every hour, and asking for it again goes to the next one', () => {
    const seen = new Set();
    for (let m = 0; m < 1440; m += 10) seen.add(lightNow(T0 + m * 60000, TOKYO));
    assert.deepEqual([...seen].sort(), LIGHTS.map((l) => l.id).sort());
    const first = nextLight('golden', TOKYO, T0), second = nextLight('golden', TOKYO, first);
    assert.ok(second - first > 23.9 * 3600000 && second - first < 24.1 * 3600000);
});

test('chasing the light finds a city where the Sun is setting now, or rising', () => {
    const cities = [];
    for (let lon = -180; lon < 180; lon += 5) for (const lat of [-30, 0, 20, 45]) cities.push({ name: `${lat}/${lon}`, lat, lon, pop: 1e6 });
    for (let h = 0; h < 24; h += 3) {
        for (const rising of [false, true]) {
            const r = chaseLight(cities, T0 + h * 3600000, { rising, random: () => 0.4 });
            assert.ok(r.altDeg > 1 && r.altDeg < 7);
            const later = sunAlt(T0 + h * 3600000 + 600000, r.city.lat, r.city.lon);
            assert.equal(later > r.altDeg, rising);
            assert.notEqual(chaseLight(cities, T0 + h * 3600000, { rising, random: () => 0.4, not: [r.city.name] }).city.name, r.city.name);
        }
    }
    assert.equal(chaseLight([], T0), null);
});
