// Programs that link beside the main thread (js/render/context.js): only a linked one is ever asked for anything, since any query
// before that holds the page until the link is done; a compile waits for its own, not for those of another; only so many at once.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { register } from 'node:module';

register('./helpers/three-hooks.mjs', import.meta.url);
const { firstUse, useLinked, linkQuota } = await import('../js/render/context.js');

const tick = (ms = 0) => new Promise((r) => setTimeout(r, ms));
/** A program as three has it: `linked` by hand. */
function program(name, linked = false) {
    return { name, linked, usedTimes: 1, used: 0, early: 0, isReady() { return this.linked; }, getUniforms() { this.used++; if (!this.linked) this.early++; } };
}

test('first use leaves a program alone that is still being linked, or gone', () => {
    const at = program('street'), done = program('ring', true), gone = program('old', true);
    gone.usedTimes = 0;
    [at, done, gone].forEach(firstUse);
    assert.deepEqual([at.used, done.used, gone.used], [0, 1, 0]);
});

test('a compile waits for its own programs, never for another one’s, and asks none before it is linked', async () => {
    const street = program('street'), own = [program('earth'), program('ruler')];
    let over = false;
    const p = useLinked(own).then(() => { over = true; });
    await tick(25);
    assert.equal(over, false);
    own[0].linked = true;
    await tick(25);
    assert.equal(over, false);
    own[1].linked = true;
    await p;
    assert.deepEqual([...own, street].map((x) => [x.used, x.early]), [[1, 0], [1, 0], [0, 0]]);
});

test('one that goes away meanwhile holds nobody up; nor does a lost context', async () => {
    const a = program('a'), b = program('b', true);
    const p = useLinked([a, b]);
    await tick(15);
    a.usedTimes = 0;
    await p;
    assert.deepEqual([a.used, b.used], [0, 1]);
    let lost = false;
    const q = useLinked([program('c')], () => lost);
    await tick(15);
    lost = true;
    await q;
});

test('only so many link at a time', async () => {
    const quota = linkQuota(2), all = Array.from({ length: 5 }, (_, i) => program(String(i))), out = [];
    const p = (async () => { for (const x of all) { quota.add([x]); out.push(x); await quota.room(); } })();
    await tick(25);
    assert.equal(out.length, 2);
    all[0].linked = true;
    await tick(25);
    assert.equal(out.length, 3);
    all[1].linked = all[2].linked = all[3].linked = true;
    await p;
    assert.equal(out.length, 5);
});

test('compile() takes its own programs as they are issued: the list of all of them grows and shrinks while it waits', () => {
    const src = fs.readFileSync(new URL('../js/render/context.js', import.meta.url), 'utf8');
    assert.equal((src.match(/getUniforms\?\.\(\)/g) ?? []).length, 1, 'firstUse is the only place that asks');
    assert.match(src, /const own = programs\.slice\(n0\);\s+return Promise\.all\(pending\)/);
});
