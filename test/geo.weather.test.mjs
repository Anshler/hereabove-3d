// Tests for js/geo/weather.js (which service and which days, the columns, interpolation, the streets'
// wetness, requests, races and failures; fetch is a stub) and the words of js/ui/weather.js.
import test from 'node:test';
import assert from 'node:assert/strict';
import { COLS, VARS, chunkFor, createWeather, parseDays, parseHours, weatherMoved, winterFrom } from '../js/geo/weather.js';
import { cloudNote, weatherIcon, weatherText, weatherWords } from '../js/ui/weather.js';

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
/** The days of the same weather, for the winter behind it. */
function daily(from, to, over = {}, elevation = 50) {
    const n = (to - from) / DAY + 1, h = answer(from, n * 24, over, elevation).hourly, of = (v, f) => Array.from({ length: n }, (_, i) => f(h[v].slice(24 * i, 24 * i + 24).map((x) => x ?? 0)));
    const sum = (l) => l.reduce((a, b) => a + b, 0);
    return { elevation, daily: { time: Array.from({ length: n }, (_, i) => from / 1000 + 86400 * i), temperature_2m_max: of('temperature_2m', (l) => Math.max(...l)), temperature_2m_min: of('temperature_2m', (l) => Math.min(...l)), precipitation_sum: of('precipitation', sum), snowfall_sum: of('snowfall', sum) } };
}
/** A service with every day it is asked for. `calls`: for hours, `winters`: for days. */
function service(over, { delay = 0 } = {}) {
    const calls = [], winters = [];
    const fetchFn = async (url, init) => {
        const u = new URL(url), q = u.searchParams;
        (q.has('daily') ? winters : calls).push({ host: u.host, q, init, url });
        const from = Date.parse(q.get('start_date')), to = Date.parse(q.get('end_date'));
        const ms = typeof delay === 'function' ? delay(q) : delay;
        await new Promise((res, rej) => {
            setTimeout(res, ms);
            init.signal.addEventListener('abort', () => rej(init.signal.reason));
        });
        return { ok: true, json: async () => (q.has('daily') ? daily(from, to, over) : { ...answer(from, (to - from) / HOUR + 24, over), latitude: Number(q.get('latitude')), longitude: Number(q.get('longitude')) }) };
    };
    return { calls, winters, fetchFn };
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
        else assert.ok(p.from >= today - 93 && p.from < today && p.to <= today + 15, `day ${d}: the forecast service has it, and it begins where the winter's count ends`);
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
        assert.ok(at(29.4).wet < 0.01 && at(30).wet > 0.8 && at(31).wet > 0.99, 'wet as soon as it rains');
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
    const h = parseHours(answer(0, 4, { precipitation: () => 1.5, rain: () => 0.2, snowfall: (i) => (i > 1 ? 0.9 : 0), temperature_2m: () => 0.2 }));
    near(h.d[RAIN], 1.5);
    near(h.d[2 * COLS + RAIN], 0.2);
    assert.ok(h.d[WET] > 0);
});

test('streets: wet with rain, drying faster in warmth, dry air and wind; frozen snow leaves them dry', () => {
    const at = (col) => (over) => { const h = parseHours(answer(0, 48, over)); return (i) => h.d[i * COLS + col]; }, wetAt = at(14), poolAt = at(15);
    const rain = { precipitation: (i) => (i < 3 ? 1 : 0) };
    const mild = wetAt(rain), hot = wetAt({ ...rain, temperature_2m: () => 28, relative_humidity_2m: () => 45, wind_speed_10m: () => 6 });
    const damp = wetAt({ ...rain, relative_humidity_2m: () => 99 });
    assert.ok(mild(2) > 0.99);
    for (let i = 3; i < 47; i++) assert.ok(mild(i + 1) <= mild(i), 'only drying');
    assert.ok(hot(4) < 0.35, `a hot wind dries a street in an hour or two: ${hot(4)}`);
    assert.ok(mild(3) > 0.9 && mild(12) < 0.05, `a mild one takes the morning: ${mild(3)} ${mild(12)}`);
    assert.equal(mild(24), 0);
    assert.ok(damp(10) > 0.6, `fog keeps it wet: ${damp(10)}`);
    // The lightest rain darkens a street, though it dries as fast as it falls; the service rounds a trace to 0.0 and says rain.
    const trace = { precipitation: (i) => (i === 5 ? 0.1 : 0) };
    assert.ok(wetAt(trace)(5) > 0.7 && poolAt(trace)(5) === 0, `${wetAt(trace)(5)}`);
    assert.ok(wetAt({ precipitation: () => 0, weather_code: (i) => (i > 3 && i < 8 ? 61 : 3) })(6) > 0.5);
    // Light rain wets a street and floods nothing: puddles need more, and outlast the film.
    const pools = poolAt(rain), steady = poolAt({ precipitation: (i) => (i < 9 ? 0.2 : 0) });
    assert.ok(pools(2) === 1 && pools(8) > 0.4 && mild(8) < pools(8) && pools(40) === 0, `${pools(8)}`);
    assert.ok(steady(0) === 0 && steady(8) > steady(4) && steady(4) > steady(2), 'a drizzle fills them slowly');
    const snow = { precipitation: () => 1, rain: () => 0, snowfall: () => 0.7 };
    assert.equal(wetAt({ ...snow, temperature_2m: () => -6 })(10), 0);
    assert.ok(wetAt({ ...snow, temperature_2m: () => 1.5 })(10) > 0.5, 'slush');
});

/** One place's weather, a sample a call: at(hours from the start of the wanted day). `past`: (daily request) => its answer; without one it fails. */
async function place(over, { lat = 46, lon = 7.7, t = Date.UTC(2026, 5, 17), groundM, elevation = 50, past } = {}) {
    let winter = 0, now = NOW;
    const w = createWeather({ nowMs: () => now, settleMs: 0, fetchFn: async (url) => {
        const q = new URL(url).searchParams;
        if (q.has('daily')) { winter++; if (!past) return { ok: false, status: 500 }; return { ok: true, json: async () => past(Date.parse(q.get('start_date')), Date.parse(q.get('end_date'))) }; }
        const from = Date.parse(q.get('start_date')), n = (Date.parse(q.get('end_date')) - from) / HOUR + 24;
        return { ok: true, json: async () => ({ ...answer(from, n, over, elevation), latitude: lat, longitude: lon }) };
    } });
    w.want(lat, lon, t, { groundM });
    await ready(w);
    w.want(lat, lon, t, { groundM });
    if (past) { await until(() => winter); await tick(20); now += 5000; }        // (what was guessed has faded)
    return (h) => ({ ...w.at(t + h * HOUR, {}) });
}
const day = (warm, cold) => (_i, ms) => (warm + cold) / 2 - (warm - cold) / 2 * Math.cos(ms / DAY * 2 * Math.PI);

test('a glacier\'s snow depth is no town\'s: Zermatt is green in June by day and by night, and white in January', async () => {
    const june = await place({ temperature_2m: day(17, 2), snow_depth: () => 5.5 }), jan = await place({ temperature_2m: day(-3, -11), snow_depth: () => 33.33 }, { t: Date.UTC(2026, 0, 20) });
    for (let h = 0; h < 48; h += 3) { assert.equal(june(h).snowDepthM, 0, `${h} h`); assert.ok(jan(h).snowDepthM > 0.3 && jan(h).snowDepthM < 1.5, `${jan(h).snowDepthM}`); }
    // A depth that may be true is taken, and one from far up the slope only where the valley is cold enough for it.
    assert.ok(Math.abs((await place({ temperature_2m: day(3, -5), snow_depth: () => 0.42 }))(12).snowDepthM - 0.42) < 1e-6);
    const slope = { temperature_2m: day(1, -5), snow_depth: () => 0.4 };
    assert.equal((await place(slope, { groundM: 600, elevation: 2400 }))(12).snowDepthM, 0);
});

test('what falls is rain or snow by the air at the place\'s own height, and the word says the same', async () => {
    const up = { temperature_2m: () => -2, precipitation: () => 2, rain: () => 0, snowfall: () => 1.4, weather_code: () => 75 };
    const valley = (await place(up, { groundM: 1035, elevation: 2600 }))(6), there = (await place(up))(6);
    assert.ok(valley.tempC > 7 && valley.snowCmH === 0, `${valley.snowCmH} cm at ${valley.tempC}°`);
    near(valley.rainMmH, 2, 1e-3);
    assert.equal(weatherWords(valley), 'heavy rain');
    assert.ok(Math.abs(there.snowCmH - 1.4) < 1e-3 && there.rainMmH < 1e-3 && weatherWords(there) === 'heavy snow');
    const wet = { precipitation: () => 1, rain: () => 1, weather_code: () => 61 }, peak = (await place({ ...wet, temperature_2m: () => -10 }))(6);
    assert.ok(peak.rainMmH < 1e-3 && peak.snowCmH > 0.6 && weatherWords(peak) === 'light snow');
    assert.ok((await place({ ...wet, temperature_2m: () => -3, weather_code: () => 66 }))(6).rainMmH > 0.99, 'freezing rain is rain');
    let last = 1.4;
    for (let T = -5; T <= 5; T += 0.5) { const s = (await place({ ...up, temperature_2m: () => T }))(6).snowCmH; assert.ok(s <= last + 1e-6 && last - s < 0.6, `${T}°: ${s}`); last = s; }
    assert.equal(last, 0);
});

test('ice comes with days of frost and lasts: no change from morning to noon, one cold night makes none, the sea later than a pond', async () => {
    const cold = await place({ temperature_2m: day(-1, -9) }, { t: Date.UTC(2026, 0, 20) });
    for (let h = 0; h < 72; h += 3) assert.equal(cold(h).ice, 1, `${h} h at ${cold(h).tempC}°`);
    assert.ok(cold(0).seaIce < 0.2);
    const night = await place({ temperature_2m: (_i, ms) => (Math.abs(ms - Date.UTC(2026, 0, 21, 3)) < 6 * HOUR ? -7 : 6) }, { t: Date.UTC(2026, 0, 20) });
    for (let h = 0; h < 72; h += 3) assert.equal(night(h).ice, 0);
    const baikal = await place({ temperature_2m: day(3, -9) }, { lat: 51.9, lon: 104.9, t: Date.UTC(2026, 3, 5) });
    assert.ok(baikal(14).tempC > 2 && baikal(14).ice === 1, 'a metre of ice outlasts the first mild days');
    assert.ok((await place({ temperature_2m: day(-6, -14) }, { lat: 60, lon: 25, t: Date.UTC(2026, 1, 10) }))(9).seaIce > 0.9, 'the Baltic');
    assert.equal((await place({ temperature_2m: day(-6, -14) }, { lat: 69, lon: 19, t: Date.UTC(2026, 1, 10) }))(9).seaIce, 0, 'not where the Gulf Stream goes');
    assert.equal((await place({ temperature_2m: day(28, 18) }))(9).ice, 0);
});

/** A mild winter (°C by the day) with a cold spell from `cold` on. */
const spell = (mild, cold, deep = -8) => (_i, ms) => (ms < cold ? mild : deep) + 3 * Math.sin(ms / DAY * 2 * Math.PI);
const always = (over) => (from, to) => daily(from, to, over);

test('a cold fortnight after a mild winter freezes ponds, never the Atlantic: counted from the real days, or guessed when they cannot be had', async () => {
    const ny = { lat: 40.6, lon: -74, t: Date.UTC(2026, 1, 8) }, over = { temperature_2m: spell(5, Date.UTC(2026, 0, 24)) };
    for (const past of [always(over), undefined]) {
        const at = await place(over, { ...ny, past });
        assert.deepEqual([at(12).ice, at(12).seaIce], [1, 0], past ? 'counted' : 'guessed');
    }
    // After months of frost the sea is ice, soon in the Baltic and where the ice of the Okhotsk Sea drifts to, late in the open ocean.
    const hard = { temperature_2m: spell(8, Date.UTC(2025, 11, 25), -7) }, sea = async (lat, lon, t = Date.UTC(2026, 1, 10)) => (await place(hard, { lat, lon, t, past: always(hard) }))(6).seaIce;
    assert.ok(await sea(65, 25.4) > 0.99 && await sea(44, 144.3) > 0.99);
    assert.equal(await sea(43.2, 141), 0, 'the other side of Hokkaido');
    for (const [lat, lon] of [[46.7, 51.9], [40.6, 122.1], [47.2, 38.9]]) assert.ok(await sea(lat, lon) > 0.99, `shallow, it freezes every winter: ${lat} N ${lon} E`);
    for (const [lat, lon] of [[43.6, 51.1], [38.9, 117.8], [45, 36.5]]) assert.equal(await sea(lat, lon), 0, `${lat} N ${lon} E`);
    assert.ok(await sea(47, -52, Date.UTC(2026, 0, 28)) < 0.01 && await sea(47, -52, Date.UTC(2026, 2, 28)) > 0.5, 'late');
    // A guess is no colder than a very mild winter of the latitude.
    const icy = { temperature_2m: () => -25 };
    for (const lat of [30, 40, 45, 48, 52, 57]) assert.ok((await place(icy, { lat, lon: -50, t: Date.UTC(2026, 1, 10) }))(6).seaIce < 0.1, `${lat} N`);
});

test('snow and ice are the same on both sides of a chunk\'s edge, whichever way one comes, in a thaw, high above the service\'s ground', async () => {
    const edge = chunkFor(Date.UTC(2026, 3, 7), NOW).k * 3 * DAY, thaw = { temperature_2m: (_i, ms) => (ms < edge - 6 * DAY ? -8 : -1) + 5 * Math.sin(ms / DAY * 2 * Math.PI), precipitation: (_i, ms) => (ms < edge - 6 * DAY && (ms / HOUR) % 24 === 0 ? 1.5 : 0), snow_depth: (_i, ms) => 2.5 - (ms - edge) / DAY / 50 };
    for (const past of [true, false]) for (const ways of past ? [[-1, 1], [1, -1]] : [[-1, 1]]) {
        const s = service(thaw), out = {};
        let now = NOW;
        const w = createWeather({ nowMs: () => now, settleMs: 0, fetchFn: async (url, init) => (!past && url.includes('daily') ? { ok: false, status: 429 } : s.fetchFn(url, init)) });
        const seen = {};
        for (const way of ways) {
            const t = edge + way * 1000, n = s.calls.length;
            for (let i = 0; i < 4; i++) { w.want(46, 7.7, t, { groundM: -700 }); w.at(t, out); await tick(20); }
            assert.equal(s.calls.length, n + 1);
            now += 4000;
            seen[way] = { ...w.at(t, out) };
        }
        assert.ok(seen[-1].snowDepthM > 0.05 && seen[-1].snowDepthM < 2 && seen[-1].ice > 0.1, `${seen[-1].snowDepthM} ${seen[-1].ice}`);
        for (const [k, e] of [['snowDepthM', 0.003], ['ice', 0.01], ['seaIce', 0.01]]) near(seen[1][k], seen[-1][k], e);
        if (past) near(seen[1].snowLineM, seen[-1].snowLineM, 1);
        w.dispose();
    }
});

/** The weather a second before and after an edge between chunks, `way` first; `past`: the winter can be had. */
async function across(edge, over, { past = true, way = -1, lat = 46, lon = 7.7, groundM } = {}) {
    const s = service(over), seen = {};
    let now = NOW;
    const w = createWeather({ nowMs: () => now, settleMs: 0, fetchFn: async (url, init) => (!past && url.includes('daily') ? { ok: false, status: 429 } : s.fetchFn(url, init)) });
    for (const side of [way, -way]) {
        const t = edge + side * 1000;
        for (let i = 0; i < 4; i++) { w.want(lat, lon, t, { groundM }); w.at(t, {}); await tick(20); }
        now += 4000;
        seen[side] = { ...w.at(t, {}) };
    }
    assert.equal(s.calls.length, 2);
    w.dispose();
    return [seen[-1], seen[1]];
}

test('far ahead no day is skipped between the winter\'s count and the forecast: what falls or thaws tomorrow still lies, or is gone, in a fortnight', async () => {
    const today = dayOf(2026, 11, 26), on = (d, v, rest = 0) => (_i, ms) => (Math.floor(ms / DAY) === today + d ? v : rest);
    for (let d = 11; d <= 15; d++) {
        if ((today + d) % 3) continue;
        const edge = (today + d) * DAY;
        for (const past of [true, false]) {
            const [a, b] = await across(edge, { temperature_2m: on(2, 2, -5), precipitation: on(1, 1), snowfall: on(1, 0.7), snow_depth: () => null }, { past });
            assert.ok(a.snowDepthM > 0.01, `${d} ${past} ${a.snowDepthM}`);
            for (const [k, e] of [['snowDepthM', 0.003], ['ice', 0.01], ['seaIce', 0.01], ...past ? [['snowLineM', 1]] : []]) near(b[k], a[k], e);
        }
    }
});

test('a glacier\'s depth is told by the hour: snow of about three metres melts across a chunk\'s edge without a jump, and a new source of the service takes days', async () => {
    const edge = chunkFor(Date.UTC(2026, 4, 22), NOW).k * 3 * DAY, cold = (_i, ms) => (ms < Date.UTC(2026, 3, 20) ? -6 : 1), snow = { precipitation: (_i, ms) => (ms < Date.UTC(2026, 3, 20) ? 0.15 : 0) };
    // (One of the two chunks begins above three metres, or in the glacier's days, the other after them.)
    for (const deep of [(d) => 2.72 - d / 40, (d) => 2.99 - d / 40, (d) => (d < -11 ? 33.33 : 1.2 - d / 40)]) {
        const [a, b] = await across(edge, { ...snow, temperature_2m: cold, snow_depth: (_i, ms) => deep((ms - edge) / DAY) });
        near(a.snowDepthM, b.snowDepthM, 0.03);
    }
    const over = { ...snow, temperature_2m: cold, snow_depth: (_i, ms) => (ms < edge ? 33.33 : 1) }, at = await place(over, { t: edge, past: (from, to) => daily(from, to, over) });
    let last = at(-2).snowDepthM;
    assert.ok(last > 1.3, `${last}`);
    for (let h = 0; h < 71; h++) { const x = at(h).snowDepthM; assert.ok(x <= last + 1e-6 && last - x < 0.05, `${h} h: ${last} ${x}`); last = x; }
});

test('above a dry valley the mountains are white in winter, and bare where nothing falls at all', async () => {
    const line = async (mm) => { const summer = day(31, 13), winter = day(13, -9), over = { temperature_2m: (i, ms) => (ms < Date.UTC(2025, 9, 20) ? summer : winter)(i, ms), precipitation: (_i, ms) => ((ms / HOUR) % 24 === 0 ? mm : 0) }; return (await place(over, { lat: 40, lon: -105, t: Date.UTC(2026, 0, 15), past: always(over) }))(12).snowLineM; };
    const dry = await line(0.3), wet = await line(3);
    assert.ok(dry > 200 && dry < 1300 && wet <= dry, `${dry} ${wet}`);
    const none = await line(0);
    assert.ok(none > 2500, `${none}`);
});

test('the winter behind the weather: asked for once a place and season, after the hours, only where it is cold; the weather does not wait', async () => {
    assert.deepEqual([winterFrom(50, dayOf(2026, 1, 8)), winterFrom(50, dayOf(2026, 7, 1)), winterFrom(-45, dayOf(2026, 0, 31)), winterFrom(-45, dayOf(2026, 6, 1))], [dayOf(2025, 7, 1), dayOf(2026, 7, 1), dayOf(2025, 1, 1), dayOf(2026, 1, 1)]);
    const s = service({ temperature_2m: () => -4 }), w = make(s), out = {}, go = async (lat, t) => { for (let i = 0; i < 3; i++) { w.want(lat, 10, t); w.at(t, out); await tick(15); } };
    await go(59.94, NOW);
    assert.equal(s.calls.length, 1);
    assert.equal(s.winters.length, 1);
    const { host, q, init, url } = s.winters[0];
    assert.equal(host, 'archive-api.open-meteo.com');
    assert.deepEqual([q.get('latitude'), q.get('start_date'), q.get('end_date'), init.credentials, init.referrerPolicy], ['59.9', '2026-08-01', '2026-12-25', 'omit', 'no-referrer']);
    assert.doesNotMatch(url, /59\.94/);
    for (const d of [3, 9, -20, -40, -60]) await go(59.94, NOW + d * DAY);
    assert.equal(s.winters.length, 1, 'the same winter');
    await go(59.94, NOW - 300 * DAY);
    assert.equal(s.winters[1].q.get('start_date'), '2025-08-01');
    assert.equal(s.winters[1].q.get('end_date'), '2026-07-31');
    await go(-50, Date.UTC(2026, 6, 10));
    assert.equal(s.winters[2].q.get('start_date'), '2026-02-01');
    await go(59.94, NOW);
    assert.equal(s.winters.length, 3, 'kept');
    w.dispose();
    const warm = service({ temperature_2m: () => 24 }), w2 = make(warm);
    for (let i = 0; i < 3; i++) { w2.want(1.3, 103.8, NOW); await tick(10); }
    assert.deepEqual([warm.calls.length, warm.winters.length], [1, 0]);
    w2.dispose();
    // Refused, it is not asked for again at once, and says so; the weather is there all the while.
    let now = NOW, asked = 0;
    const s3 = service({ temperature_2m: () => -4 }), w3 = createWeather({ nowMs: () => now, settleMs: 0, fetchFn: async (u, i) => (u.includes('daily') && ++asked < 2 ? { ok: false, status: 429 } : s3.fetchFn(u, i)) });
    w3.want(60, 10, NOW);
    await ready(w3);
    assert.ok(w3.at(NOW, out));
    for (let i = 0; i < 4; i++) { w3.want(60, 10, NOW); await tick(5); }
    assert.deepEqual([asked, w3.unsure, w3.failed, w3.state], [1, true, false, 'ready']);
    now += 61e3;
    for (let i = 0; i < 4; i++) { w3.want(60, 10, NOW); await tick(5); }
    assert.deepEqual([asked, w3.unsure], [2, false]);
    w3.dispose();
});

test('the count takes the place of the guess without a jump', async () => {
    let now = NOW, news = 0;
    const cold = { temperature_2m: spell(9, Date.UTC(2026, 0, 28), -9) }, t = Date.UTC(2026, 1, 8), s = service(cold, { delay: (q) => (q.has('daily') ? 40 : 1) });
    const w = createWeather({ fetchFn: s.fetchFn, nowMs: () => now, settleMs: 0, onChange: () => { news++; } }), at = () => ({ ...w.at(t, {}) });
    w.want(60, 25, t, { groundM: 50 });
    await ready(w);
    w.want(60, 25, t, { groundM: 50 });
    const guess = at();
    assert.ok(guess.seaIce > 0.9, `${guess.seaIce}`);
    await until(() => s.winters.length === 1);
    const n = news;
    await until(() => news > n);
    near(at().seaIce, guess.seaIce, 0.02);
    now += 1250;
    const half = at().seaIce;
    now += 1300;
    assert.ok(at().seaIce < 0.5 && half < guess.seaIce - 0.1 && half > at().seaIce + 0.1, `${guess.seaIce} ${half} ${at().seaIce}`);
    const m = news;
    await tick(250);
    assert.ok(news - m <= 2, 'and then it is quiet');
    w.dispose();
});

test('the melting-in ends by the clock, also when one has left; ice is never more than all of it', async () => {
    let now = NOW, news = 0;
    const t = Date.UTC(2026, 1, 8), over = { temperature_2m: (_i, ms) => (ms < Date.UTC(2026, 0, 24) ? 3.2 : -8) }, s = service(over, { delay: (q) => (q.has('daily') ? 40 : 1) });
    const w = createWeather({ fetchFn: s.fetchFn, nowMs: () => now, settleMs: 0, onChange: () => { news++; } });
    w.want(60, 25, t, { groundM: 50 });
    await ready(w);
    w.want(60, 25, t, { groundM: 50 });
    w.at(t, {});
    await until(() => s.winters.length === 1);
    const n = news;
    await until(() => news > n + 1);
    // The ground's height comes in the meantime, and it is colder up there.
    now += 300;
    const up = () => { w.want(60, 25, t, { groundM: 900 }); return w.at(t, {}); };
    assert.ok(up().seaIce <= 1 && up().ice <= 1 && up().seaIce > 0.9, `${up().seaIce}`);
    now += 2500;
    await tick(200);
    const m = news;
    await tick(300);
    assert.equal(news, m, 'nobody has asked, and it is quiet');
    w.dispose();
});

test('the forecast\'s last hours, empty: out of reach like the days after them, not a failure; an empty one before that is', async () => {
    const last = dayOf(2026, 11, 26) + 15, from = (end) => ({ temperature_2m: (_i, ms) => (ms < end ? 3 : null), precipitation: (_i, ms) => (ms < end ? 0 : null), cloud_cover: (_i, ms) => (ms < end ? 50 : null), weather_code: (_i, ms) => (ms < end ? 1 : null), relative_humidity_2m: (_i, ms) => (ms < end ? 70 : null) });
    for (const [end, failed] of [[last * DAY + HOUR, false], [NOW + 3 * DAY, true]]) {
        const s = service(from(end)), w = make(s), t = end + 11 * HOUR;
        w.want(60, 10, end - 2 * HOUR);
        await ready(w);
        assert.ok(w.at(end - 2 * HOUR, {}) && !w.failed);
        for (let i = 0; i < 3; i++) { w.want(60, 10, t); assert.equal(w.at(t, {}), null); await tick(10); }
        assert.equal(w.failed, failed);
        if (!failed) assert.deepEqual([w.state, s.calls.length], ['none', 1]);
        w.dispose();
    }
});

test('a variable the service no longer has: another stands in, or it is a failure that says so, never a silent clear sky', async () => {
    const without = (v) => { const a = answer(0, 48, { precipitation: (i) => (i === 5 ? 2 : 0), temperature_2m: () => 0 }); delete a.hourly[v]; return a; };
    for (const v of ['temperature_2m', 'precipitation', 'weather_code', 'cloud_cover']) assert.throws(() => parseHours(without(v)), new RegExp(v));
    for (const v of VARS) {
        const s = { calls: 0 }, w = createWeather({ nowMs: () => NOW, settleMs: 0, fetchFn: async (url) => {
            const q = new URL(url).searchParams, from = Date.parse(q.get('start_date'));
            if (q.has('daily')) return { ok: false, status: 500 };
            s.calls++;
            const a = answer(from, 336, { precipitation: (i) => (i % 9 ? 0 : 1), snowfall: (i) => (i % 18 ? 0 : 0.7), temperature_2m: () => 0.5 });
            if (s.calls % 2) a.hourly[v] = s.calls > 2 ? undefined : a.hourly[v].map(() => null); return { ok: true, json: async () => a };
        } });
        w.want(50, 10, NOW);
        await until(() => w.state !== 'loading');
        const got = w.at(NOW, {});
        assert.ok(got ? !w.failed && Object.values(got).every((x) => x === null || x === x) : w.failed, v);
        assert.equal(!!got, !['temperature_2m', 'precipitation', 'weather_code', 'cloud_cover'].includes(v), v);
        if (got && v === 'cloud_cover_low') near(got.low, 1);
        w.dispose();
    }
    // An hour without a value is a failure too, and Retry asks again.
    let hole = true, calls = 0;
    const w = createWeather({ nowMs: () => NOW, settleMs: 0, fetchFn: async (url) => { const q = new URL(url).searchParams; if (q.has('daily')) return { ok: false, status: 500 }; calls++; return { ok: true, json: async () => answer(Date.parse(q.get('start_date')), 336, hole ? { cloud_cover: (_i, ms) => (Math.abs(ms - NOW) < 2 * HOUR ? null : 50) } : {}) }; } });
    w.want(50, 10, NOW);
    await ready(w);
    assert.deepEqual([w.at(NOW, {}), w.failed], [null, true]);
    hole = false;
    w.retry();
    w.want(50, 10, NOW);
    await until(() => calls === 2 && w.state === 'ready');
    assert.ok(w.at(NOW, {}) && !w.failed);
    w.dispose();
    for (const bad of [null, {}, { daily: { time: [] } }, { daily: { time: [0, 86400], temperature_2m_max: [1, 2] } }, { daily: { time: [0, 86400 * 3, 86400 * 4], temperature_2m_max: [1, 2, 3], temperature_2m_min: [1, 2, 3] } }]) assert.throws(() => parseDays(bad));
});

test('snow lies on the heights while the valley is green, the higher the warmer it is', async () => {
    const at = async (warm, cold, t, lat = 47.3) => (await place({ temperature_2m: day(warm, cold) }, { lat, t }))(12).snowLineM;
    const jan = await at(6, -2, Date.UTC(2026, 0, 20)), apr = await at(14, 3, Date.UTC(2026, 3, 20)), july = await at(26, 14, Date.UTC(2026, 6, 20));
    assert.ok(jan >= 400 && jan < 900 && apr > jan + 100 && apr < 2000 && july > 2500 && july < 4500, `${jan} ${apr} ${july}`);
});

test('white frost grows in a clear, still, damp night below freezing and goes with the Sun; wind, cloud and dry air have none', async () => {
    const still = { temperature_2m: day(3, -5), relative_humidity_2m: () => 94, wind_speed_10m: () => 1, cloud_cover: () => 0, cloud_cover_low: () => 0, cloud_cover_mid: () => 0 }, o = { lat: 51.5, lon: 0, t: Date.UTC(2026, 0, 20) };
    const at = await place(still, o);
    assert.ok(at(8).rime > 0.8 && at(14).rime < 0.1, `${at(8).rime} ${at(14).rime}`);
    for (const more of [{ wind_speed_10m: () => 6 }, { cloud_cover_low: () => 100 }, { relative_humidity_2m: () => 60 }, { temperature_2m: day(12, 5) }]) assert.ok((await place({ ...still, ...more }, o))(8).rime < 0.25, JSON.stringify(Object.keys(more)));
});

test('the archive says nothing of the visibility: still air as damp as can be is guessed to be fog, and called so', async () => {
    const o = { lat: 45.5, lon: 9.2, t: Date.UTC(1999, 10, 20) }, fog = { visibility: () => null, relative_humidity_2m: () => 100, wind_speed_10m: () => 1, temperature_2m: () => 5 };
    const at = (await place(fog, o))(7);
    assert.ok(at.visM < 400 && weatherWords(at) === 'fog', `${at.visM}`);
    for (const more of [{ relative_humidity_2m: () => 88 }, { wind_speed_10m: () => 6 }, { temperature_2m: () => 28 }]) assert.equal((await place({ ...fog, ...more }, o))(7).visM, null);
    assert.equal((await place({ ...fog, visibility: () => 9000 }, o))(7).visM, 9000, 'a number is believed');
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
    for (const o of [{ cloud: 0.5 }, { rainMmH: 1 }, { code: 0 }, { kind: 'forecast' }, { visM: null }, { windDeg: 90 }, { wet: a.wet > 0.5 ? 0.1 : 0.9 }, { pool: a.pool > 0.5 ? 0.1 : 0.9 }]) {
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
    const high = w({ cloud: 0.97, low: 0, mid: 0, high: 0.97 });
    assert.equal(weatherWords(high), 'thin high cloud', 'whole, but the Sun throws shadows through it');
    assert.deepEqual([weatherIcon(high), weatherIcon(high, true)], ['wx-partly', 'wx-partly-night']);
    assert.equal(weatherWords(w({ cloud: 0.97, low: 0.95, high: 0.97 })), 'overcast', 'nothing thin about that');
    assert.equal(weatherWords(w({ cloud: 0.97, low: undefined, mid: undefined, high: undefined })), 'overcast', 'a service that knows only the whole');
    assert.equal(weatherWords(w({ code: 0, visM: 600, humidity: 0.12 })), 'dust haze', 'no water in that air');
    assert.equal(weatherWords(w({ code: 45, visM: 600, humidity: 0.98 })), 'fog');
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
