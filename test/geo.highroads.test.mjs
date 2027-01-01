// Roads that run high over the land (js/geo/highroads.js), what the data leaves of old bridges, and the towers bridges hang from (js/geo/bridges.js pylonsOf).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { highways, liftRoads, spanDeck, unbridged } from '../js/geo/highroads.js';
import { pylonsOf } from '../js/geo/bridges.js';
import { REACH, regionOf } from '../js/geo/town.js';

const st = regionOf(48.8, 2.3), close = (a, b, tol, msg) => assert.ok(Math.abs(a - b) <= tol, `${msg ?? ''} expected ${b} ± ${tol}, got ${a}`);
const way = (pts, more = {}) => { const w = { cls: 'primary', half: 8, foot: false, bridge: false, layer: 0, ...more, pts, segs: [], lot: 0.4 }; for (let i = 0, from = 0; i + 3 < pts.length; i += 2) { const [ax, ay, bx, by] = pts.slice(i, i + 4), l = Math.hypot(bx - ax, by - ay); w.segs.push({ from, half: w.half, cls: w.cls, bridge: w.bridge, foot: w.foot, way: w, line: [ax, ay, bx, by, l], rings: [[ax, ay, bx, by, bx, by + 1, ax, ay + 1]] }); from += l; } return w; };
const mapOf = (ways, more = {}) => ({ ways: [...ways], roads: ways.flatMap((q) => q.segs), rails: [], water: [], buildings: [], ...more });

test('over a gorge a bridge goes straight, whatever pieces the map cuts it into; it is no way on the ground any more', () => {
    const elev = (x) => (Math.abs(x) < 100 ? 40 : 100 + (x > 0 ? 4 : 0));
    for (const cut of [[[-120, 0, 120, 0]], [[-120, 0, -30, 0], [-30, 0, 120, 0]]]) {
        const over = cut.map((p) => way(p, { bridge: true, layer: 1 })), roads = [way([-400, 0, -120, 0]), way([120, 0, 400, 0])], map = mapOf([...roads, ...over]), { ways } = liftRoads({ map, elev, st });
        assert.equal(ways.length, cut.length);
        for (const w of ways) for (const { from, line: [ax] } of w.segs) close(w.high.z(from), 100 + 4 * (ax + 120) / 240, 0.1, `at ${ax}`);
        assert.deepEqual(map.ways, roads);
        assert.ok(map.roads.every((q) => roads.includes(q.way)));
        const deck = spanDeck(ways, elev, []);
        close(deck(-118, 2), 100, 0.3); assert.equal(deck(0, 0), null, 'over land one stands below it'); assert.equal(deck(0, 30), null);
        close(spanDeck(ways, elev, [[[-90, -99, 90, -99, 90, 99, -90, 99]]])(0, 0), 102, 0.3, 'over water on it');
    }
});

test('a low bridge stays the ground\'s; a river bridge of eight metres too; a footpath through a hollow is not a viaduct', () => {
    const river = [[-100, -500, 100, -500, 100, 500, -100, 500]], ends = [way([-300, 0, -110, 0]), way([110, 0, 300, 0])];
    for (const [low, water] of [[96, []], [90, [river]]]) { const map = mapOf([...ends, way([-110, 0, 110, 0], { bridge: true })], { water }); assert.equal(liftRoads({ map, elev: (x) => (Math.abs(x) < 100 ? low : 100), st }).ways.length, 0); assert.equal(map.ways.length, 3); }
});

test('an elevated road climbs to its deck as its layer says and comes down to the ground\'s own roads; over a long way it follows the land, no steeper than roads do', () => {
    const land = (x) => 20 + 15 * Math.max(0, 1 - Math.abs(x - 1500) / 60), pts = []; for (let x = 0; x <= 4000; x += 50) pts.push(x, 0);
    const map = mapOf([way([-300, 0, 0, 0]), way([4000, 0, 4300, 0]), way(pts, { bridge: true, layer: 1, cls: 'motorway' })]), { ways: [w] } = liftRoads({ map, elev: land, st });
    close(w.high.z(0), 20, 0.3); close(w.high.z(4000), 20, 0.3); close(w.high.z(700), 26.4, 0.4);
    assert.ok(!w.high.span);
    for (let s = 0; s < 4000; s += 20) { assert.ok(w.high.z(s) >= land(s) - 0.01, `under the ground at ${s}`); assert.ok(Math.abs(w.high.z(s + 20) - w.high.z(s)) < 2.4, `a step at ${s}`); }
    close(w.high.z(1500), 35 + 6.4, 1.5, 'over the hill');
    // Too short to climb: on the ground, as ever.
    const short = mapOf([way([-300, 0, 0, 0]), way([80, 0, 300, 0]), way([0, 0, 80, 0], { bridge: true, layer: 1 })]);
    assert.equal(liftRoads({ map: short, elev: () => 20, st }).ways.length, 0);
});

test('what a survey has left of a bridge is no hill; its abutments and what lies beside it stay', () => {
    const spike = (x, y) => (Math.hypot(x - 20, y) < 14 ? 60 : Math.abs(x) < 80 ? 2 : 12), ways = [way([-300, 0, -90, 0]), way([90, 0, 300, 0]), way([-90, 0, 90, 0], { bridge: true, half: 5 })], clean = unbridged(ways, Object.assign(spike, { raw: spike, surveyed: true }));
    assert.ok(clean(20, 0) < 4 && clean(12, 6) < 4 && clean.raw(20, 0) < 4 && clean.surveyed, `${clean(20, 0)}`);
    for (const [x, y] of [[-85, 0], [85, 0], [0, 40], [200, 0]]) assert.equal(clean(x, y), spike(x, y), `${x}, ${y}`);
    assert.equal(unbridged([ways[0]], spike), spike, 'no bridge, nothing to do');
});

test('a tower that stands in the river is no house: legs beside the lanes and what joins them; one on land is a house', () => {
    const water = [[[-500, -100, 500, -100, 500, 100, -500, 100]]], over = [way([0, -200, 0, 200], { bridge: true, half: 8 })], block = (x, y, hx, hy, h) => ({ rings: [[x - hx, y - hy, x + hx, y - hy, x + hx, y + hy, x - hx, y + hy]], h, min: 0, seed: 0.3 });
    const out = pylonsOf([block(0, 0, 18, 8, 80), block(0, 150, 18, 8, 80), block(60, 0, 10, 10, 30)], over, water);
    const parts = out.filter((b) => b.pylon), at = (x, y, z) => parts.some((b) => { const xs = b.rings[0].filter((_, i) => i % 2 === 0), ys = b.rings[0].filter((_, i) => i % 2); return x > Math.min(...xs) && x < Math.max(...xs) && y > Math.min(...ys) && y < Math.max(...ys) && z > b.min && z < b.h; });
    assert.ok(parts.length >= 4);
    assert.ok(at(-15, 0, 10) && at(15, 0, 10) && at(0, 0, 70) && at(5, 0, 70), 'legs, and the top');
    assert.ok(!at(5, 0, 20) && !at(-5, 0, 20), 'a road goes through');
    assert.equal(out.filter((b) => !b.pylon).length, 2);
});

test('what hangs from two towers has cables and no piers between them', () => {
    const elev = (x) => (Math.abs(x) < 700 ? 0 : 60), sea = [[-690, -900, 690, -900, 690, 900, -690, 900]], map = mapOf([way([-1200, 0, -720, 0]), way([720, 0, 1200, 0]), way([-720, 0, 720, 0], { bridge: true, layer: 1 })], { water: [sea] }), { ways } = liftRoads({ map, elev, st });
    assert.ok(ways.length === 1 && ways[0].high.span);
    const build = (buildings, at = {}) => { const boxes = [], m = { at() { return this; }, as() { return this; }, stone() { return this; }, poly(...p) { this.n = (this.n ?? 0) + 1; this.thin = Math.min(this.thin ?? 9, Math.hypot(p[3][0] - p[0][0], p[3][1] - p[0][1], p[3][2] - p[0][2])); this.top = Math.max(this.top ?? 0, ...p.map((q) => q[2])); return this; }, box(x) { boxes.push(x); return this; }, drum(x) { boxes.push(x); return this; } }; highways({ map: { ...map, buildings }, plan: { way: () => 0, height: () => 0 }, reach: REACH.max, m, ground: (x) => elev(x), ...at, works: { high: ways, elev, z0: 0, drop: 0 } }); return { boxes, m }; };
    const tower = (x) => ({ rings: [[x - 6, -14, x + 6, -14, x + 6, 14, x - 6, 14]], h: 160, min: 0, top: 160, rgb: [180, 60, 50] }), bare = build([]), hung = build([tower(-350), tower(350)]);
    assert.ok(bare.boxes.filter((x) => Math.abs(x) < 340).length > 8, 'on piers');
    assert.equal(hung.boxes.filter((x) => Math.abs(x) < 340).length, 0, 'none between the towers');
    assert.ok(hung.m.n > bare.m.n + 200 && hung.m.top > 150 && hung.m.top < 161);
    assert.ok(hung.m.thin > 0.05, `what hangs upright has a thickness too: ${hung.m.thin}`);
    // In Sydney, and only there, the same towers stand at the ends of an arch: it rises 82 m over the deck, and no cable goes to their tops.
    const sydney = build([tower(-350), tower(350)], { lat: -33.8523, lon: 151.2108 }), deck = ways[0].high.z(ways[0].segs.at(-1).from / 2);
    assert.equal(sydney.boxes.filter((x) => Math.abs(x) < 340).length, 0);
    assert.ok(Math.abs(sydney.m.top - deck - 82) < 3, `${sydney.m.top} over ${deck}`);
});
