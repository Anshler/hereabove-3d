// The safety net under a start (js/core/last-start.js, js/app/last-start.js): a page the browser killed comes back a graphics
// level lower, whatever is saved; one that was left, put away or closed does not.
import test from 'node:test';
import assert from 'node:assert/strict';
import { MARK_MOST_MS, MARK_TTL_MS, lastStart, settingAfter } from '../js/core/last-start.js';
import { QUIET_MS, createStartGuard } from '../js/app/last-start.js';

/** A browser of one origin: what is stored outlives its pages. */
function browser() {
    const local = new Map();
    let t = 1_800_000_000_000;
    return {
        local, pass: (ms) => { t += ms; }, mark: () => local.get('starting') ?? null,
        tab() {
            const kept = new Map();
            return {
                /** The page is loaded in this tab. */
                load(o = {}) {
                    const on = {}, jobs = new Map(), listen = { addEventListener: (n, f) => { on[n] = f; }, removeEventListener: (n) => { delete on[n]; } };
                    const doc = { hidden: false, ...listen };
                    let job = 0, dead = false;
                    const store = (m) => ({ load: (k, f = null) => (m.has(k) ? structuredClone(m.get(k)) : f), save: (k, v) => { m.set(k, structuredClone(v)); }, remove: (k) => { m.delete(k); } });
                    const guard = createStartGuard({ prefs: store(local), session: store(kept), now: () => t, doc, win: listen, later: (f, ms) => { jobs.set(++job, [t + ms, f]); return job; }, never: (h) => jobs.delete(h), ...o });
                    return {
                        guard, on,
                        run(ms) { for (const end = t + ms; !dead;) { const [k, [at, f]] = [...jobs].sort((a, b) => a[1][0] - b[1][0])[0] ?? [0, [Infinity]]; if (at > end) { t = end; break; } t = at; jobs.delete(k); f(); } },
                        hide(yes) { doc.hidden = yes; on.visibilitychange?.(); },
                        die() { dead = true; jobs.clear(); },
                        leave() { doc.hidden = true; on.visibilitychange?.(); on.pagehide?.(); dead = true; },
                    };
                },
            };
        },
    };
}

test('Max dies on a phone: the page that comes back by itself runs a level lower, then the next lower, and at the bottom without the 3D view', () => {
    const b = browser(), tab = b.tab(), seen = [];
    let tier = 'max';
    for (let i = 0; i < 6; i++) {
        const p = tab.load({ coarse: true }), { died } = p.guard;
        if (died?.text) { seen.push('text'); break; }
        if (died) tier = died.lower;
        seen.push(tier);
        p.guard.arm(tier);
        p.run(4000);
        p.die();
        b.pass(1200);
    }
    assert.deepEqual(seen, ['max', 'high', 'medium', 'low', 'text']);
});

test('a new tab a day later knows it too, and a month and more later nobody does', () => {
    for (const [ms, lower] of [[864e5, 'high'], [MARK_TTL_MS + 1, undefined]]) {
        const b = browser(), p = b.tab().load({ coarse: true });
        p.guard.arm('max');
        p.die();
        b.pass(ms);
        assert.equal(b.tab().load({ coarse: true }).guard.died?.lower, lower);
    }
});

test('once all is loaded and has stood for a while the start is over; what is still loading holds the mark', () => {
    const b = browser();
    let busy = true;
    const p = b.tab().load({ busy: () => busy });
    assert.equal(p.guard.died, null);
    p.guard.arm('max');
    assert.equal(b.mark().tier, 'max');
    p.run(QUIET_MS * 2);
    assert.ok(b.mark(), 'still loading');
    busy = false;
    p.run(QUIET_MS - 6000);
    assert.ok(b.mark(), 'not yet quiet for long enough');
    p.run(12000);
    assert.equal(b.mark(), null);
    // Something heavy later: marked again, at the level it runs at then; never for good.
    busy = true;
    p.guard.arm('high');
    assert.equal(b.mark().tier, 'high');
    p.run(MARK_MOST_MS + 6000);
    assert.equal(b.mark(), null);
});

test('a page that is left, loaded again by hand, closed or put away was not killed', () => {
    const b = browser(), tab = b.tab(), p = tab.load({ coarse: true });
    p.guard.arm('max');
    p.leave();
    assert.equal(b.mark(), null);
    const q = tab.load({ coarse: true, again: true });
    assert.equal(q.guard.died, null);
    q.guard.arm('max');
    q.hide(true);
    assert.equal(b.mark(), null, 'the browser may close it in the background: no word about its graphics');
    q.guard.arm('high');
    assert.equal(b.mark(), null, 'nor is one set there');
    q.hide(false);
    assert.equal(b.mark().tier, 'high', 'seen again, and not yet through');
    // From the back button's memory.
    q.on.pagehide();
    assert.equal(b.mark(), null);
    q.on.pageshow();
    assert.ok(b.mark());
});

test('a second window beside one that is starting is no sign of a death, but the same tab loaded again is', () => {
    const b = browser(), one = b.tab(), p = one.load();
    p.guard.arm('max');
    b.pass(3000);
    assert.equal(b.tab().load().guard.died, null);
    assert.equal(one.load().guard.died?.lower, 'high', 'the same tab');
    assert.equal(b.tab().load({ again: true }).guard.died?.lower, 'high', 'loaded again, its own memory lost');
    b.pass(MARK_MOST_MS);
    assert.equal(b.tab().load().guard.died?.lower, 'high', 'no window starts for so long');
});

test('a start that goes well ends the count of deaths', () => {
    const b = browser(), tab = b.tab();
    const a = tab.load(); a.guard.arm('low'); a.die();
    const c = tab.load(); assert.deepEqual(c.guard.died, { tier: 'low', lower: 'low', n: 1, text: false }); c.guard.arm('low'); c.run(QUIET_MS + 10000); assert.equal(b.mark(), null); c.guard.arm('low'); c.die();
    assert.deepEqual(tab.load().guard.died, { tier: 'low', lower: 'low', n: 1, text: false }, 'counted afresh: it stood in between');
    const d = browser(), other = d.tab(), e = other.load(); e.guard.arm('low'); e.run(QUIET_MS + 10000); e.die();
    assert.equal(other.load().guard.died, null);
});

test('without the 3D view there is nothing to mark', () => {
    const b = browser(), p = b.tab().load();
    p.guard.arm('high');
    p.guard.end();
    assert.equal(b.mark(), null);
    p.guard.arm('max');
    assert.equal(b.mark(), null);
    assert.deepEqual(Object.keys(p.on), []);
});

test('only a level above the new one is changed: Auto, lower ones and none stay as they are', () => {
    assert.deepEqual(['max', 'high', 'medium', 'low', 'auto', null, undefined].map((q) => settingAfter(q, 'high')), ['high', 'high', 'medium', 'low', 'auto', null, undefined]);
});

test('what cannot be a mark says nothing', () => {
    const now = { nowMs: 1e12, coarse: true };
    for (const raw of [null, 7, 'max', {}, { tier: 'ultra', atMs: 1e12 }, { tier: 'max' }, { tier: 'max', atMs: 1e12 + 5000 }, { tier: 'max', atMs: NaN }]) assert.equal(lastStart(raw, now), null);
    assert.equal(lastStart({ tier: 'high', atMs: 1e12 - 1, n: -3 }, now).n, 1);
});
