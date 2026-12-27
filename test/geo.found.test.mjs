// Buildings the map lacks, heights seen by satellite (js/geo/found.js), the map's shops and street things (js/geo/poi.js),
// and what of a town a street-level eye can see (js/geo/scenery.js markStreet).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { addFound, heightSpots, measure, mayLack, inHeights } from '../js/geo/found.js';
import { giveShops, poiKind } from '../js/geo/poi.js';
import { utm } from '../js/geo/cog.js';
import { NOWHERE } from '../js/geo/anchor.js';
import { HEIGHT_STEP } from '../js/geo/scenery-source.js';
import { STREET_EYE, buildSite, fillRings, markStreet, tilePlan } from '../js/geo/scenery.js';

const slab = (x, y, w, h = w) => [x, y, x + w, y, x + w, y + h, x, y + h];
/** The tile of found buildings about the viewer, by the equator, and the map's tile that holds it; features are given in metres about its middle (north up). */
const T = 40075016.7 / 2 ** 15, HALF = 2 ** 14, tile = { z: 15, x: HALF, y: HALF };
const units = (r, t) => { const k = 2 ** (t.z - 15); return r.map((v, i) => (i % 2 ? (HALF + 0.5 - v / T) * k - t.y : (HALF + 0.5 + v / T) * k - t.x)); };
const project = (t, rings) => rings.map((r) => r.map((v, i) => { const k = 2 ** (15 - t.z); return i % 2 ? (HALF + 0.5 - (t.y + v) * k) * T : ((t.x + v) * k - HALF - 0.5) * T; }));
const found = (list, t = tile) => ({ ...t, features: list.map(([ring, tags]) => ({ type: 3, tags: { bf_source: 'google', confidence: 0.9, ...tags }, rings: [units(ring, t)] })) });
/** The map there: outlines of buildings and water, and streets [ax, ay, bx, by]. */
const mapped = ({ building = [], water = [], streets = [] } = {}) => {
    const t = { z: 14, x: HALF / 2, y: HALF / 2 }, area = (r) => ({ type: 3, tags: {}, rings: [units(r, t)] });
    return [{ ...t, layers: { building: building.map(area), water: water.map(area), transportation: streets.map((r) => ({ type: 2, tags: { class: 'primary' }, rings: [units(r, t)] })) } }];
};
const middle = (r) => [(r[0] + r[4]) / 2, (r[1] + r[5]) / 2];
const kit = { project, clip: (r) => r, fill: fillRings, middle, half: () => 8, limit: 800, noHeight: 5 };
/** The west and south ends of what is added, in whole metres. */
const added = (feet, vec, more) => { const map = { buildings: [] }, n = addFound(map, feet, vec, { ...kit, ...more }); assert.equal(n, map.buildings.length); return map.buildings.map((b) => b.rings[0].slice(0, 2).map(Math.round)); };

test('a found building is taken where the map has nothing, not on a mapped one, a street or water, nor twice', () => {
    const vec = mapped({ building: [slab(-60, 40, 20)], water: [slab(100, -200, 80, 400)], streets: [[-300, 0, 300, 0]] }), map = { buildings: [] };
    addFound(map, [found([[slab(20, 40, 12)], [slab(-58, 42, 14)], [slab(-10, -4, 9)], [slab(120, 30, 12)], [slab(21, 41, 12)],
        [slab(-200, 80, 12), { confidence: 0.6 }], [slab(-200, 120, 4), { confidence: 0.7 }], [slab(-220, 160, 12), { bf_source: 'microsoft', confidence: undefined }], [slab(-260, 160, 12), { bf_source: 'osm' }]])], vec, kit);
    assert.deepEqual(map.buildings.map((b) => Math.round(b.rings[0][0])).sort((a, b) => a - b), [-220, 20], 'the free one and Microsoft\'s: not the unlikely, the tiny doubtful or the outdated');
    for (const b of map.buildings) assert.ok(b.found && b.h === 5 && b.min === 0 && b.seed >= 0 && b.seed < 1);
});

/** A quarter that is all on the map, with a shed and a court between its houses found as well, and a row beyond it that is not. */
function quarter() {
    const building = [], list = [];
    for (let i = 0; i < 24; i++) for (let j = 0; j < 24; j++) { const q = slab(-580 + 24 * i, -280 + 24 * j, 14); building.push(q); list.push([q]); }
    list.push([slab(-586 + 24 * 6, -260 + 24 * 6, 6)], [slab(-566 + 24 * 3, -266 + 24 * 3, 9)]);
    for (let i = 0; i < 6; i++) list.push([slab(330 + 24 * i, 200, 14)]);
    return { building, list };
}
test('where the map covers nearly all that was found it is complete: nothing is added, elsewhere in the same tile it is', () => {
    const { building, list } = quarter(), at = added([found(list)], mapped({ building }));
    assert.equal(at.length, 6);
    assert.ok(at.every(([x]) => x > 300));
    assert.equal(added([{ ...tile, none: true }], mapped()).length, 0);
    assert.equal(added([found(list)], []).length, 0, 'nothing is judged before the map there has come');
    assert.equal(added([found([[slab(20, 40, 12)]])], [{ z: 14, x: HALF / 2, y: HALF / 2, none: true }]).length, 1, 'the map says it has nothing there: that is an answer');
});

test('a house of the first glimpse is there for good: how much of the place is built changes nothing about it', () => {
    const { building, list } = quarter(), vec = mapped({ building: building.filter((_, i) => i % 5) }), near = (l) => l.filter(([x, y]) => Math.hypot(x + 7, y + 7) < 200).map(String).sort();
    const first = near(added([found(list)], vec, { limit: 230 })), whole = near(added([found(list)], vec));
    assert.ok(first.length > 5, String(first.length));
    assert.deepEqual(first, whole);
});

test('a house across the border of two tiles is taken once and whole; none is put round the viewer', () => {
    const house = [slab(T / 2 - 5, 40, 14)], beside = { ...tile, x: HALF + 1 };
    assert.deepEqual(added([found([house]), found([house], beside)], mapped()), [[Math.round(T / 2 - 5), 40]]);
    assert.deepEqual(added([found([house], beside), found([house])], mapped()), [[Math.round(T / 2 - 5), 40]], 'whichever comes first');
    const over = [[slab(-6, -6, 12)], [slab(30, 30, 12)]];
    assert.equal(added([found(over)], mapped()).length, 2, 'before the spot is chosen it counts, so that the spot is chosen beside it');
    assert.deepEqual(added([found(over)], mapped(), { home: NOWHERE }), [[30, 30]]);
});

test('heights: the median over the outline, only where one is lacking and something stood there', () => {
    const lat = 10.8, lon = 106.6, m = 4, w = 200, [e0, n0] = utm(lat, lon, 48), x = e0 - 400, y = n0 + 400, data = new Uint8Array(w * w).fill(0);
    const place = (e, n) => [lat + n / 110600, lon + e / (111320 * Math.cos(lat * Math.PI / 180))];
    for (let j = 0; j < w; j++) for (let i = 0; i < w; i++) { const E = (i + 0.5) * m - 400, N = 400 - (j + 0.5) * m; if (E > 95 && E < 145 && N > 95 && N < 145) data[j * w + i] = 34 / HEIGHT_STEP; if (E < -300) data[j * w + i] = 255; }
    const b = [{ rings: [slab(100, 100, 40)], h: 5 }, { rings: [slab(100, 100, 40)], h: 21 }, { rings: [slab(-100, -100, 20)], h: 5 }, { rings: [slab(-360, 0, 20)], h: 5 }, { rings: [slab(110, 110, 2)], h: 5 }, { rings: [slab(700, 0, 20)], h: 5 }];
    assert.equal(measure(b, { x, y, m, w, h: w, zone: 48, south: false, data }, place, (q) => q.h === 5), 2);
    assert.deepEqual(b.map((q) => Math.round(q.h)), [34, 21, 5, 5, 34, 5], 'a mapped height stays; bare ground, the unknown and what lies outside are left to the estimate');
    assert.equal(measure(b, null, place, () => true), 0);
    // A place just south of the equator in a file that counts from the north, as those do that lie across it; and one filed in the next zone.
    for (const [la, lo, zone, south] of [[-0.001, 105.3, 48, false], [0.001, 105.3, 48, true], [-1.95, 30.01, 35, true]]) {
        const [e1, n1] = utm(la, lo, zone, south), q = [{ rings: [slab(100, 100, 40)], h: 5 }], g = { x: e1 - 400, y: n1 + 400, m, w, h: w, zone, south, data };
        assert.equal(measure(q, g, (e, n) => [la + n / 110600, lo + e / (111320 * Math.cos(la * Math.PI / 180))], () => true), 1, `${la}, ${lo}`);
        assert.equal(Math.round(q[0].h), 34);
    }
});

/** A map tile (z 14) at 48° N 11° E with houses covering `share` of the ground and some streets; metres about the place. */
function mapTile(share, streets = 6) {
    const lat = 48, lon = 11, k = 2 ** 14, s = Math.sin(lat * Math.PI / 180), m = 40075016.7 * Math.cos(lat * Math.PI / 180) / k, X = (lon + 180) / 360 * k, Y = (0.5 - Math.log((1 + s) / (1 - s)) / (4 * Math.PI)) * k, x = Math.floor(X), y = Math.floor(Y);
    const at = (r) => r.map((v, i) => (i % 2 ? Y - y - v / m : X - x + v / m)), side = 40 * Math.sqrt(share), building = [];
    for (let i = -9; i < 9; i++) for (let j = -9; j < 9; j++) building.push({ type: 3, tags: {}, rings: [at(slab(40 * i, 40 * j, side))] });
    return { lat, lon, vec: [{ z: 14, x, y, layers: { building: share ? building : [], transportation: Array.from({ length: streets }, (_, i) => ({ type: 2, tags: { class: 'minor' }, rings: [at([-300, 30 * i, 300, 30 * i])] })) } }] };
}
test('a house has the height the satellites saw, from whichever spot near by one looks', () => {
    const lat = 10.8, lon = 106.6, m = 4, w = 300, [e0, n0] = utm(lat, lon, 48), g = { x: e0 - 600, y: n0 + 600, m, w, h: w, zone: 48, south: false, data: new Uint8Array(w * w).map((_, i) => 8 + (i * 7919 + (i >> 5) * 31) % 60) };
    // Mercator metres about a spot, as the scenery's frames have them (one scale for a whole walk).
    const K = Math.cos(lat * Math.PI / 180) * 2 * Math.PI * 6378137, y0 = 0.5 - Math.asinh(Math.tan(lat * Math.PI / 180)) / (2 * Math.PI), from = (x, y) => (e, n) => [Math.atan(Math.sinh(Math.PI * (1 - 2 * (y0 - (y + n) / K)))) * 180 / Math.PI, lon + (x + e) / K * 360];
    const houses = (x, y) => Array.from({ length: 300 }, (_, i) => ({ h: 5, rings: [slab(-380 + (i % 20) * 37.3 - x, -270 + Math.floor(i / 20) * 35.9 - y, 9 + i % 13, 8 + i % 7)] })), a = houses(0, 0), b = houses(83.1, -61.7);
    assert.equal(measure(a, g, from(0, 0), () => true), 300);
    assert.equal(measure(b, g, from(83.1, -61.7), () => true), 300);
    assert.deepEqual(b.map((q) => q.h), a.map((q) => q.h));
    assert.ok(new Set(a.map((q) => q.h)).size > 20);
});

test('a walk goes by the heights it began with: the first window that holds a house has the say, and others are asked for well away from them only', () => {
    const lat = 10.8, lon = 106.6, [e, n] = utm(lat, lon, 48), window = (x, v) => ({ x: e + x, y: n + 400, m: 4, w: 200, h: 200, zone: 48, south: false, data: new Uint8Array(200 * 200).fill(v / HEIGHT_STEP) });
    const place = (x, y) => [lat + y / 110600, lon + x / (111320 * Math.cos(lat * Math.PI / 180))], houses = () => [-300, 0, 300, 700, 1100].map((x) => ({ h: 5, rings: [slab(x, 0, 12)] }));
    for (const [seen, want] of [[[window(-400, 20)], [20, 20, 20, 5, 5]], [[window(-400, 20), window(-40, 32)], [20, 20, 20, 32, 5]], [[undefined, window(-40, 32), null], [5, 32, 32, 32, 5]]]) {
        const b = houses(), k = measure(b, seen, place, (q) => q.h === 5);
        assert.deepEqual(b.map((q) => Math.round(q.h)), want);
        assert.equal(k, want.filter((h) => h > 5).length);
    }
    // Some 111 m to a thousandth of a degree.
    assert.deepEqual(heightSpots(undefined, [], 10.80041, 106.6), { now: [[10.8, 106.6]], ahead: [] }, 'on arrival, or where none have come so far');
    assert.deepEqual(heightSpots([], [], 10.80041, 106.6), { now: [[10.8, 106.6]], ahead: [] });
    assert.deepEqual(heightSpots([[10.8, 106.6]], [], 10.80041, 106.60041), { now: [[10.8, 106.6]], ahead: [] }, 'near by nobody is asked');
    assert.deepEqual(heightSpots([[10.8, 106.6]], [], 10.802, 106.6), { now: [[10.8, 106.6]], ahead: [[10.802, 106.6]] }, 'well away others are, beside the step');
    assert.deepEqual(heightSpots([[10.8, 106.6]], [[10.802, 106.6]], 10.8024, 106.6), { now: [[10.8, 106.6]], ahead: [[10.802, 106.6]] }, 'once, however long they take');
    assert.deepEqual(heightSpots([[10.8, 106.6], [10.802, 106.6]], [[10.802, 106.6]], 10.8024, 106.6), { now: [[10.8, 106.6], [10.802, 106.6]], ahead: [] }, 'and when they are here they stay');
    const long = Array.from({ length: 30 }, (_, i) => [10.8 + i / 1000, 106.6]), kept = heightSpots(long, [], 10.829, 106.6).now;
    assert.deepEqual(kept, long.slice(18), 'a long walk leaves the farthest behind');
    assert.deepEqual(heightSpots([[-16.8, 179.9996]], [], -16.8, -179.9999), { now: [[-16.8, 179.9996]], ahead: [] }, 'over the date line it is as near');
});

test('more buildings are asked for where the map may lack some, and nobody is asked about Tokyo, Paris or the desert', () => {
    assert.equal(mayLack({ lat: 10.82, lon: 106.63, vec: [] }), true, 'most houses there were found by machine');
    assert.equal(mayLack(mapTile(0.3)), false, 'a town that is on the map');
    assert.equal(mayLack(mapTile(0.02)), true, 'streets without houses');
    assert.equal(mayLack(mapTile(0, 0)), false, 'nothing there at all');
    for (const [lat, lon, yes] of [[21.03, 105.85, true], [6.5, 3.4, true], [-12, -77, true], [35.66, 139.7, false], [48.86, 2.35, false], [40.7, -74, false]]) assert.equal(inHeights(lat, lon), yes, `${lat}, ${lon}`);
});

test('the map\'s points: shops go to the house they are in or beside, and a district whose shops are mapped gets no made-up ones', () => {
    for (const [tags, kind] of [[{ class: 'restaurant', subclass: 'restaurant' }, 'food'], [{ class: 'shop', subclass: 'convenience' }, 'shop'], [{ class: 'clothing_store', subclass: 'clothes' }, 'shop'], [{ class: 'pharmacy', subclass: 'pharmacy' }, 'care'],
        [{ class: 'bus', subclass: 'bus_stop' }, 'bus'], [{ class: 'art_gallery', subclass: 'artwork' }, 'statue'], [{ class: 'art_gallery', subclass: 'gallery' }, ''], [{ class: 'parking', subclass: 'parking' }, '']]) assert.equal(poiKind(tags), kind, tags.subclass);
    const house = (x, y) => ({ rings: [slab(x, y, 12)], near: Math.hypot(x, y), cx: x + 6, cy: y + 6, min: 0 });
    const buildings = [house(20, 20), house(60, 20), house(-450, -450)], pois = [{ x: 25, y: 25, kind: 'food' }, { x: 74, y: 26, kind: 'shop' }, { x: 45, y: 26, kind: 'shop' }, { x: 26, y: 24, kind: 'bin' }];
    giveShops({ buildings, pois }, fillRings);
    assert.deepEqual(buildings.map((b) => b.wares?.map((w) => w.kind)), [['food'], ['shop'], undefined], 'inside, two metres off; not one in the open, nor a bin');
    assert.ok(!buildings[2].quiet, 'nobody has mapped the shops there');
    const more = [house(20, 20), house(60, 20)];
    giveShops({ buildings: more, pois: Array.from({ length: 14 }, (_, i) => ({ x: 22 + i / 2, y: 25, kind: 'shop' })) }, fillRings);
    assert.deepEqual(more.map((b) => !!b.quiet), [false, true]);
});

test('markStreet: every house called hidden is behind others for any eye up to its height; rings of houses hide what is behind', () => {
    const list = [];
    let seed = 3;
    const rnd = () => (seed = (seed * 48271) % 2147483647) / 2147483647;
    for (let i = -14; i <= 14; i++) for (let j = -14; j <= 14; j++) {
        if (Math.abs(i) < 1 || Math.abs(j) < 1) continue;               // two streets cross at the viewer
        const x = 17 * i - 6 + 2 * rnd(), y = 17 * j - 6 + 2 * rnd(), w = 9 + 7 * rnd(), top = rnd() < 0.05 ? 30 + 50 * rnd() : 5 + 9 * rnd(), ring = slab(x, y, w, 9 + 7 * rnd());
        list.push({ rings: [ring], cx: x + w / 2, cy: y + w / 2, min: 0, top, eaves: top - 1.5, deck: top });
    }
    markStreet(list);
    const hidden = list.filter((b) => !b.street), blocks = (X, Y, Z, E, skip) => list.some((o) => {
        if (o === skip) return false;
        const r = o.rings[0];
        for (let p = 0, q = 6; p < 8; q = p, p += 2) {
            const ax = r[q], ay = r[q + 1], bx = r[p] - ax, by = r[p + 1] - ay, det = X * by - Y * bx, t = (ax * by - ay * bx) / det, u = (ax * Y - ay * X) / det;
            if (t > 0 && t < 1 && u >= -1e-9 && u <= 1 + 1e-9 && E + (Z - E) * t <= o.eaves + 1e-6) return true;
        }
        return false;
    });
    assert.ok(hidden.length > 0.6 * list.length, `${hidden.length} of ${list.length} hidden`);
    for (const b of hidden) for (let k = 0; k < 8; k += 2) for (const E of [1.7, 3, STREET_EYE]) assert.ok(blocks(b.rings[0][k] * 0.9999, b.rings[0][k + 1] * 0.9999, b.top, E, b), `(${b.cx.toFixed(0)}, ${b.cy.toFixed(0)}) from ${E} m`);
    assert.ok(list.filter((b) => b.top > 45).some((b) => b.street), 'towers look over the roofs');
    markStreet([]);
});

test('a site with found buildings: they are built like the others, the viewer never stands in one, and a stream is water', () => {
    const lat = 10.82, lon = 106.63, plan = tilePlan(lat, lon, 'medium'), s = Math.sin(lat * Math.PI / 180), mpp = Math.cos(lat * Math.PI / 180) * 2 * Math.PI * 6378137, cx = (lon + 180) / 360, cy = 0.5 - Math.log((1 + s) / (1 - s)) / (4 * Math.PI);
    const at = (t, r) => { const k = 2 ** t.z; return r.map((v, i) => (i % 2 ? (cy - v / mpp) * k - t.y : (cx + v / mpp) * k - t.x)); };
    for (const t of plan.vec) t.layers = { transportation: [{ type: 2, tags: { class: 'minor' }, rings: [at(t, [-200, 60, 200, 60])] }], waterway: [{ type: 2, tags: { class: 'canal' }, rings: [at(t, [-200, -90, 200, -90])] }], poi: [{ type: 1, tags: { class: 'bus', subclass: 'bus_stop' }, rings: [at(t, [30, 65])] }] };
    for (const t of plan.dem) { t.size = 64; t.data = new Float32Array(4096).fill(10); }
    for (const t of plan.feet) t.features = [slab(-9, -9, 18), slab(40, 20, 14), slab(-80, 80, 10)].map((r) => ({ type: 3, tags: { bf_source: 'google', confidence: 0.9 }, rings: [at(t, r)] }));
    const site = buildSite({ lat, lon, tier: 'medium', ...plan }), [e, n] = site.stand;
    assert.ok(site.counts.found >= 3 && site.counts.buildings >= 3, JSON.stringify(site.counts));
    assert.ok(Math.max(Math.abs(e), Math.abs(n)) > 9, `(${e}, ${n}) is outside the house that was found over the place`);
    const { cover, n: N, cell } = site.near, wet = (x, y) => cover[4 * (Math.floor((y - n) / cell + N / 2) * N + Math.floor((x - e) / cell + N / 2)) + 2];
    assert.ok(wet(50, -90) > 200 && wet(50, -80) === 0, 'the canal');
    const g = site.buildings;
    assert.equal(g.groups.length, 9); assert.equal(g.rest.length, 8);
    assert.equal([...g.groups, ...g.rest].reduce((a, [, k]) => a + k, 0), g.index.length, 'seen from the street or not, every wall is in one run');
});
