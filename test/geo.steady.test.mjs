// The world stays put when one takes a step (js/geo/anchor.js): sites a step apart, each built about its own middle, are laid over each other. On a quarter
// made up for it, in three countries; test/helpers/steady.mjs says what is compared. (Real places: the same helper on real tiles, by hand.)
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { anchorOf, gridOf, hash } from '../js/geo/anchor.js';
import { utm } from '../js/geo/cog.js';
import { heightSpots } from '../js/geo/found.js';
import { buildSite, fillRings, soften } from '../js/geo/scenery.js';
import { createHit, isOpen, offsetToLatLon, standNear } from '../js/geo/stepping.js';
import { compared, groundCompared, noted } from './helpers/steady.mjs';
import { madePlace, quarter } from './helpers/made-place.mjs';

const TOKYO = [35.6595, 139.7005], map = quarter();
const site = (tiles, tier, at, o = {}) => buildSite({ ...at, tier, ...tiles(tier, at), ...o });
/** A step of d metres, on a way of its own. */
const away = ({ at }, d, w = 0.6 + d) => offsetToLatLon(at, Math.sin(w) * d, Math.cos(w) * d);
const said = ({ lost }) => Object.entries(lost).map(([k, v]) => `${v.length} × ${k}: ${v.slice(0, 3).map((q) => `${q.what} at ${q.at.map((x) => x.toFixed(2))}, ${q.here} and ${q.there} m off`).join('; ')}`).join('\n');

test('a step of 1, 5, 30 or 100 m: every house, façade, roof, lamp, pole, wire, fence, thing, tree, bush and tuft is where it was', () => {
    const tiles = madePlace(...TOKYO, map), a = noted(() => site(tiles, 'medium', { lat: TOKYO[0], lon: TOKYO[1] }));
    for (const [d, least] of [[1, 300], [5, 300], [30, 250], [100, 40]]) {
        const b = noted(() => site(tiles, 'medium', away(a.site, d), { exact: true, home: a.site.home })), c = compared(a, b);
        assert.equal(said(c), '', `after ${d} m`);
        for (const k of ['wall', 'place', 'box', 'poly', 'face']) assert.ok(c.checked[k] > least / 5, `${d} m: ${k} ${c.checked[k]}`);
        assert.ok(c.checked.lamp > 3 && c.checked.tree > 3, JSON.stringify(c.checked));
        if (d === 30) assert.ok(c.checked.wire > 200 && c.checked.tuft > 20 && c.checked.bush > 5 && c.checked.glow > 3, JSON.stringify(c.checked));
        const g = groundCompared(a.site, b.site);
        assert.ok(g.points > 10000 && g.paved < 0.002 && g.green < 0.002 && g.water < 0.002 && g.light < 0.006 && g.ok < 0.05 && g.up < 0.3, `${d} m: ${JSON.stringify(g)}`);
    }
});

test('the comparison above would see it if what hangs on the walls or stands beside them were gone after a step', () => {
    const tiles = madePlace(...TOKYO, map), a = noted(() => site(tiles, 'medium', { lat: TOKYO[0], lon: TOKYO[1] }));
    for (const [d, least] of [[5, 200], [30, 100]]) {
        const b = noted(() => site(tiles, 'medium', away(a.site, d), { exact: true, home: a.site.home }));
        const beside = ({ at: [x, y] }) => b.walls.some(([x1, y1, x2, y2, l, nx, ny]) => { const t = ((x - x1) * (x2 - x1) + (y - y1) * (y2 - y1)) / l, e = (x - x1) * nx + (y - y1) * ny; return t > -1 && t < l + 1 && e > -1 && e < 3; });
        const { lost } = compared(a, { ...b, made: b.made.filter((q) => q.both || /tuft|bush|wire/.test(q.kind) || !beside(q)) });
        assert.ok(Object.values(lost).flat().length > least, `${d} m: only ${Object.values(lost).flat().length} missed`);
    }
});

test('over the date line, in a warm country: home is a world away on the map and 30 m on the ground; tall palms do not hang on how near their house is', () => {
    const lat = -16.79, tiles = madePlace(lat, 179.9997, map), a = noted(() => site(tiles, 'medium', { lat, lon: 179.9997 })), to = offsetToLatLon(a.site.at, 62, 5), b = noted(() => site(tiles, 'medium', to, { exact: true, home: a.site.home }));
    assert.ok(to.lon < -179.9 && Math.abs(b.site.over[0] - a.site.over[0] - 62 * a.site.over[2]) < 0.1, `${to.lon}, ${a.site.over} to ${b.site.over}`);
    const c = compared(a, b);
    assert.equal(said(c), '');
    assert.ok(c.checked.wall > 100 && c.checked.lamp > 3 && c.checked.tuft > 5, JSON.stringify(c.checked));
    assert.ok(a.made.filter((q) => q.what === 'palm' && q.tall[0] > 5 && Math.hypot(q.at[0], q.at[1]) > 95).length > 5, 'palms in the gardens far off');
});

test('heights seen by satellite: whether those of the new spot come or not, every house stays as high as it was', () => {
    const at = { lat: 28.6562, lon: 77.23 }, tiles = madePlace(at.lat, at.lon, { ...map, houses: map.houses.map((q) => ({ ...q, h: 5 })) }), M = 4;
    /** What the satellites saw 560 m round a spot: 3 to 40 m, on a map of the zone's own. */
    const seen = ([lat, lon]) => { const [e, n] = utm(lat, lon, 43), I = Math.round((e - 560) / M), J = Math.round((n + 560) / M); return { x: I * M, y: J * M, m: M, w: 280, h: 280, zone: 43, south: false, data: new Uint8Array(280 * 280).map((_, k) => 8 + 92 * hash((I + k % 280) >> 2, (J - Math.floor(k / 280)) >> 2)) }; };
    const build = (q, spots, o) => { const s = noted(() => site(tiles, 'medium', q, { tall: spots.map(seen), ...o })); s.made = s.made.filter((x) => x.kind === 'wall'); return s; };
    const first = heightSpots(undefined, [], at.lat, at.lon), a = build(at, first.now), to = away(a.site, 95), then = heightSpots(first.now, [], to.lat, to.lon), o = { exact: true, home: a.site.home };
    assert.deepEqual([first, then.now], [{ now: [[28.656, 77.23]], ahead: [] }, first.now]);
    assert.ok(a.site.counts.measured > 250, String(a.site.counts.measured));
    for (const spots of [then.now, [...then.now, [28.657, 77.231]]]) assert.equal(said(compared(a, build(to, spots, o), { within: 400 })), '');
    assert.ok(Object.values(compared(a, build(to, [], o), { within: 400 }).lost).flat().length > 300, 'without any they would all change');
});

test('one may step right beside a lamp, a bench, a tree: they do not make room for him, and no other comes to frame his view', () => {
    const tiles = madePlace(...TOKYO, map), a = noted(() => site(tiles, 'medium', { lat: TOKYO[0], lon: TOKYO[1] })), { open, town: { props }, flora: { feet } } = a.site, far = (x, y) => Math.hypot(x, y) > 25 && Math.hypot(x, y) < 60, things = [];
    for (let i = 0; i < props.length; i += 3) if (far(props[i], props[i + 1]) && standNear(open, props[i], props[i + 1], 1.8, createHit())) things.push([props[i], props[i + 1]]);
    for (let i = 0; i < feet.length; i += 5) if (far(feet[i], feet[i + 1]) && feet[i + 4] > 4 && standNear(open, feet[i], feet[i + 1], 1.5, createHit())) { things.push([feet[i], feet[i + 1]]); break; }
    assert.ok(things.length > 8, String(things.length));
    for (const [x, y] of [things[3], things[Math.floor(things.length / 2)], things.at(-1)]) {
        const { e, n } = standNear(open, x, y, 1.8, createHit()), b = noted(() => site(tiles, 'medium', offsetToLatLon(a.site.at, e, n), { exact: true, home: a.site.home }));
        assert.equal(said(compared(a, b)), '', `beside ${x.toFixed(1)}, ${y.toFixed(1)}`);
        assert.ok(isOpen(b.site.open, 0, 0), 'and there one stands well');
    }
});

test('a walk of several steps, on another tier and in other countries, goes through one and the same world', () => {
    for (const [place, tier] of [[[37.4419, -122.143], 'high'], [[48.8583, 2.3375], 'max']]) {
        const tiles = madePlace(...place, map), first = site(tiles, tier, { lat: place[0], lon: place[1] }), walk = [first];
        for (let i = 0, at = first; i < 2; i++) walk.push(at = site(tiles, tier, away(at, 60, 1.2), { exact: true, home: first.home }));
        const last = noted(() => site(tiles, tier, away(walk[1], 60, 1.2), { exact: true, home: first.home })), back = noted(() => site(tiles, tier, { lat: first.at.lat, lon: first.at.lon }, { exact: true, home: first.home })), once = noted(() => site(tiles, tier, { lat: place[0], lon: place[1] }));
        assert.deepEqual(walk[2].home, first.home, 'home stays home');
        const met = compared(last, back);
        assert.equal(said(met), '', `${place}`);
        assert.ok(met.checked.shape > 20, `${met.checked.shape} vehicles and small things`);
        assert.equal(said(compared(once, back)), '', `${place}: he who comes back finds what he left`);
    }
});

test('home: what was made for him who arrived is there still, and nothing of the kind is made for each new spot', () => {
    const tiles = madePlace(...TOKYO, map), a = site(tiles, 'medium', { lat: TOKYO[0], lon: TOKYO[1] }), b = site(tiles, 'medium', away(a, 40), { exact: true, home: a.home });
    assert.deepEqual(b.stand, [0, 0], 'one stands where one stepped to');
    assert.ok(Number.isFinite(a.home.az) && Math.abs(a.home.side) === 1 && Number.isFinite(a.home.z) && a.home.dry === false && a.home.shore === false, JSON.stringify(a.home));
    assert.ok(Math.hypot(a.home.lat - a.at.lat, a.home.lon - a.at.lon) === 0 && Math.hypot(b.at.lat - a.at.lat, b.at.lon - a.at.lon) > 1e-4);
    const alone = site(tiles, 'medium', { lat: a.at.lat, lon: a.at.lon }, { exact: true });
    assert.equal(alone.home.az, null, 'a link to a spot arrives there, without a street picked for it');
    assert.deepEqual([alone.home.lat, alone.home.lon], [a.at.lat, a.at.lon]);
});

test('how large the place is, the map says once for a whole walk: signals neither come nor go where another name comes near', () => {
    const ask = (names, d) => {
        const tiles = madePlace(40.4, -3.7, { ...map, names }), a = site(tiles, 'medium', { lat: 40.4, lon: -3.7 });
        const b = site(tiles, 'medium', offsetToLatLon(a.at, d, 0), { exact: true, home: a.home });
        assert.equal(b.home.size, a.home.size);
        assert.equal(b.home.scale, a.home.scale);
        return [a, b].map((s) => s.town.blink > 0);
    };
    assert.deepEqual(ask([], 60), [true, true]);
    assert.deepEqual(ask([{ cls: 'village', x: -220, y: 0 }], 60), [false, false]);
    assert.deepEqual(ask([{ cls: 'village', x: -220, y: 0 }, { cls: 'city', x: 3040, y: 0 }], 60), [false, false], 'nearer than 3 km to the city now, but the walk began in the village');
    // The first tiles to come, all of them, those of another tier: one place, and houses of one height.
    const tiles = madePlace(40.4, -3.7, { ...map, names: [{ cls: 'suburb', x: 300, y: 0 }, { cls: 'city', x: 2900, y: 0 }] }), at = { lat: 40.4, lon: -3.7 };
    const seen = ['low', 'medium', 'high'].flatMap((tier) => [site(tiles, tier, at, { first: true }), site(tiles, tier, at)]).map((s) => [s.home.size, s.home.scale]);
    assert.ok(seen.every((v) => v[0] === 'city' && v[1] === seen[0][1]), JSON.stringify(seen));
    assert.deepEqual([site(tiles, 'medium', at, { as: { size: 'village', scale: 0.9 } }).home].map((h) => [h.size, h.scale]), [['village', 0.9]], 'as the first glimpse was');
});

test('the grids lie on the map: the same cells from any spot, and lots are cast by whole metres', () => {
    const frame = (e) => ({ cx: 0.88 + e / 3.2e7, cy: 0.39, mpp: 3.2e7 }), a = anchorOf(frame(0), 36), b = anchorOf(frame(37.31), 36), ring = [10, 5, 31.4, 7, 28, 40.2, 12, 33], move = ring.map((v, i) => (i % 2 ? v : v - 37.31));
    const cells = (w, r) => { const g = gridOf(w, 400, 0.5), out = new Set(); fillRings([r], g.n, g.cell, (i) => out.add(`${g.I + i % g.n},${g.J + Math.floor(i / g.n)}`), g.u, g.v); return [...out].sort(); };
    assert.ok(cells(a, ring).length > 1000);
    assert.deepEqual(cells(b, move), cells(a, ring));
    for (let i = 0; i < 400; i++) { const x = 90 * hash(i, 1), y = 90 * hash(i, 2); assert.equal(b.at(x - 37.31, y, 3), a.at(x, y, 3)); assert.ok(Math.abs(b.x(a.X(x)) - (x - 37.31)) < 1e-6); }
    const mean = Array.from({ length: 4000 }, (_, i) => hash(i, 7, 3)).reduce((s, v) => s + v, 0) / 4000;
    assert.ok(Math.abs(mean - 0.5) < 0.03);
});

test('soften: a kerb becomes a short even ramp, a plain stays what it is', () => {
    const n = 32, a = new Uint8Array(4 * n * n).map((_, i) => (i % 4 === 3 ? 77 : (i >> 2) % n < 16 ? 0 : 255));
    soften(a, n);
    const row = (y) => Array.from({ length: 8 }, (_, i) => a[4 * (y * n + 12 + i)]);
    for (const y of [0, 1, 15, 31]) assert.deepEqual(row(y), [0, 0, 28, 85, 170, 226, 255, 255], `row ${y}`);
    assert.ok(a.every((v, i) => i % 4 !== 3 || v === 77), 'the lamplight is left alone');
});
