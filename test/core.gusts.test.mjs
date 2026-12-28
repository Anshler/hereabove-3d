// Tests for js/core/gusts.js — the wind that eye and ear share: who hears a gust sees it.
import test from 'node:test';
import assert from 'node:assert/strict';
import { createGusts, blown, gustiness } from '../js/core/gusts.js';

const dice = (seed) => () => { seed = (seed * 16807) % 2147483647; return seed / 2147483647; };
const V = () => ({ x: 0, y: 0, z: 0 });

test('two that ask at their own pace hear of the same gusts, each once; a gale has more of them than a breeze', () => {
    const many = {};
    for (const ms of [2, 14]) {
        const g = createGusts({ random: dice(5) }), ear = [], eye = new Set(), a = V(), f = V();
        let felt = 0;
        for (let t = 0, k = 0; t < 1200; t += 0.05, k++) {
            if (k % 6 === 0) { g.plan(t + 0.7, ms); for (const e of g.after(felt, t + 0.7)) { felt = e.id; ear.push(e.at); } }
            g.plan(t + 6, ms); g.read(t, a, f);
            for (const n of ['x', 'y', 'z']) if (f[n] && a[n] >= 0 && a[n] < 0.04) eye.add(Math.round(t));
        }
        assert.ok(ear.every((at, i) => !i || at > ear[i - 1]), 'one after the other');
        for (const at of ear.slice(0, -1)) assert.ok([-1, 0, 1].some((d) => eye.has(Math.round(at) + d)), `the one at ${at.toFixed(1)} s is seen`);
        many[ms] = ear.length;
    }
    assert.ok(many[14] > 1.6 * many[2] && many[2] > 20, JSON.stringify(many));
    assert.ok(gustiness(0) < 0.06 && gustiness(20) === 1);
});

test('nothing jumps: the wind rises and falls smoothly, also where one is forgotten for the next', () => {
    for (const ms of [2, 7, 20]) {
        const g = createGusts({ random: dice(9) }), a = V(), f = V();
        let was = 0, most = 0;
        for (let t = 0; t < 1500; t += 1 / 60) {
            g.plan(t + 6, ms); g.read(t, a, f);
            const b = blown(a, f);
            assert.ok(Math.abs(b - was) < 0.03, `${ms} m/s: from ${was} to ${b} at ${t}`);
            most = Math.max(most, was = b);
        }
        assert.ok(most > 0.7 && most < 2, `${most}`);
    }
});

test('it holds its breath, and no gust comes until some time after', () => {
    const g = createGusts({ random: dice(3) });
    assert.equal(g.breath(50), 1, 'before it ever has');
    g.plan(100, 12);
    g.hold(100, 4);
    for (let t = 100; t < 160; t += 0.5) g.plan(t, 12);
    assert.ok(g.after(0, 160).every((e) => e.at < 100 || e.at >= 109));
    assert.ok(g.breath(99) === 1 && g.breath(103) < 0.3 && g.breath(110) === 1);
    // After a long time without anybody asking it begins anew, from now on.
    g.plan(5000, 12);
    assert.ok(g.after(0, 6000).every((e) => e.at >= 5000));
});
