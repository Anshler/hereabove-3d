// The ground's coarser mesh for an eye at street level (js/geo/ground-lod.js): no cracks, no holes, nothing one could see, and far fewer triangles where the land is flat.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { LOW_EYE, SQUARE, streetMesh } from '../js/geo/ground-lod.js';
import { DETAIL, SECTORS, buildSite, tilePlan } from '../js/geo/scenery.js';

const TAU = 2 * Math.PI;
/** A mesh as terrainMesh makes them: `up` the land's height, `shade` its colour. */
function mesh(up, { A = 128, K = 90, grow = 1.06, shade = () => 120 } = {}) {
    const pos = new Float32Array(3 * A * K), normal = new Int8Array(4 * A * K), tone = new Uint8Array(4 * A * K);
    for (let k = 0, r = 0; k < K; k++, r = r < 1 ? 1 : r * (r < 40 ? 1.25 : grow)) for (let a = 0; a < A; a++) {
        const x = Math.sin(a / A * TAU) * r, y = Math.cos(a / A * TAU) * r, i = k * A + a, s = 2, dx = (up(x + s, y) - up(x - s, y)) / (2 * s), dy = (up(x, y + s) - up(x, y - s)) / (2 * s), l = 127 / Math.hypot(dx, dy, 1);
        pos.set([x, y, up(x, y)], 3 * i); normal.set([-dx * l, -dy * l, l, 0], 4 * i); tone.set([shade(x, y), 100, 80, 0], 4 * i);
    }
    return { pos, normal, tone, A, K };
}
const count = (m) => (m.K - 1) * m.A * 2;
/** Every side of every triangle has one neighbour that runs the other way, but for the mesh's outer edge and its middle, a ring of no width. */
function whole(m, { index }) {
    const sides = new Map(), last = (m.K - 1) * m.A;
    for (let t = 0; t < index.length; t += 3) for (let e = 0; e < 3; e++) { const a = index[t + e], b = index[t + (e + 1) % 3], key = a * m.A * m.K + b; assert.ok(!sides.has(key), 'a side twice'); sides.set(key, [a, b]); }
    for (const [a, b] of sides.values()) if (!(a >= last && b >= last) && !(a < m.A && b < m.A) && !sides.has(b * m.A * m.K + a)) assert.fail(`a crack from ${a} to ${b}`);
}

test('hills, plains and patchwork: no crack, no hole, every triangle seen from above', () => {
    const waves = (x, y) => 0.12 * Math.hypot(x, y) * Math.sin(x / 90) * Math.cos(y / 140);
    for (const [up, o] of [[() => 0], [waves], [waves, { K: 89 }], [(x) => (x > 200 ? 60 : 0)], [() => 0, { shade: (x) => (Math.floor(x / 40) % 2 ? 60 : 180) }]]) {
        const m = mesh(up, o), s = streetMesh(m, 4), { pos } = m;
        whole(m, s);
        let area = 0;
        for (let t = 0; t < s.index.length; t += 3) { const [p, q, r] = [0, 1, 2].map((e) => 3 * s.index[t + e]), c = (pos[q] - pos[p]) * (pos[r + 1] - pos[p + 1]) - (pos[q + 1] - pos[p + 1]) * (pos[r] - pos[p]); assert.ok(c >= -1e-3 * Math.hypot(pos[p], pos[p + 1]), 'from above'); area += c / 2; }
        // (Its rim may have fewer corners: as much ground as lies within that.)
        const rim = [...new Set(s.index)].filter((i) => i >= (m.K - 1) * m.A).sort((a, b) => b - a), full = rim.reduce((sum, i, k) => { const j = rim[(k + 1) % rim.length]; return sum + (pos[3 * i] * pos[3 * j + 1] - pos[3 * j] * pos[3 * i + 1]) / 2; }, 0);
        assert.ok(rim.length >= m.A / SQUARE && Math.abs(area / full - 1) < 1e-4, `${area} of ${full}`);
        assert.equal(s.groups.reduce((n, g) => n + g[1], 0), s.index.length);
        assert.ok(s.groups.every(([, n, near]) => near > 0 && near < n && near % 3 === 0));
    }
});

test('a plain needs few triangles, a mountain nearly all of its own', () => {
    const flat = mesh(() => 0), rough = mesh((x, y) => 0.4 * Math.hypot(x, y) * (0.5 + 0.5 * Math.sin(x / 40 + y / 55)));
    assert.ok(streetMesh(flat, 4).index.length / 3 < 0.12 * count(flat));
    assert.ok(streetMesh(rough, 4).index.length / 3 > 0.5 * count(rough));
});

test('what is left out would not show: less than a pixel off for an eye in the street, and where things stand never more than 2 cm', () => {
    const m = mesh((x, y) => 9 * Math.sin(x / 70) * Math.cos(y / 90) + 0.03 * x, { K: 97, A: 192 }), { pos } = m, { index } = streetMesh(m, 4), used = new Set(index), at = (i) => pos.subarray(3 * i, 3 * i + 3);
    let left = 0;
    // (Each point left out against the triangle it lies in.)
    const cells = new Map(), key = (x, y) => `${Math.floor(Math.atan2(x, y) / TAU * 24 + 24) % 24},${Math.floor(Math.log2(1 + Math.hypot(x, y)) * 2)}`;
    for (let t = 0; t < index.length; t += 3) { const T = [at(index[t]), at(index[t + 1]), at(index[t + 2])], ks = new Set(); for (const [u, v, w] of [[1, 0, 0], [0, 1, 0], [0, 0, 1], [0.5, 0.5, 0], [0, 0.5, 0.5], [0.5, 0, 0.5], [0.34, 0.33, 0.33]]) ks.add(key(T[0][0] * u + T[1][0] * v + T[2][0] * w, T[0][1] * u + T[1][1] * v + T[2][1] * w)); for (const k of ks) cells.set(k, [...(cells.get(k) ?? []), T]); }
    for (let i = 0; i < m.A * m.K; i++) {
        if (used.has(i) || i < m.A) continue;
        const [x, y, z] = at(i), r = Math.hypot(x, y);
        for (const [a, b, c] of cells.get(key(x, y)) ?? []) {
            const D = (b[0] - a[0]) * (c[1] - a[1]) - (b[1] - a[1]) * (c[0] - a[0]), v = ((x - a[0]) * (c[1] - a[1]) - (y - a[1]) * (c[0] - a[0])) / D, w = ((b[0] - a[0]) * (y - a[1]) - (b[1] - a[1]) * (x - a[0])) / D;
            if (!(Math.abs(D) > 1e-6 && v >= 0 && w >= 0 && v + w <= 1)) continue;
            const off = Math.abs(a[2] + v * (b[2] - a[2]) + w * (c[2] - a[2]) - z);
            left++;
            assert.ok(off < (r < 140 ? 0.02 : 0.0011 * r), `${off.toFixed(3)} m at ${r.toFixed(0)} m`);
        }
    }
    assert.ok(left > 500, `${left} points left out`);
    assert.ok(LOW_EYE > 4);
});

test('every tier has squares in every sector, and a real site draws the coarse mesh by them', () => {
    for (const d of Object.values(DETAIL)) assert.equal(d.az % (SQUARE * SECTORS), 0);
    const plan = tilePlan(52.1, 5.1, 'medium');
    for (const t of plan.vec) t.layers = {};
    for (const t of plan.dem) { t.size = 64; t.data = new Float32Array(4096).fill(3); }
    const { terrain: { street, groups, index } } = buildSite({ lat: 52.1, lon: 5.1, tier: 'medium', ...plan });
    assert.equal(street.length, SECTORS);
    assert.ok(street.at(-1)[0] + street.at(-1)[1] === groups[0][0] && groups[0][0] < 0.25 * (index.length - groups[0][0]), `${groups[0][0] / 3} triangles for the street`);
});
