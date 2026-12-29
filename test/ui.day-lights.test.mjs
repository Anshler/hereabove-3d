// The moments of the day on the time bar (js/ui/day-lights.js), and the weather's pictures (js/ui/weather.js).
import test from 'node:test';
import assert from 'node:assert/strict';
import { arrangeLights, lightWithin } from '../js/ui/day-lights.js';
import { hidesSky, noWeather, tasteIcon, weatherDetail, weatherIcon } from '../js/ui/weather.js';
import { ICON_NAMES } from '../js/ui/icons.js';
import { LIGHTS, lightComes, lightSpan, nextLight, sunAlt } from '../js/astro/light.js';
import { TASTES, weatherReach } from '../js/core/weather-taste.js';

const HOUR = 3600e3, W = { night: 66, dawn: 66, morning: 82, noon: 64, golden: 104, dusk: 92 };
const PLACES = [[48.85, 2.34], [35.7, 139.7], [1.3, 103.8], [-33.9, 18.4], [69.3, 88.2], [78.2, 15.6]];
const items = (lat, lon, start, width) => LIGHTS.map(({ id }) => { const at = lightWithin(id, { latDeg: lat, lonDeg: lon }, start); return { id, at, w: W[id], x: Math.min(Math.max((at - start) / (24 * HOUR) * width, 0), width) }; });

test('whatever the hour and the place: each light once in the day shown, noon at its top, night at its bottom', () => {
    for (const [lat, lon] of PLACES) for (let h = 0; h < 24; h += 0.37) {
        const start = Date.UTC(2026, 5, 14) + h * HOUR, L = items(lat, lon, start, 1000), alts = Array.from({ length: 144 }, (_, k) => sunAlt(start + k * HOUR / 6, lat, lon));
        for (const l of L) assert.ok(l.at >= start - 10 * 60e3 && l.at <= start + 24 * HOUR + 10 * 60e3, `${l.id} ${lat} ${h}`);
        assert.ok(sunAlt(L.find((l) => l.id === 'noon').at, lat, lon) > Math.max(...alts) - 0.1 && sunAlt(L.find((l) => l.id === 'night').at, lat, lon) < Math.min(...alts) + 0.1, `${lat} ${h}`);
    }
});

test('they never touch, stay on the bar, and a name never leaves its hour; the present one keeps its name', () => {
    for (const width of [340, 366, 700, 1068, 1376]) for (const [lat, lon] of PLACES.slice(0, 4)) for (let h = 0; h < 24; h += 0.37) {
        const L = items(lat, lon, Date.UTC(2026, 2, 20) + h * HOUR, width);
        for (const now of ['noon', 'golden', 'night']) {
            const spots = arrangeLights(L, width, now), row = L.map((l) => ({ ...l, ...spots.get(l.id) })).map((l) => ({ ...l, w: l.named ? l.w : 24 })).sort((a, b) => a.x - b.x);
            assert.equal(row.length, 6);
            row.forEach((l, i) => {
                const own = L.find((q) => q.id === l.id).x;
                assert.ok(l.x - l.w / 2 > -0.6 && l.x + l.w / 2 < width + 0.6, `${l.id} off the bar`);
                if (i) assert.ok(l.x - row[i - 1].x > (l.w + row[i - 1].w) / 2 - 0.1, `${l.id} on ${row[i - 1].id} at ${width}`);
                if (l.named) assert.ok(Math.abs(own - l.x) <= l.w / 2, `${l.id} beside its hour`);
            });
        }
    }
    for (const h of [8.15, 20.9]) {      // (golden and blue hour 40 px apart: the one it is has its name)
        const L = items(34.4, 133.2, Date.UTC(2026, 9, 21) + h * HOUR, 1140);
        for (const now of ['golden', 'dusk']) assert.ok(arrangeLights(L, 1140, now).get(now).named, `${now} ${h}`);
    }
    const wide = arrangeLights(items(48.85, 2.34, Date.UTC(2026, 5, 14), 1376), 1376, 'noon');
    assert.ok([...wide.values()].every((s) => s.named), 'on a wide bar all of them have their names');
});

test('every weather has a picture of its own, by night another where the sky is open', () => {
    const w = (o) => ({ tempC: 8.6, cloud: 0.8, low: 0.8, mid: 0, rainMmH: 0, snowCmH: 0, humidity: 0.8, code: 3, kind: 'past', ...o });
    for (const [o, day, night] of [[{ cloud: 0.05 }, 'wx-clear', 'wx-night'], [{ cloud: 0.5 }, 'wx-partly', 'wx-partly-night'], [{ cloud: 1 }, 'wx-cloud', 'wx-cloud'], [{ code: 61, rainMmH: 1 }, 'wx-rain', 'wx-rain'],
        [{ code: 73, snowCmH: 1 }, 'wx-snow', 'wx-snow'], [{ code: 95, rainMmH: 5 }, 'wx-storm', 'wx-storm'], [{ code: 45, humidity: 1 }, 'wx-fog', 'wx-fog'], [{ code: 66, rainMmH: 1 }, 'wx-rain', 'wx-rain']]) {
        assert.equal(weatherIcon(w(o)), day);
        assert.equal(weatherIcon(w(o), true), night);
        assert.ok(ICON_NAMES.includes(day) && ICON_NAMES.includes(night));
    }
    assert.ok(TASTES.every(([id]) => ICON_NAMES.includes(tasteIcon(id)) && ICON_NAMES.includes(tasteIcon(id, true))));
    assert.equal(new Set(TASTES.map(([id]) => tasteIcon(id))).size, TASTES.length);
    assert.deepEqual([w({}), w({ kind: 'imagined' }), w({ kind: 'forecast', tempC: -3.2 })].map(weatherDetail), ['9 °C · 80% cloud', '9 °C · imagined', '−3 °C · forecast']);
});

test('a light that does not come there that day has no mark: no night and no dawn under the midnight sun', () => {
    const come = (lat, lon, start) => LIGHTS.map((l) => l.id).filter((id) => lightComes(id, { latDeg: lat, lonDeg: lon }, lightWithin(id, { latDeg: lat, lonDeg: lon }, start)));
    const june = Date.UTC(2026, 5, 21), december = Date.UTC(2026, 11, 21);
    for (let h = 0; h < 24; h += 3) {
        assert.deepEqual(come(69.65, 18.96, june + h * HOUR), ['morning', 'noon', 'golden'], `Tromsø in June, ${h}`);
        for (const [lat, lon] of [[48.85, 2.34], [35.7, 139.7], [1.3, 103.8], [-33.9, 18.4]]) for (const d of [june, december]) assert.equal(come(lat, lon, d + h * HOUR).length, 6, `${lat} ${h}`);
    }
    assert.ok(come(65.01, 25.47, june).includes('dawn') && !come(65.01, 25.47, june).includes('night'), 'a white night has a dawn, and no night');
    assert.deepEqual(come(78.2, 15.6, december), ['noon', 'night'], 'the polar night');
});

test('golden hour and blue hour are spans: gold until the Sun is down, blue after it', () => {
    for (const [lat, lon] of [[48.85, 2.34], [35.7, 139.7], [-33.9, 18.4], [1.3, 103.8]]) {
        const at = { latDeg: lat, lonDeg: lon }, day = Date.UTC(2026, 9, 21), alt = (ms) => sunAlt(ms, lat, lon);
        for (const [id, from, to] of [['golden', 6, -0.8], ['dusk', -4, -8], ['dawn', -6, -0.8]]) {
            const m = nextLight(id, at, day), [a, b] = lightSpan(id, at, m);
            assert.ok(a < m && m < b, `${id} is within`);
            assert.ok(Math.abs(alt(a) - from) < 0.05 && Math.abs(alt(b) - to) < 0.05, `${id} ${alt(a)} ${alt(b)}`);
            assert.ok(b - a > 12 * 60e3 && b - a < 60 * 60e3, `${id} ${(b - a) / 60e3} min`);
        }
        assert.equal(lightSpan('noon', at, day), null);
    }
    assert.equal(lightSpan('golden', { latDeg: 69.65, lonDeg: 18.96 }, nextLight('golden', { latDeg: 69.65, lonDeg: 18.96 }, Date.UTC(2026, 5, 21))), null, 'a Sun that never sets has no end of it');
});

test('without weather the button says why', () => {
    const now = Date.UTC(2026, 11, 28, 12), D = 24 * HOUR;
    assert.deepEqual([weatherReach(now, now), weatherReach(now + 15 * D, now), weatherReach(now + 16 * D, now), weatherReach(Date.UTC(1940, 0, 1), now), weatherReach(Date.UTC(1939, 11, 31), now)], ['', '', 'ahead', '', 'before']);
    assert.deepEqual([['ahead', true], ['before', true], ['', true], ['ahead', false]].map(([r, on]) => noWeather(r, on)[0]), ['No forecast yet', 'No record', 'Weather', 'Weather']);
    assert.ok(hidesSky({ low: 0.9, mid: 0, visM: null }) && hidesSky({ low: 0, mid: 0, visM: 300 }) && !hidesSky({ low: 0.2, mid: 0.3, visM: 9000 }) && !hidesSky(null));
});
