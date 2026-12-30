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

test('its underside has no slits, though the bank slants and the map is ragged there: no light falls through', () => {
    // Turned against the grid the river is read from, whose half metres make teeth of its banks; and a square laid beside the street.
    for (const [K, turn] of [[-0.38, 0.57], [-0.2, 0.3], [0.6, 0.8]]) {
        const c = Math.cos(turn), d = Math.sin(turn), out = (x, y) => [x * c - y * d, x * d + y * c], to = (p) => p.flatMap((_, i) => (i % 2 ? [] : out(p[i], p[i + 1]))), back = (x, y) => [x * c + y * d, y * c - x * d];
        const river = Object.assign([to([-5 - 60 * K, -60, 45 - 60 * K, -60, 45 + 60 * K, 60, -5 + 60 * K, 60])], { cls: 'river' }), road = way(to([-70, 0, 110, 0]), 7), square = { rings: [to([-10, 5, 45, 5, 45, 14, -10, 14])], half: 6, line: null, bridge: true };
        const on = (x, y) => Math.abs(y) < 7 || (x > -10 && x < 45 && y > 5 && y < 14);
        const inside = (r, x, y) => { let is = false; for (let a = 0, b = r.length - 2; a < r.length; b = a, a += 2) if ((r[a + 1] > y) !== (r[b + 1] > y) && x < r[a] + (y - r[a + 1]) / (r[b + 1] - r[a + 1]) * (r[b] - r[a])) is = !is; return is; }, fill = ([r], n, cell, visit, u, v) => { for (let j = 0; j < n; j++) for (let i = 0; i < n; i++) if (inside(r, (i + 0.5 - u) * cell, (j + 0.5 - v) * cell)) visit(j * n + i); };
        const s = spansOf({ map: { ways: [road], roads: [...road.segs, square], water: [river] }, st: { name: 'france' }, deep: () => 6, ground: () => 0, read: (k, x, y) => (on(...back(x, y)) ? 0 : 1), far: 224, wall: [180, 170, 150], skin: 1, top: [200, 190, 170], fill }), under = [];
        s.build({ at() { return this; }, as() { return this; }, stone(A, B, C, D) { const q = [A, B, C, D].flatMap((p) => back(p[0], p[1])); if (Math.abs((q[2] - q[0]) * (q[7] - q[1]) - (q[6] - q[0]) * (q[3] - q[1])) > 0.01) under.push(q); return this; } });
        let looked = 0;
        for (let x = -30; x < 75; x += 0.31) for (let y = -6.4; y < 13.4; y += 0.53) {
            // (Farther than a metre from the bank and from the deck's edge.)
            const m = 1.3 * Math.hypot(1, K);
            if (x < -5 + y * K + m || x > 45 + y * K - m || ![[0, 0], [1, 0], [-1, 0], [0, 1], [0, -1]].every(([a, b]) => on(x + a, y + b)) || s.under(...out(x, y))?.solid !== false) continue;
            looked++;
            assert.ok(under.some((q) => inside(q, x, y)), `bank ${K}: a slit at ${x.toFixed(1)}, ${y.toFixed(1)}`);
        }
        assert.ok(looked > 700, `${looked}`);
    }
});

test('its ends are closed however slantwise it meets the bank: whoever looks under it sees a bank there, never the sky', () => {
    // The bank almost square to the bridge, or quite: 30 m wide, from the middle of the river to both sides.
    const eye = { at() { return this; }, as() { return this; } };
    for (const K of [0, 0.02, 0.05, 0.09, 0.14, -0.05, -0.11, 0.3]) for (const away of [0, 90]) {
        const river = Object.assign([[-30 - 60 * K, -60 + away, 30 - 60 * K, -60 + away, 30 + 60 * K, 60 + away, -30 + 60 * K, 60 + away]], { cls: 'river' }), road = way([-70, away, 70, away], 15), walls = [];
        const s = spansOf({ map: { ways: [road], water: [river] }, st: { name: 'france' }, deep: () => 6, ground: () => 0, read: (k, x, y) => (Math.abs(y - away) < 15 ? 0 : 1), far: 224, wall: [180, 170, 150], skin: 1, top: [200, 190, 170] });
        s.build({ ...eye, stone(A, B, C, D) { if (Math.abs(A[2] - D[2]) > 1.2 && Math.hypot(A[0] - D[0], A[1] - D[1]) < 0.1) walls.push([A[0], A[1], B[0], B[1]]); return this; } });
        let open = 0, looked = 0;
        for (const side of [-1, 1]) for (let y = -13.8; y < 13.9; y += 0.31) for (const lean of [-0.12, 0, 0.12]) {
            // From under the last arch to two metres behind the bank: does a wall lie across the way, the bank's or the last pier's?
            const x0 = side * 24, x1 = side * 32 + y * K, y0 = away + y - lean, y1 = away + y + lean;
            looked++;
            if (!walls.some(([a, b, c, d]) => { const p = (x, y) => (x1 - x0) * (y - y0) - (y1 - y0) * (x - x0), q = (x, y) => (c - a) * (y - b) - (d - b) * (x - a); return p(a, b) * p(c, d) <= 0 && q(x0, y0) * q(x1, y1) <= 0; })) open++;
        }
        assert.ok(looked > 500 && open === 0, `bank ${K}, ${away} m off: ${open} of ${looked} ways lead out`);
    }
});

test('what it is laid of is as large everywhere: on an arch, down a pier\'s side and on the bank under it', () => {
    const river = Object.assign([[-33, -60, 27, -60, 33, 60, -27, 60]], { cls: 'river' }), road = way([-70, 0, 70, 0], 15), bad = [];
    let n = 0, steep = 0;
    spansOf({ map: { ways: [road], water: [river] }, st: { name: 'france' }, deep: () => 6, ground: () => 0, read: (k, x, y) => (Math.abs(y) < 15 ? 0 : 1), far: 224, wall: [180, 170, 150], skin: 1, top: [200, 190, 170] }).build({ at() { return this; }, as() { return this; }, stone(A, B, C, D, u0, u1, v0, v1) {
        const len = (p, q) => Math.hypot(q[0] - p[0], q[1] - p[1], q[2] - p[2]), up = len(A, D), wide = len(A, B);
        n++;
        if (up > 1) { steep++; if (Math.abs(Math.abs(v1 - v0) / up - 1) > 0.1) bad.push(['up', up, v1 - v0]); }
        if (wide > 1 && Math.abs(Math.abs(u1 - u0) / wide - 1) > 0.35) bad.push(['along', wide, u1 - u0]);
        return this;
    } });
    assert.ok(n > 300 && steep > 20 && !bad.length, `${bad.length} of ${n}: ${JSON.stringify(bad.slice(0, 4))}`);
});
