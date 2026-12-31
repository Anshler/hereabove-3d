// What the map's points and playing fields say stands there (js/geo/fixtures.js, grounds.js): the shapes, where they go, that they stay there, and that both maps are read alike.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { FIXTURES, STANDING, WELL, fixtureOf, lodAt } from '../js/geo/fixtures.js';
import { ELSEWHERE, poiKind } from '../js/geo/poi.js';
import { WELLS, buildSite, fromShortbread, tilePlan } from '../js/geo/scenery.js';
import { offsetToLatLon } from '../js/geo/stepping.js';

const DEG = Math.PI / 180;
/** Tiles round a place with streets, points and areas given in metres east and north of it, flat ground and a town's walls far off. */
function tiles(lat, lon, tier, { poi = [], pitch = [], peak = [], roads = [[-300, 0, 300, 0]], green = [], houses = true, tilt = 0 }) {
    const plan = tilePlan(lat, lon, tier), k = 2 ** 14, s = Math.sin(lat * DEG), mpp = Math.cos(lat * DEG) * 2 * Math.PI * 6378137, cx = (lon + 180) / 360, cy = 0.5 - Math.log((1 + s) / (1 - s)) / (4 * Math.PI);
    const box = (x0, y0, x1, y1) => [x0, y0, x1, y0, x1, y1, x0, y1], rows = houses ? Array.from({ length: 30 }, (_, i) => box(-300 + 20 * i, 22 + 0.0 * i, -284 + 20 * i, 34)).concat(Array.from({ length: 30 }, (_, i) => box(-300 + 20 * i, -34, -284 + 20 * i, -22))) : [];
    for (const t of plan.vec) {
        const at = (r) => r.map((v, i) => (i % 2 ? (cy - v / mpp) * k - t.y : (cx + v / mpp) * k - t.x)), inside = (p) => p[0] >= 0 && p[0] < 1 && p[1] >= 0 && p[1] < 1, areas = (list, tags) => list.map((r) => ({ type: 3, tags, rings: [at(r)] })).filter((f) => f.rings[0].some((v, i, a) => i % 2 === 0 && inside([v, a[i + 1]])));
        t.layers = { building: areas(rows, { render_height: 9 }), transportation: roads.map((r) => ({ type: 2, tags: { class: 'minor' }, rings: [at(r)] })), poi: poi.map(([x, y, cls, sub]) => ({ type: 1, tags: { class: cls, subclass: sub }, rings: [at([x, y])] })), landuse: pitch.map(([cls, ...r]) => ({ type: 3, tags: { class: cls }, rings: [at(box(...r))] })), landcover: areas(green.map((g) => box(...g)), { class: 'grass', subclass: 'park' }), mountain_peak: peak.map(([x, y]) => ({ type: 1, tags: { class: 'peak' }, rings: [at([x, y])] })) };
    }
    for (const t of plan.dem) { t.size = 16; t.data = Float32Array.from({ length: 256 }, (_, i) => 30 + tilt * mpp / 2 ** t.z / 16 * (t.x * 16 + i % 16 - cx * 2 ** t.z * 16)); }
    return { vec: plan.vec, dem: plan.dem, sat: plan.sat };
}
const site = (lat, lon, tier, map, o = {}) => buildSite({ lat, lon, tier, ...tiles(lat, lon, tier, map), exact: true, ...o });

test('every shape is whole at each of its three distances, no heavier the farther it is, and stands on the ground', () => {
    for (const name of FIXTURES) for (const v of name === 'guide' ? Array.from({ length: 72 }, (_, i) => i) : [0, 1, 2, 3]) {
        const s = [0, 1, 2].map((lod) => fixtureOf(name, lod, v));
        for (const { pos, tris } of s) assert.ok(tris > 0 && pos.every(Number.isFinite), `${name} ${v}`);
        assert.ok(s[0].tris >= s[1].tris && s[1].tris >= s[2].tris && s[0].tris < 6000 && s[2].tris < 1200, `${name} ${v}: ${s.map((q) => q.tris)}`);
        const low = Math.min(...s[0].pos.filter((_, i) => i % 3 === 2));
        if (!/arm|net$|stairs/.test(name)) assert.ok(low < 0.05 && low > -0.75, `${name} ${v} begins at ${low}`);
    }
    assert.deepEqual([lodAt(5, 52), lodAt(50, 52), lodAt(100, 52), lodAt(5, undefined)], [0, 1, 2, 2]);
});

test('both maps say the same thing of a point', () => {
    const kinds = [['information', 'guidepost', { information: 'guidepost', tourism: 'information' }, 'guide'], ['information', 'board', { information: 'board', tourism: 'information' }, 'board'], ['drinking_water', 'drinking_water', { amenity: 'drinking_water' }, 'water'], ['toilets', 'toilets', { amenity: 'toilets' }, 'toilets'],
        ['bicycle_rental', 'bicycle_rental', { amenity: 'bicycle_rental' }, 'hire'], ['fuel', 'charging_station', { amenity: 'charging_station' }, 'charge'], ['picnic_site', 'picnic_site', { tourism: 'picnic_site' }, 'picnic'], ['attraction', 'viewpoint', { tourism: 'viewpoint' }, 'view'], ['monument', 'monument', { historic: 'monument' }, 'memorial'],
        ['pitch', 'table_tennis', { leisure: 'pitch', sport: 'table_tennis' }, 'pingpong'], ['pitch', 'tennis', { leisure: 'pitch', sport: 'tennis' }, 'court'], ['shop', 'books', { shop: 'books' }, 'shop'], ['cafe', 'cafe', { amenity: 'cafe' }, 'food'], ['waste_basket', 'waste_basket', { amenity: 'waste_basket' }, 'bin']];
    const none = { buildings: [], water_polygons: [], streets: [], street_polygons: [] };
    for (const [cls, subclass, tags, kind] of kinds) {
        assert.equal(poiKind({ class: cls, subclass }), kind);
        const [f] = fromShortbread({ ...none, land: [], pois: [{ type: 1, tags, rings: [] }] }).poi;
        assert.equal(poiKind(f.tags), kind, `backup map: ${kind}`);
    }
    assert.equal(poiKind({ class: 'entrance', subclass: 'subway_entrance' }), 'metro');
    assert.equal(poiKind({ class: 'peak' }), 'peak');
    assert.equal(poiKind({ class: 'pitch' }), 'court', 'a pitch without its game');
    assert.equal(fromShortbread({ ...none, land: [{ type: 3, tags: { kind: 'playground' }, rings: [] }] }).landuse[0].tags.class, 'playground');
    for (const kind of STANDING) assert.ok(!ELSEWHERE.test(kind), kind);
});

const POINTS = [[-70, 7, 'entrance', 'subway_entrance'], [-50, 7, 'information', 'guidepost'], [-42, 7, 'information', 'board'], [-34, 7, 'drinking_water', 'drinking_water'], [-22, 8, 'toilets', 'toilets'], [16, 8, 'bicycle_rental', 'bicycle_rental'], [28, 7, 'fuel', 'charging_station'], [36, 8, 'post', 'parcel_locker'], [48, 0, 'lift_gate', 'lift_gate'], [60, 8, 'picnic_site', 'picnic_site'], [68, 8, 'attraction', 'viewpoint'], [-60, -8, 'monument', 'monument'], [-45, -9, 'pitch', 'table_tennis']];
test('what the map has at a point stands beside the way, off the carriageway, in every region; low draws none, medium few', () => {
    for (const [lat, lon] of [[40.75, -73.98], [48.86, 2.35], [52.52, 13.4], [35.66, 139.7], [51.5, -0.12], [46.55, 7.89], [10.77, 106.7], [30, 31]]) {
        const bare = site(lat, lon, 'high', {}), s = site(lat, lon, 'high', { poi: POINTS }), own = (a, b) => { const has = new Set(); for (let i = 0; i < b.town.props.length; i += 3) has.add(`${b.town.props[i].toFixed(2)},${b.town.props[i + 1].toFixed(2)}`); const out = []; for (let i = 0; i < a.town.props.length; i += 3) if (!has.has(`${a.town.props[i].toFixed(2)},${a.town.props[i + 1].toFixed(2)}`)) out.push(a.town.props.slice(i, i + 3)); return out; };
        for (const [x, , , what] of POINTS) if (what !== 'lift_gate') {
            const near = own(s, bare).filter((p) => Math.abs(p[0] - x) < 5);
            assert.ok(near.length, `${what} at ${lat}`);
            for (const [px, py, r] of near) assert.ok(Math.abs(py) - Math.min(r, 0.9) > 1.2, `${what} at ${lat} in the carriageway: ${px}, ${py}`);
        }
        assert.ok(s.town.solid.pos.length > bare.town.solid.pos.length && s.town.solid.pos.every(Number.isFinite));
        assert.equal(s.wells.length, 4, `stairs at ${lat}`);
        assert.ok(Math.abs(Math.hypot(s.wells[2], s.wells[3]) - 1) < 1e-6 && Math.abs(s.wells[0] + 70) < 4);
        assert.equal(s.town.wells, undefined);
    }
    const count = (tier) => { const n = (o) => site(52.52, 13.4, tier, o).town?.solid.index.length ?? 0; return n({ poi: POINTS }) - n({}); }, [low, medium, high] = ['low', 'medium', 'high'].map(count);
    assert.ok(low <= 0 && medium < 0.4 * high, `${low}, ${medium}, ${high}`);
});

test('a step on, everything the map has at a point is where it was; so are courts, swings and the cross of a summit', () => {
    const map = { poi: [...POINTS, [0, -70, 'pitch', 'tennis']], pitch: [['pitch', -18, -79, 18, -61], ['playground', 40, -80, 70, -58]], peak: [[-60, -70]], green: [[-120, -120, 120, -45]] }, lat = 46.55, lon = 7.89, a = site(lat, lon, 'high', map);
    assert.equal(a.town.solid.pos.every(Number.isFinite), true);
    const places = (s) => Array.from({ length: s.town.props.length / 3 }, (_, i) => { const q = offsetToLatLon(s.at, s.town.props[3 * i], s.town.props[3 * i + 1]); return [(q.lon - lon) * 76500, (q.lat - lat) * 111195, s.town.props[3 * i + 2]]; }).filter(([x, y]) => Math.hypot(x, y) < 90);
    for (const [e, n] of [[1, 0.4], [22, -9]]) {
        const to = offsetToLatLon(a.at, e, n), b = buildSite({ lat: to.lat, lon: to.lon, tier: 'high', ...tiles(lat, lon, 'high', map), exact: true, home: a.home }), P = places(a), Q = places(b);
        const lost = P.filter(([x, y, r]) => !Q.some(([u, v, q]) => Math.hypot(u - x, v - y) < 0.05 && Math.abs(q - r) < 1e-6));
        assert.ok(P.length > 25 && lost.length === 0, `${lost.length} of ${P.length} moved: ${JSON.stringify(lost.slice(0, 4))}`);
    }
});

test('on a court in a square stands no trough of flowers', () => {
    // (The square as it is, where it has some; and the same with a court all over it.)
    const about = (s) => Array.from({ length: s.town.props.length / 3 }, (_, i) => s.town.props.slice(3 * i, 3 * i + 3)).filter(([x, y, r]) => Math.abs(x) < 56 && y > -106 && y < -40 && Math.abs(r - 1.6) < 0.05).length;
    let had = 0;
    for (const lon of [2.35, 2.36, 2.37, 2.38]) { had += about(site(48.86, lon, 'max', {})); assert.equal(about(site(48.86, lon, 'max', { pitch: [['pitch', -60, -110, 60, -36]] })), 0); }
    assert.ok(had > 0, 'there are troughs where nobody plays');
});

test('a tennis court has its net and its lines, and neither grass nor trees; a playground has something to play on; steep ground has no court', () => {
    const map = (pitch, poi) => ({ houses: false, green: [[-200, -200, 200, -12]], pitch, poi }), s = site(48.86, 2.35, 'max', map([['pitch', -18, -60, 18, -42]], [[0, -51, 'pitch', 'tennis']])), none = site(48.86, 2.35, 'max', map([], []));
    const posts = Array.from({ length: s.town.props.length / 3 }, (_, i) => s.town.props.slice(3 * i, 3 * i + 3)).filter(([x, y]) => Math.abs(x) < 1 && y > -60 && y < -42);
    assert.equal(posts.length, 2, 'a net between two posts');
    // (One court of it, whatever tiles have it: about a thousand corners.)
    const more = s.town.solid.index.length - none.town.solid.index.length;
    assert.ok(more > 900 && more < 3000, `${more}`);
    const steep = site(48.86, 2.35, 'max', { ...map([['pitch', -18, -60, 18, -42]], [[0, -51, 'pitch', 'tennis']]), tilt: 0.15 }).town.props;
    assert.ok(!Array.from({ length: steep.length / 3 }, (_, i) => steep.slice(3 * i, 3 * i + 3)).some(([x, y]) => Math.abs(x) < 1 && y > -60 && y < -42), 'no net on a hillside');
    const { feet } = s.flora, on = Array.from({ length: feet.length / 5 }, (_, i) => feet.slice(5 * i, 5 * i + 2)).filter(([x, y]) => Math.abs(x) < 17 && y > -59 && y < -43);
    assert.equal(on.length, 0, 'no tree on the court');
    const p = site(48.86, 2.35, 'max', map([['playground', -15, -60, 15, -40]], [])).town.props, inside = Array.from({ length: p.length / 3 }, (_, i) => p.slice(3 * i, 3 * i + 3)).filter(([x, y]) => Math.abs(x) < 15 && y > -60 && y < -40);
    assert.ok(inside.length >= 3, `${inside.length} things on the playground`);
    for (let i = 0; i < inside.length; i++) for (let j = 0; j < i; j++) assert.ok(Math.hypot(inside[i][0] - inside[j][0], inside[i][1] - inside[j][1]) > inside[i][2] + inside[j][2], 'none stands in another');
});

test('the ground\'s shader knows the openings as they are: how many, how large', () => {
    const glsl = fs.readFileSync(new URL('../js/render/shaders/scenery.glsl.js', import.meta.url), 'utf8'), [, n] = /uniform vec4 uWells\[(\d+)\]/.exec(glsl), [, l, w] = /abs\(dot\(d, w\)\) < (\d\.\d+) && abs\(d\.x \* w\.y - d\.y \* w\.x\) < (\d\.\d+)/.exec(glsl).map(Number);
    assert.equal(Number(n), WELLS);
    // (A little under the stones round them, no farther than those reach.)
    assert.ok(l > WELL[0] && l < WELL[0] + 0.15 && w > WELL[1] && w < WELL[1] + 0.15);
});

test('a court across the edge of two tiles is one court: each has a piece of it, cut a little beyond its border', () => {
    // As the map's tiles do it: the outline clipped to the tile and a strip of 1/64 round it.
    const lat = 48.86, lon = 2.35, k = 2 ** 14, s = Math.sin(lat * DEG), mpp = Math.cos(lat * DEG) * 2 * Math.PI * 6378137, cx = (lon + 180) / 360, cut = (Math.floor(cx * k) + 1) / k, east = (cut - cx) * mpp;
    // Stand so that the edge runs through the court's middle, some thirty metres off.
    const from = offsetToLatLon({ lat, lon }, east - 30, 0), court = [12, -60, 48, -42], got = tiles(from.lat, from.lon, 'max', { houses: false, green: [[-200, -200, 200, -12]], pitch: [['pitch', ...court]], poi: [[30, -51, 'pitch', 'tennis']] }), P = 1 / 64;
    let pieces = 0;
    for (const t of got.vec) for (const f of t.layers.landuse) if (f.tags.class === 'pitch') { const c = f.rings[0].map((v) => Math.min(1 + P, Math.max(-P, v))), w = Math.max(...c.filter((_, i) => i % 2 === 0)) - Math.min(...c.filter((_, i) => i % 2 === 0)), h = Math.max(...c.filter((_, i) => i % 2)) - Math.min(...c.filter((_, i) => i % 2)); f.rings = w * h > 1e-7 ? [c] : [[0, 0]]; if (f.rings[0].length > 2) pieces++; }
    assert.ok(pieces >= 2, `${pieces} pieces`);
    const { town } = buildSite({ lat: from.lat, lon: from.lon, tier: 'max', ...got, exact: true }), posts = Array.from({ length: town.props.length / 3 }, (_, i) => town.props.slice(3 * i, 3 * i + 3)).filter(([x, y]) => x > 10 && x < 50 && y > -62 && y < -40);
    assert.equal(posts.length, 2, 'one net between two posts');
    assert.ok(posts.every(([x]) => Math.abs(x - 30) < 1.5), `in its middle: ${posts.map(([x]) => x.toFixed(1))}`);
});
