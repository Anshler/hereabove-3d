// What lies lower than the ground (js/geo/sunk.js): streets between their kerbs, calm water behind quays and banks. Nothing may gape between the ground,
// the sheet that shows what is sunk and the stones between them, and it must be the same from every spot.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { tilePlan, buildSite, SOAK_N, SOAK_M } from '../js/geo/scenery.js';
import { MAT, REACH, regionOf, surfaceOf } from '../js/geo/town.js';
import { contours, kerbLeft, kerbOf, quayLeft, KERB_M, LONE, QUAY_M, WATER_M } from '../js/geo/sunk.js';
import { latLonToOffset, offsetToLatLon } from '../js/geo/stepping.js';
import { TERRAIN_VERT, TERRAIN_FRAG } from '../js/render/shaders/scenery.glsl.js';

const slab = (x0, y0, x1, y1) => [x0, y0, x1, y0, x1, y1, x0, y1], close = (a, b, tol, msg) => assert.ok(Math.abs(a - b) <= tol, `${msg ?? ''} expected ${b} ± ${tol}, got ${a}`);
/** A town by a canal; the land rises 1 m in 50 to the east. `from`: metres from the place the viewer stands at. */
function site(lat, lon, { tier = 'medium', from = [0, 0], houses = true, deck = false, home } = {}) {
    const spot = offsetToLatLon({ lat, lon }, ...from), at = [spot.lat, spot.lon], plan = tilePlan(...at, tier), k = 2 ** 14, s = Math.sin(lat * Math.PI / 180), wide = Math.cos(lat * Math.PI / 180) * 2 * Math.PI * 6378137, cx = (lon + 180) / 360, cy = 0.5 - Math.log((1 + s) / (1 - s)) / (4 * Math.PI);
    const buildings = houses ? Array.from({ length: 60 }, (_, i) => slab(-190 + (i % 20) * 20, [-46, 22, 48][Math.floor(i / 20)], -173 + (i % 20) * 20, [-30, 36, 62][Math.floor(i / 20)])) : [];
    for (const t of plan.vec) {
        const to = (r) => r.map((v, i) => (i % 2 ? (cy - v / wide) * k - t.y : (cx + v / wide) * k - t.x));
        t.layers = {
            building: buildings.map((r) => ({ type: 3, tags: { render_height: 14 }, rings: [to(r)] })),
            transportation: [...[['primary', [-300, 0, 300, 9]], ['service', [30, 0, 30, 80]], ['minor', [-60, -28, -60, 80]], ...(deck ? [['secondary', [0, -80, 0, 0]]] : [])].map(([c, p]) => ({ type: 2, tags: { class: c }, rings: [to(p)] })),
                ...(deck ? [{ type: 3, tags: { class: 'bridge', brunnel: 'bridge' }, rings: [to(slab(-9, -32, 9, -8))] }] : [])],
            water: [{ type: 3, tags: { class: 'river' }, rings: [to([-300, -26, 300, -20, 300, -14, -300, -20])] }],
        };
    }
    for (const t of plan.dem) { const kd = 2 ** t.z; t.size = 64; t.data = Float32Array.from({ length: 4096 }, (_, i) => 100 + ((t.x + (i % 64 + 0.5) / 64) / kd - cx) * wide / 50); }
    return buildSite({ lat: at[0], lon: at[1], tier, vec: plan.vec, dem: plan.dem, sat: plan.sat, exact: true, home });
}
const AMSTERDAM = [52.37, 4.88];

test('contours: true to a few centimetres, what is inside on the left, closed where it closes, straight where it is straight', () => {
    // A disc and a slanting edge, painted as the ground map does it: the share of each cell inside.
    const n = 128, cell = 0.5, painted = (far) => Uint8Array.from({ length: 4 * n * n }, (_, k) => { const i = (k >> 2) % n, j = Math.floor((k >> 2) / n); return k % 4 === 1 ? 255 * Math.min(1, Math.max(0, 0.5 + far((i + 0.5 - n / 2) * cell, (j + 0.5 - n / 2) * cell) / 2)) : 0; }), disc = contours(painted((x, y) => 12 - Math.hypot(x - 3, y)), n, cell, 30, 1);
    assert.equal(disc.length, 1);
    const [p] = disc;
    let area = 0;
    for (let i = 0; i + 3 < p.length; i += 2) { area += (p[i] * p[i + 3] - p[i + 2] * p[i + 1]) / 2; close(Math.hypot(p[i] - 3, p[i + 1]), 12, 0.04); }
    assert.ok(p[0] === p.at(-2) && p[1] === p.at(-1) && area > 440 && area < 453, `counter-clockwise: ${area}`);
    const [q, more] = contours(painted((x, y) => y - 0.3 * x), n, cell, 20, 1);
    assert.ok(!more && q.length === 4, `${q.length / 2} points for a straight line`);
    assert.equal(contours(painted(() => -9), n, cell, 20, 1).length, 0);
});

test('every region has a kerb of a sensible height and quays; kerbs and depths run out evenly', () => {
    for (const [a, o] of [[35.66, 139.7], [21.03, 105.85], [48.86, 2.35], [46.02, 7.75], [40.7, -74], [41.9, 12.5], [-23.5, -46.6], [0, -150]]) { const k = kerbOf(regionOf(a, o)); assert.ok(k.h >= 0.08 && k.h <= 0.2 && k.w >= 0.12 && k.w <= 0.32 && k.c.every((v) => v > 80 && v < 240)); }
    assert.ok(kerbLeft(0) === 1 && kerbLeft(KERB_M) === 0 && quayLeft(100) === 1 && quayLeft(QUAY_M) === 0);
});

test('the carriageway lies a kerb lower than its pavement, the canal behind a wall; a drive is level, a house stands where it stood', () => {
    const s = site(...AMSTERDAM), O = s.open, bare = surfaceOf(s.terrain), low = (x, y) => { const i = Math.floor(x / O.cell + O.u), j = Math.floor(y / O.cell + O.v); return bare((i + 0.5 - O.u) * O.cell, (j + 0.5 - O.v) * O.cell) - O.z[j * O.n + i]; }, [e, n] = s.stand;
    close(low(10 - e, 0.3 - n), s.sunk.high, 0.02, 'the street');
    close(low(30 - e, 14 - n), 0, 0.02, 'a drive');
    close(low(10 - e, 14 - n), 0, 0.02, 'its pavement');
    const d = low(10 - e, -19.9 - n);
    assert.ok(d > 0.6 && d < 2, `the canal: ${d}`);
    assert.equal(site(...AMSTERDAM, { tier: 'low' }).sunk, null, 'nothing of it on low');
    assert.equal(site(...AMSTERDAM, { houses: false }).sunk.high, 0, 'no kerbs out of town');
});

test('a bridge the map draws as an area has its kerbs beside the street, not along the edge of a hole in the pavement', () => {
    const s = site(...AMSTERDAM, { deck: true }), [e, n] = latLonToOffset({ lat: AMSTERDAM[0], lon: AMSTERDAM[1] }, s.at.lat, s.at.lon, [0, 0]);
    const kerbed = (x, y) => s.soak[4 * (Math.floor(((y - n) / SOAK_M + 0.5) * SOAK_N) * SOAK_N + Math.floor(((x - e) / SOAK_M + 0.5) * SOAK_N)) + 2];
    for (const x of [-7.5, -5, 0, 5, 7.5]) for (const y of [-26, -20, -14]) assert.ok(kerbed(x, y) > 240, `${x}, ${y}: ${kerbed(x, y)}`);
});

test('no gap: wherever the ground is left out, the sheet lies under it, as deep as the stones reach', () => {
    const s = site(...AMSTERDAM), { pos, index, sink } = s.sunk, { near } = s, bare = surfaceOf(s.terrain), cover = (c, x, y) => { const u = x / near.cell + near.n / 2 - 0.5, v = y / near.cell + near.n / 2 - 0.5, i = Math.floor(u), j = Math.floor(v), a = u - i, b = v - j, o = 4 * (j * near.n + i) + c, r = near.cover; return ((r[o] * (1 - a) + r[o + 4] * a) * (1 - b) + (r[o + 4 * near.n] * (1 - a) + r[o + 4 * near.n + 4] * a) * b) / 255; };
    const soak = (x, y) => s.soak[4 * (Math.floor((y / SOAK_M + 0.5) * SOAK_N) * SOAK_N + Math.floor((x / SOAK_M + 0.5) * SOAK_N)) + 2] / 255, seen = { 1: 0, 2: 0 };
    const under = (kind, x, y) => {
        for (let t = 0; t < index.length; t += 3) {
            const [a, b, c] = [index[t], index[t + 1], index[t + 2]];
            if (sink[2 * a] !== kind) continue;
            const x1 = pos[3 * b] - pos[3 * a], y1 = pos[3 * b + 1] - pos[3 * a + 1], x2 = pos[3 * c] - pos[3 * a], y2 = pos[3 * c + 1] - pos[3 * a + 1], D = x1 * y2 - x2 * y1, X = x - pos[3 * a], Y = y - pos[3 * a + 1], v = (X * y2 - x2 * Y) / D, w = (x1 * Y - X * y1) / D;
            if (v >= -1e-4 && w >= -1e-4 && v + w <= 1.0001) return pos[3 * a + 2] + (pos[3 * b + 2] - pos[3 * a + 2]) * v + (pos[3 * c + 2] - pos[3 * a + 2]) * w;
        }
        return null;
    };
    for (let x = -190; x < 190; x += 7.3) for (let y = -40; y < 60; y += 1.7) {
        const r = Math.hypot(x, y);
        for (const [kind, far, on] of [[1, 60, r < 60 ? Math.min(cover(0, x, y), soak(x, y)) : 0], [2, 200, cover(2, x, y)]]) {
            if (r > far || on < 0.42) continue;
            const z = under(kind, x, y), d = z === null ? null : bare(x, y) - z;
            assert.ok(d !== null && d > -0.02 && d < 2.1, `${kind} at ${x.toFixed(1)}, ${y.toFixed(1)}: ${d}`);
            seen[kind]++;
        }
    }
    assert.ok(seen[1] > 30 && seen[2] > 60, JSON.stringify(seen));
    // (Closely where the kerbs run out: the ground's triangles are larger there than its rings. Seen through a hole the sky is a bright patch on the street.)
    let rim = 0;
    for (let x = -62; x < 62; x += 0.7) for (let y = -62; y < 62; y += 0.7) { const r = Math.hypot(x, y); if (r < 50 || r > 61.5 || Math.min(cover(0, x, y), soak(x, y)) < 0.5) continue; rim++; assert.ok(under(1, x, y) !== null, `a hole in the street at ${x.toFixed(1)}, ${y.toFixed(1)}`); }
    assert.ok(rim > 100, `${rim}`);
    assert.ok(index.every((i) => i < pos.length / 3), 'corners that are none');
    // The stones start at the ground and end under the sheet.
    const t = s.town.solid;
    let tops = 0, feet = 0;
    for (let i = 0; i < t.pos.length / 3; i++) if (t.tone[4 * i + 3] === MAT.plain && Math.round(t.nor[4 * i + 3]) === 3) { const [x, y, z] = t.pos.subarray(3 * i, 3 * i + 3), up = z - bare(x, y); assert.ok(up < 0.1 && up > -0.6, `${up}`); if (up > 0) tops++; else feet++; }
    assert.ok(tops > 400 && feet > 200, `${tops} ${feet}`);
});

test('one step on, the kerbs and quays are where they were', () => {
    const a = site(...AMSTERDAM), b = site(...AMSTERDAM, { from: [3.7, 1.9], home: a.home }), step = latLonToOffset(a.at, b.at.lat, b.at.lon, [0, 0]);
    const edge = (s) => { const t = s.town.solid, out = []; for (let i = 0; i < t.pos.length / 3; i += 1) if (t.tone[4 * i + 3] === MAT.plain && t.nor[4 * i + 3] === 3 && Math.abs(t.nor[4 * i + 2]) > 120) out.push(t.pos.subarray(3 * i, 3 * i + 3)); return out; };
    const A = edge(a).filter(([x, y]) => Math.hypot(x, y) < 45), B = edge(b), rise = b.groundM - a.groundM;
    assert.ok(A.length > 200);
    // (The streets and the canal run east: across them they lie to a hand's breadth.)
    let off = 0;
    for (const [x, y, z] of A) if (!B.some((q) => Math.abs(q[0] + step[0] - x) < 1.1 && Math.abs(q[1] + step[1] - y) < 0.12 && Math.abs(q[2] + rise - z) < 0.06)) off++;
    assert.ok(off / A.length < 0.02, `${off} of ${A.length}`);
    assert.equal(a.sunk.high, b.sunk.high);
});

/** A river 60 m wide that lies 8 m under a town's quays, with bridges at 200 and 310 m to the east and a footbridge at 40 that first runs along the quay. */
function deepRiver(tier = 'medium') {
    const [lat, lon] = [48.85, 2.35], plan = tilePlan(lat, lon, tier), k = 2 ** 14, s = Math.sin(lat * Math.PI / 180), wide = Math.cos(lat * Math.PI / 180) * 2 * Math.PI * 6378137, cx = (lon + 180) / 360, cy = 0.5 - Math.log((1 + s) / (1 - s)) / (4 * Math.PI);
    const houses = Array.from({ length: 80 }, (_, i) => slab(-390 + (i % 40) * 20, i < 40 ? 12 : -110, -374 + (i % 40) * 20, i < 40 ? 30 : -92));
    for (const t of plan.vec) {
        const to = (r) => r.map((v, i) => (i % 2 ? (cy - v / wide) * k - t.y : (cx + v / wide) * k - t.x));
        t.layers = {
            building: houses.map((r) => ({ type: 3, tags: { render_height: 14 }, rings: [to(r)] })),
            transportation: [200, 310, 40].map((x) => ({ type: 2, tags: { class: x < 100 ? 'path' : 'secondary', brunnel: 'bridge' }, rings: [to(x < 100 ? [20, -5.5, 44, -6.5, 54, -74] : [x, -74, x, -6])] })),
            water: [{ type: 3, tags: { class: 'river' }, rings: [to(slab(-900, -70, 900, -10))] }],
        };
    }
    for (const t of plan.dem) { const kd = 2 ** t.z, n = 512; t.size = n; t.data = Float32Array.from({ length: n * n }, (_, i) => { const y = (cy - (t.y + (Math.floor(i / n) + 0.5) / n) / kd) * wide; return y < -10 && y > -70 ? 92 : 100; }); }
    return buildSite({ lat, lon, tier, vec: plan.vec, dem: plan.dem, sat: plan.sat, exact: true });
}

test('a river is level as far as it is drawn, up to its bridges and under them, and beyond the near map as within it', () => {
    const s = deepRiver(), { pos, sink } = s.sunk, z = { near: [], far: [], under: [] };
    assert.equal(s.sunk.far, WATER_M);
    for (let i = 0; i < pos.length / 3; i++) {
        const [x, y, h] = pos.subarray(3 * i, 3 * i + 3), r = Math.hypot(x, y);
        if (sink[2 * i] >= 2 && y > -68 && y < -12 && r < WATER_M - 4) (sink[2 * i] >= 3 ? z.under : r < 150 ? z.near : z.far).push(h + r * r * 6.8e-8);
    }
    const level = z.near.toSorted((a, b) => a - b)[z.near.length >> 1];
    assert.ok(z.near.length > 50 && z.far.length > 100 && z.under.length > 8, `${z.near.length} ${z.far.length} ${z.under.length}`);
    assert.ok(level < -6.5 && level > -9, `the water lies at ${level}`);
    for (const [where, all] of Object.entries(z)) assert.ok(Math.max(...all) - level < 0.15 && level - Math.min(...all) < 0.15, `${where}: ${Math.min(...all)} … ${Math.max(...all)}, not ${level}`);
    // A wall all along it, as high as the ground and down into the water; and what is dark from behind looks out over the water.
    const t = s.town.solid, tall = new Set();
    let out = 0;
    for (let q = 0; q < t.index.length; q += 3) {
        const v = [t.index[q], t.index[q + 1], t.index[q + 2]], [x, y] = [0, 1].map((c) => (t.pos[3 * v[0] + c] + t.pos[3 * v[1] + c] + t.pos[3 * v[2] + c]) / 3), hs = v.map((i) => t.pos[3 * i + 2]), side = Math.abs(y + 10) < 0.6 ? -1 : Math.abs(y + 70) < 0.6 ? 1 : 0;
        if (!side || Math.abs(t.nor[4 * v[0] + 2]) > 30) continue;
        if (Math.max(...hs) > -0.8 && Math.min(...hs) < level + 1.6) tall.add(`${side}${Math.round(x / 10)}`);
        if (t.tone[4 * v[0] + 3] === MAT.skin && t.nor[4 * v[0] + 3] >= LONE && Math.abs(t.nor[4 * v[0] + 1]) > 100) { out++; assert.ok(Math.sign(t.nor[4 * v[0] + 1]) === side, `a wall at ${x.toFixed(0)}, ${y.toFixed(0)} shows its back`); }
    }
    for (const side of [1, -1]) for (let x = -37; x <= 37; x++) if (Math.abs(x - 20) > 1 && Math.abs(x - 31) > 1 && !(x > 1 && x < 7)) assert.ok(tall.has(`${side}${x}`), `no wall at ${10 * x} m on side ${side}`);
    assert.ok(out > 60, `${out} faces of a wall near by`);
});

test('the bank is as high beside a bridge\'s foot as anywhere: no pavement sinks to the water there', () => {
    const s = deepRiver(), g = surfaceOf(s.terrain);
    for (let x = 14; x <= 60; x++) for (const y of [-9.8, -9.3, -8.5, -7, -5]) assert.ok(g(x, y) > -0.3, `${g(x, y).toFixed(2)} m at ${x}, ${y}`);
});

test('the ground\'s own depth goes ahead under all that is seen of the water and its walls, and elsewhere just under the ground', () => {
    const s = deepRiver(), { low, sunk, terrain: t, near, town: { solid: w } } = s, pos = t.pos.slice(), wet = (x, y) => { const o = 4 * (Math.floor(y / near.cell + near.n / 2) * near.n + Math.floor(x / near.cell + near.n / 2)); return near.cover[o + 2] > 100; };
    assert.equal(low.length, pos.length / 3);
    for (let i = 0; i < low.length; i++) pos[3 * i + 2] -= low[i] ? sunk.most : 0.25;      // (TERRAIN_VERT AHEAD)
    const ahead = surfaceOf({ pos, A: t.A, K: t.K }), seen = { water: 0, wall: 0 }, level = Math.max(...Array.from({ length: sunk.pos.length / 3 }, (_, i) => (sunk.sink[2 * i] >= 2 && Math.abs(sunk.pos[3 * i + 1] + 40) < 20 && Math.abs(sunk.pos[3 * i]) < 90 ? sunk.pos[3 * i + 2] : -99)));
    // (What of a wall is under water nobody sees.)
    const under = (what, x, y, z) => { const r = Math.hypot(x, y); if (r > WATER_M - 6 || r < 2 || z < level - 0.05) return; seen[what]++; assert.ok(ahead(x, y) < z + 0.02, `${what} at ${x.toFixed(0)}, ${y.toFixed(0)}: ${z.toFixed(2)} lies behind ${ahead(x, y).toFixed(2)}`); };
    for (let i = 0; i < sunk.pos.length / 3; i++) { const [x, y, z] = sunk.pos.subarray(3 * i, 3 * i + 3); if (sunk.sink[2 * i] >= 2 && y > -69 && y < -11 && (Math.abs(x) > 250 || wet(x, y) || sunk.sink[2 * i] >= 3)) under('water', x, y, z); }
    for (let i = 0; i < w.pos.length / 3; i++) if (w.tone[4 * i + 3] === MAT.skin && w.nor[4 * i + 3] >= LONE) under('wall', ...w.pos.subarray(3 * i, 3 * i + 3));
    assert.ok(seen.water > 100 && seen.wall > 200, JSON.stringify(seen));
    for (let i = 0; i < low.length; i++) if (low[i]) { const y = t.pos[3 * i + 1], r = Math.hypot(t.pos[3 * i], y); assert.ok(r > 300 || (y < 25 && y > -105), `low at ${y.toFixed(0)}, ${r.toFixed(0)} m off, where no water is`); }
    // And what of the ground nobody sees over the water costs next to nothing.
    let over = 0, all = 0;
    for (const [a, n] of t.street) for (let k = a; k < a + n; k += 3) { const v = [0, 1, 2].map((q) => t.index[k + q]); if (Math.hypot(t.pos[3 * v[0]], t.pos[3 * v[0] + 1]) > 200) continue; all++; if (v.every((i) => t.pos[3 * i + 1] < -26 && t.pos[3 * i + 1] > -54)) over++; }
    assert.ok(over < 0.09 * all, `${over} of ${all} triangles lie over the middle of the river`);
});

test('the shader and the builder speak of the same maps', () => {
    assert.ok(TERRAIN_VERT.includes('attribute vec2 aSink') && TERRAIN_FRAG.includes('vP.xy / 128.0') && SOAK_M === 128 && KERB_M < 64 && QUAY_M < 0.44 * 512);
    assert.match(TERRAIN_FRAG, /on = mix\(textureLod\(uCoverF, vP\.xy \/ uMapM\.z \+ 0\.5, 0\.0\)\.rb, on, k\)/, 'past the near map the far one says where water is');
    assert.equal(REACH.low.street, 0);
});
