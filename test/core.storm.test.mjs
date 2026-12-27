// When lightning strikes, where, and how it flickers (js/core/storm.js): as storms do, the same for the same moment, and safe to look at.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { isStorm, hasHail, createStormPlan, createFlash, flashIn, levelAt, strokeAt, cellAt, aim, hailAt, thunderAfter, SLOT_S } from '../js/core/storm.js';

const T0 = Date.UTC(2026, 6, 15, 14) / 1000;
/** All flashes of the seconds from … from + s. */
function flashes(plan, from, s) {
    const out = [];
    for (let k = Math.floor(from / SLOT_S); k * SLOT_S < from + s; k++) { const f = flashIn(plan, k, createFlash()); if (f) out.push(f); }
    return out;
}
const PLACES = [[47.93, 12.43], [35.66, 139.7], [-6.2, 106.8], [25.8, -80.1], [1.35, 103.8]];

test('a storm is a storm: codes 95 to 99 and nothing else', () => {
    assert.deepEqual([0, 63, 82, 94, 95, 96, 99, 100, undefined, NaN].map(isStorm), [false, false, false, false, true, true, true, false, false, false]);
    assert.ok(hasHail(96) && hasHail(99) && !hasHail(95));
});

test('once to several times a minute, never evenly, one to twelve kilometres off; one in four or five leaves the cloud', () => {
    let all = 0, bolts = 0, near = 0, far = 0;
    for (const [lat, lon] of PLACES) {
        for (let h = 0; h < 12; h++) {
            const f = flashes(createStormPlan(lat, lon), T0 + h * 7200, 3600), gaps = f.slice(1).map((x, i) => x.at - f[i].at);
            assert.ok(f.length > 60 && f.length < 420, `${f.length} an hour`);
            assert.ok(Math.min(...gaps) > 2 && Math.max(...gaps) > 3 * Math.min(...gaps));
            for (const x of f) {
                all++; bolts += x.bolt; near += x.km < 3; far += x.km > 6;
                assert.ok(x.km >= 1 && x.km <= 12 && Math.abs(Math.hypot(x.x, x.y) - x.km) < 1e-6);
                assert.ok(x.n >= 2 && x.n <= 5 && x.t[0] === 0 && x.t[x.n - 1] >= 0.199 && x.t[x.n - 1] <= 0.601, `${x.n} strokes in ${x.t[x.n - 1]} s`);
                assert.ok(levelAt(x, 0) > 0.3 && levelAt(x, x.ends) < 0.02);
            }
        }
    }
    assert.ok(bolts / all > 0.18 && bolts / all < 0.28, `${bolts / all}`);
    assert.ok(near / all > 0.1 && far / all > 0.15, `${near / all} near, ${far / all} far`);
});

test('never more than three flashes in any second', () => {
    // Every rise by a tenth of the full light after a fall by as much counts, as WCAG 2.3.1 has it.
    let worst = 0;
    for (const [lat, lon] of PLACES) {
        const rises = [];
        for (const f of flashes(createStormPlan(lat, lon), T0, 5400)) {
            let low = 0, high = 0, up = false;
            for (let t = -0.01; t < f.ends; t += 0.002) {
                const l = levelAt(f, t);
                if (up) { if (l > high) high = l; else if (l < high - 0.1) { up = false; low = l; } } else if (l < low) low = l;
                else if (l > low + 0.1) { up = true; high = l; rises.push(f.at + t); }
            }
        }
        for (let i = 0; i < rises.length; i++) { let n = 1; while (i + n < rises.length && rises[i + n] - rises[i] <= 1) n++; worst = Math.max(worst, n); }
    }
    assert.ok(worst <= 3 && worst >= 2, `${worst}`);
});

test('the same moment has the same storm, another place another one', () => {
    const of = (lat) => JSON.stringify(flashes(createStormPlan(lat, 12.43), T0, 600).map((f) => [f.at, f.x, f.y, f.n, f.bolt]));
    assert.equal(of(47.93), of(47.93));
    assert.notEqual(of(47.93), of(48.4));
});

test('its cells go with the wind; one asked for stands down the street and comes nearer', () => {
    const p = createStormPlan(47.93, 12.43, 270), a = cellAt(p, T0, { x: 0, y: 0 }), b = cellAt(p, T0 + 60, { x: 0, y: 0 });
    if (Math.floor(T0 / 1500) === Math.floor((T0 + 60) / 1500)) assert.ok(b.x - a.x > 0.4 && b.x - a.x < 1 && Math.abs(b.y - a.y) < 1e-9, 'a west wind takes it east');
    for (const az of [0, 77, 200, 340]) {
        aim(p, T0, az);
        const c = cellAt(p, T0, { x: 0, y: 0 }), later = cellAt(p, T0 + 120, { x: 0, y: 0 }), d = ((Math.atan2(c.x, c.y) * 57.29578 - az + 540) % 360) - 180;
        assert.ok(Math.abs(d - 9) < 0.01, `${d}° beside it`);
        assert.ok(Math.hypot(c.x, c.y) < 5.2 && Math.hypot(later.x, later.y) < Math.hypot(c.x, c.y));
    }
});

test('strokes follow one another down; thunder comes three seconds a kilometre later; hail for a few minutes', () => {
    const f = flashes(createStormPlan(47.93, 12.43), T0, 600).find((x) => x.n > 2);
    assert.equal(strokeAt(f, -0.01), -1);
    assert.equal(strokeAt(f, 0), 0);
    assert.equal(strokeAt(f, 9), f.n - 1);
    assert.ok(Math.abs(thunderAfter(3.4) - 10) < 1e-9);
    const p = createStormPlan(47.93, 12.43);
    let s = 0;
    for (let t = 0; t < 3600; t += 10) s += hailAt(p, T0 + t) > 0.5 ? 10 : 0;
    assert.ok(s > 300 && s < 1300, `${s} s of the hour`);
});
