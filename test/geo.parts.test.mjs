// Tests for js/geo/parts.js — buildings the map draws in parts, some of them missing: what stands, what hangs with reason, and what gets its walls down to the ground.
import test from 'node:test';
import assert from 'node:assert/strict';
import { nestsOf, standParts, tellHeights, untangle } from '../js/geo/parts.js';
import { colourOf, inset } from '../js/geo/town.js';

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

test('famous shapes stay: a shaft that goes on through its pod, a ring about its deck, the legs of an arch, the capsules of a wheel', () => {
    // Euromast, Seoul Tower: the shaft is higher than the head it carries.
    const shaft = part(slab(-4, -4, 4, 4), 0, 109), pod = part(slab(-10, -10, 10, 10), 88, 93);
    stand([shaft, pod]);
    assert.deepEqual([pod.min, pod.under], [88, true]);
    // The Space Needle's halo: what carries it stands in its yard.
    const core = part(slab(-3, -3, 3, 3), 0, 153), deck = part(slab(-14, -14, 14, 14), 149, 153), halo = part(slab(-18, -18, 18, 18), 154, 155);
    halo.rings.push(slab(-15, -15, 15, 15));
    stand([core, deck, halo]);
    assert.ok(halo.min > 150);
    // The Arch of Triumph in Pyongyang: the layer over the passage is only an outline, and it does not swallow the legs.
    const legs = [[-25, -20], [15, -20], [-25, 10], [15, 10]].map(([x, y]) => part(slab(x, y, x + 10, y + 10), 0, 45)), top = part(slab(-20, -15, 20, 15), 50, 60), layer = part(slab(-25, -20, 25, 20), 45, 50);
    const out = stand([...legs, top], [layer]);
    assert.ok(legs.every((l) => out.includes(l)) && out.includes(layer) && layer.min === 45 && top.min === 50);
    // Temple Bar: a room on two slim legs is an arch, and its outline stays hidden.
    const west = part(slab(-6, -2, -4, 6), 0, 7), east = part(slab(4, -2, 6, 6), 0, 7), room = part(slab(-4, -2, 4, 6), 6, 14), whole = part(slab(-6, -2, 6, 6), 0, 6);
    assert.deepEqual(stand([west, east, room], [whole]), [west, east, room]);
    assert.equal(room.min, 6);
    // A capsule on the rim of a wheel, which begins higher than its foot.
    const pier = part(slab(-2, -2, 2, 2), 0, 72), rim = part(slab(2, -1, 30, 1), 60, 64), capsule = part(slab(28, 1, 33, 6), 57, 62);
    stand([pier, rim, capsule]);
    assert.deepEqual([rim.min, capsule.min], [60, 57]);
});

test('parts that only hold each other come down together, a bridge in three pieces does not; and a returned outline is asked what holds it', () => {
    const inner = part(slab(5, 5, 55, 55), 121, 130), outer = part(slab(0, 0, 60, 60), 121, 134);
    stand([inner, outer]);
    assert.deepEqual([inner.min, outer.min], [0, 0]);
    const half = (x0, x1) => part(slab(x0, 0, x1, 60), 121, 134), [a, b] = [half(0, 30), half(30, 60)];
    stand([a, b]);
    assert.deepEqual([a.min, b.min], [0, 0], 'one hat, cut by the border of a tile');
    const left = part(slab(-20, 0, 0, 20), 0, 40), right = part(slab(60, 0, 80, 20), 0, 40), span = [0, 20, 40].map((x) => part(slab(x, 8, x + 20, 12), 20, 24));
    stand([left, right, ...span]);
    assert.deepEqual(span.map((p) => p.min), [20, 20, 20]);
    const block = part(slab(0, 0, 30, 25), 14, 40);
    assert.deepEqual([stand([], [block]).length, block.min], [1, 0]);
    // A slab high over a road with nothing at its sides is no passage.
    const slabs = part(slab(0, 0, 80, 80), 28, 34);
    stand([slabs], [], [street(40, -50, 40, 130)]);
    assert.equal(slabs.min, 0);
});

test('the same from wherever one looks: moved and shuffled, every part comes out alike', () => {
    let s = 77;
    const r = () => (s = (s * 48271) % 2147483647) / 2147483647, list = [];
    for (let k = 0; k < 160; k++) { const x = 400 * r(), y = 400 * r(), w = 8 + 40 * r(), d = 8 + 40 * r(), min = r() < 0.5 ? 0 : 5 + 60 * r(); list.push({ ring: slab(x, y, x + w, y + d), min, h: min + 4 + 60 * r() ** 2, seed: r() }); }
    const look = (dx, dy, turn) => {
        const made = list.map((q, i) => part(q.ring.map((v, j) => v + (j % 2 ? dy : dx)), q.min, q.h, { seed: q.seed, i }));
        stand(turn ? made.slice().reverse() : made);
        return made.map((p) => `${p.min.toFixed(3)} ${p.h.toFixed(3)} ${(p.ax - dx).toFixed(2)} ${(p.ay - dy).toFixed(2)} ${p.why ?? ''}`);
    };
    const here = look(0, 0, false);
    assert.deepEqual(look(-61.3, 24.9, false), here);
    assert.deepEqual(look(7.1, -43.7, true), here);
});

const sort = (list) => { const nests = nestsOf(list); tellHeights(nests, 5); return untangle(list, nests, inset); };

test('5 m are what the tiles say of what nobody has measured, and what a wall under a roof that begins at 5 m has: that one is known (Forbidden City)', () => {
    const wall = part(slab(0, 0, 39, 8), 0, 5), roof = part(slab(0, 0, 39, 8), 5, 7), gallery = part(slab(60, 0, 100, 4), 0, 5), eaves = part(slab(59, -1, 101, 12), 5, 8), lone = part(slab(200, 0, 210, 10), 0, 5);
    stand([wall, roof, gallery, eaves, lone]);
    assert.deepEqual([wall, gallery, lone].map((b) => [b.h, !!b.known]), [[5, true], [5, true], [5, false]]);
    // Whoever draws a house in parts has said how high they are.
    const side = part(slab(0, 0, 10, 10), 0, 5), main = part(slab(10, 0, 40, 10), 0, 12), whole = part(slab(0, 0, 40, 10), 0, 12);
    stand([side, main], [whole]);
    assert.ok(side.known && side.part && main.part && !lone.part);
});

test('what stands within another goes where one cannot see it, and is drawn from its roof on where it rises out of it', () => {
    const hall = part(slab(0, 0, 60, 30), 0, 12), tower = part(slab(0, 0, 8, 8), 0, 40), shed = part(slab(20, 0, 30, 8), 0, 6), attic = part(slab(40, 5, 50, 15), 8, 12.2), left = sort([hall, tower, shed, attic]);
    assert.deepEqual(left, [hall, tower]);
    assert.ok(tower.on === hall && hall.bears && tower.min === 0 && tower.h === 40, 'the tower itself stays what it is, down to its door');
    // Out of two, the higher; one that is gone holds nothing.
    const low = part(slab(-20, -20, 90, 60), 0, 9), mid = part(slab(0, 0, 60, 30), 0, 12), top = part(slab(0, 0, 8, 8), 0, 40), gone = part(slab(0, 0, 60, 30), 0, 11.9);
    assert.deepEqual(sort([gone, top, mid, low]), [top, mid, low]);
    assert.equal(top.on, mid);
    // In a yard one stands in the open.
    const block = { ...part(slab(0, 0, 60, 60), 0, 20), rings: [slab(0, 0, 60, 60), [20, 20, 20, 40, 40, 40, 40, 20]] }, inYard = part(slab(25, 25, 35, 35), 0, 5);
    assert.equal(sort([block, inYard]).length, 2);
    assert.ok(!inYard.on);
});

test('one house drawn twice is one: the measured one, else the one that says more; of two guesses the outer', () => {
    const guess = part(slab(0, 0, 20, 10), 0, 13.7, { storeys: 4 }), told = part(slab(0, 0, 20.1, 10), 0, 9);
    assert.deepEqual(sort([guess, told]), [told]);
    const outer = part(slab(0, 0, 40, 20), 0, 10.5, { storeys: 3 }), inner = part(slab(5, 0, 25, 20), 0, 16.9, { storeys: 5 });
    assert.deepEqual(sort([inner, outer]), [outer], 'no two guesses stand in one another');
    // Nobody has measured the whole, but most of what is in it.
    const whole = part(slab(0, 0, 40, 20), 0, 5), a = part(slab(0, 0, 20, 20), 0, 19), b = part(slab(20, 0, 40, 20), 0, 15);
    assert.deepEqual([sort([whole, a, b]).includes(whole), whole.h, whole.known], [true, 17, true]);
});

test('no two walls lie in one plane: the lower ends where another begins over it, and neighbours draw apart by a hand', () => {
    const under = part(slab(0, 0, 20, 20), 0, 20), over = part(slab(-5, 0, 40, 20), 5, 30);
    assert.equal(sort([under, over]).length, 2);
    assert.ok(under.h === 5 && under.known);
    const one = part(slab(0, 0, 30, 20), 0, 25), two = part(slab(20, 0, 45, 12), 0, 18), far = part(slab(0, 40, 30, 60), 0, 25), wall = part(slab(30, 20, 60, 40), 0, 25), before = [...two.rings[0]];
    sort([one, two, far, wall]);
    assert.ok(two.rings[0].every((v, i) => Math.abs(v - before[i]) > 0.03 && Math.abs(v - before[i]) < 0.09), 'the smaller, by six centimetres');
    assert.deepEqual([one, far, wall].map((b) => b.rings[0]), [slab(0, 0, 30, 20), slab(0, 40, 30, 60), slab(30, 20, 60, 40)], 'who only stands beside another stays');
});

test('a mapped colour may be a name', () => {
    assert.deepEqual(colourOf('indianred'), [205, 92, 92]);
    assert.deepEqual(colourOf('Light Coral'), [240, 128, 128]);
    assert.deepEqual([colourOf('#d48741'), colourOf('#fff')], [[212, 135, 65], [255, 255, 255]]);
    assert.deepEqual([colourOf('constructor'), colourOf('#12'), colourOf(undefined), colourOf('')], [null, null, null, null]);
});

test('a tower whose parts have no height is as high as its outline says (Vietcombank Tower, 186 m, was 5)', () => {
    const base = part(slab(0, 0, 40, 40), 0, 5), shaft = part(slab(5, 5, 35, 35), 0, 5), whole = part(slab(-2, -2, 42, 42), 0, 186), near = part(slab(60, 0, 80, 20), 0, 12);
    const out = stand([base, shaft, near], [whole]);
    assert.deepEqual([out.length, out.includes(whole), out.includes(near), whole.h, whole.known], [2, true, true, 186, true]);
    // One part has a height, and the one that is most of the house has none: it has the whole's.
    const annex = part(slab(0, 0, 10, 10), 0, 19), main = part(slab(0, 10, 40, 50), 0, 5), tower = part(slab(0, 0, 40, 50), 0, 118);
    assert.equal(stand([annex, main], [tower]).length, 2);
    assert.deepEqual([annex.h, main.h, main.known], [19, 118, true]);
    // Where a part is as high as the whole, a low one beside it is low: a porch.
    const hall = part(slab(0, 0, 40, 40), 0, 30), porch = part(slab(0, 40, 40, 90), 0, 5);
    stand([hall, porch], [part(slab(0, 0, 40, 90), 0, 30)]);
    assert.deepEqual([porch.h, porch.known], [5, true]);
    // An outline nobody has measured either says nothing.
    const some = part(slab(0, 0, 9, 9), 0, 5), dumb = part(slab(0, 0, 10, 10), 0, 5);
    assert.deepEqual(stand([some], [dumb]), [some]);
});
