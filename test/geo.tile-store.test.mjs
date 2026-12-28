// The decoded tiles a place leaves behind for the next one close by (js/geo/tile-store.js), and that building from them changes nothing in them.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { createHash } from 'node:crypto';
import { createTileStore } from '../js/geo/tile-store.js';
import { tilePlan, buildSite } from '../js/geo/scenery.js';

const LAT = 48.8566, LON = 2.3522;
/** A town of blocks and streets, a wood and a pond, in every tile. */
function tile(kind) {
    const box = (x, y, w, h) => [x, y, x + w, y, x + w, y + h, x, y + h];
    if (kind === 'dem') return { size: 64, data: Float32Array.from({ length: 4096 }, (_, i) => 30 + 6 * Math.sin((i % 64) / 9) * Math.cos((i >> 6) / 7)) };
    if (kind === 'sat') return { size: 64, data: Uint8ClampedArray.from({ length: 16384 }, (_, i) => [70 + (i % 40), 90, 55, 255][i & 3]) };
    if (kind === 'feet') return { features: [] };
    const building = [], transportation = [];
    for (let j = 0; j < 10; j++) for (let i = 0; i < 10; i++) building.push({ type: 3, tags: i % 3 ? { render_height: 5 + (7 * i + 3 * j) % 20 } : {}, rings: [box(0.02 + i * 0.1, 0.02 + j * 0.1, 0.02, 0.03)] });
    for (let i = 0; i < 10; i++) transportation.push({ type: 2, tags: { class: ['minor', 'secondary'][i % 2] }, rings: [[0.075 + i * 0.1, 0, 0.075 + i * 0.1, 1]] }, { type: 2, tags: { class: 'minor' }, rings: [[0, 0.085 + i * 0.1, 1, 0.085 + i * 0.1]] });
    return { layers: { building, transportation, landcover: [{ type: 3, tags: { class: 'wood', subclass: 'wood' }, rings: [box(0.4, 0.4, 0.1, 0.1)] }], landuse: [], water: [{ type: 3, tags: { class: 'lake' }, rings: [box(0.1, 0.8, 0.2, 0.05)] }], waterway: [], park: [], poi: [] } };
}
const KINDS = ['vec', 'dem', 'sat', 'feet'];
const load = (store, plan) => { let n = 0; for (const k of KINDS) for (const t of plan[k]) if (!store.has(t)) { store.put(k, t, tile(k)); n++; } return n; };
const sum = (site) => {
    const h = createHash('md5'), walk = (o) => { if (ArrayBuffer.isView(o)) h.update(Buffer.from(o.buffer, o.byteOffset, o.byteLength)); else if (o && typeof o === 'object') for (const k of Object.keys(o).sort()) { h.update(k); walk(o[k]); } else h.update(String(o)); };
    walk(site);
    return h.digest('hex');
};

test('a place 50 m away finds every tile, one on the other side of the world none, and nothing of the first is kept then', () => {
    const store = createTileStore(), a = tilePlan(LAT, LON, 'medium'), all = KINDS.reduce((s, k) => s + a[k].length, 0);
    assert.equal(store.fill(a), 0);
    assert.equal(load(store, a), all);
    const b = tilePlan(LAT + 0.00045, LON, 'medium');
    assert.equal(store.fill(b), KINDS.reduce((s, k) => s + b[k].length, 0));
    assert.equal(load(store, b), 0);
    assert.ok(b.vec.every((t) => t.layers) && b.dem.every((t) => t.data));
    const far = tilePlan(-33.9, 151.2, 'medium');
    assert.equal(store.fill(far), 0);
    assert.equal(store.size, 0);
});

test('let go of, the store has nothing for the next place, and the place built from it keeps its own', () => {
    const store = createTileStore(), a = tilePlan(LAT, LON, 'low');
    store.fill(a);
    load(store, a);
    store.clear();
    assert.equal(store.size, 0);
    assert.ok(a.vec.every((t) => t.layers), 'a place on its way loses nothing');
    assert.equal(store.fill(tilePlan(LAT, LON, 'low')), 0);
    const worker = fs.readFileSync(new URL('../js/geo/scenery-worker.js', import.meta.url), 'utf8');
    assert.equal(worker.match(/keepTiles\(tier\);/g)?.length, 2, 'the worker counts from the start of a place, should it be given up, and anew from its end');
});

test('a tile that is not there is remembered; one that failed is asked for again', () => {
    const store = createTileStore(), a = tilePlan(LAT, LON, 'low');
    store.fill(a);
    store.put('vec', a.vec[0], { none: true });
    a.vec[1].none = false;                                   // (the worker's mark of a failure: never put)
    const b = tilePlan(LAT, LON, 'low');
    store.fill(b);
    assert.deepEqual([store.has(b.vec[0]), b.vec[0].none, store.has(b.vec[1])], [true, true, false]);
});

test('a site built from kept tiles is the one a first visit gets, however often they were built from', () => {
    const at = [LAT + 0.0004, LON + 0.0003], build = ([lat, lon], plan) => sum(buildSite({ lat, lon, tier: 'medium', ...plan }));
    const store = createTileStore(), a = tilePlan(LAT, LON, 'medium');
    store.fill(a);
    load(store, a);
    build([LAT, LON], a);
    build([LAT, LON], a);
    const b = tilePlan(...at, 'medium');
    store.fill(b);
    load(store, b);
    const fresh = tilePlan(...at, 'medium'), other = createTileStore();
    load(other, fresh);
    assert.equal(build(at, b), build(at, fresh));
});
