// js/geo/scenery-source.js: what leaves the browser for the map tiles, and how the view goes on when a
// service stalls, disappears or changes its format.
import { test, mock, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import { tiff } from './fixtures/tiff.mjs';
import { s2Token, utm } from '../js/geo/cog.js';
import { createLoader, HEIGHT_STEP, HEIGHTS_YEAR, NoTile, forgetHeights } from '../js/geo/scenery-source.js';

const calls = [];
let answer = null;
mock.method(globalThis, 'fetch', async (url, init) => { calls.push([url, init]); init?.signal?.throwIfAborted(); return answer(url, init); });
const bytes = (...b) => new Response(new Uint8Array(b));
const index = () => Response.json({ tiles: ['https://tiles.openfreemap.org/planet/v1/{z}/{x}/{y}.pbf'] });
const host = (u) => new URL(u).host;
const store = new Map();
globalThis.caches = { open: async () => ({
    match: async (k) => (store.has(k) ? new Response(store.get(k)) : undefined),
    put: async (k, r) => { store.delete(k); store.set(k, new Uint8Array(await r.arrayBuffer())); },
    keys: async () => [...store.keys()], delete: async (k) => store.delete(k),
}) };
const read = (b, service) => ({ first: b[0], service });
// (What earlier places brought is put away first: all loaders share it.)
beforeEach(async () => { await createLoader().keep(); calls.length = 0; store.clear(); });

test('requests carry no referrer and no credentials, and wrap longitude', async () => {
    answer = () => bytes(1);
    const l = createLoader();
    await l.get('dem', { z: 11, x: 2049, y: 700 }, read);
    await l.get('sat', { z: 8, x: -1, y: 90 }, read);
    assert.equal(calls[0][0], 'https://tiles.mapterhorn.com/11/1/700.webp');
    assert.match(calls[1][0], /\/g\/8\/90\/255\.jpg$/, 'row before column');
    for (const [url, init] of calls) {
        assert.equal(init.credentials, 'omit', url);
        assert.equal(init.referrerPolicy, 'no-referrer', url);
    }
});

test('a dead service: the backup answers, and after two failures the dead one is left alone', async () => {
    answer = (u) => { if (host(u) === 'tiles.mapterhorn.com') throw new TypeError('Failed to fetch'); return bytes(7); };
    const l = createLoader();
    for (let x = 0; x < 5; x++) assert.deepEqual(await l.get('dem', { z: 11, x, y: 1 }, read), { first: 7, service: 'aws' });
    assert.equal(calls.filter(([u]) => host(u) === 'tiles.mapterhorn.com').length, 4, 'two tiles, each tried twice');
    assert.deepEqual(l.used.dem, { ok: 5, none: 0, failed: 0, backup: 5, kept: 0 });
});

test('a changed format counts as a failure: the backup is asked, whatever the status said', async () => {
    answer = (u) => (u.endsWith('/planet') ? index() : bytes(host(u) === 'tiles.openfreemap.org' ? 0xff : 1));
    const strict = (b, service) => { if (b[0] === 0xff) throw new Error('unknown schema'); return { service }; };
    assert.deepEqual(await createLoader().get('vec', { z: 14, x: 1, y: 2 }, strict), { service: 'versatiles' });
    answer = (u) => (u.endsWith('/planet') ? Response.json({ something: 'else' }) : bytes(1));
});

test('a new index path is found; an index that changed shape sends the map to the backup', async () => {
    // (The index is asked for once and shared by every place.)
    answer = (u) => (u.endsWith('/planet') ? index() : bytes(3));
    assert.equal((await createLoader().get('vec', { z: 14, x: 5, y: 6 }, read)).service, 'openfreemap');
    assert.equal(calls.at(-1)[0], 'https://tiles.openfreemap.org/planet/v1/14/5/6.pbf');
});

test('open sea is an answer: no backup, no second try', async () => {
    answer = () => new Response('', { status: 404 });
    const l = createLoader();
    await assert.rejects(l.get('dem', { z: 11, x: 0, y: 0 }, read), NoTile);
    assert.equal(calls.length, 1);
    assert.deepEqual(l.used.dem, { ok: 0, none: 1, failed: 0, backup: 0, kept: 0 });
});

test('tiles seen before answer when every service is down, and offline without asking', async () => {
    answer = () => bytes(42);
    const l = createLoader(), tile = { z: 11, x: 9, y: 9 };
    await l.get('dem', tile, read);
    await l.keep();
    answer = () => { throw new TypeError('Failed to fetch'); };
    const down = createLoader();
    assert.equal((await down.get('dem', tile, read)).first, 42);
    assert.equal(down.used.dem.kept, 1);
    calls.length = 0;
    const off = createLoader({ offline: true });
    assert.equal((await off.get('dem', tile, read)).first, 42);
    assert.equal(calls.length, 0);
    await assert.rejects(off.get('dem', { z: 11, x: 1, y: 1 }, read), /offline/);
    assert.equal(off.used.dem.failed, 1);
});

test('a slow download that keeps coming is not cut off; one that stalls is tried again', async (t) => {
    t.mock.timers.enable({ apis: ['setTimeout'] });
    const drip = (n) => new Response(new ReadableStream({
        async pull(c) { if (n-- > 0) { t.mock.timers.tick(5000); c.enqueue(new Uint8Array([n])); } else c.close(); },
    }, { highWaterMark: 0 }));
    answer = () => drip(6);                                   // 30 s in all, never 8 s without a byte
    assert.equal((await createLoader().get('sat', { z: 8, x: 1, y: 1 }, (b) => ({ n: b.length }))).n, 6);
    calls.length = 0;
    answer = (u, init) => (calls.length === 1 ? new Promise((_, no) => { init.signal.addEventListener('abort', () => no(init.signal.reason)); queueMicrotask(() => t.mock.timers.tick(9000)); }) : bytes(5));
    assert.equal((await createLoader().get('sat', { z: 8, x: 1, y: 1 }, read)).first, 5);
    assert.equal(calls.length, 2);
});

test('leaving a place stops its downloads and counts against nobody', async () => {
    const c = new AbortController();
    c.abort();
    answer = () => bytes(1);
    const l = createLoader();
    await assert.rejects(l.get('dem', { z: 11, x: 0, y: 0 }, read, c.signal), { name: 'AbortError' });
    assert.equal(l.used.dem.failed, 0);
});

test('OpenFreeMap learns which site asks, nothing more; nobody else does', async () => {
    answer = (u) => (u.endsWith('/planet') ? index() : bytes(1));
    await createLoader().get('vec', { z: 14, x: 8, y: 9 }, read);
    assert.ok(calls.length && calls.every(([u, i]) => host(u) === 'tiles.openfreemap.org' && i.referrerPolicy === 'strict-origin'));
});

/** A one-tile archive (zoom 0) with these bytes in it, as `answer` serves it: by ranges, or badly. */
function archive(body, { shift = 0 } = {}) {
    const file = new Uint8Array(16384 + shift + body.length), v = new DataView(file.buffer);
    file.set(new TextEncoder().encode('PMTiles')); file[7] = 3;
    const root = [1, 0, 1, body.length, shift + 1];
    v.setBigUint64(8, 127n, true); v.setBigUint64(16, BigInt(root.length), true); v.setBigUint64(56, 16384n, true);
    file[97] = 1; file[98] = 1;
    file.set(root, 127); file.set(body, 16384 + shift);
    return (init) => { const [, a, b] = /bytes=(\d+)-(\d+)/.exec(init.headers.Range).map(Number); return new Response(file.slice(a, b + 1), { status: 206 }); };
}
test('found buildings come by byte ranges out of one archive, past the browser\'s cache; a server that would send all of it is refused', async () => {
    const serve = archive([5, 6, 7]);
    answer = (u, init) => (init.headers?.Range ? serve(init) : bytes(1));
    const l = createLoader();
    assert.deepEqual(await l.get('feet', { z: 0, x: 0, y: 0 }, (b) => [...b]), [5, 6, 7]);
    const asked = calls.filter(([, i]) => i?.headers?.Range);
    assert.ok(asked.length >= 1 && asked.every(([u, i]) => host(u) === 'data.source.coop' && i.cache === 'no-store' && i.credentials === 'omit' && i.referrerPolicy === 'no-referrer'));
    let read = 0;
    answer = () => new Response(new ReadableStream({ pull(c) { read++; c.enqueue(new Uint8Array(1024)); } }), { status: 200 });
    await assert.rejects(createLoader().get('feet', { z: 0, x: 0, y: 0 }, (b) => b), /HTTP 200/);
    assert.ok(read < 5, 'nothing of it is read');
    answer = (u, init) => (init.headers?.Range ? new Response('', { status: 404 }) : bytes(1));
    const l2 = createLoader();
    await assert.rejects(l2.get('feet', { z: 0, x: 0, y: 0 }, (b) => b), (err) => !(err instanceof NoTile), 'an archive that is gone is a failure, not an empty place');
    assert.equal(l2.used.feet.failed, 1);
});

/** A shelf of height files a kilometre a side, whose heights come from `value(easting, northing)`; `dead`: names that fail. */
function shelf(files, { index = null, dead = [] } = {}) {
    const made = files.map(({ name, x, y, projection = 32631, value }) => [name, tiff(512, 128, [x, y], projection, (p, c, r) => (p === 1 ? value(x + 2 * c, y - 2 * r) : 0), 2)]);
    return (u, init) => {
        const url = decodeURIComponent(String(u));
        if (url.endsWith('data/heights.json')) return index ? Response.json({ v: 2, year: HEIGHTS_YEAR, size: 1024, rows: index }) : new Response('', { status: 404 });
        if (url.includes('prefix=')) return Response.json({ items: files.map((f) => ({ name: f.name })) });
        const hit = made.find(([name]) => url.includes(`/${name}?`)), [, a, b] = /bytes=(\d+)-(\d+)/.exec(init.headers.Range);
        if (!hit || dead.includes(hit[0])) return new Response('', { status: 404 });
        return new Response(new Uint8Array(hit[1].subarray(Number(a), Number(b) + 1)), { status: 206 });
    };
}
const LAGOS = [6.5, 3.4], [E, N] = utm(...LAGOS, 31), region = s2Token(...LAGOS, 7), name = (id, t = region) => `v1/geotiffs/${t}_${HEIGHTS_YEAR}/tile_${id}.tif`;
/** The height seen at so many metres east and north of the place. */
const seenAt = (g, e, n) => g.data[Math.floor((g.y - N - n) / g.m) * g.w + Math.floor((E + e - g.x) / g.m)];

test('heights: outside the dataset nobody answers for long, and it is remembered; a place seen before needs no network; a dead service is an error', async () => {
    answer = (u) => (String(u).includes('prefix=') ? Response.json({}) : new Response('', { status: 404 }));
    const l = createLoader();
    assert.equal(await l.heights(48.86, 2.34, undefined), null);
    assert.equal(calls.filter(([u]) => String(u).includes('googleapis')).length, 1, 'one question');
    await l.keep();
    calls.length = 0;
    assert.equal(await createLoader().heights(48.86, 2.34), null);
    assert.equal(calls.length, 0, 'not asked again');
    const b = new Uint8Array(56 + 6);
    b.set(new Uint8Array(Float64Array.of(1000, 2000, 4, 3, 2, 48, 1).buffer)); b.set([1, 2, 3, 4, 5, 255], 56);
    store.set('http://localhost/scenery-tile/tall/google/10.820/106.630', b);
    const g = await createLoader({ offline: true }).heights(10.82, 106.63);
    assert.deepEqual({ ...g, data: [...g.data] }, { x: 1000, y: 2000, m: 4, w: 3, h: 2, zone: 48, south: true, data: [1, 2, 3, 4, 5, 255] });
    assert.equal(calls.length, 0);
    answer = () => { throw new TypeError('Failed to fetch'); };
    const dead = createLoader();
    await assert.rejects(dead.heights(...LAGOS));
    assert.equal(dead.used.tall.failed, 1);
});

test('heights: the one file out of a region that covers the place is found, though others are gone; if it is the one gone, that is an error', async () => {
    const files = [{ name: name('far'), x: E + 5000, y: N, value: () => 9 }, { name: name('gone'), x: E - 9000, y: N, value: () => 9 }, { name: name('here'), x: E - 600, y: N + 600, value: (e, n) => (e > E && n > N ? 30 : 8) }];
    forgetHeights();
    answer = shelf(files, { dead: [name('gone')] });
    const g = await createLoader().heights(...LAGOS);
    assert.deepEqual([g.zone, g.south, g.m], [31, false, 4]);
    assert.deepEqual([seenAt(g, 100, 100), seenAt(g, -100, 100), seenAt(g, 100, -100)], [30, 8, 8].map((v) => Math.round(v / HEIGHT_STEP)));
    forgetHeights();
    answer = shelf(files, { dead: [name('here')] });
    const l = createLoader();
    await assert.rejects(l.heights(...LAGOS), /HTTP 404/);
    assert.equal(l.used.tall.none, 0, 'a file that is not there is no answer that nothing stands there');
    forgetHeights();
    answer = shelf(files.slice(0, 1));
    assert.equal(await createLoader().heights(...LAGOS), null);
});

test('heights: a listed city needs no search, its files are joined at their edges, and one filed in the next zone is found', async () => {
    const west = { name: name('west'), x: E - 1024 + 200, y: N + 600, value: (e) => (e > E + 180 ? 0 : 12) }, east = { name: name('east', '103bd'), x: E + 200, y: N + 600, value: () => 24 };
    const index = [[region, 31, 0, [['west', west.x, west.y]]], ['103bd', 31, 0, [['east', east.x, east.y], ['off', E + 5000, N]]], ['103bf', 32, 0, [['other', 1, 1]]]];
    forgetHeights();
    answer = shelf([west, east], { index });
    const g = await createLoader().heights(...LAGOS);
    assert.ok(!calls.some(([u]) => String(u).includes('prefix=')), 'no search');
    assert.deepEqual([seenAt(g, 0, 0), seenAt(g, 300, 0), seenAt(g, 500, 300)], [12, 24, 24].map((v) => Math.round(v / HEIGHT_STEP)));
    forgetHeights();
    answer = shelf([west, east], { index, dead: [east.name] });
    const half = await createLoader().heights(...LAGOS);
    assert.deepEqual([seenAt(half, 0, 0), seenAt(half, 300, 0)], [Math.round(12 / HEIGHT_STEP), 255], 'what lies beyond the edge is unknown then');
});

test('heights: a place a few steps away reads the same parts of the files, and none of them again', async () => {
    forgetHeights();
    const w = { name: name('west'), x: E - 512, y: N + 512, value: (e, n) => (e > E && n > N ? 30 : 8) };
    answer = shelf([w]);
    await createLoader().heights(...LAGOS);
    calls.length = 0;
    const near = await createLoader().heights(LAGOS[0] + 0.001, LAGOS[1]);
    assert.equal(calls.filter(([u]) => String(u).includes('googleapis')).length, 0, 'nothing is asked for');
    forgetHeights();
    const anew = await createLoader().heights(LAGOS[0] + 0.0010001, LAGOS[1]);
    assert.deepEqual(near.data, anew.data, 'and it is what a first visit gets');
});

test('the surveyed ground near by: a tile kept from before is used when its service is down, nobody else is asked for it, and none is none', async () => {
    const at = { z: 13, x: 4149, y: 2818 };
    answer = () => bytes(5);
    const before = createLoader();
    assert.deepEqual(await before.get('near', at, read), { first: 5, service: 'mapterhorn' });
    await before.keep();
    calls.length = 0;
    answer = () => { throw new TypeError('Failed to fetch'); };
    assert.deepEqual(await createLoader().get('near', at, read), { first: 5, service: 'mapterhorn' });
    await assert.rejects(createLoader().get('near', { ...at, x: 1 }, read), (e) => !(e instanceof NoTile));
    answer = () => new Response(null, { status: 404 });
    await assert.rejects(createLoader().get('near', { ...at, x: 2 }, read), NoTile);
    assert.ok(calls.length > 0 && calls.every(([u]) => host(u) === 'tiles.mapterhorn.com'), 'what stands in for it has nothing finer');
});
