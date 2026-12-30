// No two faces of a thing or of a house lie in one plane, one over the other, and look different (they would flicker).
import test from 'node:test';
import assert from 'node:assert/strict';
import { BIT, FACE, Sheet, regionOf } from '../js/geo/town.js';
import { trimWall } from '../js/geo/trim.js';
import { FIXTURES, fixtureOf } from '../js/geo/fixtures.js';
import { THINGS, thingOf } from '../js/geo/kerbside.js';
import { CABIN, CARS, vehicle } from '../js/geo/vehicles.js';
import { buildSite } from '../js/geo/scenery.js';
import { madePlace, quarter, slab } from './helpers/made-place.mjs';
import { flush } from './helpers/flush.mjs';

const sum = (list) => list.reduce((s, q) => s + q.area, 0), told = (name, list) => `${name}: ${sum(list).toFixed(4)} m², ${JSON.stringify(list.slice(0, 2))}`;

test('the check itself: two plates in one plane are found, one before the other or beside it is not', () => {
    const two = (x, y) => { const m = new Sheet(); m.as([200, 200, 200]).face(-1, 5, 1, 5, 0, 1, true).as([90, 60, 40]).face(-1 + x, 5 + y, 1 + x, 5 + y, 0.5, 2, true); return flush(m.done(), { upright: true }); };
    assert.ok(Math.abs(sum(two(1, 0)) - 0.5) < 1e-3, `${sum(two(1, 0))}`);
    assert.equal(two(0, 0.01).length, 0);
    assert.equal(two(2.1, 0).length, 0);
});

test('what stands in the street is made of parts that do not share a face', () => {
    const seen = new Set(), look = (name, s) => { if (seen.has(s)) return; seen.add(s); const bad = flush(s); assert.ok(sum(bad) < 1e-3, told(name, bad)); };
    for (const name of THINGS) for (const k of [0, 1, 2, 3]) look(`${name} ${k}`, thingOf(name, k));
    for (const name of FIXTURES) for (const lod of [0, 1, 2]) for (const v of [0, 1, 2, 3]) look(`${name} ${v}, ${lod}`, fixtureOf(name, lod, v));
    for (const name of CARS) for (const lod of [0, 1, 2]) look(`${name}, ${lod}`, vehicle(name, lod));
    assert.ok(seen.size > 150, `${seen.size} shapes`);
});

test('a wall on a slope: ledge, pillars, steps, posts and courses each have a depth of their own', () => {
    const L = 14, at = (a, o) => [a - L / 2, 12 - o];
    for (const [lat, lon] of [[48.85, 2.35], [37.8, -122.4], [35.7, 139.7], [38.7, -9.1]]) for (const kind of [FACE.house, FACE.flats, FACE.classic, FACE.office, FACE.tower, FACE.grid]) for (const bits of [0, BIT.shop, BIT.painted]) for (const lean of [0, 0.2]) for (let i = 0; i < 6; i++) {
        const g = bits & BIT.shop ? 1.3 : 1, fh = 12.6 / (3 + g), b = { seed: (i + 0.5) / 6, rgb: [200, 180, 150], skin: 0, floors: 4, low: 0, eaves: 12.9, roof: 'hip', rings: [[]] }, m = new Sheet();
        trimWall(m, b, regionOf(lat, lon), { at, L, kind, F: [5, 4, kind | bits, 0], S: { g, fh, floor: (k) => (k ? (k - 1 + g) * fh : 0) }, ux: 1, uy: 0, ground: (x) => -lean * (x + L / 2) });
        const bad = flush(m.done(), { upright: true });
        assert.ok(sum(bad) < 1e-3, told(`${lat}, face ${kind}, bits ${bits}, slope ${lean}, ${i}`, bad));
    }
});

for (const [name, lat, lon, more, up] of [
    ['a row of houses up a hill', 38.7139, -9.1334, () => ({}), (x) => 40 + 0.09 * x],
    ['a canal with steps down to its water', 48.8534, 2.3473, () => ({ water: [slab(-300, 6, 300, 18)] })],
    ['a railway on girders over its street', 41.8776, -87.6262, (Q) => ({ houses: Q.houses.filter(({ ring }) => !(ring[1] > -12 && ring[1] < 52)), streets: [...Q.streets, ...[23, 27].map((y) => ({ cls: 'transit', sub: 'subway', bridge: true, tags: { layer: 2 }, pts: [-900, y, 900, y + 6] }))] })],
]) test(`whole places: ${name}`, () => {
    const Q = quarter(), s = buildSite({ lat, lon, tier: 'high', exact: true, ...madePlace(lat, lon, { ...Q, ...(up && { up }), ...more(Q) })('high', { lat, lon }) });
    // (Of a car's cabin its own shape has been looked at: here nothing says which side of a seat is its outside.)
    const bad = flush(s.town.solid, { within: 90, upright: true }).filter((q) => q.a[3] !== CABIN);
    assert.ok(s.town.solid.index.length > 30000 && sum(bad) < 0.05, told(name, bad));
});
