// The UI hub's almanac requests (js/ui/index.js createUiHub): with the clock paused there is one
// readout and no more, so whatever its gap holds back must come back by itself.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createUiHub } from '../js/ui/index.js';

const T0 = Date.parse('2026-12-26T14:20:00Z');
const OBS = { latDeg: 21.03, lonDeg: 105.85, elevM: 0, tz: 'UTC' };

/** A hub on a scripted clock; `answer(op, args)` is the astro worker's reply (throw = a failure). */
function makeHub(t, nowMs, answer) {
    let now = nowMs;
    t.mock.timers.enable({ apis: ['setTimeout'] });
    t.mock.method(performance, 'now', () => now);
    const calls = [];
    const hub = createUiHub({
        store: { get: () => ({ observer: OBS, display: {} }) },
        clock: { tMs: T0 },
        services: { astro: { call: (op, args) => { calls.push({ op, now, args }); return new Promise((res) => res(answer(op, args))); } } },
    }, null);
    hub.snap = { tMs: T0 };
    const settle = async () => { for (let i = 0; i < 8; i++) await null; };
    /** Wall time passes, in small steps, with no readout. */
    const pass = async (ms) => { for (let d = 0; d < ms; d += 10) { now += 10; t.mock.timers.tick(10); await settle(); } };
    return { hub, calls, pass, settle, day: () => calls.filter((c) => c.op === 'riseSet' && c.args.fromMs !== T0) };
}
const RTS = { saturn: { riseMs: T0 - 8e6, transitMs: T0 + 1e7, setMs: T0 + 3e7, status: 'normal', transitAltDeg: 60 } };
const reply = (op) => (op === 'riseSet' ? RTS : op === 'events' ? [] : { reports: [], nightStartMs: T0 - 1e7, nightEndMs: T0 + 3e7 });

test('a paused page whose only readout came early still gets Rise, Transit and Set', async (t) => {
    const { hub, calls, pass, day } = makeHub(t, 400, reply);
    hub.checkAlmanac(T0);
    assert.equal(calls.length, 0, 'every gap still runs: the app’s own almanac push gets its chance');
    await pass(3000);
    assert.equal(day().length, 1);
    assert.ok(day()[0].now >= 900 && day()[0].now < 1000, `asked at ${day()[0].now} ms`);
    const rs = hub.riseSetFor('saturn', T0);
    assert.ok(rs.riseMs && rs.transitMs && rs.setMs, JSON.stringify(rs));
    assert.deepEqual(calls.map((c) => c.op).sort(), ['events', 'riseSet', 'riseSet', 'tonight'], 'each kind once');
    await pass(120e3);
    assert.equal(calls.length, 4, 'nothing more once it is all in');
    hub.dispose();
});

test('a failed request on a paused page is tried again, backing off; disposing the hub stops it', async (t) => {
    let left = 3;
    const { hub, calls, pass, day } = makeHub(t, 5000, (op, args) => {
        if (op === 'riseSet' && args.fromMs !== T0 && left-- > 0) throw new Error('worker lost');
        return reply(op);
    });
    hub.checkAlmanac(T0);
    await pass(20e3);
    const at = day().map((c) => c.now);
    assert.equal(at.length, 4, `three failures, then the answer: ${at}`);
    assert.ok(at[1] - at[0] >= 1800 && at[2] - at[1] >= 3600 && at[3] - at[2] >= 7200, `${at}`);
    assert.ok(hub.riseSetFor('saturn', T0).setMs);
    hub.invalidateAlmanac();
    left = Infinity;
    await pass(100);
    hub.dispose();
    const n = calls.length;
    await pass(120e3);
    assert.equal(calls.length, n);
});
