// The sky view's real surroundings (js/geo/scenery.js, mvt.js): decoding, geometry and the skyline,
// on small hand-made tiles, so no test needs the network.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { decodeTile, polygonsOf, ringArea2 } from '../js/geo/mvt.js';
import {
    WALLS_N, Z_DEM_NEAR, soilOf, DETAIL, SECTORS, LAYERS, placeAbout, tilePlan, firstTiles, dropBlanks, decodeTerrarium, triangulate, toHalf, openSpot, sightOf, buildSite, skyline, fromShortbread,
    soakMap, SOAK_N, SOAK_M,
} from '../js/geo/scenery.js';
import { band, regionOf } from '../js/geo/town.js';
import { dipDeg } from '../js/geo/horizon.js';

const close = (a, b, tol, msg) => assert.ok(Math.abs(a - b) <= tol, `${msg ?? ''} expected ${b} ± ${tol}, got ${a}`);

// ---- a tiny vector-tile writer ------------------------------------------------------------------
const varint = (n) => { const o = []; do { o.push((n % 128) | (n >= 128 ? 128 : 0)); n = Math.floor(n / 128); } while (n > 0); return o; };
const zig = (n) => varint(n < 0 ? -2 * n - 1 : 2 * n);
const field = (id, wire, body) => [...varint(id * 8 + wire), ...(wire === 2 ? [...varint(body.length), ...body] : body)];
const text = (s) => [...new TextEncoder().encode(s)];
function geometry(rings, closed) {
    const out = [];
    let px = 0, py = 0;
    for (const r of rings) {
        r.forEach(([x, y], i) => {
            if (i === 0) out.push(...varint(1 | (1 << 3)));
            if (i === 1) out.push(...varint(2 | ((r.length - 1) << 3)));
            out.push(...zig(x - px), ...zig(y - py));
            px = x; py = y;
        });
        if (closed) out.push(...varint(7 | (1 << 3)));
    }
    return out;
}
function layer(name, features) {
    const keys = [], values = [], body = [...field(1, 2, text(name))];
    for (const { type, tags = {}, rings } of features) {
        const ids = Object.entries(tags).flatMap(([k, v]) => {
            if (!keys.includes(k)) keys.push(k);
            if (!values.includes(v)) values.push(v);
            return [...varint(keys.indexOf(k)), ...varint(values.indexOf(v))];
        });
        body.push(...field(2, 2, [...field(2, 2, ids), ...field(3, 0, varint(type)), ...field(4, 2, geometry(rings, type === 3))]));
    }
    for (const k of keys) body.push(...field(3, 2, text(k)));
    for (const v of values) body.push(...field(4, 2, typeof v === 'string' ? field(1, 2, text(v)) : typeof v === 'boolean' ? field(7, 0, [v ? 1 : 0]) : field(5, 0, varint(v))));
    body.push(...field(5, 0, varint(4096)));
    return field(3, 2, body);
}
const square = (x, y, s) => [[x, y], [x + s, y], [x + s, y + s], [x, y + s]];

test('decodeTile reads the wanted layers: tags of every kind, polygons with holes, lines; skips the rest', () => {
    const bytes = new Uint8Array([
        ...layer('building', [{ type: 3, tags: { render_height: 21, hide_3d: false, colour: '#a0b0c0' }, rings: [square(1024, 1024, 512), square(1100, 1100, 100).reverse()] }]),
        ...layer('poi', [{ type: 1, tags: { name: 'x' }, rings: [[[5, 5]]] }]),
        ...layer('transportation', [{ type: 2, tags: { class: 'minor' }, rings: [[[0, 0], [4096, 2048]]] }]),
    ]);
    const t = decodeTile(bytes, new Set(['building', 'transportation', 'water']));
    assert.deepEqual(Object.keys(t).sort(), ['building', 'transportation', 'water']);
    assert.deepEqual(t.water, []);
    assert.deepEqual(t.building[0].tags, { render_height: 21, hide_3d: false, colour: '#a0b0c0' });
    assert.deepEqual(t.building[0].rings[0], [0.25, 0.25, 0.375, 0.25, 0.375, 0.375, 0.25, 0.375]);
    assert.deepEqual(t.transportation[0].rings, [[0, 0, 1, 0.5]]);
    assert.deepEqual(decodeTile(bytes, new Set(['building']), new Set(['colour'])).building[0].tags, { colour: '#a0b0c0' }, 'only the tags asked for');
    assert.throws(() => decodeTile(bytes.subarray(0, 40), LAYERS), RangeError, 'truncated');
    // (The arrays the reader gathers in are its own: a later tile, shorter or longer, changes nothing in an earlier one.)
    const was = JSON.stringify(t);
    const next = decodeTile(new Uint8Array(layer('building', [{ type: 3, rings: [square(0, 0, 64)] }, { type: 1, rings: [[[1, 2]], [[3, 4]], [[5, 6]]] }])), new Set(['building']));
    assert.deepEqual(next.building.map((f) => f.rings.map((r) => r.length)), [[8], [2, 2, 2]]);
    assert.equal(JSON.stringify(t), was);
});

test('polygonsOf: a multi-polygon splits at every outer ring, and holes stay with theirs', () => {
    const flat = (r) => r.flat();
    const a = flat(square(0, 0, 10)), hole = flat(square(2, 2, 3).reverse()), b = flat(square(20, 0, 10));
    const p = polygonsOf([a, hole, b]);
    assert.deepEqual(p.map((q) => q.length), [2, 1]);
    assert.equal(p[0][1], hole);
    assert.equal(p[1][0], b);
});

test('tilePlan: 2×2 plans keep the place well inside, 3×3 are centred; none past Mercator', () => {
    for (const [lat, lon] of [[48.8584, 2.2945], [21.0287, 105.8523], [-51.7, -57.85], [0, 179.999], [78.2, 15.6]]) {
        for (const tier of Object.keys(DETAIL)) {
            const plan = tilePlan(lat, lon, tier), k = 2 ** 14;
            const m = Math.sqrt(plan.vec.length), size = 40075017 * Math.cos(lat * Math.PI / 180) / k;
            assert.ok(Number.isInteger(m) && m >= DETAIL[tier].vec && (m === 7 || (m - 1) / 2 * size >= 0.7 * DETAIL[tier].radius), `${lat} ${tier}: ${m}×${m} tiles of ${size | 0} m reach the drawn radius`);
            const x = (lon + 180) / 360 * k, xs = plan.vec.map((t) => t.x);
            assert.ok(x - Math.min(...xs) >= 0.5 - 1e-9 && Math.max(...xs) + 1 - x >= 0.5 - 1e-9, `${lat},${lon} ${tier}`);
            for (const t of [...plan.vec, ...plan.dem, ...plan.sat]) assert.ok(t.y >= 0 && t.y < 2 ** t.z);
        }
    }
    assert.equal(tilePlan(89, 0, 'high'), null);
    assert.equal(tilePlan(NaN, 0, 'high'), null);
});

test('decodeTerrarium: metres, and a lone 256 m spike (canvas noise) is repaired but a cliff is not', () => {
    const n = 8, px = new Uint8Array(n * n * 4);
    const set = (i, h) => { const v = h + 32768; px[4 * i] = v >> 8; px[4 * i + 1] = v & 255; px[4 * i + 2] = 128; };
    for (let i = 0; i < n * n; i++) set(i, i % n < 4 ? 100 : 900);
    set(3 * n + 1, 356);
    const h = decodeTerrarium(px, n);
    close(h[0], 100.5, 1e-3);
    close(h[3 * n + 1], 100.5, 1e-3, 'spike');
    close(h[3 * n + 4], 900.5, 1e-3, 'cliff edge kept');
});

test('toHalf round-trips through IEEE half precision', () => {
    const back = (h) => { const s = h & 0x8000 ? -1 : 1, e = (h >> 10) & 31, m = h & 1023; return e ? s * 2 ** (e - 15) * (1 + m / 1024) : 0; };
    for (const v of [0, 1, -1, 0.5, 12.34, -873.5, 4478, 65504]) close(back(toHalf(v)), v, Math.abs(v) / 1000, `${v}`);
    assert.equal(back(toHalf(1e9)), 65504);
});

const area = (P, tris) => { let s = 0; for (let i = 0; i < tris.length; i += 3) { const [a, b, c] = tris.slice(i, i + 3); const t = (P[2 * b] - P[2 * a]) * (P[2 * c + 1] - P[2 * a + 1]) - (P[2 * b + 1] - P[2 * a + 1]) * (P[2 * c] - P[2 * a]); assert.ok(t >= -1e-9, 'counter-clockwise'); s += t / 2; } return s; };

test('triangulate covers concave roofs and courtyards exactly, whatever their holes', () => {
    const L = [0, 0, 10, 0, 10, 4, 4, 4, 4, 10, 0, 10];
    close(area(L, triangulate([L])), 64, 1e-9, 'L-shape');
    const outer = [0, 0, 20, 0, 20, 20, 0, 20], h1 = [4, 4, 4, 8, 8, 8, 8, 4], h2 = [12, 11, 12, 16, 17, 16, 17, 11];
    close(area([...outer, ...h1, ...h2], triangulate([outer, h1, h2])), 400 - 16 - 25, 1e-9, 'two courtyards');
    let seed = 7;
    const rnd = () => (seed = (seed * 16807) % 2147483647) / 2147483647;
    for (let k = 0; k < 300; k++) {                          // courtyards on a 3×3 plan, turned by any angle
        const t = rnd() * 6.283, turn = (r) => { const o = []; for (let i = 0; i < r.length; i += 2) o.push(r[i] * Math.cos(t) - r[i + 1] * Math.sin(t), r[i] * Math.sin(t) + r[i + 1] * Math.cos(t)); return o; };
        const rings = [turn([0, 0, 30, 0, 30, 30, 0, 30])];
        for (let c = 0; c < 9; c++) {
            if (rnd() < 0.5) continue;
            const x = (c % 3) * 10 + 1 + 3 * rnd(), y = Math.floor(c / 3) * 10 + 1 + 3 * rnd(), w = 1 + 4 * rnd(), h = 1 + 4 * rnd();
            rings.push(turn([x, y, x, y + h, x + w, y + h, x + w, y]));
        }
        close(area(rings.flat(), triangulate(rings)), rings.reduce((s, r) => s + ringArea2(r) / 2, 0), 1e-6, `courtyards ${k}`);
    }
    const star = [];
    for (let i = 0; i < 40; i++) { const r = i % 2 ? 5 : 11, a = i / 40 * 2 * Math.PI; star.push(r * Math.cos(a), r * Math.sin(a)); }
    close(area(star, triangulate([star])), ringArea2(star) / 2, 1e-9, 'star');
    assert.ok(triangulate([[0, 0, 1, 1, 2, 2]]).length <= 3, 'a degenerate sliver does not hang');
});

test('openSpot: never inside a building or in water when open ground is near; a clear place stays put', () => {
    const box = (x0, y0, x1, y1) => [x0, y0, x1, y0, x1, y1, x0, y1];
    assert.deepEqual(openSpot({ buildings: [], water: [], roads: [] }), [0, 0]);
    const block = { min: 0, rings: [box(-30, -20, 30, 20)] }, street = { rings: [box(-100, 30, 100, 42)] };
    const [e, n] = openSpot({ buildings: [block], water: [], roads: [street] });
    assert.ok(n > 28 && n < 60 && Math.abs(e) < 40, `on the street (${e}, ${n})`);
    const [e2, n2] = openSpot({ buildings: [], water: [[box(-60, -60, 60, 60)]], roads: [] });
    assert.ok(Math.max(Math.abs(e2), Math.abs(n2)) > 60, `ashore (${e2}, ${n2})`);
});

test('openSpot: a way that runs through a house does not make it a place to stand, not even with water all round', () => {
    const box = (x0, y0, x1, y1) => [x0, y0, x1, y0, x1, y1, x0, y1], hall = { rings: [box(-20, -20, 20, 20)], min: 0, h: 8 }, [e, n] = openSpot({ buildings: [hall], water: [[box(-400, -400, 400, 400)]], roads: [{ rings: [box(-18, -2, 18, 2)] }] });
    assert.ok(Math.max(Math.abs(e), Math.abs(n)) > 21, `${e}, ${n}`);
});

test('openSpot: at the edge of a street, looking down it, in the shade; never by the water or in a park', () => {
    const box = (x0, y0, x1, y1) => [x0, y0, x1, y0, x1, y1, x0, y1], st = regionOf(48.86, 2.35), way = (cls, ax, ay, bx, by) => {
        const l = Math.hypot(bx - ax, by - ay), w = { cls, rank: 3, bridge: false, pts: [ax, ay, bx, by] };
        w.segs = [{ from: 0, half: 4, cls, way: w, line: [ax, ay, bx, by, l], rings: band(ax, ay, bx, by, l, 4) }];
        return w;
    };
    // A long street to the south-east between houses, a short one across it.
    const turn = (x, y) => [(x + y) * Math.SQRT1_2, (y - x) * Math.SQRT1_2], T = (r) => r.flatMap((v, i) => (i % 2 ? [] : turn(v, r[i + 1])));
    const long = way('minor', ...turn(-250, 0), ...turn(280, 0)), short = way('minor', ...turn(0, -40), ...turn(0, 40)), ways = [long, short];
    const buildings = [-1, 1].flatMap((s) => Array.from({ length: 24 }, (_, i) => ({ min: 0, h: 12, rings: [T(s > 0 ? box(-240 + i * 20, 9, -224 + i * 20, 22) : box(-240 + i * 20, -22, -224 + i * 20, -9))] })));
    const map = { buildings, water: [], green: [], ways, roads: ways.flatMap((w) => w.segs) }, spot = openSpot(map, 48.86, st), [e, n, az, side] = spot;
    assert.equal(spot.length, 4);
    close(az, 135, 5, 'down the long street, on the side of the Sun');
    const along = (e - n) * Math.SQRT1_2, off = (e + n) * Math.SQRT1_2;
    assert.ok(Math.abs(off) > 2.5 && Math.abs(off) < 7 && Math.abs(along) > 8 && Math.abs(along) < 110, `at its edge, off the junction (${along.toFixed(1)}, ${off.toFixed(1)})`);
    assert.equal(Math.sign(off), side, 'left of it is north-east');
    assert.deepEqual(openSpot(map, 48.86, st), spot, 'the same place, the same spot');
    assert.equal(openSpot({ ...map, water: [[T(box(-20, -7, 20, 7))]] }, 48.86, st).length, 2, 'who asks for the water stays there');
    assert.equal(openSpot({ ...map, green: [Object.assign([box(-50, -50, 50, 50)], { kind: 3 })] }, 48.86, st).length, 2, 'or for the park');
    // What stands tall leaves the vanishing point open.
    const clear = sightOf(135), P = turn;
    assert.ok(!clear(...P(30, 0.5)) && clear(...P(30, 9)) && clear(...P(-10, 0)) && !clear(...P(30, 6), 5));
    assert.ok(sightOf()(5, 5), 'no street, nothing to keep open');
});

/** A site at 0°N 0°E: flat land at `ground` m, with buildings given in metres (x east, y north). */
function site(buildings, { ground = 100, tier = 'low', dem, layers = {} } = {}) {
    const lat = 0.0003, lon = 0.0003, plan = tilePlan(lat, lon, tier);
    const world = 2 * Math.PI * 6378137, k = 2 ** 14, cx = (lon + 180) / 360, cy = 0.5 - (lat * Math.PI / 180) / (2 * Math.PI);
    for (const t of plan.vec) {
        const ring = (r) => r.map(([x, y]) => [(cx + x / world) * k - t.x, (cy - y / world) * k - t.y]).flat();
        t.layers = { building: buildings.map((b) => ({ type: 3, tags: { render_height: b.h, ...b.tags }, rings: b.rings.map(ring) })), ...layers };
    }
    if (ground !== null) for (const t of plan.dem) { t.size = 8; t.data = new Float32Array(64).fill(ground); if (dem) dem(t); }
    return buildSite({ lat, lon, tier, vec: plan.vec, dem: plan.dem, sat: plan.sat });
}
const slab = (x0, y0, x1, y1) => [[x0, y0], [x1, y0], [x1, y1], [x0, y1]];

test('buildSite: a building crossing four tiles is drawn once, faces outward and stands on the ground', () => {
    const s = site([{ h: 20, rings: [slab(-60, 100, 60, 140)] }]);
    assert.equal(s.groundM, 100);
    const b = s.buildings, tri = b.index.length / 3;
    let roof = 0, walls = 0;
    for (let i = 0; i < tri; i++) {
        const [p, q, r] = [0, 1, 2].map((j) => { const v = b.index[3 * i + j]; return [b.pos[3 * v], b.pos[3 * v + 1], b.pos[3 * v + 2], b.wall[4 * v + 2]]; });
        const u = [q[0] - p[0], q[1] - p[1], q[2] - p[2]], w = [r[0] - p[0], r[1] - p[1], r[2] - p[2]];
        const nx = u[1] * w[2] - u[2] * w[1], ny = u[2] * w[0] - u[0] * w[2], nz = u[0] * w[1] - u[1] * w[0];
        if (p[3] < 0) { roof += nz / 2; close(p[2], 19.1, 0.01, 'the roof lies 0.9 m behind its parapet'); continue; }
        walls += Math.hypot(nx, ny, nz) / 2;
        const cx = (p[0] + q[0] + r[0]) / 3, cy = (p[1] + q[1] + r[1]) / 3 - 120;
        if (Math.abs(cy) > 19.9) assert.ok(ny * cy > 0, 'a long wall faces outward');
        else if (Math.abs(cx) > 59.9) assert.ok(nx * cx > 0, 'an end wall faces outward');
    }
    close(roof, 120 * 40, 25, 'the roof area, once');
    assert.ok(walls > 0);
    assert.equal(b.groups.length, SECTORS + 1);
    assert.equal(b.groups.reduce((a, [, n]) => a + n, 0), b.index.length, 'the groups cover the index');
});

test('buildSite: hidden outlines are left out, a gallery between two houses keeps its gap and has an underside, junk heights are clamped', () => {
    const s = site([
        { h: 30, rings: [slab(100, 100, 120, 120)], tags: { hide_3d: true } }, { h: 30, rings: [slab(100, 100, 120, 110)] }, { h: 20, rings: [slab(100, 110, 120, 120)] },
        { h: 12, rings: [slab(-120, 100, -90, 104)], tags: { render_min_height: 8 } }, { h: 14, rings: [slab(-140, 95, -120, 110)] }, { h: 14, rings: [slab(-90, 95, -70, 110)] },
        { h: 99999, rings: [slab(200, -120, 220, -100)] },
    ]);
    assert.equal(s.counts.buildings, 6);
    let low = Infinity, high = 0, sole = 0;
    const p = s.buildings.pos, ix = s.buildings.index;
    for (let i = 0; i < p.length; i += 3) { if (Math.abs(p[i] + 105) < 15.5 && Math.abs(p[i + 1] - 102) < 2.5) low = Math.min(low, p[i + 2]); high = Math.max(high, p[i + 2]); }
    for (let i = 0; i < ix.length; i += 3) { const [a, b, c] = [ix[i], ix[i + 1], ix[i + 2]].map((k) => [p[3 * k], p[3 * k + 1], p[3 * k + 2]]); if ([a, b, c].every((q) => Math.abs(q[2] - 8) < 0.01 && Math.abs(q[0] + 105) < 15.5)) sole += ((b[0] - a[0]) * (c[1] - a[1]) - (b[1] - a[1]) * (c[0] - a[0])) / 2; }
    close(low, 8, 0.01, 'the gallery starts 8 m up');
    close(sole, -30 * 4, 0.6, 'and is closed from below, once, facing down');
    assert.equal(high, 900);
});

test('no data, no scenery: null without map and elevation, flat ground with the map alone', () => {
    const plan = tilePlan(10, 10, 'low');
    assert.equal(buildSite({ lat: 10, lon: 10, tier: 'low', ...plan }), null);
    const s = site([], { ground: null });
    assert.equal(s.groundM, 0);
    assert.equal(s.buildings, null);
    assert.equal(s.lamps.length, 0, 'no lamps without streets');
    const line = skyline({ terrain: s.terrain, edges: null }, 1.7, new Float32Array(2048));
    assert.ok(line.every((a) => a === 0), 'the flat horizon');
});

test('skyline: a tower subtends its true angle at its true bearing, less from higher up, nothing elsewhere', () => {
    const s = site([{ h: 101.7, rings: [slab(-10, 200, 10, 220)] }]);          // due north, 200 m away
    const cut = (eye) => skyline({ terrain: s.terrain, edges: s.buildings.edges }, eye, new Float32Array(2048));
    const street = cut(1.7), high = cut(51.7), above = cut(150);
    close(street[0], Math.atan(100 / 200) * 180 / Math.PI, 0.05, 'from the street');
    close(high[0], Math.atan(50 / 200) * 180 / Math.PI, 0.05, 'from 50 m up');
    assert.equal(above[0], 0, 'below the eye: the flat horizon');
    assert.equal(street[1024], 0, 'south is open');
    const halfWidth = Math.atan(10 / 200) / (2 * Math.PI) * 2048;
    assert.ok(street[Math.floor(halfWidth) - 1] > 20 && street[Math.ceil(halfWidth) + 2] === 0, 'as wide as the wall');
});

test('skyline: from a height the horizon is the sea\'s edge below eye level, where the land lets it be', () => {
    const s = site([], { tier: 'low', dem(t) { t.data.fill(0); } });
    const from = (groundM) => {
        const pos = s.terrain.pos.slice();
        for (let i = 2; i < pos.length; i += 3) if (Math.hypot(pos[i - 2], pos[i - 1]) > 15) pos[i] -= groundM;      // a peak in the sea
        return skyline({ terrain: { ...s.terrain, pos }, edges: null, groundM }, 1.7, new Float32Array(360));
    };
    close(dipDeg(3700), 1.8, 0.05, 'from 3700 m');
    close(dipDeg(500), 0.66, 0.05, 'from 500 m');
    for (const a of from(3700)) close(a, -1.8, 0.05, 'round a peak');
    // On a plain at the same height it is hardly below: the plain hides the rest.
    const plain = skyline({ terrain: s.terrain, edges: null, groundM: 3700 }, 1.7, new Float32Array(360));
    assert.ok(plain.every((a) => a < 0 && a > -0.1), `on a plain ${plain[0]}`);
});

test('terrain: every vertex is finite, the mesh is seen from above, and hills rise into the skyline', () => {
    const s = site([], {
        tier: 'low',
        dem(t) { for (let i = 0; i < 64; i++) t.data[i] = 100 + (t.x >= 2 ** t.z / 2 && i % 8 > 3 ? 600 : 0); },
    });
    const { pos, index, groups, street, A, K } = s.terrain;
    assert.ok(pos.every(Number.isFinite));
    assert.equal(pos.length, A * K * 3);
    assert.equal([...street, ...groups].reduce((a, [, n]) => a + n, 0), index.length);
    for (let i = 3 * A * 8; i < index.length; i += 997 * 3) {
        const [p, q, r] = [index[i], index[i + 1], index[i + 2]].map((v) => [pos[3 * v], pos[3 * v + 1]]);
        assert.ok((q[0] - p[0]) * (r[1] - p[1]) - (q[1] - p[1]) * (r[0] - p[0]) >= 0, 'counter-clockwise from above');
    }
    const line = skyline({ terrain: s.terrain, edges: null }, 1.7, new Float32Array(2048));
    assert.ok(line[512] > 1, `hills to the east (${line[512].toFixed(2)}°)`);
    assert.ok(line[1536] < line[512], 'lower to the west');
});

test('street lamps follow built-up streets only and never stand inside a building', () => {
    const lat = 0.0003, world = 2 * Math.PI * 6378137, k = 2 ** 14, cx = (lat + 180) / 360, cy = 0.5 - (lat * Math.PI / 180) / (2 * Math.PI);
    const plan = tilePlan(lat, lat, 'low');
    const houses = Array.from({ length: 12 }, (_, i) => ({ h: 9, rings: [slab(-300 + i * 50, 14, -270 + i * 50, 34)] }));
    for (const t of plan.vec) {
        const at = (x, y) => [(cx + x / world) * k - t.x, (cy - y / world) * k - t.y];
        t.layers = {
            building: houses.map((b) => ({ type: 3, tags: { render_height: b.h }, rings: b.rings.map((r) => r.flatMap((p) => at(...p))) })),
            transportation: [
                { type: 2, tags: { class: 'minor' }, rings: [[...at(-300, 0), ...at(300, 0)]] },
                { type: 2, tags: { class: 'minor' }, rings: [[...at(-300, -600), ...at(300, -600)]] },
            ],
        };
    }
    const s = buildSite({ lat, lon: lat, tier: 'low', ...plan });
    assert.ok(s.counts.lamps >= 8, `${s.counts.lamps} lamps`);
    for (let i = 0; i < s.lamps.length; i += 4) {
        const y = s.lamps[i + 1] + s.stand[1];
        assert.ok(Math.abs(y) < 9, `beside the built-up street (${y.toFixed(1)} m), not along the empty one`);
    }
});

test('a wet street knows its lamps: nearest first, how far their light runs toward the viewer, none from behind a house', () => {
    const s = site([{ h: 12, rings: [slab(-160, 14, 160, 30)] }], { layers: {} }), sight = s.near.sight;
    assert.ok(sight instanceof Float32Array && sight.length % 4 === 0 && sight.length <= 4 * 96);
    let last = 0;
    for (let i = 0; i < sight.length; i += 4) {
        const l = Math.hypot(sight[i], sight[i + 1]);
        assert.ok(l >= last - 1e-3, 'nearest first');
        assert.ok(sight[i + 3] === 1e4 || (sight[i + 3] > 6 && sight[i + 3] < l), 'to the viewer and on, or to the wall between');
        last = l;
    }
    assert.equal(s.far.sight, null, 'once is enough');
});

test('the soak map: dry under what hangs over the street, a pair of wheel tracks to a lane', () => {
    const at = (m, x, y, c) => m[4 * (Math.floor((y / SOAK_M + 0.5) * SOAK_N) * SOAK_N + Math.floor((x / SOAK_M + 0.5) * SOAK_N)) + c];
    const road = { line: [-50, 0, 50, 0, 100], foot: false, half: 3.5, way: { one: 0 } };
    const m = soakMap([[10, 10, 16, 10, 16, 12, 10, 12]], [road, { ...road, line: [-50, 30, 50, 30, 100], foot: true }]);
    assert.equal(m.length, 4 * SOAK_N * SOAK_N);
    assert.equal(at(m, 5, 0, 2), 0, 'no kerbs unless told');
    assert.equal(at(soakMap([], [road], new Uint8Array(SOAK_N * SOAK_N).fill(9)), 5, 0, 2), 9);
    assert.ok(at(m, 13, 11, 0) > 200 && at(m, 13, 14, 0) === 0, 'under the awning, not beside it');
    for (const y of [-2.53, -0.97, 0.97, 2.53]) assert.ok(at(m, 5, y, 1) > 80, `a track at ${y}`);
    assert.equal(at(m, 5, 1.75, 1), 0, 'none between the wheels');
    assert.equal(at(m, 5, 30, 1), 0, 'nobody drives on a footway');
});

test('a fine elevation tile that never came falls back to the coarse one, never to sea level', () => {
    const lat = 46.02, lon = 7.75, plan = tilePlan(lat, lon, 'high');
    for (const t of plan.dem) if (t.z === Z_DEM_NEAR) t.none = true; else { t.size = 16; t.data = new Float32Array(256).fill(t.z === 8 ? 1500 : 1600); }
    const centre = plan.dem.filter((t) => t.z === 11)[4];
    delete centre.data;
    const s = buildSite({ lat, lon, tier: 'high', ...plan });
    assert.equal(s.groundM, 1500);
    let low = 0;
    for (let i = 0; i < s.terrain.pos.length; i += 3) if (Math.hypot(s.terrain.pos[i], s.terrain.pos[i + 1]) < 8000) low = Math.min(low, s.terrain.pos[i + 2]);
    assert.ok(low > -20, `no pit (${low.toFixed(0)} m)`);
});

test('the first glimpse stands on the ground the whole place will have, whichever elevation tiles are still on their way', () => {
    const lat = 45.42, lon = 9.19, k = 2 ** 14, mpp = Math.cos(lat * Math.PI / 180) * 2 * Math.PI * 6378137, sin = Math.sin(lat * Math.PI / 180), cx = (lon + 180) / 360, cy = 0.5 - Math.log((1 + sin) / (1 - sin)) / (4 * Math.PI);
    const plan = tilePlan(lat, lon, 'medium'), hill = (x, y) => 300 + 90 * Math.sin(x / 3.1) * Math.cos(y / 2.3) + 25 * Math.sin(x * 2.1 + y);
    for (const t of plan.dem) if (t.z === Z_DEM_NEAR) t.none = true; else { t.size = 64; t.data = Float32Array.from({ length: 4096 }, (_, i) => (t.z === 11 ? hill(t.x * 64 + i % 64, t.y * 64 + (i >> 6)) : 300)); }
    const houses = Array.from({ length: 60 }, (_, i) => [-300 + (i % 20) * 30, [14, -36, 90][Math.floor(i / 20)]]);
    for (const t of plan.vec) {
        const at = (x, y) => [(cx + x / mpp) * k - t.x, (cy - y / mpp) * k - t.y];
        t.layers = {
            building: houses.map(([x, y]) => ({ type: 3, tags: { render_height: 9 }, rings: [[...at(x, y), ...at(x + 18, y), ...at(x + 18, y + 14), ...at(x, y + 14)]] })), transportation: [{ type: 2, tags: { class: 'minor' }, rings: [[...at(-320, 0), ...at(320, 0)]] }],
            landcover: [{ type: 3, tags: { class: 'wood', subclass: 'wood' }, rings: [[...at(-400, 130), ...at(400, 130), ...at(400, 400), ...at(-400, 400)]] }],
        };
    }
    const whole = buildSite({ lat, lon, tier: 'medium', ...plan }), first = firstTiles(plan, lat, lon), soon = (list) => list.map((t) => (first.has(t) ? t : { z: t.z, x: t.x, y: t.y }));
    assert.ok(plan.dem.filter((t) => t.z === 11 && !first.has(t)).some((t) => t.x < Math.floor((lon + 180) / 360 * 2048)) || plan.dem.some((t) => t.z === 11 && !first.has(t) && t.y < Math.floor(cy * 2048)), 'one to the west or the north is missing');
    const one = buildSite({ lat, lon, tier: 'medium', ...plan, vec: soon(plan.vec), dem: soon(plan.dem), first: true });
    assert.deepEqual(one.stand, whole.stand);
    close(one.groundM, whole.groundM, 1e-3, 'underfoot');
    const relief = (s) => s.near.ground.filter((_, i) => !(i % 2)), near = (list, step, m) => Array.from({ length: list.length / step }, (_, i) => list.slice(step * i, step * i + step)).filter(([x, y]) => Math.hypot(x, y) < m).map((v) => Array.from(v, (q) => q.toFixed(2)).join());
    assert.ok(new Set(relief(whole)).size > 100, 'hills');
    assert.deepEqual(relief(one), relief(whole), 'the ground within 256 m');
    assert.ok(one.lamps.length > 40 && one.flora.feet.length > 500);
    assert.deepEqual(near(one.lamps, 4, 380), near(whole.lamps, 4, 380), 'lamps');
    assert.deepEqual(near(one.flora.feet, 5, 200), near(whole.flora.feet, 5, 200), 'trees');
    const roofs = (s) => [...new Set(near(s.buildings.edges, 5, 380))].sort();
    assert.ok(roofs(one).length > 100);
    assert.deepEqual(roofs(one), roofs(whole), 'houses');
});

test('an island the satellite mosaic never saw is blank in it, not white; salt, gypsum and ice stay white, Antarctica\'s too, and nothing grows there', () => {
    const paint = [24, 44, 77], grid = (n, of) => { const data = new Uint8Array(4 * n * n); for (let i = 0; i < n * n; i++) data.set([...of(i % n, Math.floor(i / n)), 255], 4 * i); return { w: n, h: n, data }; };
    const isle = (r, sea) => (x, y) => (Math.hypot(x - 128, y - 128) < r ? [255, 255, 255] : sea(x, y)), known = (g) => g.data.filter((_, i) => i % 4 === 3 && g.data[i] > 1).length;
    const raro = grid(256, isle(60, () => paint)), salt = grid(256, isle(60, (x, y) => [190 + (x * 7 + y * 3) % 23, 168, 120])), ice = grid(256, isle(60, (x, y) => [20 + (x * 5 + y) % 17, 47, 62 + (x + y * 3) % 19]));
    assert.equal(dropBlanks([raro]), true);
    assert.ok(raro.data[4 * (128 * 256 + 128) + 3] === 1 && raro.data[3] === 255 && raro.data[4 * (128 * 256 + 189) + 3] === 1, 'the blank and its edge are marked, the sea is not');
    for (const g of [salt, ice]) { assert.equal(dropBlanks([g], true), false); assert.equal(known(g), 256 * 256); }
    // Before the coarser tiles are there no edge may be in sight: by the sea it is blank all the same.
    const white = () => grid(256, () => [255, 255, 255]);
    assert.deepEqual([dropBlanks([white()], true), dropBlanks([white()]), dropBlanks([white(), salt], true)], [true, false, false]);
    // And in a place: ground nobody has seen, with the painted sea about it.
    const place = (lat, lon) => {
        const plan = tilePlan(lat, lon, 'medium');
        for (const t of plan.dem) { t.size = 64; t.data = new Float32Array(4096).fill(20); }
        const k = 2 ** 11 * 256, sin = Math.sin(lat * Math.PI / 180), cx = (lon + 180) / 360 * k, cy = (0.5 - Math.log((1 + sin) / (1 - sin)) / (4 * Math.PI)) * k;
        for (const t of plan.sat) { t.size = 256; t.data = grid(256, t.z === 14 ? () => [255, 255, 255] : (x, y) => (t.z === 11 && Math.hypot(t.x * 256 + x - cx, t.y * 256 + y - cy) < 90 ? [255, 255, 255] : paint)).data; }
        const { flora, terrain: { pos, tone } } = buildSite({ lat, lon, tier: 'medium', ...plan }), near = [];
        for (let i = 0; i < pos.length / 3; i += 11) if (Math.hypot(pos[3 * i], pos[3 * i + 1]) < 1500) near.push(tone.slice(4 * i, 4 * i + 3));
        assert.ok(near.length > 20);
        return { flora, near };
    };
    for (const [lat, lon] of [[-21.2, -159.77], [51.38, 179.26]]) for (const c of place(lat, lon).near) assert.ok(c[0] < 130 && c[1] >= c[2], `no white ground at ${lat} (${c})`);
    const rothera = place(-67.57, -68.13);
    for (const c of rothera.near) assert.ok(c[0] > 200 && c[2] > 200, `ice (${c})`);
    assert.equal(rothera.flora, null);
});

test('unmapped heights are estimated from the district: sheds stay low, tight blocks rise, mapped heights never change', () => {
    const block = (n, gap, size, h = 5) => Array.from({ length: n * n }, (_, i) => { const x = (i % n - n / 2) * (size + gap), y = (Math.floor(i / n) - n / 2) * (size + gap); return { h, rings: [slab(x, y, x + size, y + size)] }; });
    const mean = (list) => { const s = site(list); let sum = 0; const E = s.buildings.edges; for (let i = 4; i < E.length; i += 5) sum += E[i]; return sum / (E.length / 5); };
    const tight = mean(block(20, 1, 9)), loose = mean(block(8, 60, 9)), sheds = mean(block(20, 1, 3.5));
    // (West Africa, where one storey is the rule: geo.heights.test.mjs has the rest.)
    assert.ok(tight > 4.6 && tight < 7, `wall to wall: ${tight.toFixed(1)} m`);
    assert.ok(loose < tight - 0.4, `scattered houses: ${loose.toFixed(1)} m`);
    assert.ok(sheds < tight - 0.4, `sheds: ${sheds.toFixed(1)} m`);
    assert.ok(Math.abs(mean(block(20, 1, 9, 7)) - 7) < 0.05, 'a mapped 7 m stays 7 m');
});

test('what a place is called: by the nearest name for its size; a part is what it belongs to; what has a town\'s streets is no village', () => {
    const road = (m, cls = 'minor') => ({ line: [0, 0, 0, 0, m], cls }), at = (x, places, roads = [], buildings, within) => placeAbout({ places: places.map(([cls, px]) => ({ cls, x: px, y: 0 })), roads, buildings }, x, 0, within);
    assert.equal(at(0, []), '');
    assert.equal(at(300, [['village', 0]]), 'village');
    assert.equal(at(2000, [['village', 0]]), '', 'too far to belong to it');
    assert.equal(at(200, [['village', 0], ['hamlet', 260]]), 'hamlet');
    assert.equal(at(100, [['village', 0], ['city', 2500]]), 'city', 'a city has grown round it');
    assert.equal(at(100, [['village', 0], ['city', 4500]]), 'village', 'out in the country');
    assert.equal(at(30, [['neighbourhood', 0], ['village', 140]]), 'village', 'Lauterbrunnen');
    assert.equal(at(0, [['quarter', 750], ['village', 1264]]), 'village', 'Shirakawa-go');
    assert.equal(at(100, [['suburb', 0]]), 'city', 'a part of something larger than one can see');
    assert.equal(at(100, [['suburb', 0], ['town', 2400]], [road(9000)]), 'town');
    assert.equal(at(100, [['suburb', 0], ['city', 4400]], [], [], 2600), 'city', 'whether its name is among those looked at or not');
    assert.equal(at(300, [['town', 0], ['town', 900]], [road(14000)]), 'city', 'the districts of Istanbul');
    assert.equal(at(300, [['town', 0], ['town', 40]], [road(14000)]), 'town', 'one name in two tiles is one');
    assert.equal(at(100, [['farm', 0]]), 'hamlet');
    assert.equal(at(230, [['village', 0]], [road(11700), road(9000, 'service'), road(9000, 'path')]), 'village', 'the lanes of Pyrgi');
    assert.equal(at(230, [['village', 0]], [road(9000), road(7300, 'primary')]), 'town', 'a ward of Surabaya');
    assert.equal(at(80, [['town', 0]], [road(3000)]), 'village', 'Monsanto, a town by name');
    assert.equal(at(80, [['town', 0]], [road(9000)]), 'town');
    const slabs = (n, h) => Array.from({ length: n }, (_, i) => ({ h, ax: 20 * i, ay: 0, rings: [[0, 0, 60, 0, 60, 12, 0, 12]] }));
    assert.equal(at(80, [['town', 0]], [road(4300), road(29000, 'service')], slabs(12, 16)), 'town', 'Apatity: blocks of flats on service roads');
    assert.equal(at(80, [['town', 0]], [road(4300)], slabs(3, 16)), 'village', 'three large hotels');
    assert.equal(at(80, [['city', 0]], [road(3000)]), 'city');
});

test('the backup schema (Shortbread) reads as the same map', () => {
    const f = (kind, extra = {}) => ({ type: 2, tags: { kind, ...extra }, rings: [[0, 0, 1, 1]] });
    const m = fromShortbread({ buildings: [{}, { height: 186, min_height: 12, part: true }, { height: 200, hide_3d: true }].map((tags) => ({ type: 3, tags, rings: [[0, 0, 1, 0, 1, 1]] })), water_polygons: [f('river')], land: [f('park'), f('quarry')],
        streets: [f('residential'), f('subway'), f('primary', { tunnel: true })], street_polygons: [f('pedestrian')], place_labels: [f('village'), f('state_capital')] });
    assert.deepEqual(m.building.map(({ tags: q }) => [q.render_height, q.render_min_height, !!q.hide_3d]), [[5, 0, false], [186, 12, false], [200, 0, true]], 'where nobody has mapped one it is estimated like any other');
    assert.equal(m.landcover.length, 1);
    assert.deepEqual(m.transportation.map((r) => [r.tags.class, r.tags.brunnel]), [['minor', undefined], ['primary', 'tunnel'], ['pedestrian', undefined], ['transit', undefined]]);
    assert.deepEqual(m.place.map((p) => p.tags.class), ['village', 'city']);
    for (const k of LAYERS) assert.ok(Array.isArray(m[k]), k);
});

test('where the map is silent the satellite says what the ground is: grass in the country and in gardens, paving in a town', () => {
    const buildings = [];
    for (let i = 0; i < 12; i++) for (let j = 0; j < 12; j++) buildings.push({ cx: -1000 + i * 18, cy: -100 + j * 18, area: 150 });
    const seen = (green) => (x, y, out) => { const c = green ? [70, 105, 55] : [120, 118, 112]; for (let i = 0; i < 3; i++) out[i] = c[i]; };
    const lush = soilOf({ buildings }, seen(true)), grey = soilOf({ buildings }, seen(false));
    assert.ok(lush.town(-900, 0) > 0.9 && lush.town(900, 0) === 0);
    for (const [x, y] of [[900, 0], [-900, 0], [5, 5], [2390, -2390]]) assert.ok(lush.lawn(x, y) && !grey.lawn(x, y), `${x}, ${y}`);
    assert.ok(Number.isFinite(lush.green(1e5, -1e5)), 'past its edge too');
});

test('a shore runs true between the cells of the ground map, and no lamp or bench stands in the water', () => {
    // Water east of a line that leans 1 m in 9 (every tile draws it); houses on the west bank.
    const lat = 48, lon = 11, plan = tilePlan(lat, lon, 'high'), k = 2 ** 14, s = Math.sin(lat * Math.PI / 180), mpp = Math.cos(lat * Math.PI / 180) * 2 * Math.PI * 6378137;
    const cx = (lon + 180) / 360, cy = 0.5 - Math.log((1 + s) / (1 - s)) / (4 * Math.PI), shore = (y) => 9.3 + y / 9;
    for (const t of plan.vec) {
        const at = (r) => r.map((v, i) => (i % 2 ? (cy - v / mpp) * k - t.y : (cx + v / mpp) * k - t.x));
        t.layers = { water: [{ type: 3, tags: {}, rings: [at([shore(-150), -150, 400, -150, 400, 150, shore(150), 150])] }], building: [-60, -30, 0, 30].map((y) => ({ type: 3, tags: { render_height: 9 }, rings: [at([-40, y, -25, y, -25, y + 12, -40, y + 12])] })) };
    }
    for (const t of plan.dem) { t.size = 64; t.data = new Float32Array(4096).fill(100); }
    const site = buildSite({ lat, lon, tier: 'high', ...plan }), { cover, n, cell } = site.near, [e, north] = site.stand;
    let worst = 0;
    for (let j = Math.floor(n / 2 - 40 / cell); j < n / 2 + 40 / cell; j++) {
        const y = (j + 0.5 - n / 2) * cell, wet = (i) => cover[4 * (j * n + i) + 2] / 255;
        let i = 1;
        while (i < n && wet(i) < 0.5) i++;
        const x = (i + 0.5 - (wet(i) - 0.5) / (wet(i) - wet(i - 1)) - n / 2) * cell;      // where the shader puts the edge
        worst = Math.max(worst, Math.abs(x + e - shore(y + north)));
    }
    assert.ok(worst < 0.03, `off by up to ${worst.toFixed(2)} m on cells of ${cell} m`);
    for (let i = 0; i < site.lamps.length; i += 4) assert.ok(site.lamps[i] + e < shore(site.lamps[i + 1] + north) + 1, 'a lamp ashore');
    for (let i = 0; i < (site.town?.props.length ?? 0); i += 3) assert.ok(site.town.props[i] + e < shore(site.town.props[i + 1] + north) + 1, 'a thing ashore');
});

test('the houses\' colours from above: every house has its own, and low has no use for them', () => {
    const houses = [{ h: 9, rings: [slab(-40, 20, -20, 40)] }, { h: 12, rings: [slab(20, 20, 44, 40)] }], at = (s, x, y) => { const i = Math.floor((x - s.stand[0]) / 2 + WALLS_N / 2), j = Math.floor((y - s.stand[1]) / 2 + WALLS_N / 2), o = 4 * (j * WALLS_N + i); return [...s.walls.slice(o, o + 4)]; };
    const s = site(houses, { tier: 'medium' });
    assert.equal(s.walls.length, WALLS_N * WALLS_N * 4);
    for (const [x, y] of [[-30, 30], [32, 30]]) { const c = at(s, x, y); assert.ok(c[3] >= 128 && c[0] + c[1] + c[2] > 90, String(c)); }
    assert.deepEqual(at(s, 0, 30), [0, 0, 0, 0]);
    assert.equal(site(houses).walls, null);
});

test('a town always has a lamp near the viewer; far from any house there is none', () => {
    const at = (houses) => {
        const plan = tilePlan(48, 11, 'medium'), k = 2 ** 14, s = Math.sin(48 * Math.PI / 180), mpp = Math.cos(48 * Math.PI / 180) * 2 * Math.PI * 6378137, cx = (11 + 180) / 360, cy = 0.5 - Math.log((1 + s) / (1 - s)) / (4 * Math.PI);
        for (const t of plan.vec) {
            const ring = (x, y) => [x, y, x + 12, y, x + 12, y + 10, x, y + 10].map((v, i) => (i % 2 ? (cy - v / mpp) * k - t.y : (cx + v / mpp) * k - t.x));
            t.layers = { building: houses.map(([x, y]) => ({ type: 3, tags: { render_height: 8 }, rings: [ring(x, y)] })) };
        }
        for (const t of plan.dem) { t.size = 64; t.data = new Float32Array(4096).fill(100); }
        const { lamps } = buildSite({ lat: 48, lon: 11, tier: 'medium', ...plan });
        return Array.from({ length: lamps.length / 4 }, (_, i) => Math.hypot(lamps[4 * i], lamps[4 * i + 1]));
    };
    const town = at([[40, 30], [-60, 20], [25, -50]]);
    assert.ok(town.length === 1 && town[0] > 6 && town[0] < 21, String(town));
    assert.equal(at([[900, 900]]).length, 0);
});
