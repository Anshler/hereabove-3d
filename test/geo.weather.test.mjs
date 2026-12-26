// Tests for js/geo/weather.js (which service and which days, the columns, interpolation, the streets'
// wetness, requests, races and failures; fetch is a stub) and the words of js/ui/weather.js.
import test from 'node:test';
import assert from 'node:assert/strict';
import { VARS, chunkFor, createWeather, parseHours, weatherMoved } from '../js/geo/weather.js';
import { cloudNote, weatherText, weatherWords } from '../js/ui/weather.js';

const HOUR = 36e5, DAY = 24 * HOUR;
const NOW = Date.UTC(2026, 11, 26, 15, 30);
const dayOf = (...d) => Date.UTC(...d) / DAY;
const near = (a, b, e = 1e-4) => assert.ok(Math.abs(a - b) <= e, `${a} ≈ ${b}`);
const tick = (ms = 0) => new Promise((r) => setTimeout(r, ms));
/** Waits (a loaded machine is slow) until `fn` holds; the assertion after it says when it never did. */
const until = async (fn) => { for (let i = 0; i < 400 && !fn(); i++) await tick(5); };
const ready = (w) => until(() => w.state === 'ready');

const CALM = { temperature_2m: 10, relative_humidity_2m: 80, precipitation: 0, rain: 0, snowfall: 0, snow_depth: 0, weather_code: 3, cloud_cover: 100,
    cloud_cover_low: 90, cloud_cover_mid: 50, cloud_cover_high: 0, visibility: 20000, wind_speed_10m: 3, wind_direction_10m: 180 };
/** An answer of n hours from t0; `over`: {variable: (hour index, ms) => value}. */
function answer(t0, n, over = {}, elevation = 50) {
    const hourly = { time: Array.from({ length: n }, (_, i) => (t0 + i * HOUR) / 1000) };
    for (const v of VARS) hourly[v] = hourly.time.map((s, i) => (over[v] ? over[v](i, s * 1000) : CALM[v]));
    return { elevation, hourly };
}
/** A service with every day it is asked for. */
function service(over, { delay = 0 } = {}) {
    const calls = [];
    const fetchFn = async (url, init) => {
        const u = new URL(url), q = u.searchParams;
        calls.push({ host: u.host, q, init, url });
        const from = Date.parse(q.get('start_date')), to = Date.parse(q.get('end_date'));
        const ms = typeof delay === 'function' ? delay(q) : delay;
        await new Promise((res, rej) => {
            setTimeout(res, ms);
            init.signal.addEventListener('abort', () => rej(init.signal.reason));
        });
        return { ok: true, json: async () => answer(from, (to - from) / HOUR + 24, over) };
    };
    return { calls, fetchFn };
}
const make = (s, o = {}) => createWeather({ fetchFn: s.fetchFn, nowMs: () => NOW, settleMs: 0, ...o });

test('which service, which days: the forecast from 92 days ago to 15 ahead, the archive before, nothing outside', () => {
    const today = dayOf(2026, 11, 26);
    const c = chunkFor(NOW, NOW);
    assert.equal(c.archive, false);
    assert.ok(c.from < today && c.to >= today, 'a day before, for the streets');
    assert.equal(chunkFor(NOW + 15 * DAY, NOW).to, today + 15, 'never past the last day there is');
    assert.equal(chunkFor(Date.UTC(2027, 0, 10, 23, 59), NOW)?.archive, false);
    assert.equal(chunkFor(Date.UTC(2027, 0, 11), NOW), null, 'the sixteenth day');
    assert.equal(chunkFor(Date.UTC(1999, 11, 26), NOW).archive, true);
    assert.equal(chunkFor(Date.UTC(1940, 0, 1), NOW).from, dayOf(1940, 0, 1), 'the archive\'s first day has none before it');
    assert.equal(chunkFor(Date.UTC(1939, 11, 31, 23), NOW), null);
    assert.equal(chunkFor(NaN, NOW), null);
    for (let d = -400; d <= 15; d++) {
        const t = NOW + d * DAY, p = chunkFor(t, NOW), day = Math.floor(t / DAY);
        assert.ok(p.from <= day && p.to >= day, `day ${d}`);
        if (p.archive) assert.ok(p.to <= today - 5, `day ${d}: the archive has it`);
        else assert.ok(p.from >= today - 93 && p.to <= today + 15, `day ${d}: the forecast service has it`);
    }
});

test('a request: the place to 0.1°, whole days, no referrer, no credentials; one for many calls', async () => {
    const s = service(), w = make(s), out = {};
    assert.equal(w.state, 'off');
    for (let i = 0; i < 5; i++) w.want(48.8566, 2.3522, NOW + i * 1000);
    assert.equal(w.state, 'loading');
    assert.equal(w.at(NOW, out), null, 'nothing is invented meanwhile');
    await ready(w);
    assert.equal(s.calls.length, 1);
    const { host, q, init, url } = s.calls[0];
    assert.equal(host, 'api.open-meteo.com');
    assert.equal(q.get('latitude'), '48.9');
    assert.equal(q.get('longitude'), '2.4');
    assert.doesNotMatch(url, /8566|3522/);
    assert.equal(init.credentials, 'omit');
    assert.equal(init.referrerPolicy, 'no-referrer');
    assert.match(q.get('start_date'), /^\d{4}-\d\d-\d\d$/);
    assert.equal(w.state, 'ready');
    assert.equal(w.at(NOW, out), out);
    assert.deepEqual([out.ok, out.kind, out.code, out.visM], [true, 'past', 3, 20000]);
    near(out.cloud, 1);
    near(out.low, 0.9);
    near(out.humidity, 0.8);
    w.want(48.86, 2.35, NOW);            // the same cell
    await tick(20);
    assert.equal(s.calls.length, 1);
    assert.equal(w.at(NOW + 2 * HOUR, out).kind, 'forecast');
    w.dispose();
    assert.equal(w.at(NOW, out), null);
});

test('between hours: linear, the wind the short way round, an hour\'s rain about its middle', () => {
    const t0 = Date.UTC(2026, 11, 24);
    const h = parseHours(answer(t0, 72, {
        temperature_2m: (i) => i, wind_direction_10m: (i) => (i % 2 ? 10 : 350), precipitation: (i) => (i === 31 ? 2 : 0), weather_code: (i) => (i === 31 ? 61 : 3),
    }));
    assert.equal(h.n, 72);
    assert.equal(h.t0, t0);
    const s = service({
        temperature_2m: (_i, ms) => (ms - t0) / HOUR, wind_direction_10m: (_i, ms) => ((ms / HOUR) % 2 ? 10 : 350),
        precipitation: (_i, ms) => (ms === t0 + 31 * HOUR ? 2 : 0), weather_code: (_i, ms) => (ms === t0 + 31 * HOUR ? 61 : 3),
    });
    const w = make(s), out = {}, at = (x) => w.at(t0 + x * HOUR, out);
    w.want(10, 20, t0 + 30 * HOUR);
    return ready(w).then(() => {
        near(at(30).tempC, 30);
        near(at(30.25).tempC, 30.25);
        near(at(30.5).windDeg, 0, 1e-3);
        near(at(30.25).windDeg, 355, 1e-3);
        near(at(30.75).windDeg, 5, 1e-3);
        near(at(30.5).rainMmH, 2);        // 06:00–07:00's two millimetres, at half past
        near(at(31).rainMmH, 1);
        near(at(30).rainMmH, 1);
        near(at(29.5).rainMmH, 0);
        assert.equal(at(30.5).code, 61, 'the hour it fell in');
        assert.equal(at(31).code, 61);
        assert.equal(at(31.1).code, 3);
        assert.ok(at(30).wet < 0.01 && at(31).wet === 1, 'wet once it has rained');
        w.dispose();
    });
});

test('missing values: no visibility is null, no depth is 0, anything else missing is no weather', async () => {
    const t0 = Date.UTC(1999, 11, 26);
    const s = service({ visibility: () => null, snow_depth: () => null, cloud_cover: (_i, ms) => (ms === t0 + 5 * HOUR ? null : 40) });
    const w = make(s), out = {};
    w.want(-10, -70, t0);
    await ready(w);
    assert.equal(s.calls[0].host, 'archive-api.open-meteo.com');
    assert.equal(w.at(t0 + HOUR, out).visM, null);
    assert.equal(out.snowDepthM, 0);
    near(out.cloud, 0.4);
    assert.ok(w.at(t0 + 4 * HOUR, out));
    assert.equal(w.at(t0 + 4.5 * HOUR, out), null);
    assert.equal(w.at(t0 + 5 * HOUR, out), null);
    assert.ok(w.at(t0 + 6 * HOUR, out));
    w.dispose();
    for (const bad of [null, {}, { hourly: { time: [] } }, { hourly: { time: [0, 3600, 9000] } }]) assert.throws(() => parseHours(bad));
});

test('showers count as rain, snow does not', () => {
    const WET = 14, RAIN = 3;
    const h = parseHours(answer(0, 4, { precipitation: () => 1.5, rain: () => 0.2, snowfall: (i) => (i > 1 ? 0.9 : 0) }));
    near(h.d[RAIN], 1.5);
    near(h.d[2 * 15 + RAIN], 0.2);
    assert.ok(h.d[WET] > 0);
});

test('streets: wet with rain, drying faster in warmth, dry air and wind; frozen snow leaves them dry', () => {
    const WET = 14, wetAt = (over) => { const h = parseHours(answer(0, 48, over)); return (i) => h.d[i * 15 + WET]; };
    const rain = { precipitation: (i) => (i < 3 ? 1 : 0) };
    const mild = wetAt(rain), hot = wetAt({ ...rain, temperature_2m: () => 28, relative_humidity_2m: () => 45, wind_speed_10m: () => 6 });
    const damp = wetAt({ ...rain, relative_humidity_2m: () => 99 });
    assert.equal(mild(2), 1);
    for (let i = 3; i < 47; i++) assert.ok(mild(i + 1) <= mild(i), 'only drying');
    assert.ok(hot(4) < 0.35, `a hot wind dries a street in an hour or two: ${hot(4)}`);
    assert.ok(mild(5) > 0.2 && mild(5) < 0.7, `a mild one takes the morning: ${mild(5)}`);
    assert.equal(mild(24), 0);
    assert.ok(damp(10) > 0.6, `fog keeps it wet: ${damp(10)}`);
    const snow = { precipitation: () => 1, rain: () => 0, snowfall: () => 0.7 };
    assert.equal(wetAt({ ...snow, temperature_2m: () => -6 })(10), 0);
    assert.ok(wetAt({ ...snow, temperature_2m: () => 1.5 })(10) > 0.5, 'slush');
});

test('chunk edges: no gap, and no jump, from one chunk to the next', async () => {
    const wave = (_i, ms) => 10 + 8 * Math.sin(ms / DAY * 2 * Math.PI);
    const s = service({ temperature_2m: wave, precipitation: (_i, ms) => ((ms / HOUR) % 7 === 0 ? 1 : 0) });
    const w = make(s), out = {};
    const c = chunkFor(NOW - 20 * DAY, NOW), edge = (c.to) * DAY;    // the first instant of the next chunk
    w.want(5, 5, edge - DAY);
    await ready(w);
    assert.ok(w.at(edge + 2 * HOUR, out), 'the day after covers the wait for the next chunk');
    const before = [];
    for (let m = -90; m <= 90; m += 10) before.push({ ...w.at(edge + m * 6e4, out) });
    w.want(5, 5, edge);
    assert.equal(w.state, 'ready', 'while the next one loads');
    await until(() => s.calls.length === 2);
    await tick(20);
    assert.equal(s.calls.length, 2);
    let k = 0;
    for (let m = -90; m <= 90; m += 10, k++) {
        const now = w.at(edge + m * 6e4, out);
        near(now.tempC, before[k].tempC, 1e-3);
        near(now.rainMmH, before[k].rainMmH, 1e-3);
        near(now.wet, before[k].wet, 0.02);
    }
    w.dispose();
});

test('the newest place wins: a slow answer for the last one is never shown', async () => {
    const s = service({ temperature_2m: () => 10 }, { delay: (q) => (q.get('latitude') === '10.0' ? 200 : 1) });
    const news = [];
    const w = make(s, { onChange: (state) => news.push(state) }), out = {};
    w.want(10, 10, NOW);
    await until(() => s.calls.length === 1);
    w.want(20, 20, NOW);
    assert.equal(w.at(NOW, out), null);
    await ready(w);
    assert.equal(s.calls[0].init.signal.aborted, true, 'the old request is dropped');
    assert.ok(w.at(NOW, out));
    await tick(200);
    assert.equal(s.calls.length, 2);
    assert.deepEqual(news, ['loading', 'ready']);
    w.want(10, 10, NOW);
    assert.equal(w.at(NOW, out), null, 'the first place again: still nothing of the second');
    w.dispose();
});

test('time running away or being scrubbed asks for nothing until it settles', async () => {
    const s = service(), w = make(s, { settleMs: 25 }), out = {};
    w.want(1, 1, NOW);
    await ready(w);
    assert.equal(s.calls.length, 1);
    for (let d = 10; d < 40; d += 5) w.want(1, 1, NOW - d * DAY, { fast: true });
    await tick(50);
    assert.equal(s.calls.length, 1, 'fast');
    assert.equal(w.at(NOW - 20 * DAY, out), null);
    assert.ok(w.at(NOW, out), 'what is loaded still answers');
    for (let d = 10; d < 40; d += 5) w.want(1, 1, NOW - d * DAY);
    assert.equal(s.calls.length, 1, 'scrubbing');
    await ready(w);
    assert.equal(s.calls.length, 2, 'only where it stopped');
    assert.ok(w.at(NOW - 35 * DAY, out));
    w.dispose();
});

test('no weather: beyond 85°, before 1940, after the forecast; nothing is asked', async () => {
    const s = service(), w = make(s);
    for (const [la, lo, t] of [[86, 0, NOW], [-90, 0, NOW], [NaN, 0, NOW], [0, NaN, NOW], [0, 0, Date.UTC(1500, 0, 1)], [0, 0, NOW + 40 * DAY]]) {
        w.want(la, lo, t);
        assert.equal(w.state, 'none');
        assert.equal(w.at(t, {}), null);
    }
    await tick(20);
    assert.equal(s.calls.length, 0);
    w.dispose();
});

test('failures: a stalled or broken request is tried once more, then left alone for a while', async () => {
    let calls = 0, now = NOW;
    const down = createWeather({ fetchFn: async () => { calls++; throw new TypeError('offline'); }, nowMs: () => now, settleMs: 0 });
    down.want(0, 0, NOW);
    await until(() => down.state === 'none');
    assert.equal(calls, 2);
    assert.equal(down.state, 'none');
    down.want(0, 0, NOW);
    await tick(20);
    assert.equal(calls, 2, 'not again at once');
    assert.equal(down.failed, true);
    down.want(88, 0, NOW);
    assert.equal(down.failed, false, 'none to be had there: nothing failed');
    down.retry();
    down.want(0, 0, NOW);
    assert.equal(down.failed, false);
    await until(() => down.failed);
    assert.equal(calls, 4, 'at once when asked to');
    now += 121e3;
    down.want(0, 0, NOW);
    await until(() => calls === 6);
    assert.equal(calls, 6);
    down.dispose();

    calls = 0;
    const refused = createWeather({ fetchFn: async () => { calls++; return { ok: false, status: 429 }; }, nowMs: () => NOW, settleMs: 0 });
    refused.want(0, 0, NOW);
    await until(() => refused.state === 'none');
    assert.equal(calls, 1, 'a refusal is an answer');
    assert.equal(refused.state, 'none');
    refused.dispose();

    calls = 0;
    const s = service();
    const slow = createWeather({
        fetchFn: (url, init) => (calls++ ? s.fetchFn(url, init) : new Promise((_, rej) => { init.signal.addEventListener('abort', () => rej(init.signal.reason)); })),
        nowMs: () => NOW, settleMs: 0, timeoutMs: 15,
    });
    slow.want(0, 0, NOW);
    await until(() => slow.state !== 'loading');
    assert.equal(calls, 2, 'stalled, then answered');
    assert.equal(slow.state, 'ready');
    slow.dispose();
});

test('a forecast is asked for again after three hours, and answers meanwhile; the past is not', async () => {
    let now = NOW;
    const s = service(), w = createWeather({ fetchFn: s.fetchFn, nowMs: () => now, settleMs: 0 });
    w.want(0, 0, NOW);
    await ready(w);
    now += 3.1 * HOUR;
    w.want(0, 0, NOW);
    assert.equal(w.state, 'ready');
    await until(() => s.calls.length === 2);
    assert.equal(s.calls.length, 2);
    w.want(0, 0, NOW - 30 * DAY);
    await ready(w);
    now += 3.1 * HOUR;
    w.want(0, 0, NOW - 30 * DAY);
    await tick(20);
    assert.equal(s.calls.length, 3);
    w.dispose();
});

test('the temperature follows the real ground where its height is known', async () => {
    const w = make(service()), out = {};
    w.want(46, 7.7, NOW, { groundM: 50 - 1000 });
    await ready(w);
    near(w.at(NOW, out).tempC, 16.5);
    w.want(46, 7.7, NOW);
    near(w.at(NOW, out).tempC, 10);
    w.dispose();
});

test('weatherMoved: only what can be seen', async () => {
    const w = make(service()), a = {};
    w.want(0, 0, NOW);
    await ready(w);
    w.at(NOW, a);
    const b = (o) => ({ ...a, ...o });
    assert.equal(weatherMoved(a, b({})), false);
    assert.equal(weatherMoved(a, b({ cloud: a.cloud - 0.001, tempC: a.tempC + 0.02 })), false);
    for (const o of [{ cloud: 0.5 }, { rainMmH: 1 }, { code: 0 }, { kind: 'forecast' }, { visM: null }, { windDeg: 90 }, { wet: 0.9 }]) {
        assert.equal(weatherMoved(a, b(o)), true, JSON.stringify(o));
        assert.equal(weatherMoved(b(o), a), true, JSON.stringify(o));
    }
    w.dispose();
});

test('the words: what the code says, unless nothing falls; the line, and the night\'s note', () => {
    const w = (o) => ({ ok: true, kind: 'past', tempC: 9.4, cloud: 0.8, low: 0.8, mid: 0, high: 0, rainMmH: 0, snowCmH: 0, code: 3, ...o });
    assert.equal(weatherText(w({ code: 61, rainMmH: 0.6 })), '9 °C · light rain · 80% cloud');
    assert.equal(weatherText(w({ code: 61, rainMmH: 0.6, kind: 'forecast' })), '9 °C · light rain · 80% cloud · forecast');
    assert.equal(weatherText(w({ tempC: -0.3, cloud: 0, code: 0 })), '0 °C · clear · 0% cloud');
    assert.equal(weatherText(w({ tempC: -12.2, code: 75, snowCmH: 2 })), '−12 °C · heavy snow · 80% cloud');
    assert.equal(weatherWords(w({ code: 61 })), 'mostly cloudy', 'a rain code without rain');
    assert.equal(weatherWords(w({ code: 3, rainMmH: 0.4 })), 'light rain', 'rain without its code');
    assert.equal(weatherWords(w({ code: 45 })), 'fog');
    assert.equal(weatherWords(w({ code: 95 })), 'thunderstorm');
    for (const code of [0, 1, 2, 3, 45, 48, 51, 53, 55, 56, 57, 61, 63, 65, 66, 67, 71, 73, 75, 77, 80, 81, 82, 85, 86, 95, 96, 99]) {
        assert.equal(typeof weatherWords(w({ code, rainMmH: 1, snowCmH: 1, cloud: 1 })), 'string', String(code));
    }
    assert.equal(cloudNote(w({}), -20), 'Cloudy: most stars are hidden');
    assert.equal(cloudNote(w({ low: 0.1, high: 1, cloud: 1 }), -20), 'High cloud: faint stars are hidden');
    assert.equal(cloudNote(w({ low: 0.1, cloud: 0.3 }), -20), '');
    assert.equal(cloudNote(w({}), 10), '', 'by day');
    assert.equal(cloudNote(null, -20), '');
});
