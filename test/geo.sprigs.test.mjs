// Trees leaf by leaf (js/geo/sprigs.js, and js/geo/flora.js growFine): leaves of their true size, as much green at every distance, and a tree that stays the tree it is
// when one comes nearer. On made-up trees, no network.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { FINE, KIND, PLANTS, PLANT_IDS, SPRIGS, Sprigs, VIEWS, Wood, buildFlora, growFine } from '../js/geo/flora.js';
import { KINDS, KIND_ID, LODS, SORT, lodOf, sprigMesh } from '../js/geo/sprigs.js';
import { anchorOf } from '../js/geo/anchor.js';

const ID = (n) => PLANT_IDS.indexOf(n);
const sizes = (kind) => { const m = sprigMesh(kind, 0), l = new Map(); m.base.forEach((v, i) => { if (i % 4 === 3 && v >= 0) l.set(v, m.turn[i]); }); return [...l.values()]; }, mean = (a) => a.reduce((s, v) => s + v, 0) / a.length;

test('every kind of sprig: whole meshes, fewer triangles from fineness to fineness, the same leaves and as much green', () => {
    for (const k of KINDS) {
        const all = Array.from({ length: LODS }, (_, l) => sprigMesh(k.id, l)), area = (m) => { const one = new Map(); let sum = 0; for (let i = 0; i < m.index.length; i += 3) { const [p, q, r] = m.index.subarray(i, i + 3); if (m.base[4 * p + 3] < 0) continue; const at = (v) => [m.position[3 * v], m.position[3 * v + 1]], [a, b, c] = [at(p), at(q), at(r)]; sum += Math.abs((b[0] - a[0]) * (c[1] - a[1]) - (c[0] - a[0]) * (b[1] - a[1])) / 2 * m.turn[4 * p + 3] ** 2; one.set(m.base[4 * p + 3], 1); } return [sum, one]; };
        const first = area(all[0]);
        all.forEach((m, l) => {
            const n = m.position.length / 3;
            assert.ok([m.base, m.turn, m.position].every((a) => a.every(Number.isFinite)) && m.base.length === 4 * n && m.turn.length === 4 * n, `${k.name} ${l}`);
            assert.ok(m.index.every((i) => i < n), `${k.name} ${l}: indices`);
            for (let v = 0; v < n; v++) { const w = m.base[4 * v + 3]; assert.ok(w < 0 || Math.floor(w) === k.sort, `${k.name}: what its corners are`); assert.ok(Math.hypot(m.base[4 * v], m.base[4 * v + 1], m.base[4 * v + 2]) < 1.5); }
            if (l) assert.ok(m.index.length <= all[l - 1].index.length, `${k.name} ${l}: no more triangles than nearer by`);
            const [sum, one] = area(m);
            if (k.sort !== SORT.bud) assert.ok(Math.abs(sum / first[0] - 1) < 0.35, `${k.name} ${l}: ${sum.toFixed(3)} of ${first[0].toFixed(3)}`);
            for (const w of one.keys()) assert.ok(first[1].has(w), `${k.name} ${l}: a leaf that is not there from near`);
        });
    }
});

test('leaves have their true size', () => {
    const cm = (plant) => 100 * SPRIGS[ID(plant)].m * mean(sizes(SPRIGS[ID(plant)].kind));
    for (const [plant, from, to] of [['maple', 6, 9], ['zelkova', 4.3, 6], ['plane', 12, 16], ['ginkgo', 5.5, 7.5], ['evergreen', 7, 9.5], ['cherry', 7, 9.5], ['broad', 7.5, 10], ['birch', 3.8, 5.5], ['olive', 4, 6.5]]) assert.ok(cm(plant) > from && cm(plant) < to, `${plant}: ${cm(plant).toFixed(1)} cm`);
    const flower = 200 * SPRIGS[ID('cherry')].m * mean(sizes(KIND_ID.blossom));
    assert.ok(flower > 3 && flower < 4.5, `a cherry's flower: ${flower.toFixed(1)} cm`);
});

test('a tree is the same tree from everywhere: farther off some of its sprigs are gone and none is new or elsewhere, and its limbs stay', () => {
    for (const name of ['broad', 'zelkova', 'cherry', 'maple', 'ginkgo', 'birch', 'evergreen', 'pine', 'plane', 'shrub', 'spruce', 'palm', 'bamboo']) {
        const S = PLANTS[name], h = (S.h0 + S.h1) / 2, grown = [9, 30, 80].map((d) => { const s = new Sprigs(120000, 21), w = new Wood(90000); growFine({ x: 0, y: d, z: 0, id: ID(name), h, r: h * S.r, seed: 0.37, d }, s, w); return { d, s, w }; });
        // (To the centimetre, whichever way a number between two of them is rounded.)
        const place = ({ s, d }, i, a = 0, b = 0, c = 0) => `${Math.round(100 * s.pos[3 * i] + a)},${Math.round(100 * (s.pos[3 * i + 1] - d) + b)},${Math.round(100 * s.pos[3 * i + 2] + c)}`, near = new Set(), E = [-0.01, 0.01];
        for (let i = 0; i < grown[0].s.n; i++) for (const a of E) for (const b of E) for (const c of E) near.add(place(grown[0], i, a, b, c));
        let last = Infinity;
        for (const g of grown) {
            assert.ok(g.s.n > 5 && g.s.n <= last && g.w.i > 0, `${name} at ${g.d} m: ${g.s.n} sprigs`);
            last = g.s.n;
            for (let i = 0; i < g.s.n; i++) { assert.ok(near.has(place(g, i)), `${name} at ${g.d} m: a sprig that was not there from near`); assert.ok(Math.hypot(g.s.pos[3 * i], g.s.pos[3 * i + 1] - g.d) < h * S.r * 1.6 + 1.2 && g.s.pos[3 * i + 2] < h * 1.12 + 1, `${name}: a sprig far outside its crown`); }
        }
    }
});

const MPP = 2 * Math.PI * 6378137, box = (x0, y0, x1, y1) => [x0, y0, x1, y0, x1, y1, x0, y1];
function fill(rings, n, cell, visit, u = n / 2, v = n / 2) {
    const g = (q) => q / cell + v, h = (q) => q / cell + u;
    for (let y = 0; y < n; y++) {
        const xs = [];
        for (const r of rings) for (let i = 0, m = r.length; i < m; i += 2) { const j = (i + 2) % m, a = g(r[i + 1]) - y - 0.5, b = g(r[j + 1]) - y - 0.5; if (a > 0 !== b > 0) xs.push(h(r[i]) + (h(r[j]) - h(r[i])) * a / (a - b)); }
        xs.sort((a, b) => a - b);
        for (let i = 0; i + 1 < xs.length; i += 2) for (let x = Math.max(0, Math.round(xs[i])); x < Math.min(n, Math.round(xs[i + 1])); x++) visit(y * n + x);
    }
}
const road = (ax, ay, bx, by, half, cls) => { const l = Math.hypot(bx - ax, by - ay), ux = (bx - ax) / l * half, uy = (by - ay) / l * half; return { half, cls, line: [ax, ay, bx, by, l], rings: [[ax - uy, ay + ux, bx - uy, by + ux, bx + uy, by - ux, ax + uy, ay - ux]] }; };
const plant = (map, { lat = 48.85, lon = 2.35, tier = 'max', green = false, town = null } = {}) => buildFlora({
    map: { green: [], water: [], roads: [], buildings: [], lamps: new Float32Array(0), ...map }, elev: () => 30, z0: 30, home: { lat, lon, z: 30, dry: false }, tier, fill, town, az: 90, side: 1,
    w: anchorOf({ cx: (lon + 180) / 360, cy: 0.35, mpp: Math.cos(lat * Math.PI / 180) * MPP }, lat), rect: [-3000, -3000, 3000, 3000], colour: (x, y, c) => { [c[0], c[1], c[2]] = green ? [40, 62, 46] : town ? [110, 110, 108] : [84, 96, 74]; },
});
const wood = { green: [Object.assign([box(-900, -900, 900, 900)], { kind: KIND.wood })] }, street = { roads: [road(-400, 0, 400, 0, 6, 'secondary')] };

test('only High and Max grow leaves one by one, and keep to their triangles in the deepest wood', () => {
    for (const tier of ['low', 'medium']) assert.equal(plant(street, { tier }).sprigs, null, tier);
    for (const tier of ['high', 'max']) for (const map of [street, wood]) {
        const { sprigs: s } = plant(map, { tier, green: map === wood });
        let tris = 0, end = 0, was = -1;
        for (const [kind, lod, sector, from, n] of s.runs) {
            assert.equal(from, end, 'one run after the other');
            const key = (kind * LODS + lod) * (VIEWS + 1) + sector;
            assert.ok(key > was && sector <= VIEWS, 'by kind, fineness and sector');
            was = key; end += n;
            tris += n * sprigMesh(kind, lod).index.length / 3;
            for (let i = from; i < end; i += 97) { const x = s.pos[3 * i], y = s.pos[3 * i + 1]; if (sector < VIEWS) assert.equal(Math.floor(((Math.atan2(x, y) / (2 * Math.PI) + 1) % 1) * VIEWS) % VIEWS, sector); }
        }
        assert.equal(end, s.n);
        assert.ok(s.n > 800 && s.n <= FINE[tier].sprigs, `${tier}: ${s.n} sprigs`);
        assert.ok(tris > 0.1 * FINE[tier].tris && tris < 1.4 * FINE[tier].tris, `${tier}: ${(tris / 1e6).toFixed(2)} M triangles`);
    }
});

test('of the sprigs that throw shadows those with leaves lie first in their run, so that the card need not ask the others', () => {
    const { sprigs: s } = plant(wood, { green: true }), { cast } = s;
    let at = 0, leafy = 0;
    for (const [kind, far, from, n, some] of cast.runs) {
        assert.ok(from === at && some > 0 && some <= n && KINDS[kind].sort === SORT.leaf && typeof far === 'boolean');
        at += n; leafy += some;
    }
    assert.equal(at, cast.n);
    assert.ok(cast.n > 0.5 * s.n && cast.pos.length === 3 * at && cast.tint.length === 4 * at);
    assert.ok(leafy / at > 0.38 && leafy / at < 0.52, `${(leafy / at).toFixed(2)} of them`);
});

test('wood shows its outside: every triangle of trunks, limbs and twigs is wound the way its normals point', () => {
    const { wood: { pos, normal, index } } = plant(street, { tier: 'max' });
    let out = 0, inward = 0;
    for (let t = 0; t < index.length; t += 3) {
        const [a, b, c] = [0, 1, 2].map((k) => index[t + k]), u = [0, 1, 2].map((k) => pos[3 * b + k] - pos[3 * a + k]), v = [0, 1, 2].map((k) => pos[3 * c + k] - pos[3 * a + k]);
        const n = [u[1] * v[2] - u[2] * v[1], u[2] * v[0] - u[0] * v[2], u[0] * v[1] - u[1] * v[0]], d = [0, 1, 2].reduce((s, k) => s + n[k] * (normal[4 * a + k] + normal[4 * b + k] + normal[4 * c + k]), 0);
        if (Math.hypot(...n) < 1e-9) continue;
        if (d > 0) out++; else inward++;
    }
    assert.ok(out > 10000 && inward < 0.001 * out, `${out} outward, ${inward} inward`);
});

test('nobody arrives with his nose in a tree: the nearest trunk is seven metres off, and a low crown keeps clear of him', () => {
    for (const [lat, lon] of [[48.85, 2.35], [10.7769, 106.7009], [35.66, 139.7], [40.72, -74], [51.5, -0.1]]) for (const map of [street, wood]) {
        const f = plant(map, { lat, lon, tier: 'high', green: map === wood });
        for (let i = 0; i < f.kinds.length; i++) {
            if (PLANT_IDS[f.kinds[i]] === 'shrub') continue;
            const [x, y, , r, h] = f.feet.subarray(5 * i, 5 * i + 5), d = Math.hypot(x, y);
            assert.ok(d >= 6.99, `${lat}, ${lon}: a ${PLANT_IDS[f.kinds[i]]} ${d.toFixed(1)} m off`);
            if (h * PLANTS[PLANT_IDS[f.kinds[i]]].stem < 3) assert.ok(d > r + 2.5, `${lat}, ${lon}: under the boughs of a ${PLANT_IDS[f.kinds[i]]}`);
        }
    }
});

test('a hedge close by is of leaves as they are: all over the sides one sees, and nowhere outside of it', () => {
    const { sprigs: s } = plant({}, { town: { props: [], hedges: [5, 1, 11, 1, 0, 1.4, 0.34], pots: [] } }), cell = new Set();
    assert.ok(s.n > 3000 && s.n < 21000, String(s.n));
    for (let i = 0; i < s.n; i++) { const [x, y, z] = s.pos.subarray(3 * i, 3 * i + 3); assert.ok(x > 4.8 && x < 11.2 && Math.abs(y - 1) < 0.45 && z > -0.2 && z < 1.5, `${x} ${y} ${z}`); if (y < 0.85) cell.add(`${Math.floor(x / 0.25)},${Math.floor(Math.max(z, 0) / 0.2)}`); }
    assert.ok(cell.size > 24 * 6, `leaves in ${cell.size} parts of its near side`);
});

test('how fine a sprig is goes by how large its leaves look', () => {
    const { small, ovate } = KIND_ID;
    assert.equal(lodOf(ovate, 0.42, 4), 0);
    assert.ok(lodOf(small, 0.32, 4.5) > lodOf(ovate, 0.42, 4.5), 'a small leaf is plain sooner');
    for (const k of KINDS) for (let d = 1, was = 0; d < 90; d += 0.5) { const l = lodOf(k.id, 0.3, d); assert.ok(l >= was && l < LODS); was = l; }
    assert.ok(lodOf(ovate, 0.42, 8, FINE.high.plain) > lodOf(ovate, 0.42, 8), 'and plainer on High');
});

test('a palm keeps its fronds at every distance, and they their size', () => {
    const S = PLANTS.palm, at = (d) => { const s = new Sprigs(500, 7, 2.2); growFine({ x: 0, y: d, z: 0, id: ID('palm'), h: 9, r: 9 * S.r, seed: 0.4, d }, s, new Wood(9000)); return s; };
    for (const d of [9, 25, 60]) { const s = at(d); assert.equal(s.n, 30); for (let i = 0; i < s.n; i++) assert.equal(s.look[4 * i], 0, 'no larger than life'); }
});
