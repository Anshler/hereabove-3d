// Parts of the interface that come with their first use (js/ui/lazy.js).
import test from 'node:test';
import assert from 'node:assert/strict';
import { lazyPart, restAfter, SAY_AFTER_MS } from '../js/ui/lazy.js';

const bus = () => { const said = []; return { said, emit: (type, p) => said.push(p) }; };

test('use() fetches once, runs on the part, and at once from then on', async () => {
    let loads = 0;
    const part = { open: (x) => x * 2 }, p = lazyPart(async () => { loads++; return part; });
    assert.equal(p.now, null);
    assert.equal(await p.use((q) => q.open(2)), 4);
    assert.equal(p.now, part);
    let ran = false;
    p.use(() => { ran = true; });
    assert.equal(ran, true, 'no wait once it is here');
    assert.equal(loads, 1);
});

test('warm() is silent, also when it fails, and leaves the next try to the first use', async () => {
    const b = bus();
    let ok = false;
    const p = lazyPart(async () => { if (!ok) throw new Error('offline'); return {}; }, { bus: b });
    await p.warm();
    assert.deepEqual([p.now, b.said], [null, []]);
    ok = true;
    assert.equal(await p.use(() => 'open'), 'open');
});

test('a first use that fails says so, and Retry does what was asked', async (t) => {
    const b = bus(), err = t.mock.method(console, 'error', () => {});
    let ok = false, opened = 0;
    const p = lazyPart(async () => { if (!ok) throw new Error('404'); return {}; }, { bus: b, name: 'the postcard' });
    await p.use(() => opened++);
    assert.equal(opened, 0);
    assert.equal(b.said.length, 1);
    assert.equal(b.said[0].kind, 'warn');
    assert.match(err.mock.calls[0].arguments[0], /the postcard could not be loaded/);
    ok = true;
    await b.said[0].onAction();
    assert.equal(opened, 1);
});

test('a slow one says that it is on its way; asked for twice, it opens once', async () => {
    const b = bus();
    let come = null;
    const p = lazyPart(() => new Promise((r) => { come = r; }), { bus: b }), did = [];
    const one = p.use(() => did.push('first')), two = p.use(() => did.push('second'));
    await new Promise((r) => setTimeout(r, SAY_AFTER_MS + 30));
    assert.ok(b.said.length >= 1 && b.said.every((s) => s.message === 'Loading…'));
    come({});
    await Promise.all([one, two]);
    assert.deepEqual(did, ['second']);
});

test('destroyed while on its way, it is taken down on arrival', async () => {
    let gone = 0, ran = 0;
    const p = lazyPart(async () => ({ destroy: () => gone++ })), use = p.use(() => ran++);
    p.destroy();
    await use;
    assert.deepEqual([gone, ran], [1, 0]);
});

test('what failed by itself rests a little longer each time, until there is reason to try at once', (t) => {
    let now = 1000;
    t.mock.method(performance, 'now', () => now);
    const r = restAfter(5000, 30000), waits = [];
    assert.equal(r.resting, false);
    for (let i = 0; i < 5; i++) {
        r.failed();
        const t0 = now;
        while (r.resting) now += 1000;
        waits.push(now - t0);
    }
    assert.deepEqual(waits, [5000, 10000, 20000, 30000, 30000]);
    r.failed();
    r.over();
    assert.equal(r.resting, false);
    r.failed();
    now += 5000;
    assert.equal(r.resting, false, 'and begins with a short rest again');
});
