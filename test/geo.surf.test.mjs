// Waves and the shores they break on (js/geo/waves.js, js/geo/surf.js), and that the sea's shader reckons as they do.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { windSea, swellAt, depthAt, breaksAt, arrival, runUp, seaState, trainOf, fetchByte, fetchM, FETCH_N, WINDS, SWELLS, TRAINS_MOST } from '../js/geo/waves.js';
import { coastOf, waterMesh, shoreTexels, laceTile, SHORE_N, SHORE_M, SHORE_WARP, WORTH } from '../js/geo/surf.js';
import { fillRings, boxBlur, toHalf, openWater, buildSite, tilePlan, firstTiles, SECTORS } from '../js/geo/scenery.js';
import { anchorOf } from '../js/geo/anchor.js';
import * as surf from '../js/geo/surf.js';
import { offsetToLatLon } from '../js/geo/stepping.js';
import { madePlace } from './helpers/made-place.mjs';
import { soundScene } from '../js/app/sound.js';
import { mixFor } from '../js/audio/soundscape.js';

const near = (a, b, e, m) => assert.ok(Math.abs(a - b) <= e, `${m}: ${a} against ${b}`);
const box = (x0, y0, x1, y1) => [x0, y0, x1, y0, x1, y1, x0, y1];

test('a wind raises the waves it has room for: 0.0246 U² at sea, ripples in a harbour', () => {
    for (const U of [4, 6]) near(windSea(U, 1e6)[0], 0.0246 * U * U, 0.002 * U * U, `grown sea at ${U} m/s`);
    near(windSea(10, 1e5)[0], 1.6, 0.2, '100 km at 10 m/s');
    near(windSea(10, 1e5)[1], 6.2, 0.4, 'and its period');
    assert.ok(windSea(10, 800)[0] < 0.16 && windSea(10, 100)[0] < 0.06, 'a harbour, a canal');
    assert.deepEqual(windSea(0, 1e5), [0, 1]);
    for (const [U, F] of [[3, 2e4], [8, 5e4], [20, 1e5]]) assert.ok(windSea(U, 2 * F)[0] >= windSea(U, F)[0] && windSea(1.2 * U, F)[0] > windSea(U, F)[0]);
    // (No half day lets a gale over an ocean grow all its waves.)
    assert.ok(windSea(20, 1e6)[0] < 0.8 * 0.0246 * 400);
});

test('swell: every day on an ocean coast, 8 to 12 s, hardly any in the Baltic; the same moment has the same sea', () => {
    for (let d = 0; d < 60; d++) {
        const t = Date.UTC(2026, 3, 1) + d * 864e5 / 2, [h, s] = swellAt(-33.89, 151.28, t);
        assert.ok(h > 0.5 && h < 4 && s > 7.9 && s < 12.2, `Bondi ${h} m, ${s} s`);
        assert.ok(swellAt(54.4, 18.6, t)[0] < 0.3, 'Gdansk');
        assert.deepEqual(swellAt(-33.89, 151.28, t), [h, s]);
        near(swellAt(-33.89, 151.28, t + 36e5)[0], h, 0.12, 'no jump from hour to hour');
    }
});

test('near the shore a wave slows down with the root of the depth and breaks in water 1.3 times as deep as it is high', () => {
    for (const H of [0.3, 1, 2.5]) near(depthAt(breaksAt(H)), 1.3 * H, 1e-9, `${H} m`);
    for (const d of [10, 60, 200]) {
        let s = 0;
        for (let x = d / 4e4; x < d; x += d / 2e4) s += d / 2e4 / Math.sqrt(9.81 * depthAt(x + 3));
        near(arrival(d), s, 0.02 * s, `the way in from ${d} m`);
    }
    assert.ok(runUp(1, 9) > 8 && runUp(1, 9) < 15 && runUp(0.2, 3) < 2.5, 'how far it runs up the sand');
});

test('the trains out at sea: 1.56 T² long, 1.56 T fast, with the wind, and together as high as the sea is', () => {
    const s = { swell: 1.5, wind: 1, ts: 10, tw: 5 }, o = [0, 0, 0, 0];
    let swell = 0, wind = 0;
    for (let i = 0; i < TRAINS_MOST; i++) {
        trainOf(i, s, 180, 90, o);
        const k = Math.hypot(o[0], o[1]), T = 2 * Math.PI / o[2];
        near(2 * Math.PI / k, 1.56 * T * T, 1e-6, 'length');
        near(o[2] / k, 1.56 * T, 1e-6, 'speed');
        if (i < SWELLS) { swell += o[3] ** 2 / 2; assert.ok(o[1] > 0.9 * k, 'from the south, to the north'); } else { wind += o[3] ** 2 / 2; assert.ok(o[0] < -0.5 * k, 'an east wind drives them west'); }
    }
    near(4 * Math.sqrt(swell), 1.5, 0.08, 'swell');
    near(4 * Math.sqrt(wind), 1, 0.05, 'wind sea');
});

/** A shore along y = 0, the sea to the south, 5 km of map; past it the sea goes on south, `land` says where it is dry. */
function site({ water = [Object.assign([box(-3000, -3000, 3000, 0)], { cls: 'ocean' })], shore = [[-3000, 0, 3000, 0]], sand = [[box(-900, 0, 900, 60)]], roads = [], buildings = [], dry = (e, n) => n > 0, high = 8, lat = 40, lon = -30, was, first, w } = {}) {
    return coastOf({
        map: { water, shore, sand, rock: [], roads, buildings }, was, first, w, elev: (e, n) => (dry(e, n) ? high : 0), colour: (e, n, c) => { const d = dry(e, n); c[0] = d ? 90 : 20; c[1] = d ? 110 : 50; c[2] = d ? 60 : 90; },
        rect: [-3000, -3000, 3000, 3000], fill: fillRings, blur: boxBlur, lat, lon,
    });
}
const FAR = (c, k) => Math.max(...c.near.map((o) => fetchM(c.fetch[k * FETCH_N * FETCH_N + o])));

test('the shore map: how far, which way, and what the shore is made of', () => {
    const c = site();
    for (const [x, y] of [[0, -3], [120, -40], [-300, -200], [0, 25], [600, 12]]) near(c.at(x, y), -y, 0.6 + 0.02 * Math.abs(y), `${x}, ${y}`);
    // A shore that runs aslant is as straight on the stretched map: no water behind the waterline, no land before it.
    const slope = site({ water: [Object.assign([[-3000, -3000, 3000, -3000, 3000, 1530, -3000, -1470]], { cls: 'ocean' })], shore: [[-3000, -1470, 3000, 1530]], sand: [], dry: (e, n) => n > 0.5 * e + 30 });
    for (let x = -300; x < 300; x += 7) for (const q of [-9, -5, -2.5, 2.5, 5, 9]) near(slope.at(x + q * 0.4472, 0.5 * x + 30 - q * 0.8944), q, 0.7 + 0.01 * Math.abs(x), `${q} m off the shore at ${x}`);
    assert.ok(c.sandAt(0, -20) > 0.95 && c.sandAt(1800, -20) < 0.05, 'the beach ends where the map ends it');
    const o = (SHORE_N / 2 - 40) * SHORE_N + SHORE_N / 2;
    near(c.gy[o], -1, 0.02, 'out to sea is south');
    // A beach goes down evenly into the water; under it the ground is lower; far inland and off the map nothing is touched.
    for (let y = 1; y < 16; y++) assert.ok(c.shape(0, y) > c.shape(0, y - 1) && c.shape(0, y) < 0.09 * y + 0.01, `${y} m up the beach`);
    for (const y of [-4, -30, -400]) assert.ok(c.shape(0, y) < -0.2 && c.shape(0, y) >= -2);
    assert.equal(c.shape(0, 900), 8);
    assert.equal(c.shape(5000, -5000), 0);
    const t = shoreTexels(c, toHalf);
    assert.equal(t.length, 4 * SHORE_N * SHORE_N);
});

test('the wind raises waves on the shore it blows to, not on the one it leaves; the swell comes from the open side', () => {
    const c = site(), out = new Uint8Array(4 * FETCH_N * FETCH_N), sw = swellAt(40, -30, 0);
    near(((c.from - 180 + 540) % 360) - 180, 0, 50, 'swell from the south');
    assert.ok(FAR(c, WINDS / 2) > 8e4 && FAR(c, 0) < 1500, `${FAR(c, WINDS / 2)} m of sea to the south, ${FAR(c, 0)} to the north`);
    const on = seaState(c, { windMs: 10, windDeg: 180 }, [0, 9], out), off = seaState(c, { windMs: 10, windDeg: 0 }, [0, 9], out);
    assert.ok(on.hs > 1.2 && off.hs < 0.25, `${on.hs} and ${off.hs} m`);
    near(on.t, windSea(10, 1.2e5)[1], 0.8, 'the wind sea has its own period');
    const both = seaState(c, { windMs: 2, windDeg: 0 }, sw, out);
    near(both.t, sw[1], 0.4, 'and the swell its own');
    near(fetchM(fetchByte(12000)), 12000, 400, 'a byte is enough for that');
});

test('no waves in a harbour, on a pond or up a river; a pier is no water', () => {
    assert.equal(site({ water: [Object.assign([box(-60, -60, 60, 0)], { cls: 'pond' })] }), null);
    assert.equal(site({ water: [Object.assign([box(-60, -60, 60, 0)], { cls: 'lake' })] }), null);
    const basin = box(-300, -400, 300, 0), closed = site({ water: [Object.assign([basin], { cls: 'ocean' })], shore: [[...basin, basin[0], basin[1]]], dry: (e, n) => !(Math.abs(e) < 300 && n < 0 && n > -400) });
    assert.equal(closed, null, 'and nothing is left of a sea there, neither in the ground nor on the water');
    const pier = site({ roads: [{ rings: [box(-8, -200, 8, 10)], cls: 'pier', half: 6, line: null }] });
    assert.ok(pier.at(0, -100) < 0 && pier.at(60, -100) > 30);
    const tile = (cls, w) => [{ layers: { water: [{ tags: { class: cls }, rings: [box(0, 0, w, w)] }] } }];
    assert.ok(openWater(tile('ocean', 0.1)) && openWater(tile('lake', 0.4)) && !openWater(tile('lake', 0.05)) && !openWater(tile('river', 1)) && !openWater([{}]));
});

/** Open sea to the south; a mole of 14 m from (0, 0) out to (0, -500) and on west shuts a harbour in. */
const MOLE = () => {
    const land = [-2000, 0, -900, 0, -900, -500, 0, -500, 0, 0, 3000, 0], sea = [-3000, -3000, 3000, -3000, 3000, 0, 14, 0, 14, -514, -914, -514, -914, 0, -3000, 0], basin = box(-900, -500, 0, 0);
    return { water: [Object.assign([sea], { cls: 'ocean' }), Object.assign([basin], { cls: 'ocean' })], shore: [[3000, 0, 14, 0, 14, -514, -914, -514, -914, 0, -3000, 0], [...basin, basin[0], basin[1]]], sand: [], dry: (e, n) => n > 0 || (n > -514 && e > -914 && e < 14 && !(e > -900 && e < 0 && n > -500 && n < 0)), land };
};

test('waves worth the name: a basin beside an open shore keeps its ground, its quays and its mirror', () => {
    const c = site(MOLE());
    assert.ok(c, 'outside there is a sea');
    for (const [e, n] of [[-400, -250], [-700, -150], [-200, -300]]) { assert.ok(c.open(e, n) < 0.05, `${e}, ${n}: ${c.open(e, n)}`); assert.equal(c.shape(e, n), 0); assert.equal(c.spray(e, n + 8), 0); }
    assert.ok(c.open(400, -300) > 0.95 && c.shape(400, -300) < -1.5);
    // The first glimpse knows less of the land around than the whole place: what it found holds unless it was plainly wrong.
    assert.ok(WORTH > 0.25 && WORTH < 0.45);
    const lake = (w) => ({ water: [Object.assign([box(-3000, -w, 3000, 0)], { cls: 'lake' })], shore: [[-3000, 0, 3000, 0], [3000, -w, -3000, -w]], sand: [], dry: (e, n) => n > 0 || n < -w || Math.abs(e) > 5e4, lat: 47, lon: 8 });
    assert.equal(site(lake(600)), null, 'a narrow lake');
    const w = [4000, 6000, 9000, 14000, 2e4, 3e4, 5e4, 8e4].find((x) => site({ ...lake(x), water: [Object.assign([box(-3000, -3000, 3000, 0)], { cls: 'lake' })] }));
    assert.ok(w > 4000 && w <= 5e4, `a great one: ${w} m`);
});

test('a sea does not come and go with a step: its cells lie on the map, and whether waves come is asked where one arrives and a good way off', async () => {
    const MPP = Math.cos(40 * Math.PI / 180) * 2 * Math.PI * 6378137, move = (r, x, y) => r.map((v, i) => v - (i % 2 ? y : x)), mole = MOLE();
    const from = (x, y) => site({ sand: [], w: anchorOf({ cx: (1e6 + x) / MPP, cy: (4e6 - y) / MPP, mpp: MPP }, 40, -x, -y), water: mole.water.map((q) => Object.assign([move(q[0], x, y)], { cls: 'ocean' })), shore: mole.shore.map((r) => move(r, x, y)), dry: (e, n) => mole.dry(e + x, n + y) });
    const sea = (c) => seaState(c, { windMs: 8, windDeg: 200 }, swellAt(40, -30, 0), new Uint8Array(4 * FETCH_N * FETCH_N)), a = from(200, 10), A = sea(a);
    for (const [x, y] of [[222, 31], [263, -9]]) {
        const b = from(x, y), B = sea(b);
        near(B.hs, A.hs, 0.02 * A.hs, `${x}, ${y}: height`);
        near(b.from, a.from, 4, 'the swell\'s way');
        for (let e = -1200; e <= 1400; e += 50) for (let n = -1400; n <= 100; n += 50) near(b.open(e - x, n - y), a.open(e - 200, n - 10), 0.27, `${x}, ${y}: the sea's share at ${e}, ${n}`);
    }
    // Behind the mole, 464 m from the open shore on either side: none. A step brings that nearer than 400 m.
    const lat = 40, lon = -30, tiles = madePlace(lat, lon, { sea: mole.water.map((q) => q[0]), up: (e, n) => (mole.dry(e, n) ? 8 : 0), seen: (e, n) => (mole.dry(e, n) ? [90, 110, 60] : [20, 50, 90]), streets: [{ cls: 'minor', pts: [-1500, 12, 1500, 12] }] });
    const at = (x, y, home) => { const q = offsetToLatLon({ lat, lon }, x, y); return buildSite({ ...q, tier: 'low', ...tiles('low', q), surf, exact: true, home }); };
    const home = at(-450, 12, null);
    assert.equal(home.shore, false);
    assert.equal(at(-350, 12, null).shore, true, 'he who arrives there has them');
    const near1 = at(-350, 12, home.home), off = at(-180, 12, near1.home), back = at(-300, 12, off.home), again = at(-440, 12, back.home);
    assert.deepEqual([near1.shore, off.shore, back.shore, again.shore], [false, true, true, true]);
    assert.deepEqual([near1.home.judged, back.home.judged], [home.home.judged, off.home.judged], 'asked again only some 250 m on');
});

test('a bank or a quay goes down evenly to the line and into the water: no mesh, however coarse, makes steps of it', () => {
    for (const high of [0.4, 2.4, 8]) for (const e of [40, 150]) {
        const c = site({ sand: [], high }), wide = Math.min(0.12 * e, 1.5 + 0.08 * e), at = (y) => c.shape(e, y);
        assert.ok(Math.abs(at(0)) < (high > 3 ? 9 : 0.35) && at(-2 * wide) < -0.7 && at(1.4 * wide) > 0.7, `${high} m: ${at(0)}, ${at(-2 * wide)}, ${at(1.4 * wide)}`);
        if (high > 3) continue;                          // (a cliff stands to the line)
        let most = 0;
        for (let y = -2 * wide; y < 2 * wide; y += wide / 20) most = Math.max(most, Math.abs(at(y + wide / 20) - at(y)));
        assert.ok(most < 0.12 * Math.max(high, 1.1), `${high} m: a step of ${most} m`);
        for (let y = 0.5; y < 2 * wide; y += 0.5) assert.ok(at(y) > at(0) - 0.05, 'land over the water');
    }
});

test('what is paved in the water stays: a quay is shore, a pier stands in the sea, a bridge goes over it', () => {
    const paved = (cls, more) => [{ rings: [box(-60, -45, 60, 5)], cls, half: 6, line: null, foot: true, ...more }], q = site({ sand: [], roads: paved('path') });
    assert.ok(q.at(0, -20) < -15 && q.at(0, -60) > 10 && q.shape(0, -20) > 0.7, `${q.at(0, -20)} m from the line, ${q.shape(0, -20)} m high`);
    assert.ok(site({ sand: [], roads: paved('path', { bridge: true }) }).at(0, -20) > 15 && site({ sand: [], roads: paved('bridge') }).at(0, -20) > 15);
    // Whether a house stands out there says whether the sea may do without a look at the shadows.
    const house = (y) => [{ rings: [box(100, y, 120, y + 10)] }];
    assert.ok(site({ buildings: house(40) }).free && !site({ buildings: house(-200) }).free);
});

test('on the beach stands no lamp of ours, and no roof comes down with the shore', () => {
    const lat = -33.8915, lon = 151.2772, plan = tilePlan(lat, lon, 'low'), z = 2 ** 14, my = (0.5 - Math.log((1 + Math.sin(lat * Math.PI / 180)) / (1 - Math.sin(lat * Math.PI / 180))) / (4 * Math.PI)) * z, mx = (lon + 180) / 360 * z, k = z / (Math.cos(lat * Math.PI / 180) * 2 * Math.PI * 6378137);
    const ring = (t, r) => r.map((v, i) => (i % 2 ? my - v * k - t.y : mx + v * k - t.x)), poly = (t, tags, r) => ({ type: 3, tags, rings: [ring(t, r)] });
    const first = plan.vec.map((t) => ({ ...t, layers: {
        building: Array.from({ length: 30 }, (_, i) => poly(t, { render_height: 9 }, box(-300 + 20 * i, 130, -286 + 20 * i, 142))).concat(poly(t, { render_height: 6 }, box(60, -20, 80, -5))).filter((f) => f.rings[0][0] >= 0 && f.rings[0][0] < 1 && f.rings[0][1] >= 0 && f.rings[0][1] < 1),
        water: [poly(t, { class: 'ocean' }, box(-9000, -9000, 9000, 0))], landcover: [poly(t, { class: 'sand' }, box(-900, 0, 900, 90))], waterway: [], landuse: [], transportation: [], poi: [] } }));
    let sea = null;
    const surf = { coastOf: (o) => (sea = coastOf(o)), waterMesh, shoreTexels, laceTile }, sat = plan.sat.map((t) => ({ ...t, size: 256, data: Uint8ClampedArray.from({ length: 256 * 256 * 4 }, (_, i) => [20, 50, 90, 255][i & 3]) }));
    const s = buildSite({ lat, lon, tier: 'low', vec: first, dem: [], sat, surf }), dry = buildSite({ lat, lon, tier: 'low', vec: first, dem: [], sat, stand: s.stand });
    assert.ok(sea?.open(0, -300) > 0.9, 'there is a sea');
    // The spot is a spot (on a street its way as well, render/scenery.js look: the rig's home); whether waves come is said beside it, on every tier, and goes from the first glimpse to the whole place.
    let heard = [];
    const again = { ...surf, coastOf: (o) => (heard.push(o.was), coastOf(o)) }, soon1 = buildSite({ lat, lon, tier: 'low', vec: first, dem: [], sat, first: true, surf: again }), whole = buildSite({ lat, lon, tier: 'low', vec: first, dem: [], sat, stand: soon1.stand, was: soon1.shore, surf: again });
    for (const q of [s, dry, soon1, whole]) assert.ok(q.stand.length === 2 && q.stand.every(Number.isFinite), `${q.stand}`);
    assert.deepEqual([s.shore, dry.shore, soon1.shore, whole.shore, whole.coast, heard], [true, false, true, true, undefined, [undefined, true]]);
    for (let i = 0; i < s.lamps.length; i += 4) assert.ok(Math.hypot(s.lamps[i], s.lamps[i + 1]) > 60, 'the nearest lamp');
    // (The house in the water keeps its height over it, whatever the ground beneath does.)
    const top = ({ buildings: { pos }, stand, groundM }) => { let m = -Infinity; for (let i = 0; i < pos.length; i += 3) if (pos[i + 1] + stand[1] < 0 && Math.abs(pos[i] + stand[0] - 70) < 15) m = Math.max(m, pos[i + 2] + groundM); return m; };
    assert.ok(top(dry) > 3);
    near(top(s), top(dry), 0.1, 'the roof over the sea');
    // The first glimpse has the coarse colour, which says where the open sea is.
    const soon = firstTiles(tilePlan(lat, lon, 'high'), lat, lon);
    assert.ok([...soon].filter((t) => t.z === 8).length >= 8);
});

test('the water\'s mesh: over the water and a beach\'s foot only, the open part under the still level, what is laid on far to near', () => {
    const c = site(), A = 96, R = [0, 1, 4, 12, 30, 60, 110, 200, 400, 900, 2400, 5000], pos = new Float32Array(3 * A * R.length);
    R.forEach((r, k) => { for (let a = 0; a < A; a++) { const x = Math.sin(a / A * 2 * Math.PI) * r, y = Math.cos(a / A * 2 * Math.PI) * r; pos.set([x, y, c.shape(x, y)], 3 * (k * A + a)); } });
    const z = (x, y) => c.shape(x, y), m = waterMesh(c, { pos, A, K: R.length }, 0, 'medium', SECTORS, () => z), at = (i) => [m.pos[3 * i], m.pos[3 * i + 1], m.pos[3 * i + 2]];
    assert.equal(m.groups.length, SECTORS + 2);
    assert.equal(m.groups.reduce((s, [, n]) => s + n, 0), m.index.length);
    for (let g = 0; g < SECTORS; g++) for (let i = m.groups[g][0]; i < m.groups[g][0] + m.groups[g][1]; i += 97) { const [x, y, h] = at(m.index[i]); assert.ok(c.at(x, y) > -0.8 && h < 0.11, `${x}, ${y}, ${h}`); }
    for (let i = 0; i < m.pos.length; i += 3) assert.ok(c.at(m.pos[i], m.pos[i + 1]) > -40 - 0.06 * Math.hypot(m.pos[i], m.pos[i + 1]), 'nothing far inland');
    const [from, n] = m.groups[SECTORS + 1];
    let last = Infinity;
    for (let i = from; i < from + n; i += 6) { const [x, y] = at(m.index[i]), r = Math.hypot(x, y); assert.ok(r <= last + 1e-3); last = r; }
    assert.ok(n > 0 && m.groups[SECTORS][1] > 0);
});

test('the shader and the numbers here are the same', async () => {
    const { SEA_VERT, SEA_FRAG } = await import('../js/render/shaders/sea.glsl.js');
    for (const s of [SEA_VERT, SEA_FRAG]) {
        near(Number(s.match(/abs\(p\) \/ ([\d.]+), vec2/)?.[1] ?? s.match(/abs\(p\) \/ ([\d.]+)/)[1]), SHORE_WARP, 0, 'warp');
        near(Number(s.match(/\* (0\.0843\d+) \+ 0\.5/)[1]), 0.5 / Math.log2(1 + SHORE_M / SHORE_WARP), 1e-6, 'stretch');
        near(Number(s.match(/uSeaH, p \/ ([\d.]+)/)[1]), 2 * SHORE_M, 0, 'the plan of the heights');
        near(Number(s.match(/comes\(ashore\(p, S\)\) \+ ([\d.]+) \* \(c3 \* c3 - 2\.08008\)/)[1]) * (4 ** (2 / 3) - 2.08008), arrival(1), 1e-3, 'the way in');
        near(Number(s.match(/mix\(1\.4 \+ 0\.12 \* D, ([\d.]+) \* c \* c/)[1]), depthAt(1), 1e-9, 'depth');
        near(1 / Number(s.match(/most = ([\d.]+) \* h/)[1]), 1.3, 0.03, 'where they break');
        near((Number(s.match(/max\(([\d.]+) \* hs, 0\.0\), 1\.5/)[1]) * 1.7) ** 1.5, breaksAt(1.7), 1e-6, 'the width of the surf');
        assert.equal((s.match(/\{/g) ?? []).length, (s.match(/\}/g) ?? []).length);
        for (const n of s.matchAll(/for \(int i = (?:0|3); i < ([^;]+);/g)) assert.match(n[1], /TRAINS|uStreaks|SHADOW_STEPS|AIR_STEPS|THROWN|3|7/);
    }
    assert.match(SEA_FRAG, /#include <tonemapping_fragment>\s*#include <colorspace_fragment>\s*\}\s*$/);
    // The sea ends where a harbour's quiet water begins; the ground's line is cut by the distance, not by the mesh; under solid white no water is lit.
    assert.match(SEA_FRAG, /float a = smoothstep\(-0\.4, 0\.4, mix\(d, 1\.0, sand\)\) \* here\.z;/);
    assert.match(SEA_FRAG, /if \(white >= 0\.94\) white = 1\.0;/);
    // Rain draws rings and crowns on it, snow does not lie where the waves have been.
    assert.match(SEA_FRAG, /vec3 g = rings\(p \+ uWalk, uRain\.x, uRain\.y\)[\s\S]*?slope \+= g\.xy \* 0\.\d+;\s*drop = g\.z;/);
    assert.match(SEA_FRAG, /if \(uSnow \* wet > 0\.01\)/);
    const lace = laceTile();
    assert.equal(lace.length, 2 * 256 * 256);
    assert.ok(lace.some((v) => v < 8) && lace.some((v) => v > 200), 'threads and holes');
});

test('its code comes with the first shore, and it moves in real time only', () => {
    const src = (f) => readFileSync(new URL(`../js/${f}`, import.meta.url), 'utf8');
    for (const f of ['main.js', 'render/scenery.js', 'render/ground.js', 'geo/scenery.js', 'geo/scenery-worker.js']) assert.doesNotMatch(src(f), /import [^(\n]*(sea|surf|waves)(\.glsl)?\.js'/, f);
    assert.match(src('render/scenery.js'), /import\('\.\/sea\.js'\)/);
    assert.match(src('geo/scenery-worker.js'), /openWater\(plan\.vec\) \? import\('\.\/surf\.js'\)/);
    // It is sent for when the worker finds the shore; its programs are drawn once before the sea itself is, while the camera rests.
    assert.match(src('geo/scenery-worker.js'), /if \(c && tier !== 'low'\) postMessage\(\{ id, building: true, shore: true \}\)/);
    assert.match(src('render/scenery.js'), /tide\.push\(\.\.\.s\.standIns\.map\([^\n]*speck\(o\)[^\n]*\(\) => \{\s*stage\.clear\(\);\s*group\.add\(\(sea = s\)\.object3d\);/);
    // Meanwhile it hears of the weather and of another quality like every other part.
    assert.match(src('render/scenery.js'), /const s = m\.createSea\(kit\);[^;]*parts\.push\(s\);\s*s\.setWeather\(weather\);[\s\S]*?await link\(\{ only: \{ root: alone \} \}\)/);
    assert.match(src('render/scenery.js'), /look: Number\.isFinite\(site\.stand\[2\]\) \?/);
    assert.match(src('render/scenery.js'), /if \(!waited \|\| waited >= REST_MS\) tide\.shift\(\)\(\);/);
    const sea = src('render/sea.js');
    assert.match(sea, /if \(!kit\.reducedMotion\) \{\s*u\.z = /);
    assert.doesNotMatch(sea, /simRate|Date\.now/);
    assert.match(sea, /ice < 0\.3/);
});

test('where the ground draws the sea it is one too: by the shore\'s own word, and by the same metres on every tier', () => {
    const src = (f) => readFileSync(new URL(`../js/${f}`, import.meta.url), 'utf8'), glsl = src('render/shaders/scenery.glsl.js'), js = src('render/scenery.js');
    assert.match(js, /uOpenSea\.value\.x = place\.shore && !\(sea && place\.coast\) \? 1 : 0;/);
    assert.match(js, /farLod: Math\.log2\(1200 \/ site\.far\.cell\)[\s\S]*uOpenSea\.value\.y = p\.farLod;/);
    assert.match(glsl, /sea <= 0\.0 \|\| uOpenSea\.x > 0\.0 \? uOpenSea\.x : sea \* /);
    assert.doesNotMatch(glsl, /uCoverF, vP\.xy \/ uMapM\.z \+ 0\.5, (?!0\.0\))\d/, 'no level of the far map by number but the map itself: its texels are another size on every tier');
});

test('water asks for the far shore along the still water\'s ray, and hills fade out where the look ends', async () => {
    const { SEA_FRAG } = await import('../js/render/shaders/sea.glsl.js'), { TERRAIN_FRAG } = await import('../js/render/shaders/scenery.glsl.js');
    // (A ripple that leans, asked alone, showed the shore in a dark hole of its own.)
    assert.match(TERRAIN_FRAG, /reach\(vP \+ vec3\(0\.0, 0\.0, 0\.3 \+ deep\), vec3\(R\.xy, mix\(R\.z, 0\.02 - e\.z, water\)\)/);
    assert.match(SEA_FRAG, /reach\(vP \+ vec3\(0\.0, 0\.0, 0\.3\), vec3\(R\.xy, 0\.02 - e\.z\)/);
    // reach() over open water to a hill 700 m off, as the shader has it: from ray to ray, and from one start to the next, no jump.
    assert.match(TERRAIN_FRAG, /if \(p\.z \+ slope \* t0 > uTopM \|\| /);
    const [, a, b] = TERRAIN_FRAG.match(/vis = min\(vis, max\(0\.5 \+ hard \* gap \/ \(t \+ ([\d.]+)\), 1\.0 - ([\d.]+) \* \(uTopM - z \+ slope \* \(t - t0\) \* clamp\(-gap \/ max\(gap0 - gap, 1e-3\), 0\.0, 1\.0\)\)\)\);/).map(Number);
    const open = (slope, start) => {
        const top = 70, steps = 22, grow = Math.exp(6.477 / steps);
        let vis = 1, t = 3.6 * (1 + (grow - 1) * start), gap0 = 1, t0 = 0;
        for (let i = 0; i < steps; i++) {
            const z = 0.3 + slope * t, gap = z - Math.min(Math.max(t - 700, 0), 400);
            if (0.3 + slope * t0 > top || t > 2350) break;
            vis = Math.min(vis, Math.max(0.5 + 8 * gap / (t + a), 1 - b * (top - z + slope * (t - t0) * Math.min(Math.max(-gap / Math.max(gap0 - gap, 1e-3), 0), 1))));
            if (vis <= 0) break;
            gap0 = gap; t0 = t; t *= grow;
        }
        return Math.min(Math.max(vis, 0), 1);
    };
    assert.ok(open(0.02, 0.5) < 0.05 && open(0.12, 0.5) === 1, 'the shore is mirrored, the sky over it as well');
    for (let s = 0.02; s < 0.12; s += 0.002) { const l = [0, 0.2, 0.4, 0.6, 0.8].map((q) => open(s, q)); assert.ok(Math.max(...l) - Math.min(...l) < 0.2, `slope ${s.toFixed(3)}: ${l}`); }
});

test('it is heard where it breaks: near, and the louder the higher', () => {
    const s = (hs, m) => soundScene({ snap: null, weather: null, eyeM: 1.7, counts: { buildings: 100, trees: 10, waterM: 20, surf: { hs, t: 9, m } }, monthLocal: 5 });
    assert.ok(s(1.5, 20).surf > 0.8 && s(1.5, 600).surf < 0.1 && s(0.1, 20).surf < 0.35 && s(1.5, 20).waveS === 9);
    assert.equal(soundScene({ snap: null, weather: null, eyeM: 2, counts: { waterM: 10 }, monthLocal: 1 }).surf, 0);
    const beach = mixFor(s(1.5, 20)), quay = mixFor({ water: 0.9 });
    assert.ok(beach.surf > 0.7 && beach.water < 0.1 && quay.surf === 0 && quay.water > 0.5, 'surf takes the place of the ripples');
});
