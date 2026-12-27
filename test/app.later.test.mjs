// What the first picture does without (js/app/later.js): one job at a time, in idle moments; what is needed now first and at once;
// what failed rests until it is needed anew or the network is back. The files come beside the queue: one that stalls holds nobody up.
import test from 'node:test';
import assert from 'node:assert/strict';
import { createLater } from '../js/app/later.js';

const tick = () => new Promise((r) => setTimeout(r, 0));
/** Idle moments handed out by hand. */
function stage() {
    const waiting = [], log = [], failed = [];
    const later = createLater({ idle: (fn) => waiting.push(fn), onFail: (name, err, wanted) => failed.push([name, err.message, wanted]) });
    const job = (name, need, fail = () => false) => later.add(name, async () => {
        log.push(`${name}…`);
        await tick();
        if (fail()) throw new Error('404');
        log.push(name);
    }, need);
    return { later, log, failed, job, moments: () => waiting.length, moment: async () => { waiting.shift()?.(); await tick(); await tick(); await tick(); } };
}

test('before it opens only what is needed now comes, and is waited for', async () => {
    const s = stage();
    s.job('a');
    s.job('b', () => true);
    await s.later.needed();
    assert.deepEqual(s.log, ['b…', 'b']);
    assert.deepEqual(s.later.left, ['a']);
    await s.later.needed();
    assert.deepEqual(s.log, ['b…', 'b'], 'nothing more');
});

test('opened, the rest comes one by one, each in an idle moment', async () => {
    const s = stage();
    s.job('a');
    s.job('b');
    const all = s.later.open();
    await tick();
    assert.deepEqual([s.log.length, s.moments()], [0, 1]);
    await s.moment();
    assert.deepEqual(s.log, ['a…', 'a']);
    await s.moment();
    await all;
    assert.deepEqual(s.log, ['a…', 'a', 'b…', 'b']);
    assert.deepEqual(s.later.left, []);
});

test('what is needed meanwhile overtakes the others and waits for no idle moment', async () => {
    const s = stage();
    let sky = false;
    s.job('a');
    s.job('b');
    s.job('c', () => sky);
    s.later.open();
    await tick();
    sky = true;
    s.later.look();
    for (let i = 0; i < 4; i++) await tick();
    assert.deepEqual(s.log, ['c…', 'c']);
    assert.deepEqual(s.later.left, ['a', 'b']);
});

test('a job needed before anything is opened comes on look()', async () => {
    const s = stage();
    let on = false;
    s.job('a', () => on);
    s.later.look();
    await tick();
    assert.deepEqual(s.log, []);
    on = true;
    s.later.look();
    for (let i = 0; i < 4; i++) await tick();
    assert.deepEqual(s.log, ['a…', 'a']);
});

test('a failure is told once, stops nobody, and is tried again when needed anew or when the network is back', async () => {
    const s = stage();
    let broken = true, want = false;
    s.job('a', () => want, () => broken);
    s.job('b');
    const all = s.later.open();
    await tick();
    await s.moment();
    await s.moment();
    await all;
    assert.deepEqual(s.failed, [['a', '404', false]]);
    assert.deepEqual(s.later.left, ['a']);
    s.later.look();
    await tick();
    assert.equal(s.failed.length, 1, 'not asked for again by itself');
    want = true;
    s.later.look();
    for (let i = 0; i < 4; i++) await tick();
    assert.deepEqual(s.failed.at(-1), ['a', '404', true], 'somebody was waiting for it');
    s.later.look();
    for (let i = 0; i < 4; i++) await tick();
    assert.equal(s.failed.length, 2, 'the same need does not ask twice');
    broken = false;
    s.later.again();
    for (let i = 0; i < 4; i++) await tick();
    assert.deepEqual(s.later.left, []);
    assert.deepEqual(s.log.slice(-2), ['a…', 'a']);
});

test('a throwing need is no need', async () => {
    const s = stage();
    s.job('a', () => { throw new Error('no rig yet'); });
    await s.later.needed();
    assert.deepEqual(s.log, []);
});

/** Jobs whose files come when told, and idle moments that come by themselves. */
function shelf(names, needs = {}) {
    const log = [], failed = [], waits = [], files = {}, asked = [];
    const later = createLater({ idle: (fn) => setTimeout(fn, 0), slowMs: 20, sayMs: 30, lateMs: 400, onWait: (name) => waits.push(name), onFail: (name, err, w) => failed.push([name, err.message, w]) });
    for (const name of names) {
        later.add(name, async (it) => { await tick(); log.push(it); }, () => needs[name] === true, () => {
            asked.push(name);
            return new Promise((ok, no) => { files[name] = { come: () => ok(name), fail: () => no(new Error('404')) }; });
        });
    }
    return { later, log, failed, waits, files, asked, needs };
}
const wait = (ms) => new Promise((r) => setTimeout(r, ms));
/** Until so many have been put in (or a second is over). */
const put = async (s, n) => { for (let i = 0; i < 200 && s.log.length < n; i++) await wait(5); };

test('a file that stalls holds up neither the others nor what is asked for meanwhile', async () => {
    const s = shelf(['capture', 'orrery', 'ruler']);
    s.later.open();
    await wait(5);
    assert.deepEqual(s.asked, ['capture'], 'one by one');
    s.needs.ruler = true;
    s.later.look();
    await wait(5);
    s.files.ruler.come();
    await put(s, 1);
    assert.deepEqual(s.log, ['ruler'], 'needed: beside the stalled one');
    for (let i = 0; i < 200 && !s.files.orrery; i++) await wait(5);
    s.files.orrery.come();
    await put(s, 2);
    assert.deepEqual(s.log, ['ruler', 'orrery'], 'the next idle one too, after a while');
    assert.deepEqual(s.later.left, ['capture']);
    s.files.capture.come();
    await put(s, 3);
    await tick();
    assert.deepEqual([s.later.left, s.waits], [[], []]);
});

test('all that is needed is fetched at once, and made one after the other', async () => {
    const s = shelf(['a', 'b', 'c'], { a: true, c: true }), all = s.later.needed();
    await tick();
    assert.deepEqual(s.asked, ['a', 'c']);
    s.files.c.come();
    await put(s, 1);
    assert.deepEqual(s.log, ['c']);
    s.files.a.come();
    await all;
    assert.deepEqual(s.log, ['c', 'a']);
    assert.deepEqual(s.later.left, ['b']);
});

test('who waits for a file hears of it, then that it does not come; it is put in should it come after all', async () => {
    const s = shelf(['a', 'b'], { b: true });
    s.later.open();
    await wait(150);
    assert.deepEqual(s.waits, ['b'], 'of what nobody waits for nothing is said');
    await wait(500);
    assert.deepEqual(s.failed.map(([n, , w]) => [n, w]).sort(), [['a', false], ['b', true]]);
    await s.later.open();                                       // (nothing left to try: what waits for this goes on)
    s.files.b.come();
    await put(s, 1);
    await tick();
    assert.deepEqual([s.log, s.later.left], [['b'], ['a']]);
});

test('bring() waits until all of them are in, and says when one cannot be had', async () => {
    const s = shelf(['a', 'b', 'c']);
    let got = null;
    s.later.bring('a', 'b').then((v) => { got = v; });
    await wait(5);
    assert.deepEqual(s.asked, ['a', 'b']);
    s.files.a.come();
    await put(s, 1);
    await wait(5);
    assert.equal(got, null);
    s.files.b.come();
    await put(s, 2);
    await wait(5);
    assert.equal(got, true);
    assert.equal(await s.later.bring('a'), true, 'here already');
    const c = s.later.bring('c');
    await wait(5);
    s.files.c.fail();
    assert.equal(await c, false);
    assert.deepEqual(s.failed, [['c', '404', true]]);
    const again = s.later.bring('c');
    await wait(5);
    s.files.c.come();
    assert.equal(await again, true, 'asked for again, it is tried again');
});
