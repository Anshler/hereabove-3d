// Vehicles made in code and where they are parked (js/geo/solids.js, vehicles.js, parking.js), and the small things between wall and kerb (kerbside.js).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { buildSite } from '../js/geo/scenery.js';
import { Shape, curve, poseOn, rounded, setDown, stuff } from '../js/geo/solids.js';
import { Sheet } from '../js/geo/town.js';
import { isOpen } from '../js/geo/stepping.js';
import { CARS, vehicle } from '../js/geo/vehicles.js';
import { THINGS, thingOf } from '../js/geo/kerbside.js';
import { waysOf } from '../js/geo/parking.js';
import { madePlace, quarter } from './helpers/made-place.mjs';

const RIDES = ['scooter', 'basket', 'cub', 'motorcycle', 'bicycle', 'shopper'], ALL = [...CARS, ...RIDES, 'cover:saloon', 'cover:scooter'];
/** Its triangles as [corner, corner, corner, normals' sum]. */
function* faces({ pos, nor, index, glass }) {
    for (const list of [index, glass]) for (let i = 0; i < list.length; i += 3) {
        const [a, b, c] = [0, 1, 2].map((k) => [...pos.subarray(3 * list[i + k], 3 * list[i + k] + 3)]), n = [0, 1, 2].map((k) => [0, 1, 2].reduce((s, q) => s + nor[3 * list[i + q] + k], 0));
        const u = b.map((v, k) => v - a[k]), w = c.map((v, k) => v - a[k]);
        yield { a, n, f: [u[1] * w[2] - u[2] * w[1], u[2] * w[0] - u[0] * w[2], u[0] * w[1] - u[1] * w[0]] };
    }
}

test('an outline stamped into a skin takes its own area out of it, to the hair, however coarse the skin; what sinks has walls', () => {
    const plain = stuff([200, 200, 200]), other = stuff([9, 9, 9], 21), row = (z) => [0, 1, 2, 3].map((x) => [x, 0, z]), area = (S, of) => S.parts.filter((p) => p.of === of).reduce((s, { v }) => { for (let i = 1; i + 1 < v.length; i++) s += Math.abs((v[i][0] - v[0][0]) * (v[i + 1][2] - v[0][2]) - (v[i + 1][0] - v[0][0]) * (v[i][2] - v[0][2])) / 2; return s; }, 0);
    const make = () => new Shape().grid([row(0), row(1), row(2)].map((r) => r.slice().reverse()), { of: plain });
    const poly = rounded([[0.4, 0.3], [2.3, 0.5], [2.1, 1.7], [0.7, 1.5]], 0.2, 4), own = Math.abs(poly.reduce((s, p, i) => { const q = poly[(i + 1) % poly.length]; return s + (p[0] * q[1] - q[0] * p[1]) / 2; }, 0));
    for (const outline of [poly, [...poly].reverse()]) {
        const S = make();
        assert.ok(S.cut('left', outline, other) > 3, 'it lies over several pieces');
        assert.ok(Math.abs(area(S, other) - own) < 1e-9 && Math.abs(area(S, plain) - (6 - own)) < 1e-9, `${area(S, other)} of ${own}`);
    }
    const hole = make(), edge = stuff([1, 2, 3]);
    hole.cut('left', poly, null, { deep: 0.2, edge });
    assert.ok(Math.abs(area(hole, plain) - (6 - own)) < 1e-9 && hole.parts.some((p) => p.of === edge), 'a hole, and what one sees of its sides');
    const line = curve([[0, 1], [1, 3], [2, 3], [4, 0]]);
    assert.deepEqual([-1, 0, 1, 2, 4, 9].map(line), [1, 1, 3, 3, 0, 0]);
    for (let x = 0; x < 4; x += 0.1) assert.ok(line(x) <= 3 + 1e-9 && line(x) >= -1e-9, 'no more than its highest point');
});

test('every vehicle at every distance: whole, the right way out, on its wheels, of the size of a real one, and the plainer the farther', () => {
    for (const name of ALL) {
        const tris = [];
        for (const lod of [0, 1, 2, 3]) {
            const v = vehicle(name, lod), wheel = v.wheel?.index.length / 3 || 0;
            assert.equal(vehicle(name, lod), v, 'made once');
            assert.ok(v.pos.every(Number.isFinite) && v.index.every((i) => i < v.n) && v.glass.every((i) => i < v.n), name);
            let wrong = 0, all = 0;
            for (const { n, f } of faces(v)) { all++; if (f[0] * n[0] + f[1] * n[1] + f[2] * n[2] < 0) wrong++; }
            assert.ok(wrong < 0.002 * all + 2, `${name} ${lod}: ${wrong} of ${all} pieces look inward`);
            let low = Infinity, high = 0, half = 0;
            for (let i = 0; i < v.n; i++) { low = Math.min(low, v.pos[3 * i + 2]); high = Math.max(high, v.pos[3 * i + 2]); half = Math.max(half, Math.abs(v.pos[3 * i + 1])); }
            const car = CARS.includes(name);
            assert.ok(car ? low > 0.1 && low < 0.36 : low > -0.03 && low < 0.14, `${name} ${lod} stands at ${low}`);
            assert.ok(high > 0.9 && high < 2.1 && Math.abs(v.x1 - v.x0 - v.length) < 0.35 && 2 * half < v.width + 0.5, `${name} ${lod}: ${v.x1 - v.x0} by ${2 * half} by ${high}`);
            if (car) { assert.ok(v.length > 3.3 && v.length < 5.2 && v.width > 1.4 && v.width < 2); for (const w of v.wheels) assert.ok(Math.abs(w.z - v.wheel.high) < 0.02, 'its wheels touch the ground'); assert.equal(v.glass.length > 0, lod < 2, 'one sees into it near by'); }
            tris.push(v.index.length / 3 + v.glass.length / 3 + 4 * wheel);
        }
        assert.ok(tris[0] > tris[1] && tris[1] > tris[2] && tris[2] >= tris[3], `${name}: ${tris}`);
        if (CARS.includes(name)) assert.ok(tris[0] > 12000 && tris[0] < 30000 && tris[1] < 9000 && tris[2] < 3200 && tris[3] < 900, `${name}: ${tris}`);
    }
});

test('set down in a mirror a car keeps its outside, and on a slope it stands on all four wheels', () => {
    const v = vehicle('hatch', 2), slope = (x, y) => 0.08 * x - 0.05 * y, [o, F, L, U] = poseOn(slope, 3, 4, 0.6, 0.8, 1.25, 0.7);
    for (const [a, b] of [[F, L], [F, U], [L, U]]) assert.ok(Math.abs(a[0] * b[0] + a[1] * b[1] + a[2] * b[2]) < 1e-9);
    for (const [s, t] of [[1, 1], [1, -1], [-1, 1], [-1, -1]]) { const P = [0, 1, 2].map((i) => o[i] + F[i] * 1.25 * s + L[i] * 0.7 * t); assert.ok(Math.abs(P[2] - slope(P[0], P[1])) < 1e-6); }
    for (const k of [[1, 1, 1], [1, -1, 1]]) {
        const m = new Sheet().at(3, 4, 9);
        setDown(m, v, o, F, L, U, [200, 30, 30], 9, { k });
        const { pos, nor, index } = m.done();
        let wrong = 0;
        for (const { n, f } of faces({ pos, nor: Int8Array.from({ length: pos.length }, (_, i) => nor[4 * Math.floor(i / 3) + i % 3]), index, glass: [] })) if (f[0] * n[0] + f[1] * n[1] + f[2] * n[2] < 0) wrong++;
        assert.ok(wrong < 6, `${wrong} pieces turned inside out by ${k}`);
    }
});

test('the small things are whole, stand on the ground or hang on the wall, and none reaches into a pavement farther than an arm', () => {
    for (const name of THINGS) for (const k of [0, 1, 2, 3]) {
        const t = thingOf(name, k);
        assert.ok(t.n > 30 && t.index.length / 3 < 2600 && t.pos.every(Number.isFinite), `${name}: ${t.index.length / 3}`);
        if (/vend|bench|bin|hydrant|umbrella|gully|cone|barrier/.test(name)) continue;
        let out = 0, back = 0;
        for (let i = 0; i < t.n; i++) { out = Math.max(out, t.pos[3 * i + 1]); back = Math.min(back, t.pos[3 * i + 1]); }
        assert.ok(out < (name === 'cellar' ? 1.1 : 0.8) && back > -0.06, `${name} ${k}: from ${back} to ${out}`);
    }
});

/** What `build` sets down: [name, x, y, z, forward's x and y]. */
function parked(build) {
    const P = Sheet.prototype, old = P.set, list = [];
    P.set = function (shape, at, F, ...more) { list.push({ name: shape.name, x: at[0], y: at[1], z: at[2], u: F[0], v: F[1] }); return old.call(this, shape, at, F, ...more); };
    try { return { site: build(), list }; } finally { P.set = old; }
}
const place = quarter(), car = (q) => CARS.includes(q.name) || q.name === 'cover:hatch';

test('cars stand along side streets, off walls and corners, the way traffic goes there, with room about him who arrives; none on low, few on medium', () => {
    for (const [lat, lon, left] of [[48.8583, 2.3375, false], [51.5074, -0.1278, true]]) {
        const tiles = madePlace(lat, lon, place), of = (tier) => parked(() => buildSite({ lat, lon, tier, ...tiles(tier) })), { site, list } = of('high'), cars = list.filter(car), [e, n] = site.stand, medium = of('medium').list.filter(car), low = of('low').list;
        assert.ok(cars.length > 40, `${cars.length} cars`);
        assert.ok(medium.length > 0 && medium.length < cars.length / 2 && low.length === 0, `${medium.length} on medium, ${low.length} on low`);
        let right = 0, along = 0;
        for (const c of cars) {
            const X = c.x + e, Y = c.y + n, d = Math.hypot(c.x, c.y);
            assert.ok(d > 5.5, `${d.toFixed(1)} m from him who arrives`);
            for (const s of [-1.9, 0, 1.9]) for (const { ring } of place.houses) { let inside = false; const px = X + c.u * s, py = Y + c.v * s; for (let i = 0, j = ring.length - 2; i < ring.length; j = i, i += 2) if (ring[i + 1] > py !== ring[j + 1] > py && px < (ring[j] - ring[i]) * (py - ring[i + 1]) / (ring[j + 1] - ring[i + 1]) + ring[i]) inside = !inside; assert.ok(!inside, `a ${c.name} in a house at ${X.toFixed(1)}, ${Y.toFixed(1)}`); }
            if (d < 90) assert.equal(isOpen(site.open, c.x, c.y), false, 'nobody walks through it');
            // Which side of its street is it on? The nearest line.
            let best = 99, side = 0, cross = 0;
            for (const { pts, cls } of place.streets) if (cls !== 'service') for (let i = 0; i + 3 < pts.length; i += 2) { const [ax, ay, bx, by] = pts.slice(i, i + 4), l = Math.hypot(bx - ax, by - ay), u = (bx - ax) / l, v = (by - ay) / l, t = (X - ax) * u + (Y - ay) * v, o = (Y - ay) * u - (X - ax) * v; if (t < 0 || t > l) continue; if (Math.abs(u * c.u + v * c.v) < 0.5) { cross = Math.max(cross, 1 / Math.max(Math.abs(o), 0.1)); continue; } if (Math.abs(o) < best) { best = Math.abs(o); side = o * (u * c.u + v * c.v); } }
            if (best > 9) continue;
            along++;
            if (side < 0 !== left) right++;
            assert.ok(1 / cross > 5, `${(1 / cross).toFixed(1)} m from the middle of a street that crosses`);
        }
        assert.ok(along > 30 && right > 0.85 * along, `${right} of ${along} the way traffic goes`);
        for (const a of cars) for (const b of cars) if (a !== b) assert.ok(Math.hypot(a.x - b.x, a.y - b.y) > 1.5, 'no two in one place');
    }
});

test('every country its own: scooters by the row in Hanoi and Taipei, hardly a car in a Japanese lane', () => {
    const count = (lat, lon) => { const tiles = madePlace(lat, lon, place), { list } = parked(() => buildSite({ lat, lon, tier: 'high', ...tiles('high') })); return [list.filter(car).length, list.filter((q) => RIDES.slice(0, 4).includes(q.name)).length]; };
    const [hanoi, taipei, tokyo, paris] = [[21.0337, 105.85], [25.033, 121.529], [35.6595, 139.7005], [48.8583, 2.3375]].map((p) => count(...p));
    assert.equal(waysOf(25.033, 121.529), 'taiwan');
    assert.ok(hanoi[1] > 25 && hanoi[1] > 2 * hanoi[0] && taipei[1] > 20, `Hanoi ${hanoi}, Taipei ${taipei}`);
    assert.ok(tokyo[0] < 0.35 * paris[0] && paris[1] < paris[0] / 3, `Tokyo ${tokyo}, Paris ${paris}`);
});
