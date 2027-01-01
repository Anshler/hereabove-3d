// Tests for js/render/labels.js — where a label goes at the edge of the free area and next to the
// floating UI: any label hides when it needs more than a small nudge, the selected body's does not.
import test from 'node:test';
import assert from 'node:assert/strict';
import { createLabels, labelExtent } from '../js/render/labels.js';

const W = 400, H = 800, DOT = 6, TEXT = 60;

/** Just enough DOM: boxes follow the transform labels.js writes and its is-left class. */
function fakeDom(chrome = []) {
    const doc = { fonts: null, defaultView: null, querySelectorAll: () => chrome.map((r) => ({ getBoundingClientRect: () => rect(...r) })) };
    const rect = (x0, y0, x1, y1) => ({ left: x0, top: y0, right: x1, bottom: y1, width: x1 - x0, height: y1 - y0 });
    const el = (tag) => {
        const cls = new Set();
        const e = {
            tag, tagName: tag.toUpperCase(), ownerDocument: doc, style: { setProperty() {}, removeProperty() {} }, kids: [], parent: null, dataset: {},
            classList: { add: (c) => cls.add(c), remove: (c) => cls.delete(c), toggle: (c, on) => (on ? cls.add(c) : cls.delete(c)), contains: (c) => cls.has(c) },
            get className() { return [...cls].join(' '); },
            set className(v) { cls.clear(); for (const c of String(v).split(/\s+/)) if (c) cls.add(c); },
            append(...k) { for (const c of k) { c.parent = e; e.kids.push(c); } },
            appendChild(c) { c.parent = e; e.kids.push(c); return c; },
            remove() { e.parent = null; },
            setAttribute(k, v) { e[`@${k}`] = v; }, removeAttribute(k) { delete e[`@${k}`]; },
            addEventListener() {}, removeEventListener() {},
            getBoundingClientRect() {
                if (e.root) return rect(0, 0, W, H);
                const lbl = e.kids.length ? e : e.parent;
                const [, x, y] = /translate3d\((-?[\d.]+)px, (-?[\d.]+)px/.exec(lbl.style.transform || 'translate3d(0px, 0px, 0)').map(Number);
                const all = lbl.classList.contains('is-left') ? [x - TEXT, x + DOT / 2] : [x - DOT / 2, x + TEXT];
                return rect(all[0], y - 10, all[1], y + 10);
            },
        };
        return e;
    };
    doc.createElement = el;
    const root = el('div');
    root.root = true;
    return root;
}

/** A camera at (0, 0, 100) looking away from the Earth: at depth 5, world x and y are screen px. */
function camera() {
    const mw = [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, -100, 1];
    const pm = [10 / W, 0, 0, 0, 0, 10 / H, 0, 0, 0, 0, -1, -1, 0, 0, 0, 0];
    return { matrixWorldInverse: { elements: mw }, projectionMatrix: { elements: pm }, position: { x: 0, y: 0, z: 100 } };
}
/** The world point at depth 5 that lands on the screen point (x, y). */
const at = (x, y) => [x - W / 2, H / 2 - y, 95];

/** One anchor laid out: {shown, left, x, y} of its label. */
function place(point, { selected = true, kind = 'body', chrome = [], insets = null } = {}) {
    let t = 1000;
    const root = fakeDom(chrome);
    const L = createLabels(root, { now: () => (t += 1000) });
    L.setAnchors([{ id: 'saturn', text: 'Saturn', kind, priority: selected ? 100 : 80, selected, posS: at(...point), interactive: true }]);
    const vp = { w: W, h: H, insets };
    const real = globalThis.setTimeout;
    globalThis.setTimeout = (fn, ms) => (ms === 0 ? (fn(), 0) : 1);     // the reads after the frame, at once
    try {
        for (let i = 0; i < 4; i++) L.update(camera(), vp, {});
    } finally {
        globalThis.setTimeout = real;
    }
    const el = root.kids[0];
    const [, x, y] = /translate3d\((-?[\d.]+)px, (-?[\d.]+)px/.exec(el.style.transform).map(Number);
    const out = { shown: L.isShown('saturn'), left: el.classList.contains('is-left'), x, y, ext: Array.from(labelExtent('saturn') ?? []) };
    L.dispose();
    return out;
}

test('a label in the open sits at its anchor, the text on the right', () => {
    for (const selected of [true, false]) {
        const p = place([200, 400], { selected });
        assert.deepEqual([p.shown, p.left, p.x, p.y], [true, false, 200, 400]);
        assert.deepEqual(p.ext, [-3, -10, 60, 10]);
    }
});

test('at the right edge a label hides; the selected body puts its name on the left', () => {
    assert.equal(place([380, 400], { selected: false }).shown, false);
    const p = place([380, 400]);
    assert.deepEqual([p.shown, p.left, p.x, p.y], [true, true, 380, 400]);
    assert.deepEqual(p.ext, [-3, -10, 60, 10], 'the shared extents stay those of the right-hand text');
    // A small overflow is still a nudge, as for any label.
    const q = place([344, 400]);
    assert.deepEqual([q.shown, q.left, q.x], [true, false, 336]);
});

test('under the floating UI the selected name steps aside; a marker off the free area shows none', () => {
    const chrome = [[150, 380, 330, 405]];
    assert.equal(place([200, 400], { selected: false, chrome }).shown, false);
    const p = place([200, 400], { chrome });
    assert.equal(p.shown, true);
    assert.ok(p.y - 10 >= 405, `below the panel (${p.y})`);
    assert.equal(place([500, 400]).shown, false, 'off the screen: the edge chips point there');
    assert.equal(place([200, 700], { insets: { bottom: 200 } }).shown, false, 'under the sheet');
    assert.equal(place([380, 400], { kind: 'star' }).shown, false, 'only bodies');
});

test('two labels at the very distance at which the lesser one goes: it does not come and go with every rounding, and goes once it is covered', () => {
    let t = 1000;
    const root = fakeDom(), L = createLabels(root, { now: () => (t += 200) }), real = globalThis.setTimeout;
    globalThis.setTimeout = (fn, ms) => (ms === 0 ? (fn(), 0) : 1);
    /** The second label `gap` px under the first (boxes 20 px high, 3 px of room round each). */
    const turn = (gap) => {
        L.setAnchors([{ id: 'mars', text: 'Mars', kind: 'body', priority: 80, posS: at(200, 400) }, { id: 'home-light', text: 'the light from home', kind: 'body', priority: 40, posS: at(200, 420 + gap) }]);
        for (let i = 0; i < 2; i++) L.update(camera(), { w: W, h: H, insets: null }, {});
        return L.isShown('home-light');
    };
    try {
        assert.deepEqual([turn(5), turn(5.5)], [false, false], 'too near to come');
        assert.equal(turn(7), true);
        const seen = [];
        for (let i = 0; i < 40; i++) seen.push(turn(6 + 0.9 * Math.sin(i * 2.3)));
        assert.ok(seen.every(Boolean), 'about the limit it stays');
        assert.equal(turn(0), false, 'on top of each other the lesser one goes');
        assert.equal(turn(5.5), false, 'and does not come back before there is room');
    } finally {
        globalThis.setTimeout = real;
        L.dispose();
    }
});
