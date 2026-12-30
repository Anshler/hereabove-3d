// How streets and water lie in the ground (js/geo/lay.js), and the surveyed ground near by (js/geo/scenery.js Z_DEM_NEAR).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { layOf } from '../js/geo/lay.js';
import { anchorOf } from '../js/geo/anchor.js';
import { Z_DEM_NEAR, boxBlur, buildSite, fillRings, lacking, tilePlan } from '../js/geo/scenery.js';

const { abs } = Math, slab = (a, b, c, d) => [a, b, c, b, c, d, a, d], close = (a, b, tol, msg) => assert.ok(Math.abs(a - b) <= tol, `${msg ?? ''} expected ${b} ± ${tol}, got ${a}`);
const way = (pts, half = 3, more = {}) => ({ pts, half, rank: 2, cls: 'minor', bridge: false, segs: Array.from({ length: pts.length / 2 - 1 }, (_, i) => { const [ax, ay, bx, by] = pts.slice(2 * i, 2 * i + 4); return { line: [ax, ay, bx, by, Math.hypot(bx - ax, by - ay)] }; }), ...more });
const lay = (o) => layOf({ fill: fillRings, blur: boxBlur, ...o, map: { buildings: [], water: [], ways: [], ...o.map } });
/** A town: houses every twenty metres. */
const houses = Array.from({ length: 900 }, (_, i) => ({ rings: [slab(-300 + (i % 30) * 20, -300 + Math.floor(i / 30) * 20, -289 + (i % 30) * 20, -288 + Math.floor(i / 30) * 20)] }));

test('a street along a slope is level across, keeps its own height, and the slope begins at its edge', () => {
    const elev = (x, y) => 500 + 0.4 * y, l = lay({ map: { ways: [way([-300, 0, 300, 0])] }, elev });
    for (const x of [-100, 0, 77]) { for (const y of [-3, -1.5, 0, 1.5, 3]) close(l.elev(x, y), 500, 0.12, `${x}, ${y}`); for (const y of [-14, 14]) close(l.elev(x, y), elev(x, y), 0.02, 'beside it'); }
    // One that climbs goes on climbing.
    const up = lay({ map: { ways: [way([0, -300, 0, 300])] }, elev });
    for (const y of [-120, 0, 60]) close(up.elev(1, y), elev(0, y), 0.1);
    close(lay({ map: { ways: [way([-900, 0, 900, 0])] }, elev }).elev(600, 2), elev(600, 2), 1e-9, 'far off all is as it was');
});

test('water: the ground is as high at the quay as behind it, and how deep the river lies is the survey\'s; out of a town there is a bank, no wall', () => {
    // A river five metres down, seen through samples that mix it with its quays.
    const elev = (x) => (x > 10 && x < 40 ? 95 : x >= 4 && x <= 46 ? 95 + 5 * Math.min(1, (x < 25 ? 10 - x : x - 40) / 6) : 100), river = [slab(10, -400, 40, 400)];
    const town = lay({ map: { buildings: houses, water: [river] }, elev, surveyed: true }), land = lay({ map: { water: [river] }, elev, surveyed: true });
    for (const x of [0, 5, 8, 9]) close(town.elev(x, 3), 100, 0.3, `the quay at ${x}`);
    for (const x of [14, 25, 36]) close(town.elev(x, 3) - town.depth(x, 3), 95, 0.2, `the water at ${x}`);
    assert.ok(town.depth(11.5, 3) > 4.5 && land.depth(11.5, 3) > 1 && land.depth(11.5, 3) < 2.6, `${town.depth(11.5, 3)}, ${land.depth(11.5, 3)}`);
    close(land.elev(25, 3) - land.depth(25, 3), 95, 0.2);
    // What a satellite saw says how high the water is, not how high a quay.
    const seen = lay({ map: { buildings: houses, water: [river] }, elev });
    close(seen.elev(25, 3) - seen.depth(25, 3), 95, 0.2); assert.ok(seen.depth(11.5, 3) < 1.5 && seen.depth(-130, 3) !== seen.depth(-130, 3));
    // A canal on a slope is no pit.
    const slope = lay({ map: { water: [[slab(-300, 10, 300, 16)]] }, elev: (x) => 100 + x / 50, surveyed: true });
    for (const x of [-150, 0, 150]) assert.ok(slope.depth(x, 13) < 0.7, `${slope.depth(x, 13)}`);
});

test('a lake is level, however its shore leans and wherever one stands', () => {
    // Evened out with a slope on one side and a dam on the other, near and far; open water is seen as it is.
    const lake = Object.assign([slab(30, -900, 900, 900)], { cls: 'lake' }), raw = (x, y) => (x > 30 && x < 900 && abs(y) < 900 ? 64 : 64 + (x < 30 ? 0.1 * (30 - x) : -0.05 * (x - 900))), elev = (x, y) => { let s = 0; for (let k = -4; k <= 4; k++) s += raw(x + 15 * k, y) / 9; return s + 0.004 * y; };
    const l = lay({ map: { water: [lake] }, elev, raw }), top = (x, y) => l.elev(x, y) - (x * x + y * y < 200 * 200 ? l.depth(x, y) : 0);
    for (const [x, y] of [[33, 0], [45, 100], [45, -140], [100, 20], [230, 60], [300, -300], [450, 0], [40, 450], [800, 200], [880, -600]]) close(top(x, y), 64, Math.hypot(x, y) < 200 ? 0.05 : 0.15, `${x}, ${y}`);
    assert.ok(l.elev(29, 0) > 64.3, 'the shore is above it');
    // What is not level is no lake, whatever the map says.
    const stream = lay({ map: { water: [lake] }, elev: (x) => 64 - x / 40 });
    assert.ok(stream.elev(300, 0) - stream.elev(500, 0) > 4);
});

test('a bridge goes from bank to bank, whatever the river does below', () => {
    const elev = (x) => (x > 10 && x < 40 ? 93 : x >= 4 && x <= 46 ? 93 + 7 * Math.min(1, (x < 25 ? 10 - x : x - 40) / 6) : 100), l = lay({ map: { buildings: houses, water: [[slab(10, -400, 40, 400)]], ways: [way([-20, 0, 70, 0], 4, { bridge: true })] }, elev, surveyed: true });
    for (let x = -15; x <= 65; x += 5) close(l.elev(x, 1), 100, 0.8, `at ${x}`);
});

test('one step on, streets and quays lie as they lay', () => {
    const at = [47.37, 8.54], mpp = Math.cos(at[0] * Math.PI / 180) * 2 * Math.PI * 6378137, frame = (e, n) => { const s = Math.sin(at[0] * Math.PI / 180); return { cx: (at[1] + 180) / 360 + e / mpp, cy: 0.5 - Math.log((1 + s) / (1 - s)) / (4 * Math.PI) - n / mpp, mpp }; };
    const seen = (e, n) => lay({ w: anchorOf(frame(e, n), at[0]), surveyed: true, elev: (x, y) => 400 + 0.2 * (y + n) + 3 * Math.sin((x + e) / 40), map: { water: [[slab(60 - e, -300 - n, 80 - e, 300 - n)]], ways: [way([-250 - e, 20 - n, 50 - e, 30 - n])] } }), a = seen(0, 0), b = seen(7.3, -4.1);
    for (let i = 0; i < 300; i++) { const x = -120 + (i * 37) % 230, y = -90 + (i * 53) % 190; close(b.elev(x - 7.3, y + 4.1), a.elev(x, y), 0.25, `${x}, ${y}`); }
});

test('where a country has surveyed its ground a place stands on that; the terrace stays a terrace, and without it the roofs are taken out of what a satellite saw', () => {
    const lat = 46.5467, lon = 7.8914, build = (near, coarse) => { const plan = tilePlan(lat, lon, 'high'); for (const t of plan.vec) t.layers = { building: [], transportation: [] }; for (const t of plan.dem) { const f = t.z === Z_DEM_NEAR ? near : coarse; if (!f) { t.none = true; continue; } const k = 2 ** t.z, s = Math.sin(lat * Math.PI / 180), m = Math.cos(lat * Math.PI / 180) * 2 * Math.PI * 6378137, X = (lon + 180) / 360, Y = 0.5 - Math.log((1 + s) / (1 - s)) / (4 * Math.PI); t.size = 256; t.data = Float32Array.from({ length: 65536 }, (_, i) => f(((t.x + (i % 256 + 0.5) / 256) / k - X) * m, (Y - (t.y + ((i >> 8) + 0.5) / 256) / k) * m)); } return buildSite({ lat, lon, tier: 'high', ...plan, exact: true }); };
    const high = (s, x, y) => { const p = s.terrain.pos; let best = 1e9, z = 0; for (let i = 0; i < p.length; i += 3) { const d = (p[i] - x) ** 2 + (p[i + 1] - y) ** 2; if (d < best) { best = d; z = p[i + 2]; } } return z; };
    const cliff = (x) => (x > 100 ? 900 : 1300), s = build(cliff, (x) => 1300 - 400 * Math.min(1, Math.max(0, (x + 100) / 400)));
    assert.ok(Math.abs(high(s, 70, 0)) < 3 && high(s, 135, 0) < -390, `${high(s, 70, 0)}, ${high(s, 135, 0)}`);
    // Flat land with blocks of towers a hundred metres wide in it, as a radar sees them.
    const flat = build(null, (x, y) => 10 + (Math.abs(((x + 1e5) % 400) - 200) < 50 && Math.abs(((y + 1e5) % 400) - 200) < 50 ? 60 : 0));
    let most = 0; for (let a = 0; a < 40; a++) most = Math.max(most, Math.abs(high(flat, 12 * a, 7 * a)));
    assert.ok(most < 1, `false hills of ${most} m`);
    const plan = tilePlan(lat, lon, 'high'); for (const t of plan.vec) t.layers = {}; for (const t of plan.dem) if (t.z !== Z_DEM_NEAR) t.data = [0];
    assert.deepEqual(lacking(plan, lat, lon, 'high'), [], 'a place is whole without it');
    assert.equal(tilePlan(lat, lon, 'low').dem.some((t) => t.z === Z_DEM_NEAR), false);
});
