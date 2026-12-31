// The browser check's question whether the page keeps more and more on the graphics card (scripts/lib/steady.mjs).
import test from 'node:test';
import assert from 'node:assert/strict';
import { steady } from '../scripts/lib/steady.mjs';

const at = ([geometries, textures, later = 0]) => ({ geometries, textures, later });
/** Reads these numbers one after another; past the last one it stays at that, or goes on growing by `leak`. */
const run = async (list, leak = 0, o = {}) => {
    let i = 2, waited = 0;
    const last = list.at(-1), read = async () => { const k = i++; return at(list[k] ?? [last[0] + leak * (k - list.length + 1), last[1], last[2]]); };
    const r = await steady({ read, sleep: async (ms) => { waited += ms; }, from: list.slice(0, 2).map(at), ...o });
    return { ...r, waited, n: r.all.length };
};

test('what stands still is steady at once; one thing that came late is no leak', async () => {
    assert.deepEqual((({ ok, judged, waited }) => [ok, judged, waited])(await run([[30, 18], [30, 18]])), [true, true, 0]);
    assert.deepEqual((({ ok, n }) => [ok, n])(await run([[28, 18], [30, 18], [30, 18]])), [true, 3]);
});

test('the last part comes between two readings: read again, not called a leak (GitHub, 2026-12-30: 27, 29, 30 and 15, 15, 18)', async () => {
    const r = await run([[27, 15, 3], [29, 15, 1], [30, 18, 0]]);
    assert.deepEqual([r.ok, r.judged, r.n, r.waited], [true, true, 4, 14000]);
    // (Here, but drawn only after the reading that says so.)
    assert.equal((await run([[27, 15, 2], [28, 15, 1], [29, 15, 0], [30, 18, 0]])).ok, true);
});

test('a leak is found: with everything there, and behind parts that still arrive', async () => {
    const plain = await run([[30, 18], [31, 18], [32, 18]], 1), late = await run([[27, 15, 3], [29, 15, 1], [31, 18, 0]], 1);
    assert.deepEqual([plain.ok, plain.judged, plain.n], [false, true, 3]);
    assert.deepEqual([late.ok, late.judged], [false, true]);
    assert.ok(late.n <= 5, `${late.n} readings`);
});

test('parts that go on arriving are not judged, and not waited for without end; a page that does not answer fails', async () => {
    const r = await run([[20, 10, 9], [22, 11, 8], [24, 12, 7]], 1);
    assert.deepEqual([r.ok, r.judged, r.n], [true, false, 8]);
    const lost = await steady({ read: async () => ({ error: 'gone' }), sleep: async () => {}, from: [at([28, 18]), at([30, 18])] });
    assert.equal(lost.ok, false);
});
