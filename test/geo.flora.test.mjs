// The plants of the sky view (js/geo/flora.js): where they may stand, that a place always looks the same,
// what grows in which climate, and the seasons. On small hand-made maps, so no test needs the network.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { CELLS, FINE, GROWTH, KIND, PLANTS, PLANT_IDS, VIEWS, buildFlora, climateOf, kindOf, seasonOf, woodsOf } from '../js/geo/flora.js';
import { anchorOf } from '../js/geo/anchor.js';

const MPP = 2 * Math.PI * 6378137, box = (x0, y0, x1, y1) => [x0, y0, x1, y0, x1, y1, x0, y1];
/** scenery.js's scanline fill, in the plainest form. */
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
const house = (x0, y0, x1, y1, h = 8) => ({ rings: [box(x0, y0, x1, y1)], h, min: 0, near: Math.min(...[[x0, y0], [x1, y0], [x1, y1], [x0, y1]].map((p) => Math.hypot(...p))), seed: 0.4 });
const GREY = [110, 110, 108], LEAFY = [40, 62, 46], LAWN = [96, 120, 84];
/** Plants at 48.85°N 2.35°E (or elsewhere), the viewer `east` metres along; the map is given about the unmoved viewer. */
function plant(map, { lat = 48.85, lon = 2.35, tier = 'medium', sat = () => GREY, elev = () => 40, east = 0 } = {}) {
    const frame = { cx: (lon + 180) / 360, cy: 0.35, mpp: Math.cos(lat * Math.PI / 180) * MPP };
    frame.cx += east / frame.mpp;
    const move = (r) => r.map((v, i) => (i % 2 ? v : v - east));
    const full = {
        green: (map.green ?? []).map(({ kind, ring }) => Object.assign([move(ring)], { kind })), water: (map.water ?? []).map((r) => [move(r)]), lamps: new Float32Array(0),
        roads: (map.roads ?? []).map((q) => ({ ...q, line: q.line && [q.line[0] - east, q.line[1], q.line[2] - east, q.line[3], q.line[4]], rings: q.rings.map(move) })),
        buildings: (map.buildings ?? []).map((b) => ({ ...b, rings: b.rings.map(move) })),
    };
    return buildFlora({ map: full, elev, z0: elev(0, 0), home: { lat, lon, z: elev(0, 0), dry: false }, tier, fill, w: anchorOf(frame, lat), rect: [-3000, -3000, 3000, 3000], colour: (x, y, out) => { const c = sat(x + east, y); for (let i = 0; i < 3; i++) out[i] = c[i]; } });
}
const feet = (f) => Array.from({ length: (f?.feet.length ?? 0) / 5 }, (_, i) => [...f.feet.subarray(5 * i, 5 * i + 5)]);
const pictures = (f) => { const o = {}; for (let i = 0; i < f.cards.n; i++) { const n = CELLS[f.cards.look[4 * i]].name; o[n] = (o[n] ?? 0) + 1; } return o; };

test('green areas keep their kind; sand, rock, water and streets are none', () => {
    assert.equal(kindOf({ class: 'wood', subclass: 'forest' }), KIND.wood);
    assert.equal(kindOf({ class: 'wood' }), KIND.wood);
    assert.equal(kindOf({ class: 'grass', subclass: 'park' }), KIND.park);
    assert.equal(kindOf({ class: 'grass', subclass: 'garden' }), KIND.garden);
    assert.equal(kindOf({ class: 'cemetery' }), KIND.graves, 'cemeteries come from the land use');
    assert.equal(kindOf({ class: 'grass', subclass: 'something new' }), KIND.lawn);
    for (const c of ['sand', 'rock', 'ice', 'residential', 'pitch', undefined]) assert.equal(kindOf({ class: c }), 0, String(c));
});

test('trees stand on green ground and beside streets: never on a carriageway, in water, in a house or on the viewer', () => {
    const map = {
        green: [{ kind: KIND.wood, ring: box(-200, 20, 200, 200) }, { kind: KIND.park, ring: box(-200, -200, 200, -20) }],
        roads: [road(-300, 0, 300, 0, 5, 'secondary'), road(-300, 100, 300, 100, 4, 'minor')], water: [box(40, -120, 120, -60)],
        buildings: [house(-60, 40, -20, 80), house(20, -50, 40, -25)],
    };
    for (const tier of Object.keys(GROWTH)) {
        const f = plant(map, { tier }), t = feet(f);
        assert.ok(t.length > 60, `${tier}: ${t.length} trees`);
        for (const [x, y, , r] of t) {
            assert.ok(Math.hypot(x, y) >= 3, 'not on the viewer');
            assert.ok(Math.abs(y) > 4.4 && Math.abs(y - 100) > 3.4, `off the street (${x.toFixed(1)}, ${y.toFixed(1)})`);
            assert.ok(!(x > 41 && x < 119 && y > -119 && y < -61), 'not in the pond');
            for (const [x0, y0, x1, y1] of [[-60, 40, -20, 80], [20, -50, 40, -25]]) {
                assert.ok(!(x > x0 && x < x1 && y > y0 && y < y1), 'not in a house');
                const gap = Math.hypot(Math.max(x0 - x, 0, x - x1), Math.max(y0 - y, 0, y - y1));
                assert.ok(r <= gap + 1.8, `its crown does not grow through the wall (${r.toFixed(1)} m, ${gap.toFixed(1)} m away)`);
            }
        }
        const close = t.filter(([x, y]) => Math.hypot(x, y) < 14).length;
        assert.ok(close >= 1 && close <= 4, `${tier}: ${close} trees frame the view and leave the sky open`);
    }
});

test('a place always looks the same, and its trees stay where they are when the viewer moves', () => {
    const map = { green: [{ kind: KIND.wood, ring: box(-300, -300, 300, 300) }] }, a = plant(map), b = plant(map);
    assert.deepEqual(a.cards.pos, b.cards.pos);
    assert.deepEqual(a.cards.look, b.cards.look);
    const there = plant(map, { east: 30 }), far = ([x, y]) => Math.hypot(x, y) > 45 && Math.hypot(x, y) < 120;
    const at = new Set(feet(there).map(([x, y]) => `${Math.round(x + 30)},${Math.round(y)}`)), old = feet(a).filter(far);
    const near = (x, y) => [-1, 0, 1].some((i) => [-1, 0, 1].some((j) => at.has(`${Math.round(x) + i},${Math.round(y) + j}`)));
    const kept = old.filter(([x, y]) => near(x, y)).length / old.length;
    assert.ok(old.length > 40 && kept > 0.9, `${(kept * 100).toFixed(0)} % of ${old.length} trees still there`);
});

test('a street at just 45 degrees, as many a map has them, keeps its trees whatever the last digit of its ends', () => {
    // (Two frames give the same point to some 1e-8 m, no better.)
    const rows = (east, k = 0) => { const off = (i) => 1e-9 * Math.sin(12.9 * i + 78.2 * k) * k, map = { roads: [-60, 0, 60].map((d) => road(-160 + d + off(d + 1), -160 - d + off(d + 2), 160 + d + off(d + 3), 160 - d + off(d + 4), 4, 'primary')) }; return feet(plant(map, { east, sat: () => LAWN })).filter(([x, y, , , h]) => h > 3 && Math.hypot(x + east, y) < 120 && Math.hypot(x + east, y) > 45).map(([x, y, , , h]) => `${(x + east).toFixed(1)},${y.toFixed(1)},${h.toFixed(1)}`).sort(); };
    const first = rows(0);
    assert.ok(first.length > 20, String(first.length));
    [0, 0.3, 1.1, 2.3, 3.7, 5.9, 7.3].forEach((east, k) => assert.deepEqual(rows(east, k + 1), first, `${east} m aside`));
});

test('without a map the satellite says where it is green: dark green grows trees, a lawn few, paving none', () => {
    const count = (c) => feet(plant({}, { sat: () => c })).length, trees = count(LEAFY), lawn = count(LAWN), town = count(GREY);
    assert.ok(trees > 200 && lawn < trees * 0.35 && town === 0, `${trees} · ${lawn} · ${town}`);
    assert.equal(feet(plant({}, { sat: () => [20, 40, 62] })).length, 0, 'the sea is not green');
});

test('a mountain pasture is as dark as a wood in the plain: how dark woods are is asked of the place, once for a whole walk', () => {
    // A pasture west, a wood east, both darker than what is a wood elsewhere.
    const PASTURE = [46, 64, 40], WOOD = [26, 38, 24], alp = (x) => (x < 0 ? PASTURE : WOOD), f = plant({}, { sat: alp }), west = feet(f).filter((t) => t[0] < -8).length, east = feet(f).filter((t) => t[0] > 8).length;
    assert.ok(east > 200 && west < east * 0.03, `${west} in the pasture, ${east} in the wood`);
    assert.ok(f.woods[0] > f.woods[1] && f.woods[1] > 29 && f.woods[0] < 51 && f.woods[2] === 1, f.woods.join());
    const at = (t, dx) => `${Math.round((t[0] + dx) * 10)},${Math.round(t[1] * 10)}`, near = (list, dx) => new Set(list.filter((t) => t[0] + dx > 60 && Math.hypot(t[0] + dx, t[1]) < 130).map((t) => at(t, dx)));
    assert.ok(near(feet(f), 0).size > 60);
    // One and the same green, a town, too little of it: what holds everywhere.
    const ask = (look, wood = () => false, town = () => 0) => woodsOf(look, wood, town);
    for (const [why, got] of [['all alike', ask((x) => 34 + ((x / 16) & 3))], ['a town', ask((x) => (x < 0 ? 30 : 55), undefined, () => 0.9)], ['hardly any', ask((x, y) => (Math.hypot(x, y) < 90 ? 30 : NaN))], ['a wood in Sun and shade', ask((x) => (x < -300 ? 30 : 55), (x) => x > -300)]]) assert.deepEqual(got.slice(0, 2), [112, 60], why);
    assert.ok(ask((x) => (x < 0 ? 30 : 55), (x) => x < 0)[2] === 1, 'the map knows the dark half for a wood');
});

test('streets are lined at an even pace, and lawns get grass, woods hardly any seed heads', () => {
    const f = plant({ green: [{ kind: KIND.lawn, ring: box(-60, -60, 60, 60) }], roads: [road(-400, 0, 400, 0, 6, 'primary')] }, { tier: 'high', sat: () => LAWN }), p = pictures(f);
    const rows = feet(f).filter(([, y]) => Math.abs(Math.abs(y) - 7.3) < 0.4);
    assert.ok(rows.length > 20, `${rows.length} street trees`);
    assert.ok(p.grass > 3000 && p.flowers > 10, JSON.stringify(p));
});

test('the budgets hold in the deepest wood, and the nearest cards come first', () => {
    for (const tier of Object.keys(GROWTH)) {
        const f = plant({ green: [{ kind: KIND.wood, ring: box(-2900, -2900, 2900, 2900) }] }, { tier, sat: () => LEAFY }), G = GROWTH[tier], c = f.cards;
        assert.ok(c.n <= G.cards + G.grass, `${tier}: ${c.n} cards`);
        assert.ok(f.counts.woodTris <= G.wood + (FINE[tier]?.wood ?? 0));
        assert.ok(2 * c.n + f.counts.woodTris <= { low: 20000, medium: 110000, high: 480000, max: 960000 }[tier], `${tier}: triangles`);
        assert.equal(c.groups.length, VIEWS + 1);
        assert.equal(c.groups.reduce((s, [, n]) => s + n, 0), c.n);
        c.groups.forEach(([from, n], g) => {
            let last = 0;
            for (let i = from; i < from + n; i++) {
                const x = c.pos[3 * i], y = c.pos[3 * i + 1], d = Math.hypot(x, y, c.pos[3 * i + 2] - 1.7);
                assert.ok(d > last * 0.985 - 0.02, 'near to far');
                last = d;
                if (g < VIEWS) assert.equal(Math.floor(((Math.atan2(x, y) / (2 * Math.PI) + 1) % 1) * VIEWS) % VIEWS, g, 'in its sector');
            }
        });
        for (let i = 0; i < f.cast.n; i++) assert.ok(CELLS[f.cast.look[4 * i]].casts && Math.hypot(f.cast.pos[3 * i], f.cast.pos[3 * i + 1]) < 131);
        if (f.wood) assert.ok(f.wood.pos.every(Number.isFinite) && f.wood.index.every((i) => i < f.wood.pos.length / 3));
        assert.ok(c.pos.every(Number.isFinite));
    }
});

test('above the tree line only low shrubs, below it the mountain forest', () => {
    const at = (h) => plant({ green: [{ kind: KIND.wood, ring: box(-300, -300, 300, 300) }] }, { lat: 46.02, lon: 7.75, elev: () => h });
    const tall = (f) => feet(f).filter((t) => t[4] > 3).length;
    assert.ok(tall(at(1650)) > 100);
    assert.equal(tall(at(2900)), 0);
});

test('climates: each zone where it should be, with plants that exist', () => {
    for (const [lat, lon, e, zone] of [[35.66, 139.7, 30, 'east'], [48.86, 2.35, 40, 'temperate'], [46.02, 7.75, 1610, 'mountain'], [21.03, 105.85, 12, 'tropic'], [37.44, -122.14, 10, 'mild'], [64.15, -21.94, 20, 'north'], [-33.87, 151.2, 20, 'mild']]) {
        const c = climateOf(lat, lon, e);
        assert.equal(c.zone, zone, `${lat}, ${lon}`);
        for (const list of [c.street, c.park, c.wood, c.garden, c.low, c.fruit]) assert.ok(list.length > 1 && list.every((id) => PLANTS[PLANT_IDS[id]]));
    }
    assert.ok(climateOf(46, 7, 0).lineM > 2000 && climateOf(46, 7, 0).lineM < 2400);
    assert.ok(climateOf(64, -20, 0).lineM < 900);
});

test('a desert, as the satellite sees it, grows palms; the town\'s hedges and pots grow leaves', () => {
    assert.equal(climateOf(31, -4, 700, true).zone, 'arid');
    assert.equal(climateOf(31, -4, 700).zone, 'mild');
    assert.equal(climateOf(64, -20, 100, true).zone, 'north', 'bare lava is no desert');
    const base = { map: { green: [], water: [], roads: [], buildings: [], lamps: new Float32Array(0) }, elev: () => 0, z0: 0, home: { lat: 48, lon: 8, z: 0, dry: false }, tier: 'high', w: anchorOf({ cx: 0.52, cy: 0.35, mpp: 2.6e7 }, 48), fill() {}, rect: [-3000, -3000, 3000, 3000], colour: (x, y, out) => { out[0] = out[1] = out[2] = 120; } };
    const town = { props: [], hedges: [10, 10, 18, 10, 0, 1.4, 0.34], pots: [6, 0, 0.3, 0.5, 0.2] }, f = buildFlora({ ...base, town });
    assert.equal(buildFlora(base), null, 'nothing green, no town: nothing grows');
    assert.ok(f.cards.n > 60 && f.cards.n < 900, String(f.cards.n));
    for (let i = 0; i < f.cards.n; i++) { const [x, y, z] = f.cards.pos.subarray(3 * i, 3 * i + 3); assert.ok(Math.hypot(x - 6, y) < 0.5 || (x > 9 && x < 19 && Math.abs(y - 10) < 0.6 && z >= 0 && z < 1.5), `${x}, ${y}, ${z}`); }
});

test('the seasons: blossom for about ten days, later to the north; bare winters; none of it in the tropics; the south half a year off', () => {
    const on = (d, lat = 35.66, lon = 139.7, e = 30) => seasonOf(Date.parse(`${d}T03:00:00Z`), lat, lon, e);
    assert.ok(on('2026-04-02').bloom > 0.95 && on('2026-03-20').bloom < 0.05 && on('2026-04-14').bloom < 0.05);
    let days = 0;
    for (let d = 0; d < 365; d++) if (seasonOf(Date.UTC(2026, 0, 1) + d * 864e5, 35.66, 139.7, 30).bloom > 0.5) days++;
    assert.ok(days >= 9 && days <= 13, `${days} days`);
    assert.ok(on('2026-05-05', 43.06, 141.35).bloom > 0.9 && on('2026-04-02', 43.06, 141.35).bloom === 0, 'Sapporo a month after Tokyo');
    assert.ok(on('2026-04-09', 48.86, 2.35).bloom > 0.9, 'Paris in April');
    const march = on('2026-03-20', 48.86, 2.35), bare = on('2026-01-10', 48.86, 2.35);
    assert.ok(march.leaf() === 0 && march.bloom > 0.7 && march.bud > 0.2 && march.bud < 0.7 && bare.bud === 0 && bare.bloom === 0, 'plum blossom and swelling buds in late March');
    assert.ok(on('2026-03-20', 42.38, -71.14).bloom < 0.05, 'not yet in Boston');
    assert.ok(bare.old > 0.9 && on('2026-12-31', 48.86, 2.35).old > 0.9 && on('2026-10-25', 48.86, 2.35).old === 0, 'last year\'s leaves are brown');
    for (const [lat, lon] of [[35.66, 139.7], [48.86, 2.35], [64.15, -21.94]]) {
        assert.ok(on('2026-07-15', lat, lon).leaf() === 1 && on('2026-01-15', lat, lon).leaf() === 0);
        assert.ok(on('2026-07-15', lat, lon).turn() === 0 && on('2026-07-15', lat, lon).fallen === 0);
    }
    assert.ok(on('2026-11-25').turn() > 0.7 && on('2026-11-25').leaf() > 0.5, 'Tokyo at the end of November');
    assert.ok(on('2026-09-28', 64.15, -21.94).turn() > on('2026-09-28', 48.86, 2.35).turn(), 'autumn comes from the north');
    assert.ok(on('2026-07-15', -37.8, 145).leaf() < 0.1 && on('2026-01-15', -37.8, 145).leaf() === 1, 'Melbourne');
    const hanoi = on('2026-01-15', 21.03, 105.85);
    assert.ok(hanoi.leaf() === 1 && hanoi.turn() === 0 && hanoi.bloom === 0);
    for (let d = 0; d < 366; d += 5) for (const lat of [-60, -34, 0, 24, 36, 48, 65]) for (const lon of [0, 120]) {
        const s = seasonOf(Date.UTC(2024, 0, 1) + d * 864e5, lat, lon, 200);
        for (const v of [s.leaf(), s.leaf(6), s.turn(-8), s.fallen, s.fresh, s.bloom, s.bud, s.old, s.petals, s.flowers, s.straw, s.warm, s.dropping]) assert.ok(v >= 0 && v <= 1, `${lat} day ${d}: ${v}`);
    }
});

test('where no month is cold the trees keep their leaves; a dry season parches the grass; by the ocean it stays green all winter', () => {
    const on = (d, [lat, lon, e]) => seasonOf(Date.parse(`2026-${d}T12:00:00Z`), lat, lon, e);
    const Miami = [25.76, -80.19, 2], Dubai = [25.2, 55.27, 5], Taipei = [25.03, 121.56, 10], LasPalmas = [28.12, -15.43, 10], Delhi = [28.61, 77.21, 215], Brisbane = [-27.47, 153.03, 10];
    for (const p of [Miami, Dubai, Taipei, LasPalmas, Delhi, Brisbane]) {
        const c = climateOf(...p);
        assert.equal(c.zone, 'warm', String(p));
        assert.ok(c.street.includes(PLANT_IDS.indexOf('palm')) && !c.street.includes(PLANT_IDS.indexOf('birch')));
        for (const d of ['01-15', '07-15']) assert.ok(on(d, p).leaf() === 1 && on(d, p).turn() === 0, `${p} ${d}`);
    }
    for (const [p, zone] of [[[31.2, 121.5, 4], 'east'], [[33.75, -84.39, 320], 'temperate'], [[-26.2, 28.05, 1750], 'temperate'], [[27.71, 85.32, 1300], 'temperate'], [[41.9, 12.5, 20], 'mild']]) assert.equal(climateOf(...p).zone, zone, String(p));
    const straw = (d, p) => on(d, p).straw, Ouagadougou = [12.37, -1.53, 300], Darwin = [-12.46, 130.84, 10];
    assert.ok(straw('05-20', Delhi) > 0.8 && straw('08-15', Delhi) < 0.15 && straw('01-15', Delhi) < 0.6, 'before the monsoon and after');
    assert.ok(straw('03-15', Ouagadougou) > 0.8 && straw('08-15', Ouagadougou) < 0.15 && straw('09-15', Darwin) > 0.8 && straw('02-15', Darwin) < 0.15);
    for (const d of ['01-15', '04-15', '07-15', '10-15']) assert.ok(straw(d, [-1.29, 36.8, 1700]) < 0.15 && straw(d, Miami) < 0.4, 'none at the equator');
    for (const p of [[51.5, -0.13, 20], [48.86, 2.35, 35], [47.61, -122.33, 50]]) assert.ok(straw('01-15', p) <= 0.2);
    for (const p of [[40.75, -73.98, 20], [46.02, 7.75, 1610], [52.23, 21.01, 110]]) assert.ok(straw('01-15', p) > 0.6);
});

test('far rows of trees follow the slope they stand on: none sticks out of a hillside like a slab', () => {
    const wood = { green: [{ kind: KIND.wood, ring: box(-2900, -2900, 2900, 2900) }] }, slope = 0.4;
    const rowsOf = (f) => Array.from({ length: f.cards.n }, (_, i) => i).filter((i) => CELLS[f.cards.look[4 * i]].name.startsWith('row'));
    const leafy = { sat: () => LEAFY }, flat = plant(wood, leafy), hill = plant(wood, { ...leafy, elev: (x) => 1500 + slope * x });
    assert.ok(rowsOf(flat).length > 50 && rowsOf(flat).every((i) => flat.cards.axis[4 * i + 3] === 0), 'level on level ground');
    const tilt = rowsOf(hill).map((i) => hill.cards.axis[4 * i + 3] / 127);
    assert.ok(Math.max(...tilt) > 0.2 && Math.min(...tilt) < -0.2, `${Math.min(...tilt)} … ${Math.max(...tilt)}`);
    assert.ok(tilt.every((s) => Math.abs(s) <= 1));
});

test('creepers climb the walls where it rains in summer: none in the desert, the Sahel or a savanna', () => {
    const rows = [], roads = [road(-300, 0, 300, 0, 3, 'minor')];
    for (let i = 0; i < 36; i++) for (const s of [-1, 1]) { const x = i * 11 - 198, b = house(x, s * 9 - 4, x + 9, s * 9 + 4); b.seed = (i * 2 + (s > 0)) / 72 + 0.003; rows.push(b); }
    const ivy = (lat, lon) => pictures(plant({ buildings: rows, roads }, { lat, lon, tier: 'high', sat: () => GREY }))?.ivy ?? 0;
    const paris = ivy(48.85, 2.35);
    assert.ok(paris > 0, 'some in Paris');
    for (const [name, lat, lon] of [['Merzouga', 31.1, -4.01], ['Djenné', 13.9, -4.56], ['Nairobi', -1.29, 36.82], ['Oia', 36.46, 25.38]]) assert.equal(ivy(lat, lon), 0, name);
});

test('a hedge of cards is leafy on every side one sees, its end too, and no sprig of it is seen on edge', () => {
    // (Leaf by leaf, on High and Max: geo.sprigs.)
    const base = { map: { green: [], water: [], roads: [], buildings: [], lamps: new Float32Array(0) }, elev: () => 0, z0: 0, home: { lat: 48, lon: 8, z: 0, dry: false }, tier: 'medium', w: anchorOf({ cx: 0.52, cy: 0.35, mpp: 2.6e7 }, 48), fill() {}, rect: [-3000, -3000, 3000, 3000], colour: (x, y, out) => { out[0] = out[1] = out[2] = 120; } };
    // It runs away from the viewer, its near end 3 m off: x 3 … 9, a little to the left.
    const c = buildFlora({ ...base, town: { props: [], hedges: [3, 1, 9, 1, 0, 1.4, 0.34], pots: [] } }).cards, at = (i) => c.pos.subarray(3 * i, 3 * i + 3), all = Array.from({ length: c.n }, (_, i) => i);
    assert.ok(c.n > 250 && c.n <= 1005, String(c.n));
    for (const i of all) { const [x, y, z] = at(i); assert.ok(x > 2.85 && x < 9.15 && Math.abs(y - 1) < 0.42 && z > -0.2 && z < 1.5, `${x} ${y} ${z}`); }
    const end = all.filter((i) => at(i)[0] < 3.2), cell = new Set(end.map((i) => `${Math.floor((at(i)[1] - 0.66) / 0.23)},${Math.floor(Math.max(at(i)[2], 0) / 0.35)}`));
    assert.ok(end.length > 50 && cell.size >= 11, `the end: ${end.length} sprigs in ${cell.size} of 12 parts`);
    let straight = 0;
    for (const i of all) {
        const [x, y, z] = at(i), a = c.axis.subarray(4 * i, 4 * i + 3), k = Math.abs(a[0] * x + a[1] * y + a[2] * (z - 1.7)) / (Math.hypot(...a) * Math.hypot(x, y, z - 1.7));
        if (k >= 0.75) straight++;
    }
    assert.ok(straight <= 3, `${straight} sprigs point at the eye`);
});
