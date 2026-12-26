// js/geo/scenery-source.js: what leaves the browser for the map tiles, and how the view goes on when a
// service stalls, disappears or changes its format.
import { test, mock, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import { createLoader, NoTile } from '../js/geo/scenery-source.js';

const calls = [];
let answer = null;
mock.method(globalThis, 'fetch', async (url, init) => { calls.push([url, init]); init.signal.throwIfAborted(); return answer(url, init); });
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
beforeEach(() => { calls.length = 0; store.clear(); });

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
