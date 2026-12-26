// The town's fine shape (js/geo/town.js) on small hand-made maps: roofs keep the mapped heights, everything lies on
// the drawn ground, nothing stands in a street, a wall or the viewer's face, and a place always looks the same.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { SECTORS, tilePlan, buildSite } from '../js/geo/scenery.js';
import { FACE, MAT, FINE, BIT, REACH, regionOf, boxOf, inset, dress, surfaceOf, litAt, solarHour } from '../js/geo/town.js';

const close = (a, b, tol, msg) => assert.ok(Math.abs(a - b) <= tol, `${msg ?? ''} expected ${b} ± ${tol}, got ${a}`);
const slab = (x0, y0, x1, y1) => [x0, y0, x1, y0, x1, y1, x0, y1];
const area = (r) => { let s = 0; for (let i = 0; i < r.length; i += 2) { const j = (i + 2) % r.length; s += r[i] * r[j + 1] - r[j] * r[i + 1]; } return s / 2; };

/** A site near a place with buildings [{h, ring}] and streets [{cls, pts}] in metres; the land rises 1 m in 50 to the east. */
function site(lat, lon, buildings, streets = [], tier = 'high') {
    const plan = tilePlan(lat, lon, tier), k = 2 ** 14, s = Math.sin(lat * Math.PI / 180), mpp = Math.cos(lat * Math.PI / 180) * 2 * Math.PI * 6378137;
    const cx = (lon + 180) / 360, cy = 0.5 - Math.log((1 + s) / (1 - s)) / (4 * Math.PI);
    for (const t of plan.vec) {
        const at = (r) => r.map((v, i) => (i % 2 ? (cy - v / mpp) * k - t.y : (cx + v / mpp) * k - t.x));
        t.layers = {
            building: buildings.map((b) => ({ type: 3, tags: { render_height: b.h }, rings: [at(b.ring)] })),
            transportation: streets.map((w) => ({ type: 2, tags: { class: w.cls }, rings: [at(w.pts)] })),
        };
    }
    for (const t of plan.dem) {
        const kd = 2 ** t.z;
        t.size = 64;
        t.data = Float32Array.from({ length: 4096 }, (_, i) => 100 + ((t.x + (i % 64 + 0.5) / 64) / kd - cx) * mpp / 50);
    }
    return buildSite({ lat, lon, tier, vec: plan.vec, dem: plan.dem, sat: plan.sat });
}
/** A Tokyo block: houses along a lane, flats and shops along a main street that it meets. */
const TOKYO = [35.66, 139.7];
const block = () => {
    const houses = Array.from({ length: 14 }, (_, i) => ({ h: 7, ring: slab(-140 + i * 20, 24, -128 + i * 20, 33) }));
    const flats = Array.from({ length: 8 }, (_, i) => ({ h: 26, ring: slab(-150 + i * 36, -40, -124 + i * 36, -16) }));
    return [[...houses, ...flats], [{ cls: 'minor', pts: [-200, 17, 200, 17] }, { cls: 'primary', pts: [-200, -4, 200, -4] }, { cls: 'primary', pts: [60, -200, 60, 200] }]];
};

test('regionOf: the known places, and every region complete', () => {
    for (const [name, lat, lon] of [['japan', 35.66, 139.7], ['seasia', 21.03, 105.85], ['france', 48.86, 2.35], ['alps', 46.02, 7.75], ['iceland', 64.15, -21.94], ['america', 37.44, -122.14], ['britain', 51.5, -0.13], ['mediterranean', 41.9, 12.5], ['oceania', -33.9, 151.2], ['world', 0, 0]]) {
        const st = regionOf(lat, lon);
        assert.equal(st.name, name);
        assert.ok(st.cover.every(([m, c]) => m > 0 && c.length && c.flat().every((v) => v >= 0 && v <= 255)));
        for (const list of [st.houses, st.mids, st.houseSkin, st.midSkin, st.faces]) assert.ok(list.length > 0);
    }
    assert.equal(regionOf(35.66, 139.7 - 360).name, 'japan', 'across the date line');
    assert.equal(regionOf(40.75, -73.98).tank, 'wood');
});

test('boxOf and inset: the tightest rectangle at any angle; walls move by their own distance, never past each other', () => {
    const c = Math.cos(0.7), s = Math.sin(0.7), r = slab(-9, -4, 9, 4), turned = r.map((v, i) => (i % 2 ? r[i - 1] * s + v * c : v * c - r[i + 1] * s));
    const b = boxOf(turned, 144);
    close(b.hx, 9, 1e-6); close(b.hy, 4, 1e-6); close(b.fill, 1, 1e-6); close(Math.abs(b.ux * c + b.uy * s), 1, 1e-6);
    assert.deepEqual(inset(slab(0, 0, 10, 8), 1).map((v) => +v.toFixed(6)), slab(1, 1, 9, 7));
    assert.deepEqual(inset(slab(0, 0, 10, 8), [4, 0, 4, 0], true).map((v) => +v.toFixed(6)), [0, 4, 10, 4, 10, 4, 0, 4], 'a gable\'s ridge');
    assert.equal(inset(slab(0, 0, 10, 8), 5), null, 'folded over');
    close(area(inset([0, 0, 10, 0, 10, 4, 4, 4, 4, 10, 0, 10], 1)), 28, 1e-6, 'an L');
});

test('dress: pitched and flat roofs both end at the mapped height; an estimated house carries its roof on top', () => {
    const st = regionOf(...TOKYO);
    let pitched = 0, flat = 0;
    for (let i = 0; i < 200; i++) {
        const w = 6 + (i % 7), b = { h: 7, min: 0, top: 7, low: 0, dist: 50, near: 45, area: w * 9, seed: (i * 0.618) % 1, rings: [slab(0, 50, w, 59)] };
        dress(b, st, REACH.high);
        assert.equal(b.top, 7);
        if (b.base) { pitched++; close(b.eaves + b.rise, 7, 1e-9); assert.ok(b.eaves > 3.5 && b.rise > 0.3); } else { flat++; assert.ok(b.par > 0 && b.deck < 7); }
        assert.ok(b.floors >= 1 && b.floors < 4 && b.face === FACE.house);
    }
    assert.ok(pitched > 130 && flat > 10, `${pitched} pitched, ${flat} flat`);
    const b = { h: 7.3, storeys: 2, min: 0, top: 7.3, low: 0, dist: 50, near: 45, area: 80, seed: 0.31, rings: [slab(0, 50, 10, 58)] };
    dress(b, { ...st, pitched: 1 }, REACH.high);
    close(b.eaves, 0.35 + 2 * 2.85, 1e-9, 'two storeys under the eaves');
});

test('surfaceOf is the drawn terrain: a slope is met exactly, and so is every vertex', () => {
    const s = site(0.0003, 0.0003, []), at = surfaceOf(s.terrain), { pos, A } = s.terrain;
    for (const v of [A * 3 + 5, A * 20 + 700, A * 33 + 11]) close(at(pos[3 * v] * 1.000001, pos[3 * v + 1] * 1.000001), pos[3 * v + 2], 2e-3);
    for (const [x, y] of [[7, 3], [-40, 12], [90, -160]]) close(at(x, y), x / 50, 0.02, `${x},${y}`);
});

test('the town of a Tokyo block: finite, grouped, within budget, and every tier has its share', () => {
    for (const tier of ['low', 'medium', 'high']) {
        const s = site(...TOKYO, ...block(), tier), { solid, fine } = s.town;
        for (const m of [solid, fine]) {
            assert.ok(m.pos.every(Number.isFinite));
            assert.equal(m.groups.length, SECTORS + 1);
            assert.equal(m.groups.reduce((a, [, n]) => a + n, 0), m.index.length);
            assert.ok(m.index.every((i) => i < m.pos.length / 3));
            for (const k of ['nor', 'tone']) assert.equal(m[k].length / 4, m.pos.length / 3, k);
        }
        assert.ok(solid.index.length > 300, `${tier}: roofs and lamp posts`);
        if (tier === 'low') assert.equal(fine.index.length, 0, 'low: no wires, no paint');
        else assert.ok(fine.groups[0][1] > 300 && fine.groups[1][1] > 900, `${tier}: paint, and wires`);
    }
});

test('nothing stands in a wall, on a main street or in the viewer\'s face; the same place is always the same', () => {
    const [buildings, streets] = block(), s = site(...TOKYO, buildings, streets), t = s.town, [e, n] = s.stand;
    assert.ok(t.props.length > 60, `${t.props.length / 3} things on the ground`);
    for (let i = 0; i < t.props.length; i += 3) {
        const x = t.props[i], y = t.props[i + 1], X = x + e, Y = y + n;
        assert.ok(Math.hypot(x, y) > 2.5, 'room round the viewer');
        for (const { ring } of buildings) assert.ok(X < ring[0] || X > ring[2] || Y < ring[1] || Y > ring[5], `(${X.toFixed(1)}, ${Y.toFixed(1)}) stands clear of the walls`);
        assert.ok(Math.abs(Y + 4) > 6.5 && Math.abs(X - 60) > 6.5, `(${X.toFixed(1)}, ${Y.toFixed(1)}) stands off the main streets`);
    }
    for (let v = 0; v < t.solid.pos.length; v += 3) assert.ok(Math.hypot(t.solid.pos[v], t.solid.pos[v + 1]) > 2.4);
    const again = site(...TOKYO, ...block()).town;
    for (const m of ['solid', 'fine']) for (const k of ['pos', 'nor', 'tone', 'uv', 'index']) assert.deepEqual(again[m][k], t[m][k], `${m}.${k}`);
});

test('road paint lies on the drawn ground, and a crossing\'s stripes stay clear of other marks', () => {
    const s = site(...TOKYO, ...block()), { fine } = s.town, at = surfaceOf(s.terrain);
    let marks = 0;
    for (let i = 0; i < fine.groups[0][1]; i++) {
        const v = fine.index[i];
        assert.ok([FINE.paint, FINE.lid].includes(fine.tone[4 * v + 3]));
        close(fine.pos[3 * v + 2], at(fine.pos[3 * v], fine.pos[3 * v + 1]) + 0.012, 1e-3);
        marks++;
    }
    assert.ok(marks > 300);
});

test('regions of roofs and walls: tiles over Rome\'s tall houses, white cubes in the Aegean, earthen Maghreb, slates in Paris', () => {
    const rome = regionOf(41.89, 12.48);
    assert.deepEqual([[41.89, 12.48], [36.46, 25.38], [31.1, -4.01], [-33.93, 18.42], [48.86, 2.35]].map(([a, o]) => regionOf(a, o).name), ['mediterranean', 'aegean', 'maghreb', 'cape', 'france']);
    // A block of twenty houses, 18 m high: most of them are roofed, and still end at their mapped height.
    const ring = slab(20, 20, 38, 33), all = Array.from({ length: 40 }, (_, i) => { const h = { rings: [ring], h: 18, min: 0, top: 18, low: 0, area: 234, dist: 30, near: 30, cx: 29, cy: 26, seed: (i + 0.5) / 40 }; dress(h, rome, REACH.high); return h; });
    assert.ok(all.filter((h) => h.roof !== 'flat' && h.cover === MAT.tiles).length > 20, 'tiles');
    assert.ok(all.every((h) => h.top === 18 && h.eaves > 11 && h.floors >= 2));
    for (const [lat, lon] of [[35.66, 139.7], [21.03, 105.85], [37.44, -122.14], [0, -150]]) { const { pave } = regionOf(lat, lon); assert.ok(pave.length === 4 && pave.every(Number.isFinite) && pave[0] > 0.1 && pave[1] > 0.1); }
});

test('the pavement\'s things: benches, troughs, pots and hedges stand clear of streets, walls and the viewer', () => {
    const [b, w] = block(), all = [TOKYO, [48.86, 2.35], [51.75, -0.34], [41.89, 12.48]].map(([lat, lon]) => site(lat, lon, b, w).town);
    assert.ok(all.some((t) => t.pots.length > 0) && all.some((t) => t.hedges.length > 0));
    for (const t of all) {
        assert.equal(t.pots.length % 5, 0);
        assert.equal(t.hedges.length % 7, 0);
        for (let i = 0; i < t.pots.length; i += 5) {
            const [x, y, z, h] = t.pots.slice(i, i + 4);
            assert.ok(Math.hypot(x, y) > 1.5 && Math.abs(y + 4) > 3 && h > 0.2 && h < 1.2 && Math.abs(z - x / 50) < 1.2, `${x}, ${y}, ${z}, ${h}`);
        }
        for (let i = 0; i < t.hedges.length; i += 7) { const [, , , , lo, hi, half] = t.hedges.slice(i, i + 7); assert.ok(hi > lo + 0.5 && hi < lo + 4 && half > 0.1); }
    }
});

test('litAt and solarHour: many windows in the evening, few after midnight, by the place\'s own Sun', () => {
    const at = (h) => litAt(h, [0, 0, 0]);
    assert.ok(at(20)[0] > 0.4 && at(3)[0] < 0.06 && at(23)[0] < at(21)[0]);
    assert.ok(at(17)[1] > at(20)[1] && at(20)[1] > at(23)[1], 'offices empty first');
    for (let h = 0; h < 24; h += 0.25) assert.ok(at(h).every((v) => v > 0 && v <= 1));
    const lat = 35.7 * Math.PI / 180, dec = 0.3;
    for (const hour of [0.5, 6, 11, 12, 18.5, 22]) {
        const H = (hour - 12) * Math.PI / 12, c = Math.cos(dec), sd = Math.sin(dec);
        const east = -c * Math.sin(H), north = Math.cos(lat) * sd - Math.sin(lat) * c * Math.cos(H), up = Math.sin(lat) * sd + Math.cos(lat) * c * Math.cos(H);
        close(solarHour(east, north, up, 35.7), hour, 1e-9);
    }
});

test('the shaders and the builder speak of the same numbers', () => {
    const read = (f) => fs.readFileSync(new URL(`../js/render/shaders/${f}`, import.meta.url), 'utf8');
    const wall = read('scenery.glsl.js'), town = read('town.glsl.js'), geo = fs.readFileSync(new URL('../js/geo/town.js', import.meta.url), 'utf8');
    assert.match(wall, /clamp\(0\.05 \* H, 0\.35, 0\.9\) \+ 0\.25/);
    assert.match(geo, /clamp\(0\.05 \* H, 0\.35, 0\.9\) \+ 0\.25/, 'the strip under the parapet');
    assert.match(wall, /g = tall \? 1\.3 : 1\.0/);
    assert.match(geo, /GROUND = 1\.3;/);
    for (const [name, bit] of Object.entries(BIT)) assert.ok(wall.includes(`(bits & ${bit})`), `flag ${name}`);
    for (const [name, k] of Object.entries(FACE)) if (k) assert.ok(wall.includes(`kind == ${k}`), `façade ${name}`);
    for (const [name, m] of Object.entries(MAT)) if (m) assert.ok(town.includes(`mat == ${m}`), `material ${name}`);
});
