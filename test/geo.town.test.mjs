// The town's fine shape (js/geo/town.js) on small hand-made maps: roofs keep the mapped heights, everything lies on
// the drawn ground, nothing stands in a street, a wall or the viewer's face, and a place always looks the same.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { SECTORS, tilePlan, buildSite } from '../js/geo/scenery.js';
import { kerbLeft } from '../js/geo/sunk.js';
import { FACE, MAT, FINE, BIT, REACH, armOf, regionOf, boxOf, inset, dress, surfaceOf, litAt, solarHour } from '../js/geo/town.js';
import { trimWall } from '../js/geo/trim.js';
import { peopleOf, scriptOf } from '../js/geo/quarters.js';

const close = (a, b, tol, msg) => assert.ok(Math.abs(a - b) <= tol, `${msg ?? ''} expected ${b} ± ${tol}, got ${a}`);
const slab = (x0, y0, x1, y1) => [x0, y0, x1, y0, x1, y1, x0, y1];
const area = (r) => { let s = 0; for (let i = 0; i < r.length; i += 2) { const j = (i + 2) % r.length; s += r[i] * r[j + 1] - r[j] * r[i + 1]; } return s / 2; };

/** A site near a place with buildings [{h, ring}] and streets [{cls, pts}] in metres; the land rises 1 m in 50 to the east. */
function site(lat, lon, buildings, streets = [], tier = 'high', place = '') {
    const plan = tilePlan(lat, lon, tier), k = 2 ** 14, s = Math.sin(lat * Math.PI / 180), mpp = Math.cos(lat * Math.PI / 180) * 2 * Math.PI * 6378137;
    const cx = (lon + 180) / 360, cy = 0.5 - Math.log((1 + s) / (1 - s)) / (4 * Math.PI);
    for (const t of plan.vec) {
        const at = (r) => r.map((v, i) => (i % 2 ? (cy - v / mpp) * k - t.y : (cx + v / mpp) * k - t.x));
        t.layers = {
            building: buildings.map((b) => ({ type: 3, tags: { render_height: b.h }, rings: [at(b.ring)] })),
            transportation: streets.map((w) => ({ type: 2, tags: { class: w.cls }, rings: [at(w.pts)] })),
            place: place ? [{ type: 1, tags: { class: place }, rings: [at([40, 30])] }] : [],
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
    // (But for the kerb he may stand on, and the washing overhead.)
    const at = surfaceOf(s.terrain);
    for (let v = 0; v < t.solid.pos.length; v += 3) { const [x, y, z] = t.solid.pos.subarray(v, v + 3); assert.ok(Math.hypot(x, y) > 2 || z > 5 || Math.abs(z - at(x, y)) < 0.2); }
    const again = site(...TOKYO, ...block()).town;
    for (const m of ['solid', 'fine']) for (const k of ['pos', 'nor', 'tone', 'uv', 'index']) assert.deepEqual(again[m][k], t[m][k], `${m}.${k}`);
});

test('drifts lie flat on the ground at the foot of near walls, and icicles hang from edges, until the frost raises them', () => {
    const t = site(...TOKYO, ...block()).town, ground = (i) => t.solid.pos[3 * i + 2], of = (mat) => Array.from({ length: t.solid.pos.length / 3 }, (_, i) => i).filter((i) => t.solid.tone[4 * i + 3] === mat);
    const drift = of(MAT.drift), ice = of(MAT.icicle);
    assert.ok(drift.length > 100 && drift.length % 5 === 0 && ice.length > 100 && ice.length % 4 === 0, `${drift.length} ${ice.length}`);
    // It runs out into the ground at both ends of a wall and before the viewer: no cut edge stands in the air.
    const rows = Array.from({ length: drift.length / 5 }, (_, k) => ({ i: drift[5 * k], high: t.solid.uv[2 * drift[5 * k] + 1] })), away = ({ i }) => Math.hypot(t.solid.pos[3 * i], t.solid.pos[3 * i + 1]);
    const linked = new Set();
    for (let k = 0; k < t.solid.index.length; k += 3) { const v = [0, 1, 2].map((q) => t.solid.index[k + q]); if (t.solid.tone[4 * v[0] + 3] === MAT.drift) for (const a of v) for (const b of v) if (Math.abs(a - b) > 1) linked.add(Math.min(a, b)); }
    for (const r of rows) {
        assert.ok(away(r) > 2.7 || r.high < 2, `${r.high} cm at ${away(r)} m`);
        if (!linked.has(r.i)) assert.equal(r.high, 0, 'the last of a wall');
    }
    for (let k = 0; k < drift.length; k += 5) {
        const near = drift.slice(k, k + 5).map((i) => t.solid.uv[2 * i]);
        assert.ok(near[0] === 100 && near[4] === 0 && near.every((v, i) => !i || v < near[i - 1]), 'from the wall outward');
        assert.ok(Math.abs(ground(drift[k]) - ground(drift[k + 4])) < 0.3, 'flat');
    }
    for (let k = 0; k < ice.length; k += 4) assert.ok(ground(ice[k]) < ground(ice[k + 2]) && ground(ice[k + 2]) - ground(ice[k]) < 1.5, 'they hang down');
});

test('no lamp or pole stands between the two carriageways of one road, whichever way they are drawn', () => {
    const buildings = Array.from({ length: 20 }, (_, i) => [{ h: 9, ring: slab(-200 + i * 20, -24, -188 + i * 20, -12) }, { h: 9, ring: slab(-200 + i * 20, 21, -188 + i * 20, 33) }]).flat();
    for (const [lat, lon, a, b] of [[...TOKYO, -200, 200], [10.82, 106.63, 200, -200], [48.86, 2.35, -200, 200]]) {
        const s = site(lat, lon, buildings, [{ cls: 'tertiary', pts: [a, 0, b, 0] }, { cls: 'tertiary', pts: [b, 9, a, 9] }]), arm = armOf(regionOf(lat, lon)), L = s.lamps, [e, n] = s.stand;
        assert.ok(L.length / 4 > 8, `${L.length / 4} lamps`);
        for (let i = 0; i < L.length; i += 4) { const Y = L[i + 1] + n - Math.sin(L[i + 3] * 2 * Math.PI) * arm; assert.ok(Y < -2.5 || Y > 11.5, `a lamp's foot at ${Y.toFixed(1)}, of (${lat}, ${lon})`); }
        // Whatever rises above a lorry stands beyond the outer edges, too: only wires cross.
        const P = s.town.solid.pos, ground = (x) => (x + e) / 50 - e / 50;
        for (let v = 0; v < P.length; v += 3) if (P[v + 2] - ground(P[v]) < 2 && Math.abs(P[v + 1] + n - 4.5) < 6) assert.fail(`something stands in the road at ${(P[v] + e).toFixed(1)}, ${(P[v + 1] + n).toFixed(1)}`);
    }
});

test('road paint lies on the drawn ground, and a crossing\'s stripes stay clear of other marks', () => {
    // (The main streets lie a kerb lower than their pavements: geo/sunk.js.)
    const s = site(...TOKYO, ...block()), { fine } = s.town, bare = surfaceOf(s.terrain), at = (x, y) => bare(x, y) - s.sunk.high * kerbLeft(Math.hypot(x, y));
    let marks = 0, low = 0;
    for (let i = 0; i < fine.groups[0][1]; i++) {
        const v = fine.index[i];
        assert.ok([FINE.paint, FINE.lid, FINE.under].includes(fine.tone[4 * v + 3]));
        const [x, y, z] = fine.pos.subarray(3 * v, 3 * v + 3), up = z - bare(x, y);
        if (Math.abs(up - 0.012) > 1e-3) { close(z, at(x, y) + 0.012, 1e-3); low++; }
        marks++;
    }
    assert.ok(marks > 300 && low > 200, `${marks} ${low}`);
});

test('nobody puts signals up in a village, nor stripes on the road of a hamlet', () => {
    const [b, w] = block(), of = (place) => site(...TOKYO, b, w, 'high', place).town, white = (t) => t.fine.pos.length;
    const [none, city, village, hamlet] = ['', 'city', 'village', 'hamlet'].map(of);
    assert.ok(none.blink && city.blink, 'a main crossing has them where nothing says how large the place is, and in a city');
    assert.equal(village.blink, 0);
    assert.equal(hamlet.blink, 0);
    assert.equal(white(none), white(city));
    assert.ok(white(hamlet) < white(village), `the stripes: ${white(hamlet)}, ${white(village)}`);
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
    const [b, w] = block(), all = [TOKYO, [48.86, 2.35], [51.75, -0.34], [41.89, 12.48]].map(([lat, lon]) => { const s = site(lat, lon, b, w); return Object.assign(s.town, { n: s.stand[1] }); });
    assert.ok(all.some((t) => t.pots.length > 0) && all.some((t) => t.hedges.length > 0));
    for (const t of all) {
        assert.equal(t.pots.length % 5, 0);
        assert.equal(t.hedges.length % 7, 0);
        for (let i = 0; i < t.pots.length; i += 5) {
            const [x, y, z, h] = t.pots.slice(i, i + 4);
            if (z - x / 50 > 1.2) { assert.ok(h > 0.2 && h < 1.5, 'on a sill or a roof'); continue; }
            assert.ok(Math.hypot(x, y) > 1.5 && Math.abs(y + t.n + 4) > 3 && h > 0.2 && h < 1.2 && Math.abs(z - x / 50) < 1.2, `${x}, ${y}, ${z}, ${h}`);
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
    // (A multisampled pixel at the edge asks for a place far outside of the pool: unclamped, one of them lights up the whole square.)
    assert.match(town, /exp\(-max\(vUv\.y, 0\.0\) \/ 1\.4\)/);
    assert.match(wall, /g = tall \? 1\.3 : 1\.0/);
    assert.match(geo, /GROUND = 1\.3;/);
    for (const [name, bit] of Object.entries(BIT)) assert.ok(wall.includes(`(bits & ${bit})`), `flag ${name}`);
    for (const [name, k] of Object.entries(FACE)) if (k) assert.ok(wall.includes(`kind == ${k}`), `façade ${name}`);
    for (const [name, m] of Object.entries(MAT)) if (m) assert.ok((town + read('vehicle.glsl.js')).includes(`mat == ${m}`), `material ${name}`);
});

test('what the map has standing about is built in every region: whole, on the ground, of a sensible size', () => {
    const kinds = { post_box: 1.7, recycling: 1.5, telephone: 2.7, shelter: 3.3, bicycle_parking: 1.3, waste_basket: 1.1 };
    for (const [lat, lon] of [TOKYO, [51.5074, -0.1278], [37.8, -122.41], [48.86, 2.35], [52.5, 13.4]]) {
        const plan = tilePlan(lat, lon, 'high'), k = 2 ** 14, sn = Math.sin(lat * Math.PI / 180), mpp = Math.cos(lat * Math.PI / 180) * 2 * Math.PI * 6378137, cx = (lon + 180) / 360, cy = 0.5 - Math.log((1 + sn) / (1 - sn)) / (4 * Math.PI);
        const build = (names) => {
            for (const t of plan.vec) t.layers = { building: [], transportation: [], poi: names.map((n, i) => ({ type: 1, tags: { class: n, subclass: n }, rings: [[(cx + (12 + 7 * i) / mpp) * k - t.x, (cy - 9 / mpp) * k - t.y]] })) };
            for (const t of plan.dem) { t.size = 16; t.data = new Float32Array(256).fill(30); }
            return buildSite({ lat, lon, tier: 'high', vec: plan.vec, dem: plan.dem, sat: plan.sat }).town;
        };
        for (const [n, high] of Object.entries(kinds)) {
            const t = build([n]);
            for (const m of ['solid', 'fine']) for (const v of t[m].pos) assert.ok(Number.isFinite(v), `${n} at ${lat}`);
            const near = Array.from({ length: t.solid.pos.length / 3 }, (_, i) => t.solid.pos.subarray(3 * i, 3 * i + 3)).filter(([x, y]) => Math.hypot(x - 12, y - 9) < 3);
            assert.ok(near.length >= 20, `${n} at ${lat}: ${near.length} corners`);
            const top = Math.max(...near.map((q) => q[2])), foot = Math.min(...near.map((q) => q[2]));
            assert.ok(top > 0.7 && top < high && foot > -0.35 && foot < 0.05, `${n} at ${lat}: from ${foot} to ${top}`);
        }
    }
});

test('what stands on a roof or hangs on a wall touches it, and its parts each other', () => {
    const js = fs.readFileSync(new URL('../js/geo/town.js', import.meta.url), 'utf8');
    // A tank's legs stand under it: within its radius also at the corners.
    const under = Number(/\[R \* (0\.\d+), R \* \1\]/.exec(js)?.[1]);
    assert.ok(under > 0.4 && under * Math.SQRT2 < 0.95, `legs at ${under} of the radius`);
    // The posts of the tin roof end at its underside, which slopes from 2.4 to 2.9 m over 2.2 of its half depths, and all stand on the house.
    const [, mid, rise] = /high = \(j\) => (\d\.\d+) \+ (0\.\d+) \* j \/ 1\.1/.exec(js).map(Number);
    assert.ok(Math.abs(mid - rise - 2.4) < 1e-9 && Math.abs(mid + rise - 2.9) < 1e-9);
    assert.match(js, /legs\(x, y, hx, hy, \(j\) => high\(j\) - 0\.03, 0\.04\)/);
    assert.match(js, /stands\(\)\) \{/);
    // Partitions between balconies end at the next floor, or at a man's height where there is none.
    assert.match(js, /z \+ \(k < b\.floors - 1 \? fh - 0\.14 : 1\.7\), nx, ny, D \/ 2 - 0\.05/);
});

test('trimWall: what stands out from a wall lies on it, out of it by a hand and no more, beside its windows and never before them', () => {
    const boxes = [], m = { as() { return this; }, box(...a) { boxes.push(a); return this; } }, L = 14, at = (a, o) => [a, -o];
    for (const [lat, lon] of [[48.85, 2.35], [43.3, 11.3], [35.7, 139.7]]) for (const face of [FACE.house, FACE.flats, FACE.classic, FACE.office, FACE.tower]) for (let i = 0; i < 12; i++) {
        const st = regionOf(lat, lon), kind = face, b = { seed: (i + 0.5) / 12, rgb: [200, 180, 150], skin: 0, floors: 4, low: 0, eaves: 12.9, roof: 'hip', rings: [[]] }, F = [5, 4, kind | (i & 1 ? BIT.shop : 0), 8], g = i & 1 ? 1.3 : 1, fh = 12.65 / (3 + g);
        boxes.length = 0;
        trimWall(m, b, st, { at, L, kind, F, S: { g, fh, floor: (k) => (k ? (k - 1 + g) * fh : 0) }, ux: 1, uy: 0 });
        assert.ok(boxes.length > 3, `${kind}: ${boxes.length}`);
        for (const [x, y, z0, z1, , , hx, hy] of boxes) assert.ok(x - hx > -0.35 && x + hx < L + 0.35 && -y - hy > -1e-9 && -y + hy < 0.25 && z1 > z0 && z1 < 13.2, JSON.stringify([kind, x, y, z0, z1, hx, hy]));
        if (kind === FACE.classic) for (let a = 0; a < 5; a++) { const c = (a + 0.5) * L / 5, z = (1 - 1 + g) * fh + 1.5; assert.ok(!boxes.some(([x, , z0, z1, , , hx]) => Math.abs(x - c) < hx && z0 < z && z1 > z), 'the pane is free'); }
        // Doors to balconies are wider than windows, and as wide on the ground floor and round a courtyard: the stone goes round them, not across.
        if (kind === FACE.flats && !(i & 1)) {
            boxes.length = 0;
            trimWall(m, { ...b, rings: [[], []] }, st, { at, L, kind, F: [5, 4, kind | BIT.balcony, 8], S: { g, fh, floor: (k) => (k ? (k - 1 + g) * fh : 0) }, ux: 1, uy: 0 });
            const w = Math.min(1.3, L / 5 * 0.38) - 0.01;
            for (let k = 0; k < 4; k++) for (let a = 0; a < 5; a++) for (const x0 of [-w, 0, w]) for (const h of [0.5, 0.8, 1.4, 2]) { const c = (a + 0.5) * L / 5 + x0, z = k * fh + h; assert.ok(!boxes.some(([x, , z0, z1, , , hx]) => Math.abs(x - c) < hx && z0 < z && z1 > z), `a bar across the door at ${[k, a, x0, h]}`); }
        }
    }
    // What crowns a shop of one storey sits on its wall.
    for (let i = 0; i < 12; i++) {
        const g = 1.3, fh = 3.5 / g, b = { seed: (i + 0.5) / 12, rgb: [200, 180, 150], skin: 0, floors: 1, low: 0, eaves: 4, roof: 'flat', rings: [[]] };
        boxes.length = 0;
        trimWall(m, b, regionOf(50.09, 14.42), { at, L, kind: FACE.classic, F: [5, 1, FACE.classic | BIT.shop, 8], S: { g, fh, floor: (k) => (k ? (k - 1 + g) * fh : 0) }, ux: 1, uy: 0 });
        for (const [, , z0, z1] of boxes) assert.ok(z0 < 4 && z1 < 4.01, `${z0} to ${z1} over a wall 4 m high`);
    }
});

test('trimWall on a slope: the base goes on unbroken down to the pavement, pillars stand on it, cellar windows and steps are over it', () => {
    const L = 14, at = (a, o) => [a, -o], ground = (x) => -0.2 * x, run = (kind, bits = 0, over = {}) => { const boxes = [], m = { as(c, mat) { this.mat = mat; return this; }, box(...a) { boxes.push([...a.slice(0, 4), a[6], a[7], this.mat]); return this; } }, b = { seed: 0.4, rgb: [200, 180, 150], skin: 0, floors: 4, low: 0, eaves: 12.9, roof: 'hip', rings: [[]], ...over }, g = bits & BIT.shop ? 1.3 : 1, fh = 12.6 / (3 + g); trimWall(m, b, regionOf(48.85, 2.35), { at, L, kind, F: [5, 4, kind | bits, 8], S: { g, fh, floor: (k) => (k ? (k - 1 + g) * fh : 0) }, ux: 1, uy: 0, ground }); return boxes; };
    for (const kind of [FACE.house, FACE.classic, FACE.flats]) {
        const boxes = run(kind), under = boxes.filter(([, , , z1]) => z1 <= -0.09), base = under.filter(([, , z0, , hx]) => hx > L / 2 - 0.01 && z0 < ground(L) - 0.1);
        assert.equal(base.length, 1, 'one base from end to end');
        for (const [x, , z0, , hx, , mat] of boxes) if (mat === MAT.mirror) assert.ok(z0 > ground(x + hx) + 0.1, `a cellar window at ${x} lies in the ground`);
    }
    assert.ok(Array.from({ length: 12 }, (_, i) => run(FACE.classic, 0, { seed: (i + 0.5) / 12 })).some((q) => q.some((b) => b[6] === MAT.mirror)), 'some have cellar windows');
    // (Each of a shop's pillars has its foot where the pavement is.)
    const shafts = run(FACE.classic, BIT.shop).filter(([, , , z1, hx, hy]) => hx < 0.09 && Math.abs(hy - 0.035) < 1e-9 && z1 > 2);
    assert.ok(shafts.length >= 6 && shafts.every(([x, , z0]) => z0 < ground(x) + 0.05 && z0 > ground(x) - 0.5), JSON.stringify(shafts));
    const steps = run(FACE.house, BIT.painted).filter(([x, y, , z1, hx]) => Math.abs(hx - 0.72) < 1e-9 && z1 < 0);
    assert.ok(steps.length >= 6 && steps.every(([x, , , z1]) => Math.abs(x - 7) < 1e-9 && z1 > ground(7) - 0.1), `${steps.length} steps`);
    const src = fs.readFileSync(new URL('../js/render/shaders/scenery.glsl.js', import.meta.url), 'utf8');
    assert.match(src, /float laid = skinOf\(skin, vec2\(vWall\.x, y\)/, 'what a wall is laid of goes on under the floor: held at nought it is drawn out into streaks');
});

test('signs: every region writes in a script the shader knows, both kinds of sign use it, and it says nothing', () => {
    const src = (f) => fs.readFileSync(new URL(`../js/render/${f}`, import.meta.url), 'utf8');
    for (const [lat, lon, script] of [[35.7, 139.7, 1], [37.55, 127, 1], [31.2, 121.5, 1], [22.3, 114.2, 1], [25, 121.5, 1], [28.6, 77.2, 3], [22.6, 88.4, 3], [27.7, 85.3, 3], [31.6, -8, 2], [30, 31.2, 2], [36.8, 10.2, 2], [35.7, 51.4, 2], [48.85, 2.35, 0], [40.7, -74, 0], [21, 105.8, 0], [41, 29, 0]]) assert.equal(scriptOf(lat, lon, peopleOf(lat, lon, regionOf(lat, lon).name)), script, `${lat}, ${lon}`);
    const chunk = /export const SCRIPT_CHUNK = [\s\S]*?\n`;/.exec(src('shaders/scenery.glsl.js'))[0];
    assert.match(chunk, /uniform vec2 uScript;/);
    // (Direct3D warns of a function with several ways out, and a healthy console is empty.)
    // (One way out of it, and the blank one of a place's first programs.)
    assert.match(chunk.split('float letter(')[1], /^[^}]*?#ifdef UNREAD\n {4}return 9\.0;/);
    assert.equal(chunk.split('float letter(')[1].split('#else\n')[1].split('\n}\n')[0].match(/return/g).length, 1);
    assert.match(src('shaders/scenery.glsl.js'), /mark = nameAt\(/);
    assert.match(src('shaders/town.glsl.js'), /\$\{SCRIPT_CHUNK\}[\s\S]*letter\(vec2\(f\.x/);
    assert.match(src('scenery.js'), /uScript: new THREE\.Vector2\(site\.script \?\? 0, 0\)/);
});

test('regionOf: on which side of the Himalaya, and of the Red River\'s hills', () => {
    const of = { southasia: 'Delhi 28.65 77.23,Jaipur 26.9 75.8,Kolkata 22.57 88.36,Dhaka 23.8 90.4,Kathmandu 27.7 85.3,Pokhara 28.2 83.98,Lahore 31.55 74.34,Peshawar 34 71.5,Srinagar 34.1 74.8,Leh 34.16 77.58,Dehradun 30.3 78.03,Guwahati 26.1 91.7,Imphal 24.8 93.9,Thimphu 27.47 89.6,Chittagong 22.35 91.8,Colombo 6.93 79.86',
        china: 'Lhasa 29.65 91.1,Shigatse 29.27 88.9,Kashgar 39.47 76,Kunming 25 102.7,Hong Kong 22.3 114.2,Guangzhou 23.13 113.3,Nanning 22.8 108.3,Sanya 18.25 109.5,Xiamen 24.48 118.1', seasia: 'Hanoi 21 105.8,Lao Cai 22.49 103.97,Cao Bang 22.67 106.26,Mong Cai 21.53 107.97,Lang Son 21.85 106.76,Da Nang 16.06 108.2,Quy Nhon 13.77 109.22,Mandalay 21.97 96.08,Manila 14.6 121' };
    for (const [name, list] of Object.entries(of)) for (const row of list.split(',')) { const [, city, lat, lon] = /^(.+) ([-\d.]+) ([-\d.]+)$/.exec(row); assert.equal(regionOf(+lat, +lon).name, name, city); }
});

test('a railing close by is a round bar that takes light and throws a shadow; farther off, and on Medium, a ribbon', () => {
    // (Wide ribbons at a railing's height; thin ones are cables and spokes.)
    const rails = (tier, from, to) => {
        const { town: { fine } } = site(...TOKYO, ...block(), tier);
        let n = 0;
        for (let i = 0; i < fine.pos.length / 3; i++) { const d = Math.hypot(fine.pos[3 * i], fine.pos[3 * i + 1]); if (fine.tone[4 * i + 3] === FINE.wire && Math.abs(fine.uv[2 * i] / 32767 * 32.767 - 0.075) < 1e-3 && d >= from && d < to) n++; }
        return n;
    };
    assert.ok(rails('medium', 0, REACH.max.foot - 8) > 0, 'there are some');
    assert.equal(rails('max', 0, REACH.max.foot - 8), 0);
    assert.ok(rails('max', REACH.max.foot + 8, 400) > 0);
});

test('which side they drive on is the country\'s, not the style of its houses', () => {
    const left = { London: [51.5, -0.12], Dover: [51.13, 1.31], Dublin: [53.35, -6.26], 'St Helier': [49.18, -2.1], Tokyo: [35.68, 139.7], Sapporo: [43.06, 141.35], Naha: [26.2, 127.7], Bangkok: [13.74, 100.51], Phuket: [7.88, 98.39], 'Chiang Mai': [18.79, 98.98],
        Ubon: [15.23, 104.86], Aranyaprathet: [13.69, 102.5], Singapore: [1.29, 103.85], 'Kuala Lumpur': [3.15, 101.7], Kuching: [1.55, 110.35], Jakarta: [-6.2, 106.82], Ubud: [-8.5, 115.26], Medan: [3.59, 98.67], Makassar: [-5.14, 119.41], 'Hong Kong': [22.28, 114.16], Macau: [22.19, 113.54],
        Nairobi: [-1.28, 36.82], Zanzibar: [-6.16, 39.19], Kampala: [0.31, 32.58], Lusaka: [-15.4, 28.3], Harare: [-17.83, 31.05], Maputo: [-25.97, 32.58], Lilongwe: [-13.97, 33.79], Gaborone: [-24.65, 25.91], Windhoek: [-22.56, 17.08], 'Cape Town': [-33.92, 18.42], 'Port Louis': [-20.16, 57.5],
        Nicosia: [35.17, 33.36], Valletta: [35.9, 14.51], Kingston: [18, -76.79], Nassau: [25.06, -77.35], Bridgetown: [13.1, -59.61], 'Port of Spain': [10.66, -61.51], Georgetown: [6.8, -58.16], Colombo: [6.93, 79.86], Kathmandu: [27.71, 85.32], Dhaka: [23.81, 90.41], Delhi: [28.61, 77.21], Karachi: [24.86, 67.0], Sydney: [-33.87, 151.2], Auckland: [-36.85, 174.76], Suva: [-18.14, 178.44] };
    const right = { Calais: [50.95, 1.86], Dieppe: [49.92, 1.08], Paris: [48.86, 2.35], Vladivostok: [43.12, 131.89], Busan: [35.18, 129.08], Hanoi: [21.03, 105.85], Saigon: [10.78, 106.7], 'Phnom Penh': [11.56, 104.92], 'Siem Reap': [13.36, 103.86], Vientiane: [17.967, 102.6], Yangon: [16.8, 96.16], Manila: [14.6, 121],
        Shenzhen: [22.543, 114.06], Zhuhai: [22.27, 113.57], Taipei: [25.03, 121.56], Shanghai: [31.23, 121.47], Kabul: [34.53, 69.17], Tehran: [35.7, 51.4], Dubai: [25.2, 55.27], Cairo: [30.04, 31.24], 'Addis Ababa': [9.03, 38.74], Kigali: [-1.94, 30.06], Lubumbashi: [-11.66, 27.48], Luanda: [-8.84, 13.23], Lagos: [6.5, 3.4],
        Havana: [23.13, -82.36], Miami: [25.76, -80.19], 'San Juan': [18.47, -66.1], 'Fort-de-France': [14.6, -61.08], Caracas: [10.5, -66.9], Cayenne: [4.92, -52.31], Noumea: [-22.27, 166.45], 'New York': [40.71, -74], Athens: [37.98, 23.73], Istanbul: [41.01, 28.98], Beirut: [33.89, 35.5] };
    for (const [n, at] of Object.entries(left)) assert.equal(regionOf(...at).left, true, n);
    for (const [n, at] of Object.entries(right)) assert.equal(regionOf(...at).left, false, n);
});
