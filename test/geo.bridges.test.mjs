// What carries a bridge over calm water (js/geo/bridges.js), and what the map's areas must not pave (js/geo/scenery.js).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { bridgesOf, spansOf } from '../js/geo/bridges.js';
import { buildSite, tilePlan } from '../js/geo/scenery.js';

const way = (pts, half = 4, more = {}) => ({ pts, half, cls: 'secondary', bridge: true, segs: Array.from({ length: pts.length / 2 - 1 }, (_, i) => { const [ax, ay, bx, by] = pts.slice(2 * i, 2 * i + 4); return { half, line: [ax, ay, bx, by, Math.hypot(bx - ax, by - ay)] }; }), ...more });
const river = Object.assign([[-30, -500, 30, -500, 30, 500, -30, 500]], { cls: 'river' });
/** Six metres over a river sixty wide. */
const over = (ways, st = 'france', D = 6) => { const on = (x, y) => Math.abs(x) < 30 && !ways.some((q) => q.segs.some(({ line, half }) => Math.abs(y - line[1]) < half)); return spansOf({ map: { ways, water: [river] }, st: { name: st }, deep: (x) => (Math.abs(x) < 32 ? D : NaN), ground: () => 0, read: (c, x, y) => (on(x, y) ? 1 : 0), far: 224, wall: [180, 170, 150], skin: 1, top: [200, 190, 170] }); };

test('pieces end to end and carriageways side by side are one bridge; another one down the river is not', () => {
    const [a, b, c, d] = [way([-40, 0, 0, 0]), way([0, 0, 40, 0]), way([-40, 12, 40, 12]), way([-40, 90, 40, 90])];
    assert.deepEqual(bridgesOf([a, d, b, c]).map((g) => g.length).sort(), [1, 3]);
});

test('one sees the river under it: open between its piers, no lower than the water allows, the same for both of its sides and from any piece', () => {
    for (const [st, half] of [['france', 4], ['korea', 4], ['america', 9]]) {
        const whole = over([way([-40, 0, 40, 0], half)], st), cut = over([way([-40, 0, 3, 0], half), way([3, 0, 40, 0], half)], st);
        let open = 0, solid = 0;
        for (let x = -29; x <= 29; x += 0.5) {
            const h = whole.under(x, half), k = cut.under(x, -half);
            assert.ok(Math.abs(h.z - k.z) < 1e-6 && h.solid === k.solid, `${st} at ${x}`);
            if (h.solid) solid++; else { open++; assert.ok(h.z < -0.2 && h.z > -5.2, `${st}: ${h.z} at ${x}`); }
        }
        assert.ok(open > 5 * solid, `${st}: ${open} open, ${solid} not`);
    }
    assert.equal(over([way([-40, 0, 40, 0])]).under(0, 60), null, 'none there');
    assert.equal(over([way([-40, 0, -10, 0])]).under(-20, 0), null, 'a stub that ends in the water is none');
});

test('its underside and its ends are built, and the water goes on below', () => {
    const s = over([way([-40, 0, 40, 0])]), faces = [], m = { at() { return this; }, as() { return this; }, stone(...p) { faces.push(p.slice(0, 4)); return this; } };
    s.build(m);
    assert.ok(faces.length > 100 && faces.flat().flat().every(Number.isFinite));
    const low = Math.min(...faces.flat().map((p) => p[2])), high = Math.max(...faces.flat().map((p) => p[2]));
    assert.ok(low < -6 && low > -7 && high < 0, `${low} … ${high}`);
    const xs = s.below.filter((_, i) => i % 2 === 0);
    assert.ok(Math.min(...xs) < -28 && Math.max(...xs) > 28);
});

test('the platform of a line in a tunnel is no causeway over the river; one by open tracks is there', () => {
    const lat = 48.8534, lon = 2.3473, k = 2 ** 14, s = Math.sin(lat * Math.PI / 180), cx = (lon + 180) / 360 * k, cy = (0.5 - Math.log((1 + s) / (1 - s)) / (4 * Math.PI)) * k, mpp = Math.cos(lat * Math.PI / 180) * 2 * Math.PI * 6378137 / k;
    const paved = (tunnel) => {
        const plan = tilePlan(lat, lon, 'low');
        for (const t of plan.vec) { const to = (r) => r.map((v, i) => (i % 2 ? cy - v / mpp - t.y : cx + v / mpp - t.x)); t.layers = { building: [], water: [{ type: 3, tags: { class: 'river' }, rings: [to([-200, 10, 200, 10, 200, 60, -200, 60])] }], transportation: [{ type: 2, tags: { class: 'rail', ...(tunnel && { brunnel: 'tunnel' }) }, rings: [to([-60, 26, 60, 26])] }, { type: 3, tags: { class: 'path', subclass: 'platform' }, rings: [to([-50, 28, 50, 28, 50, 33, -50, 33])] }] }; }
        for (const t of plan.dem) { t.size = 64; t.data = new Float32Array(4096).fill(30); }
        for (const t of plan.sat) t.none = true;
        const { near: { n, cell, cover } } = buildSite({ lat, lon, tier: 'low', vec: plan.vec, dem: plan.dem, sat: plan.sat, exact: true }), o = 4 * (Math.floor(30.5 / cell + n / 2) * n + Math.floor(5 / cell + n / 2));
        return cover[o + 2] < 128;
    };
    assert.equal(paved(true), false, 'the river goes on over it');
    assert.equal(paved(false), true);
});
