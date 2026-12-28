// Pointing at the ground (js/geo/stepping.js) and where one can stand (js/geo/open-ground.js): on places made up in metres, from the street and from a height.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { buildSite, firstTiles, lacking, tilePlan } from '../js/geo/scenery.js';
import * as surf from '../js/geo/surf.js';
import { STEP_MAX, canStep, createHit, groundAt, hitGround, isOpen, latLonToOffset, leaveRoom, offsetToLatLon, standNear } from '../js/geo/stepping.js';
import { CELLS } from '../js/geo/flora.js';
import { madePlace, slab } from './helpers/made-place.mjs';
import { noted } from './helpers/steady.mjs';

const close = (a, b, tol, msg) => assert.ok(Math.abs(a - b) <= tol, `${msg ?? ''} expected ${b} ± ${tol}, got ${a}`);
const LAT = 48, LON = 11, EYE = [0, 0, 1.7], AIR = [0, 0, 90];
const site = (map, tier = 'medium', o = {}) => buildSite({ lat: LAT, lon: LON, tier, exact: true, ...madePlace(LAT, LON, map)(tier), ...o });
const at = (e, n, z, eye = EYE) => [e - eye[0], n - eye[1], z - eye[2]];
/** Where one lands who points at the ground at (e, n): the hit, and whether one may step there. */
const point = (open, e, n, eye = EYE) => { const h = createHit(), got = hitGround(open, eye, at(e, n, groundAt(open, e, n), eye), h); return got ? { ...h, may: canStep(open, eye, h) } : null; };

test('on a plain and on slopes the look meets the ground where it points, from the street and from 90 m up', () => {
    for (const slope of [0, 0.12, -0.3]) {
        const { open } = site({ up: (x) => 200 + slope * x }), z = (e) => slope * e;
        for (const [e, n] of [[3, 0], [-1.2, 1], [40, 30], [-70, 60], [0, -99], [-95, 10]]) {
            close(groundAt(open, e, n), z(e), 0.03, `the ground at ${e}, ${n}`);
            for (const eye of [EYE, AIR]) {
                const h = hitGround(open, eye, at(e, n, z(e), eye), createHit());
                if (slope && eye === EYE && z(e) > 1.5 * Math.abs(e) * Math.abs(slope)) continue;
                const far = Math.hypot(e, n), tol = eye === EYE ? 0.05 + 0.02 * far * far / 1.7 : 0.1;      // (a grazing look goes a long way for a little height)
                assert.ok(h && !h.wall, `${slope}: ${e}, ${n} from ${eye[2]} m`);
                close(Math.hypot(h.e - e, h.n - n), 0, Math.min(tol, 6), `${slope}: ${e}, ${n} from ${eye[2]} m`);
                close(h.z, z(h.e), 0.03);
                close(h.nx, -slope / Math.hypot(slope, 1), 0.02);
                assert.ok(h.nz > 0.9 && Math.abs(Math.hypot(h.nx, h.ny, h.nz) - 1) < 1e-6);
                close(h.dist, Math.hypot(h.e - eye[0], h.n - eye[1], h.z - eye[2]), 1e-3);
            }
        }
        const h = createHit();
        assert.equal(hitGround(open, EYE, [0.3, 0.2, 0.4], h), false, 'the sky');
        assert.equal(h.dist, Infinity);
        assert.equal(hitGround(open, EYE, [0, 1, slope ? 0.35 : 0.0001], h), false, 'over the edge of the map');
        assert.ok(hitGround(open, EYE, [0, 0, -1], h) && Math.hypot(h.e, h.n) < 1e-6, 'straight down');
    }
});

test('one steps 1 to 100 m; a house stops the look, with the way its wall faces; behind it one cannot see', () => {
    const { open } = site({ houses: [{ h: 9, ring: slab(-10, 20, 10, 30) }] });
    assert.ok(point(open, 0, 15).may && point(open, 30, -40).may && point(open, 0, 60, AIR).may);
    assert.equal(point(open, 0.5, 0.5).may, false, 'under one\'s feet');
    assert.equal(point(open, 80, 62, AIR).may, false, 'too far');
    assert.equal(STEP_MAX, 100);
    const wall = point(open, 0, 45);
    assert.ok(wall.wall && !wall.may);
    close(wall.n, 20, 0.7); close(wall.ny, -1, 0.05); close(wall.nx, 0, 0.2); assert.equal(wall.nz, 0);
    const roof = hitGround(open, AIR, at(0, 25, 9, AIR), createHit());
    assert.ok(roof.wall && roof.nz === 1, 'the roof from above is no ground');
    assert.ok(roof.z > 5 && roof.z <= 9.01, `between eaves and ridge: ${roof.z}`);
    assert.equal(canStep(open, EYE, { e: 0, n: 45, z: 0, wall: false }), false, 'a spot behind the house');
    assert.equal(canStep(open, [0, 0, 60], { e: 0, n: 45, z: 0, wall: false }), true, 'which one sees over the roof');
    for (const [e, n, may] of [[0, 25, false], [0, 19.8, false], [0, 18.6, true], [11.4, 25, true], [10.2, 25, false]]) assert.equal(isOpen(open, e, n), may, `${e}, ${n}`);
});

test('what is blocked has open ground beside it or not: the nearest spot, at most so far off', () => {
    const { open } = site({ houses: [{ h: 9, ring: slab(-10, 20, 10, 30) }] }), h = createHit();
    assert.ok(standNear(open, 5, 5, 2, h) && h.e === 5 && h.n === 5, 'itself, if one can stand there');
    assert.ok(standNear(open, 0, 21, 2.5, h) && h.n < 20 && h.n > 18.4 && Math.abs(h.e) < 0.4, `${h.e}, ${h.n}`);
    assert.ok(isOpen(open, h.e, h.n));
    assert.equal(standNear(open, 0, 25, 2, h), false);
    assert.equal(standNear(open, 400, 0, 2, h), false, 'off the map');
});

test('a look goes through a gateway and under a house on stilts, but nobody stands under it; its wall above stops the look', () => {
    // A row of houses with a gate through it, 4 m high.
    const { open } = site({ houses: [{ h: 14, ring: slab(-40, 20, -3, 30) }, { h: 14, ring: slab(3, 20, 40, 30) }, { h: 14, min: 4, ring: slab(-3, 20, 3, 30) }] });
    const through = point(open, 0, 45);
    assert.ok(!through.wall && through.may, 'the yard behind the gate');
    close(through.n, 45, 3);
    const under = point(open, 0, 25);
    assert.ok(!under.wall && !under.may, 'under the arch');
    const over = hitGround(open, EYE, at(0, 25, 8), createHit());
    assert.ok(over.wall && over.nz === 0, 'the wall over the arch');
    close(over.n, 20, 0.7);
    const above = hitGround(open, AIR, at(0, 25, 14, AIR), createHit());
    assert.ok(above.wall && Math.abs(above.z - 14) < 1e-6, 'its roof, from above');
    const soffit = hitGround(open, [0, 25, 1.7], [0.05, 0, 1], createHit());
    assert.ok(!soffit || soffit.wall, 'its underside');
});

test('yards: one with a way in or as wide as a square is open, a shut one is not', () => {
    const ring = (x, y, s, w) => ({ h: 15, ring: slab(x, y, x + s, y + s), holes: [slab(x + w, y + w, x + s - w, y + s - w).reduce((o, _, i, a) => (i % 2 ? o : [a[i], a[i + 1], ...o]), [])] });
    const { open } = site({ houses: [ring(20, 20, 40, 10), ring(-60, 20, 40, 10), ring(-95, -90, 80, 10)], streets: [{ cls: 'path', pts: [-40, 10, -40, 45] }] });
    assert.equal(isOpen(open, 40, 40), false, 'shut');
    assert.equal(isOpen(open, -40, 48), true, 'a path leads in');
    assert.equal(isOpen(open, -55, -50), true, 'a square');
    assert.equal(point(open, 40, 40, [0, 0, 90])?.may ?? false, false);
});

test('water is no ground; bridges, quays and piers over it are, and a wood\'s trees leave room between them', () => {
    const s = site({ water: [slab(20, -200, 60, 200)], streets: [{ cls: 'minor', pts: [-100, 0, 200, 0], bridge: true }], squares: [{ cls: 'pier', ring: slab(18, 40, 40, 46) }], green: [{ cls: 'wood', ring: slab(-100, 20, -20, 100) }] }), { open } = s;
    for (const [e, n, may, what] of [[40, 20, false, 'the river'], [40, 0, true, 'the bridge'], [30, 43, true, 'the pier'], [50, 43, false, 'off its end'], [70, 20, true, 'the far bank']]) assert.equal(isOpen(open, e, n), may, what);
    let trees = 0, free = 0, all = 0;
    for (let i = 0; i < s.flora.feet.length; i += 5) { const [x, y] = s.flora.feet.subarray(i, i + 2); if (Math.hypot(x, y) > 95) continue; trees++; assert.equal(isOpen(open, x, y), false, 'not in a trunk'); }
    for (let x = -95; x < -25; x += 1.3) for (let y = 25; y < 60; y += 1.3) { all++; free += isOpen(open, x, y); }
    assert.ok(trees > 30 && free > 0.7 * all, `${trees} trees, ${free} of ${all} spots`);
    // Under the crowns one sees the ground.
    const seen = Array.from({ length: 40 }, (_, i) => point(open, -30 - i, 40)).filter((p) => p && !p.wall).length;
    assert.ok(seen > 36, String(seen));
    assert.equal(s.flora.stems, undefined, 'what only this map needs does not travel');
    assert.equal(s.town?.walls, undefined);
});

test('hedges and garden walls stop the look and the foot, a fence the foot alone; lamps and benches have their place', () => {
    const houses = Array.from({ length: 24 }, (_, i) => ({ h: 7, ring: slab(-140 + i * 12, 12, -132 + i * 12, 22) })), s = site({ houses, streets: [{ cls: 'minor', pts: [-200, 3, 200, 3] }] }, 'high'), { open, town } = s;
    assert.ok(town.props.length > 9);
    for (let i = 0; i < town.props.length; i += 3) if (Math.hypot(town.props[i], town.props[i + 1]) < 100) assert.equal(isOpen(open, town.props[i], town.props[i + 1]), false);
    assert.ok(town.hedges.length > 0);
    for (let i = 0; i < town.hedges.length; i += 7) {
        const [ax, ay, bx, by, lo] = town.hedges.slice(i, i + 5), x = (ax + bx) / 2, y = (ay + by) / 2;
        if (Math.hypot(x, y) > 60 || Math.hypot(x, y) < 3) continue;
        assert.equal(isOpen(open, x, y), false, 'not in a hedge');
        const h = hitGround(open, [x, y - 6, lo + 1.7], [0, 6, -1.1], createHit());
        assert.ok(h.wall && Math.abs(h.n - y) < 1.2, `the look stops at it: ${h.n} for ${y}`);
    }
});

test('on a slope a hedge is as high in the map as it is drawn, level from end to end, leaves and all; and one keeps a step off them', () => {
    const houses = Array.from({ length: 24 }, (_, i) => ({ h: 7, ring: slab(-140 + i * 12, 12, -132 + i * 12, 22) })), s = site({ houses, streets: [{ cls: 'minor', pts: [-200, 3, 200, 3] }], up: (x) => 100 + 0.14 * x }, 'high'), { open, town: { hedges } } = s, { n, cell, u, v, top } = open;
    let seen = 0, rise = 0;
    for (let i = 0; i < hedges.length; i += 7) {
        const [ax, ay, bx, by, , hi] = hedges.slice(i, i + 6);
        if (Math.hypot(ax, ay) > 70 || Math.hypot(bx, by) > 70) continue;
        rise = Math.max(rise, Math.abs(groundAt(open, ax, ay) - groundAt(open, bx, by)));
        for (const t of [0.3, 0.5, 0.7]) {
            const x = ax + (bx - ax) * t, y = ay + (by - ay) * t;
            close(top[Math.floor(y / cell + v) * n + Math.floor(x / cell + u)], hi + 0.3, 0.02, `${t} along it`);
            // (Its sides are some 0.34 m from its middle.)
            for (const d of [-0.9, 0.9]) assert.equal(isOpen(open, x, y + d), false, `half a metre from its leaves (${d})`);
            seen++;
        }
    }
    assert.ok(seen > 5 && rise > 0.7, `${seen} spots, ${rise.toFixed(2)} m from end to end`);
});

test('nobody lands with his face against a wall: the spot is drawn back toward him, as far as it takes; where he points close by, it is that very spot', () => {
    const { open } = site({ houses: [{ h: 9, ring: slab(-40, 20, 40, 30) }] }), before = (h, x, y) => { const w = createHit(); return hitGround(open, [h.e, h.n, h.z + 1.7], [x, y, 0], w, 9) && w.wall ? w.dist : 9; };
    const go = (e, n, x = 0, y = 1, eye = EYE) => { const h = createHit(); assert.ok(standNear(open, e, n, 2, h)); const far = before(h, x, y), was = [h.e, h.n]; return { h, was, far, moved: leaveRoom(open, eye, x, y, h) }; };
    const foot = go(3, 19.9);
    assert.ok(foot.far < 1.3 && foot.moved);
    assert.ok(before(foot.h, 0, 1) > 2.5 && before(foot.h, 0, 1) < 3.2, `${before(foot.h, 0, 1)} m to the wall`);
    close(foot.h.e / foot.h.n, foot.was[0] / foot.was[1], 0.01, 'on the line to him');
    close(foot.h.z, groundAt(open, foot.h.e, foot.h.n), 1e-9);
    assert.ok(canStep(open, EYE, foot.h));
    // He looks along the wall, or away from it: there is nothing in his way.
    for (const [x, y] of [[1, 0], [0, -1]]) assert.equal(go(3, 19, x, y).moved, false);
    assert.equal(go(3, 10).moved, false, 'in the open');
    assert.equal(go(1, 19.2, 0, 1, [0, 16, 1.7]).moved, false, 'three metres off he means it');
    const near = go(0, 19.2, 0, 1, [0, 14.4, 1.7]);
    assert.ok(near.h.n >= 14.4 + 1.9 && near.h.n < near.was[1], 'and he always gets somewhere');
    // From over the roofs there is no wall before him.
    assert.equal(go(3, 19, 0, 1, [0, 0, 40]).moved, false);
});

test('an address that leads into a house, or out on the river, opens on the nearest way; one that leads to open ground opens there', () => {
    const ring = (x, y, s, w) => ({ h: 15, ring: slab(x, y, x + s, y + s), holes: [slab(x + w, y + w, x + s - w, y + s - w).reduce((o, _, i, a) => (i % 2 ? o : [a[i], a[i + 1], ...o]), [])] });
    const block = { houses: [ring(-20, -20, 40, 14)], streets: [{ cls: 'minor', pts: [-200, 27, 200, 27] }, { cls: 'minor', pts: [-200, -60, 200, -60] }] }, where = (s) => latLonToOffset({ lat: LAT, lon: LON }, s.at.lat, s.at.lon, [0, 0]);
    const build = (lat, lon, map, o) => buildSite({ lat, lon, tier: 'medium', exact: true, ...madePlace(LAT, LON, map)('medium', { lat, lon }), ...o }), spot = (e, n) => offsetToLatLon({ lat: LAT, lon: LON }, e, n);
    const shut = spot(0, 12), s = build(shut.lat, shut.lon, block), [e, n] = where(s);
    assert.ok(isOpen(s.open, 0, 0) && Math.abs(e) < 2 && n > 22 && n < 31, `out in the street before the house, not in its yard: ${e}, ${n}`);
    assert.deepEqual([s.home.lat, s.home.lon], [s.at.lat, s.at.lon], 'that is where he stands, and where he begins to walk');
    // The neighbourhood and the whole place agree.
    const first = build(shut.lat, shut.lon, block, { first: true });
    assert.deepEqual(build(shut.lat, shut.lon, block, { stand: first.stand }).at, first.at);
    const river = { water: [slab(-30, -2000, 60, 2000)], streets: [{ cls: 'minor', pts: [-45, -300, -45, 300] }] }, wet = build(LAT, LON, river);
    assert.ok(isOpen(wet.open, 0, 0) && where(wet)[0] < -30 && where(wet)[0] > -50, `${where(wet)}`);
    // Nobody is moved who stands well, however near a wall; nor he who has just taken a step.
    const by = spot(0, 21.2);
    assert.deepEqual(where(build(by.lat, by.lon, block)).map((x) => +x.toFixed(3)), [0, 21.2]);
    assert.deepEqual(where(build(shut.lat, shut.lon, block, { home: s.home })).map((x) => +x.toFixed(3)), [0, 12]);
    // As much of a walk's beginning as an address keeps does for the rest of it.
    const far = spot(0, 60), { lat, lon, az, side } = s.home, link = build(far.lat, far.lon, block, { home: { lat, lon, az, side } });
    assert.deepEqual([link.home.lat, link.home.az, typeof link.home.dry, link.home.judged?.length], [lat, az, 'boolean', 2]);
});

test('what could not be had: near by it is a place without its streets, farther off only the next stretch; a walker has something to lose, who arrives has not', () => {
    const at = [52.515, 13.36], plan = (gone) => { const p = tilePlan(...at, 'medium'); for (const t of p.vec) t.layers = {}; for (const t of p.dem) t.data = []; gone(p); return p; }, near = (p) => p.vec.filter((t) => firstTiles(p, ...at).has(t));
    const said = (gone, walking) => lacking(plan(gone), ...at, 'medium', walking), lose = (list) => { for (const t of list) { delete t.layers; delete t.data; } };
    assert.deepEqual([said(() => {}, false), said(() => {}, true)], [[], []]);
    // A column of tiles a kilometre and more off, as after a step without a network.
    const x1 = Math.max(...tilePlan(...at, 'medium').vec.map((t) => t.x)), column = (p) => lose(p.vec.filter((t) => t.x === x1));
    assert.deepEqual([said(column, false), said(column, true)], [['stretch'], ['stretch']]);
    const one = (p) => lose(near(p).slice(-1));
    assert.deepEqual([said(one, false), said(one, true)], [[], ['map']]);
    assert.deepEqual(said((p) => lose(p.vec), false), ['map']);
    assert.deepEqual(said((p) => { lose(p.vec); lose(p.dem); }, true), ['map', 'terrain']);
    // (Of the coarse heights, 100 km a tile, he stands in one: that has the hills all round. Its neighbour begins where the last place saw nothing either.)
    const far = (p) => p.dem.filter((t) => t.z === 8), his = (t) => t.x === Math.floor((at[1] + 180) / 360 * 256) && t.y === 83, coarse = tilePlan(...at, 'medium');
    assert.equal(far(coarse).filter(his).length, 1);
    assert.deepEqual([said((p) => lose(far(p).filter(his)), true), said((p) => lose(far(p).filter((t) => !his(t))), true)], [['terrain'], ['stretch']]);
    // Nothing there is an answer.
    assert.deepEqual(said((p) => { lose(p.vec); for (const t of p.vec) t.none = true; }, true), []);
});

/** The cells one can stand on within r metres: visit(east, north, height of the ground). */
const openCells = ({ n, cell, u, v, ok, z }, r, visit) => { for (let k = 0; k < n * n; k++) { const x = (k % n + 0.5 - u) * cell, y = (Math.floor(k / n) + 0.5 - v) * cell; if (ok[k] && Math.hypot(x, y) < r) visit(x, y, z[k], k); } };

test('on a hillside nobody stands in a balcony or an awning, whose undersides are at his chest where the ground is higher', () => {
    const houses = Array.from({ length: 40 }, (_, i) => ({ h: 11 + i % 7, ring: slab(-70 + (i % 8) * 18, -60 + Math.floor(i / 8) * 26, -58 + (i % 8) * 18, -48 + Math.floor(i / 8) * 26) }));
    const map = { houses, streets: [0, 1, 2, 3].map((j) => ({ cls: 'secondary', pts: [-90, -41 + 26 * j, 90, -41 + 26 * j] })), up: (x, y) => 200 + 0.3 * x + 0.35 * y };
    for (const [lat, lon] of [[21.03, 105.85], [13.75, 100.5]]) {
        const q = noted(() => buildSite({ lat, lon, tier: 'medium', exact: true, ...madePlace(lat, lon, map)('medium') })), { open } = q.site;
        const boxes = q.made.filter((b) => b.kind === 'box' && Math.hypot(b.at[0], b.at[1]) < 70), inWay = (test) => { let n = 0; test((x, y, z) => { if (boxes.some(({ at: [X, Y, z0], flat: [hx, hy, ux, uy], tall: [h] }) => z0 < z + 1.75 && z0 + h > z + 0.5 && Math.abs((x - X) * ux + (y - Y) * uy) < hx + 0.15 && Math.abs((y - Y) * ux - (x - X) * uy) < hy + 0.15)) n++; }); return n; };
        assert.equal(inWay((visit) => openCells(open, 60, visit)), 0);
        // (There are such: a metre or so off the walls, where one could stand if nothing hung there.)
        const off = (x, y) => Math.min(...houses.map(({ ring: [x0, y0, x1, , , y1] }) => Math.hypot(Math.max(x0 - x, 0, x - x1), Math.max(y0 - y, 0, y - y1))));
        assert.ok(inWay((visit) => openCells({ ...open, ok: open.ok.map(() => 1) }, 60, (x, y, z) => { if (off(x, y) > 0.9 && off(x, y) < 1.4) visit(x, y, z); })) > 12);
    }
});

test('nobody has the leaves of a small tree in his face, and under the tall ones one can stand', () => {
    const s = site({ green: [{ cls: 'orchard', ring: slab(-60, -60, 0, 60) }, { cls: 'park', ring: slab(0, -60, 60, 60) }], seen: () => [60, 92, 48] }), { open, flora: { cards: C, feet } } = s, leaves = [];
    for (let i = 0; i < C.n; i++) if (Math.hypot(C.pos[3 * i], C.pos[3 * i + 1]) < 50 && !/^(grass|seeds|flowers|weed|litter|petals|ivy)$/.test(CELLS[C.look[4 * i]].name)) leaves.push(C.pos.subarray(3 * i, 3 * i + 3));
    let cells = 0, among = 0, under = 0;
    openCells(open, 45, (x, y, z) => { cells++; if (leaves.some((l) => Math.hypot(l[0] - x, l[1] - y, l[2] - z - 1.7) < 0.5)) among++; for (let i = 0; i < feet.length; i += 5) if (feet[i + 4] > 8 && Math.hypot(feet[i] - x, feet[i + 1] - y) < 0.7 * feet[i + 3]) { under++; break; } });
    assert.ok(cells > 3000 && among <= cells / 2000, `${among} of ${cells} among leaves`);
    assert.ok(under > 300, `${under} under a crown`);
});

test('over the eaves of a pitched roof one sees the ground behind the house, not through its ridge', () => {
    // (Tyrol: broad roofs of 22 degrees or so on every house.)
    const lat = 47.2, lon = 11.4, s = buildSite({ lat, lon, tier: 'medium', exact: true, ...madePlace(lat, lon, { houses: Array.from({ length: 9 }, (_, i) => ({ h: 8, ring: slab(-76 + i * 18, 20, -64 + i * 18, 30) })) })('medium') }), { open } = s, { n, cell, u, v, top } = open;
    const high = (e, y) => top[Math.floor(y / cell + v) * n + Math.floor(e / cell + u)], rows = Array.from({ length: 9 }, (_, i) => [20.4, 25, 29.6].map((y) => high(-70 + i * 18, y)));
    const roofs = rows.filter(([a, b, c]) => b > a + 0.8 && b > c + 0.8);
    assert.ok(roofs.length > 2, JSON.stringify(rows));
    for (const [a, b] of roofs) { assert.ok(b < 8.2 && a > 3); }
});

test('on a beach one stands on dry sand, not where the waves run up, nor in the sea', () => {
    const map = { sea: [slab(30, -3000, 4000, 3000)], sand: [slab(-20, -3000, 30, 3000)], up: (x) => Math.max(0, 0.05 * (30 - x)), seen: (x) => (x > 30 ? [24, 44, 77] : x > -20 ? [200, 180, 140] : [70, 100, 60]) }, s = site(map, 'medium', { surf });
    assert.ok(s.coast, 'waves come here');
    assert.equal(s.home.shore, true);
    for (const [e, may] of [[0, true], [10, true], [27, false], [45, false], [90, false]]) assert.equal(isOpen(s.open, e, 0), may, `${e} m, the sea begins at 30`);
    const h = point(s.open, 60, 10, AIR);
    assert.ok(h && !h.may);
    close(h.z, s.coast.level, 0.3, 'the look ends on the water, not under it');
    // A step along the shore finds the same sea, whatever it would have said by itself.
    const heard = [], ask = { ...surf, coastOf: (o) => { heard.push(o.was); return surf.coastOf(o); } };
    site(map, 'medium', { surf: ask, home: s.home });
    assert.deepEqual(heard, [true]);
});

test('the site brings its map along: 104 m each way, under a megabyte', () => {
    for (const lat of [0, 48, 64.4]) {
        const { open } = buildSite({ lat, lon: LON, tier: 'low', exact: true, ...madePlace(lat, LON, {})('low') });
        assert.ok(open.z instanceof Float32Array && open.top instanceof Float32Array && open.ok instanceof Uint8Array && open.hang instanceof Float32Array);
        assert.ok(open.z.byteLength + open.top.byteLength + open.ok.byteLength + open.hang.byteLength < 1e6);
        assert.ok(open.cell < 0.66 && Math.min(open.u, open.n - open.u, open.v, open.n - open.v) * open.cell > 104, `${lat}: ${open.cell}`);
        for (const [e, n] of [[103, 0], [0, -103], [-103, 103]]) assert.ok(isOpen(open, e, n));
    }
});

test('a look costs microseconds, and leaves nothing behind', () => {
    const { open } = site({ houses: Array.from({ length: 60 }, (_, i) => ({ h: 9, ring: slab(-90 + (i % 10) * 18, -90 + Math.floor(i / 10) * 30, -82 + (i % 10) * 18, -80 + Math.floor(i / 10) * 30) })) }), h = createHit(), dir = new Float64Array(3);
    const run = (n) => { const t = performance.now(); for (let i = 0; i < n; i++) { const a = i * 2.39996, d = 2 + (i % 99); dir[0] = Math.sin(a) * d; dir[1] = Math.cos(a) * d; const eye = i % 2 ? EYE : AIR; dir[2] = -eye[2]; hitGround(open, eye, dir, h); } return (performance.now() - t) / n; };
    run(4000);
    const ms = Math.min(run(4000), run(4000), run(4000));
    assert.ok(ms < 0.05, `${ms.toFixed(4)} ms`);
    const src = fs.readFileSync(new URL('../js/geo/stepping.js', import.meta.url), 'utf8').replace(/\/\*[\s\S]*?\*\/|\/\/.*/g, ''), body = src.slice(src.indexOf('export function hitGround'), src.indexOf('const look = new Float64Array'));
    assert.ok(body.length > 2000 && !/\bnew |=>|\.\.\.|[=(,] \[|return \{/.test(body), 'no arrays, objects or closures made in a call');
});

test('metres to a place on Earth and back: a site built there has that spot in its middle', () => {
    const o = [0, 0];
    for (const at of [{ lat: 35.66, lon: 139.7 }, { lat: -33.89, lon: 151.28 }, { lat: 64.15, lon: -21.94 }, { lat: 0, lon: 179.9999 }]) for (const [e, n] of [[0, 0], [30, -40], [-99, 5]]) {
        const p = offsetToLatLon(at, e, n);
        latLonToOffset(at, p.lat, p.lon, o);
        close(o[0], e, 1e-5); close(o[1], n, 1e-5);
        assert.ok(p.lon >= -180 && p.lon < 180);
    }
    const map = { houses: [{ h: 9, ring: slab(30, 40, 50, 60) }], up: () => 5 }, a = site(map), b = site(map, 'medium', { ...offsetToLatLon(a.at, 25, 30), home: a.home });
    const east = (s) => { let m = Infinity; const E = s.buildings.edges; for (let i = 0; i < E.length; i += 5) m = Math.min(m, E[i]); return m; };
    close(east(a) - east(b), 25, 1e-4);
    assert.equal(a.at.mpp, b.at.mpp, 'one scale for a whole walk');
});
