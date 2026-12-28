// Tests for js/geo/parts.js — buildings the map draws in parts, some of them missing: what stands, what hangs with reason, and what gets its walls down to the ground.
import test from 'node:test';
import assert from 'node:assert/strict';
import { standParts } from '../js/geo/parts.js';

const slab = (x0, y0, x1, y1) => [x0, y0, x1, y0, x1, y1, x0, y1];
const part = (ring, min, h, more = {}) => ({ rings: [ring], min, h, ax: ring[0], ay: ring[1], ...more });
const street = (ax, ay, bx, by) => ({ line: [ax, ay, bx, by, Math.hypot(bx - ax, by - ay)], foot: false, half: 4 });
const stand = (list, outlines = [], roads = []) => standParts(list, outlines, roads, 5);

test('a hat whose tower nobody has drawn gets its outline back, as high as where the hat begins (Shinjuku NS Building)', () => {
    const hat = part(slab(0, 0, 60, 60), 121, 134), outline = part(slab(-8, -10, 70, 68), 0, 122), out = stand([hat], [outline]);
    assert.ok(out.includes(outline) && out.length === 2);
    assert.deepEqual([outline.min, outline.h, hat.min], [0, 121, 121]);
    assert.deepEqual([hat.ax, hat.ay], [outline.ax, outline.ay], 'both stand on one height of ground');
});

test('an outline stays hidden where its parts fill it, or carry what is above', () => {
    const base = part(slab(0, 0, 40, 40), 0, 20), shaft = part(slab(5, 5, 35, 35), 20, 90), whole = part(slab(0, 0, 40, 40), 0, 90);
    assert.deepEqual(stand([base, shaft], [whole]), [base, shaft]);
    // A television tower: a wide head on a slim stem, an outline as wide as the head and nearly as high as the mast.
    const stem = part(slab(-5, -5, 5, 5), 0, 205), head = part(slab(-13, -13, 13, 13), 205, 235), neck = part(slab(-6, -6, 6, 6), 235, 256), mast = part(slab(-1, -1, 1, 1), 256, 374), tower = part(slab(-13, -13, 13, 13), 0, 368);
    assert.deepEqual(stand([stem, head, neck, mast], [tower]), [stem, head, neck, mast]);
    assert.deepEqual([head.min, neck.min, mast.min], [205, 235, 256]);
    assert.equal(head.under, true, 'and one sees the head from below');
});

test('an outline without any part of it on the map is a house; half a house at a tile\'s border may have them on the other side', () => {
    const lone = part(slab(0, 0, 30, 60), 0, 363), cut = part(slab(100, 0, 130, 60), 0, 80, { whole: slab(100, 0, 170, 60) });
    assert.deepEqual(stand([], [lone, cut]), [lone]);
});

test('a tower that begins in the air comes down: to the ground, or to what lies below', () => {
    const tower = part(slab(0, 0, 40, 40), 18, 183), beside = part(slab(40, 0, 80, 40), 0, 18);
    stand([tower, beside]);
    assert.equal(tower.min, 0);
    const high = part(slab(0, 0, 14, 14), 375, 500), body = part(slab(-20, -20, 34, 34), 0, 250);
    stand([high, body]);
    assert.equal(high.min, 250);
    // Storeys and metres seldom agree: a slit of a metre is closed, a house nobody has measured is as high as what stands on it.
    const upper = part(slab(0, 0, 20, 20), 12, 30), lower = part(slab(0, 0, 20, 20), 0, 11), unknown = part(slab(100, 0, 120, 20), 0, 5), on = part(slab(100, 0, 120, 20), 20, 26);
    stand([upper, lower, unknown, on]);
    assert.deepEqual([upper.min, unknown.h, on.min], [11, 20, 20]);
});

test('what does hang stays: a gallery between houses, a passage over a street, a sky deck, a loop, a canopy', () => {
    const left = part(slab(-40, 0, 0, 30), 0, 40), right = part(slab(30, 0, 70, 30), 0, 40), gallery = part(slab(0, 10, 30, 15), 12, 16);
    stand([left, right, gallery]);
    assert.deepEqual([gallery.min, gallery.why, gallery.under], [12, 'held at both ends', true]);
    const gate = part(slab(0, 0, 30, 30), 6, 24), wall = part(slab(30, 0, 50, 30), 0, 24);
    stand([gate, wall], [], [street(15, -50, 15, 80)]);
    assert.deepEqual([gate.min, gate.why], [6, 'over a street']);
    // Two towers and what joins them high up, thick as it is (Address Sky View, the CCTV Headquarters).
    const a = part(slab(-30, 0, 0, 40), 0, 234), b = part(slab(80, 0, 110, 40), 0, 234), loop = part(slab(-30, 0, 110, 40), 161, 234);
    stand([a, b, loop]);
    assert.equal(loop.min, 161);
    const house = part(slab(0, 0, 40, 20), 0, 12), canopy = part(slab(40, 5, 44, 9), 3, 7.5), porch = part(slab(0, 20, 40, 42), 4, 5);
    stand([house, canopy, porch]);
    assert.ok(canopy.min === 3 && canopy.why && porch.min === 4 && porch.why);
    // On columns the map has.
    const posts = [[2, 2], [2, 16], [16, 2], [16, 16]].map(([x, y]) => part(slab(x, y, x + 3, y + 3), 0, 9)), roof = part(slab(0, 0, 21, 21), 9, 14);
    stand([...posts, roof]);
    assert.equal(roof.min, 9);
});

test('a platform and what stands on it may begin at one height; and where nothing is raised nothing is touched', () => {
    const deck = part(slab(0, 0, 60, 60), 57, 61), west = part(slab(-20, 0, 8, 60), 0, 58), east = part(slab(52, 0, 80, 60), 0, 58), leg = part(slab(20, 20, 40, 40), 57, 116);
    stand([leg, deck, west, east]);
    assert.deepEqual([deck.min, leg.min], [57, 57]);
    const plain = [part(slab(0, 0, 10, 10), 0, 9), part(slab(20, 0, 30, 10), 0, 5)];
    assert.equal(stand(plain), plain, 'the very same list');
});
