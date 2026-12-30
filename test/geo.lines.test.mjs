// The map's lines that are no plain street (js/geo/lines.js, js/geo/works.js): of what a way is, rails, viaducts, runways, piers and ropeways.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { decodeTile } from '../js/geo/mvt.js';
import { Laid, SOIL, codeOf, curved, encode, joined, isRaw, isWet, lineOf, madeOf, mannerOf, met, pavedBetween, raise, sampled, settle, silenceOf, wandering } from '../js/geo/lines.js';
import { LAYERS, TAGS, buildSite, fromShortbread, skyline } from '../js/geo/scenery.js';
import { createHit, isOpen, groundAt, offsetToLatLon, standNear } from '../js/geo/stepping.js';
import { regionOf, REACH, Sheet } from '../js/geo/town.js';
import { compared, noted } from './helpers/steady.mjs';
import { madePlace, quarter, slab } from './helpers/made-place.mjs';

const way = (cls, m, said, foot = false) => ({ cls, foot, said, pts: [0, 0, m, 0], lot: 0.3, segs: [{ from: 0, line: [0, 0, m, 0, m] }] });

test('surface: the map\'s two words and OpenStreetMap\'s many; silence is not a word', () => {
    assert.deepEqual(['paved', 'asphalt', 'paving_stones', 'gravel', 'compacted', 'dirt', 'sand', 'sett', 'unhewn_cobblestone', 'concrete:plates', 'unpaved', undefined].map(madeOf), [0, 0, 0, SOIL.gravel, SOIL.gravel, SOIL.earth, SOIL.earth, SOIL.setts, SOIL.setts, SOIL.concrete, 'unpaved', undefined]);
    assert.ok(TAGS.has('surface') && TAGS.has('layer') && LAYERS.has('aeroway'));
    assert.deepEqual([SOIL.earth, SOIL.gravel, SOIL.ballast, SOIL.concrete, 0].map(isRaw), [true, true, false, false, false]);
});

test('what nobody has said anything about goes by what is marked round about, by the country, and by nothing else', () => {
    const at = (ways, lat, lon, size = 'village') => silenceOf({ ways }, lat, lon, size);
    // Many bare lanes marked: so are the others. Few marks: nothing changes in Europe; in Kenya and Mongolia a village's lanes are of earth, a city's are not.
    assert.deepEqual(at([way('minor', 900, 'unpaved'), way('minor', 300, 0), way('minor', 800)], 31.1, -4), { lanes: true, main: false, share: 0.85 });
    assert.equal(at([way('minor', 900)], 47, 8).lanes, false);
    assert.equal(at([way('minor', 900)], -0.28, 34.9).lanes, true);
    assert.equal(at([way('minor', 900)], -0.28, 34.9, 'city').lanes, false);
    for (const [lat, lon] of [[21.03, 105.85], [16.0, 103.5], [10.77, 106.7], [35.7, 139.7]]) assert.equal(at([way('minor', 900)], lat, lon, '').lanes, false, `${lat}, ${lon}`);
    assert.equal(at([way('minor', 900, 0), way('minor', 900)], -0.28, 34.9).lanes, false, 'who has marked them paved knows better');
    const map = { ways: [way('minor', 90), way('track', 90), way('tertiary', 90), way('path', 90, 'unpaved', true), way('minor', 90, SOIL.setts)], roads: [] };
    settle(map, regionOf(31.1, -4), { lanes: true, main: false, share: 0.8 });
    assert.deepEqual(map.ways.map((w) => [w.soil, w.raw]), [[SOIL.earth, true], [SOIL.earth, true], [0, false], [SOIL.gravel, true], [SOIL.setts, false]]);
    assert.ok(pavedBetween(0) === 1 && pavedBetween(0.3) === 1 && pavedBetween(0.8) < 0.1);
});

test('the ground map says of what a way is by the share of its water byte: water stays water, and a way no water', () => {
    const cover = Uint8Array.from([255, 0, 0, 9, 140, 60, 0, 9, 120, 0, 130, 9, 0, 0, 255, 9, 255, 0, 0, 9]), laid = new Laid(3);
    [SOIL.earth, SOIL.setts, SOIL.earth, SOIL.earth].forEach((s, i) => laid.put(i, s, 1));
    encode(cover, laid);
    for (const [i, s] of [[0, SOIL.earth], [1, SOIL.setts]]) assert.ok(Math.abs(cover[4 * i + 2] / cover[4 * i] - codeOf(s)) < 0.005 && !isWet(cover, 4 * i), String(i));
    assert.ok(cover[10] === 130 && isWet(cover, 12) && cover[18] === 0, 'at a shore, on water and on tar nothing is written');
    // Tar over half of a cell of concrete, and earth that only touches it.
    laid.put(5, SOIL.concrete, 1); laid.put(5, 0, 0.5); laid.put(5, SOIL.earth, 0.2);
    assert.deepEqual([laid.kind[5], laid.much[5]], [SOIL.concrete, 127]);
    // Five kinds, told apart from 0.6 of the way's edge on.
    for (let r = 153; r < 256; r++) for (const s of Object.values(SOIL)) assert.equal(Math.floor((Math.round(r * codeOf(s)) / r - 0.82) / 0.03 + 0.5), s);
});

test('the edge of a bare way wanders, from one segment to the next without a step', () => {
    const w = { lot: 0.4 }, a = wandering({ line: [0, 0, 20, 0, 20], from: 5, way: w }, 3)[0], b = wandering({ line: [20, 0, 60, 0, 40], from: 25, way: w }, 3)[0], side = (r) => r.filter((_, i) => i % 2).map(Math.abs);
    assert.ok(Math.min(...side(b)) > 2.5 && Math.max(...side(b)) < 3.5 && Math.max(...side(b)) - Math.min(...side(b)) > 0.4);
    const at = (r, x) => { for (let i = 0; i + 3 < r.length / 2; i += 2) if (r[i] <= x && r[i + 2] >= x) return r[i + 1] + (r[i + 3] - r[i + 1]) * (x - r[i]) / (r[i + 2] - r[i]); return NaN; };
    assert.ok(Math.abs(at(a, 19.99) - at(b, 20.01)) < 0.25, `${at(a, 19.99)} ${at(b, 20.01)}`);
});

const track = (pts, o = {}) => { const segs = []; let from = 0; for (let i = 0; i + 3 < pts.length; i += 2) { const l = Math.hypot(pts[i + 2] - pts[i], pts[i + 3] - pts[i + 1]); segs.push({ from, line: [...pts.slice(i, i + 4), l] }); from += l; } return { kind: 'tram', cut: [false, false], ...o, pts, segs }; };
const turns = (p) => Array.from({ length: p.length / 2 - 2 }, (_, i) => { const [a, b, c, d, e, f] = p.slice(2 * i, 2 * i + 6), t = Math.atan2(f - d, e - c) - Math.atan2(d - b, c - a); return Math.abs(Math.atan2(Math.sin(t), Math.cos(t))); });

test('a rail has no corners: it turns in arcs, stays by the map\'s own points, and begins and ends where the map has it', () => {
    const bend = [0, 0, 60, 0, 90, 30, 90, 120];
    const [tram] = curved([track(bend)], (pts, r) => track(pts, r)), [train] = curved([track(bend, { kind: 'rail' })], (pts, r) => track(pts, r)), straight = track([0, 0, 50, 0]);
    for (const r of [tram, train]) { assert.ok(Math.max(...turns(r.pts)) < 0.2, `${Math.max(...turns(r.pts))}`); assert.deepEqual([...r.pts.slice(0, 2), ...r.pts.slice(-2)], [0, 0, 90, 120]); }
    const off = (r) => Math.min(...Array.from({ length: r.pts.length / 2 }, (_, i) => Math.hypot(r.pts[2 * i] - 60, r.pts[2 * i + 1])));
    for (const r of [tram, train]) assert.ok(off(r) > 0.8 && off(r) < 2, `${off(r)} m inside of the corner`);
    assert.equal(curved([straight], () => assert.fail('nothing to do'))[0], straight);
});

test('a branch comes out of the track it leaves, along it at first; two pieces of one line go on as they are', () => {
    const main = track([0, 0, 200, 0], { kind: 'rail' }), side = track([80, 0.7, 140, 9, 200, 20], { kind: 'rail' }), on = track([200, 0, 300, 0], { kind: 'rail' }), [m, b, o] = curved([main, side, on], (pts, r) => track(pts, r));
    assert.ok(m === main && o === on);
    assert.ok(Math.abs(b.pts[1]) < 1e-9 && Math.abs(b.pts[3]) < 0.02 && b.pts[2] > b.pts[0], b.pts.slice(0, 4).join());
    assert.ok(Math.max(...turns(b.pts)) < 0.13 && Math.abs(b.pts.at(-1) - 20) < 1e-9);
});

test('a line cut by the edge of a tile is one again, whichever way its halves run, and keeps the point where it was cut', () => {
    const half = (pts, cut) => track(pts, { kind: 'gondola', cut }), make = (pts, r) => track(pts, r);
    for (const [a, b] of [[half([0, 0, 50, 0], [false, true]), half([50, 0.2, 90, 0], [true, false])], [half([50, 0, 0, 0], [true, false]), half([90, 0, 50, 0.2], [false, true])]]) { const l = joined([a, b], make); assert.equal(l.length, 1); assert.deepEqual([l[0].pts.length, l[0].cut], [6, [false, false]]); assert.equal(l[0].pts[2], 50); }
    assert.equal(joined([half([0, 0, 50, 0], [false, false]), half([50, 0, 90, 0], [false, false])], make).length, 2, 'two stations at one spot are two lines');
});

test('the halves of a rail that a tile cut end in one point and one direction, each still a line of its own; others are left as they are', () => {
    const make = (pts, o) => ({ ...o, pts, segs: [] }), rail = (pts, cut, kind = 'metro') => ({ pts, cut, kind, lot: pts[0] / 100, segs: [] });
    // One runs on the other's way, one against it; a track beside them, one of another kind at the same spot, one whose end is its own.
    const lines = [rail([-40, 0, -8, 0, 0, 0.04], [false, true]), rail([0, -0.04, 9, 0.3, 40, 1], [true, false]), rail([30, -4, 7, -4.1, 0.03, -4], [false, true]), rail([-50, -4, -9, -4, 0, -3.96], [false, true]), rail([0.1, 0, 5, 0], [true, false], 'tram'), rail([0, 4, 20, 4], [false, false])], out = met(lines, make);
    assert.equal(out.length, lines.length);
    assert.ok(out[4] === lines[4] && out[5] === lines[5] && out.every((r, i) => r.lot === lines[i].lot));
    const end = (r, e) => (e ? r.pts.slice(-2) : r.pts.slice(0, 2));
    for (const [a, e, b, g, same] of [[0, 1, 1, 0, 1], [2, 1, 3, 1, -1]]) {
        assert.deepEqual(end(out[a], e), end(out[b], g));
        assert.ok(Math.hypot(end(out[a], e)[0] - end(lines[a], e)[0], end(out[a], e)[1] - end(lines[a], e)[1]) < 0.05);
        const [u, v] = out[a].meets[e], [p, q] = out[b].meets[g];
        assert.ok(Math.abs(u - same * p) < 1e-12 && Math.abs(v - same * q) < 1e-12 && Math.abs(Math.hypot(u, v) - 1) < 1e-12, `${[u, v, p, q]}`);
    }
    // (And it is the way the line runs: on from its last point but one.)
    assert.ok(out[0].meets[1][0] > 0.99 && out[2].meets[1][0] < -0.99 && out[1].meets[0][0] > 0.99);
    const P = sampled([{ from: 0, line: [-8, 0, 0, 0, 8] }], 3, Infinity, out[0].meets);
    assert.deepEqual([P.at(-1).u, P.at(-1).v], out[0].meets[1]);
    assert.ok(P[0].u === 1 && P[0].v === 0);
});

test('rails run up in the air where the map has them on a long bridge, climb from where they meet the ground, and stay on it over a small one', () => {
    const rail = (pts, o = {}) => { const segs = []; let from = 0; for (let i = 0; i + 3 < pts.length; i += 2) { const l = Math.hypot(pts[i + 2] - pts[i], pts[i + 3] - pts[i + 1]); segs.push({ from, line: [...pts.slice(i, i + 4), l] }); from += l; } return { pts, segs, kind: 'metro', bridge: true, layer: 2, ...o }; }, st = regionOf(52.5, 13.4);
    const long = rail([0, 0, 900, 0]), on = rail([900.4, 0.3, 1500, 0]), small = rail([0, 500, 60, 500]), tram = rail([0, 800, 900, 800], { kind: 'tram' });
    raise([long, on, small, tram], [0, 0, -300, 0, 0, 500, 60, 500], st);
    assert.ok(long.up && on.up && !small.up && !tram.up);
    assert.ok(long.up(0) < 0.4 && long.up(80) > 0.7 && long.up(400) > 6 && Math.abs(long.up(900) - on.up(0)) < 0.2 && on.up(590) > 6, [0, 80, 400, 900].map(long.up).join());
    for (let s = 5; s < 900; s += 5) assert.ok(Math.abs(long.up(s) - long.up(s - 5)) < 0.4, `no step at ${s}`);
    assert.deepEqual([mannerOf(st, 'metro'), mannerOf(regionOf(13.7, 100.5), 'metro'), mannerOf(st, 'mono')], ['steel', 'concrete', 'concrete']);
    assert.deepEqual(sampled(long.segs, 200).map((p) => p.s), [0, 180, 360, 540, 720, 900]);
});

test('both map services know the same lines by other names', () => {
    const f = (kind, extra = {}, type = 2) => ({ type, tags: { kind, ...extra }, rings: [[0, 0, 1, 1]] }), m = fromShortbread({ buildings: [], water_polygons: [], land: [], street_polygons: [], streets: [f('track', { surface: 'gravel' }), f('tram'), f('subway', { bridge: true }), f('runway', { surface: 'concrete' }), f('busway')], pier_lines: [f('groyne')], pier_polygons: [f('pier', {}, 3)], aerialways: [f('chair_lift')] });
    assert.deepEqual(m.transportation.map(({ tags }) => [tags.class, lineOf(tags)?.to ?? null, lineOf(tags)?.kind ?? null, tags.surface ?? null, tags.brunnel ?? null]), [['track', null, null, 'gravel', null], ['busway', 'bus', '', null, null], ['transit', 'rail', 'tram', null, null], ['transit', 'rail', 'metro', null, 'bridge'], ['pier', 'pier', 'mole', null, null], ['pier', 'pier', 'pier', null, null], ['aerialway', 'rope', 'chair', null, null]]);
    assert.deepEqual(m.aeroway.map((q) => [q.tags.class, q.tags.surface]), [['runway', 'concrete']]);
    assert.ok(typeof decodeTile === 'function');
});

const Q = quarter(), TRACK = 38, AT = [47.3769, 8.5417];
const lines = { ...Q, houses: Q.houses.filter(({ ring }) => !(ring[1] > 195 && ring[1] < 290) && !(ring[0] > -330 && ring[1] < -230)),
    streets: [...Q.streets, { cls: 'transit', sub: 'tram', pts: [TRACK - 1.6, -330, TRACK + 4.4, -120, TRACK - 5.6, 90, TRACK + 7.4, 330] }, { cls: 'transit', sub: 'tram', pts: [TRACK + 1.6, -330, TRACK + 7.6, -120, TRACK - 2.4, 90, TRACK + 10.6, 330] },
        ...[238, 242].map((y) => ({ cls: 'transit', sub: 'subway', bridge: true, tags: { layer: 2 }, pts: [-900, y, 900, y + 6] })),
        { cls: 'track', tags: { surface: 'unpaved' }, pts: [-320, -262, -100, -258, 40, -270] }, { cls: 'aerialway', sub: 'gondola', pts: [-250, 20, 300, 260] }, { cls: 'pier', pts: [90, -72, 90, -92] }] };

test('a tram lies in its street, a metro runs over it on portals, a lake has its pier: and a step leaves all of it where it was', () => {
    const tiles = madePlace(...AT, lines), go = (at, o) => noted(() => buildSite({ ...at, tier: 'medium', ...tiles('medium', at), ...o })), a = go({ lat: AT[0], lon: AT[1] }, { exact: true });
    const pillars = a.made.filter((q) => q.kind === 'drum' && q.flat[0] > 0.8 && q.tall[0] > 3), wires = a.made.filter((q) => q.kind === 'wire' && q.at[2] > 5);
    assert.ok(wires.length > 40, `${wires.length} wires`);
    const b = go(offsetToLatLon(a.site.at, 24, 17), { exact: true, home: a.site.home }), far = ({ made, ...o }) => ({ ...o, made: made.filter((q) => q.kind !== 'stone' && !(q.kind === 'wire' && /^(142|121|141|120)\./.test(q.what))) }), c = compared(far(a), far(b));
    assert.deepEqual(Object.fromEntries(Object.entries(c.lost).map(([k, v]) => [k, v.slice(0, 2)])), {});
    assert.ok(c.checked.wire > 20 && pillars.length > 3, `${pillars.length} pillars`);
    // The street a tram runs in is no worse a street for it.
    const none = buildSite({ lat: AT[0], lon: AT[1], tier: 'medium', exact: true, ...madePlace(...AT, { ...lines, streets: lines.streets.filter((w) => w.sub !== 'tram') })('medium', { lat: AT[0], lon: AT[1] }) });
    let other = 0;
    for (let i = 0; i < none.near.cover.length; i += 4) if (Math.abs(none.near.cover[i] - a.site.near.cover[i]) > 20) other++;
    assert.equal(other, 0);
});

test('every tier builds them, the low one of plain boxes; the first glimpse and the whole place have the same', () => {
    for (const tier of ['low', 'high']) {
        const tiles = madePlace(...AT, lines)(tier, { lat: AT[0], lon: AT[1] }), base = madePlace(...AT, { ...lines, streets: Q.streets })(tier, { lat: AT[0], lon: AT[1] }), o = { lat: AT[0], lon: AT[1], tier, exact: true }, site = buildSite({ ...o, ...tiles }), plain = buildSite({ ...o, ...base });
        assert.ok(site.town.solid.index.length > plain.town.solid.index.length + 3000, `${tier}: ${site.town.solid.index.length} ${plain.town.solid.index.length}`);
        if (!REACH[tier].street) assert.equal(site.town.fine.index.length, plain.town.fine.index.length, 'nothing thin');
        const first = buildSite({ ...o, ...tiles, first: true });
        assert.deepEqual(first.home.silence, buildSite({ ...o, ...tiles, as: first.home }).home.silence);
        assert.ok(skyline(site, 1.7, new Float32Array(90)).every(Number.isFinite));
    }
});

test('one walks out on a pier and under a viaduct, and stands on the deck', () => {
    const sea = { ...lines, houses: [], streets: [{ cls: 'minor', pts: [-300, 30, 300, 30] }, ...[70, 74].map((y) => ({ cls: 'transit', sub: 'subway', bridge: true, tags: { layer: 2 }, pts: [-1200, y, 1200, y] }))], squares: [{ cls: 'pier', ring: slab(-6, -150, 6, 8) }], water: [slab(-400, -400, 400, 0)], green: [], points: [], up: () => 40 };
    const site = buildSite({ lat: AT[0], lon: AT[1], tier: 'high', exact: true, ...madePlace(...AT, sea)('high', { lat: AT[0], lon: AT[1] }) }), { open } = site;
    assert.ok(isOpen(open, 0, -60) && !isOpen(open, 30, -60), 'the deck, and not the water');
    assert.ok(groundAt(open, 0, -60) - groundAt(open, 30, -60) > 0.5, 'which is higher');
    assert.ok(isOpen(open, 7, 72.5) || standNear(open, 7, 72, 3, createHit()), 'under the metro');
    assert.ok(open.hang.length > 8);
    const out = buildSite({ ...offsetToLatLon(site.at, 0, -60), tier: 'high', exact: true, home: site.home, ...madePlace(...AT, sea)('high', offsetToLatLon(site.at, 0, -60)) });
    assert.ok(Math.abs(out.groundM - site.groundM - groundAt(open, 0, -60)) < 0.1, `${out.groundM} ${site.groundM}`);
    assert.ok(out.town.solid.pos.length > 0 && isOpen(out.open, 0, 0));
});

test('a runway is as wide as it is long, has its marks and no trees; a short strip in the country is bare ground', () => {
    const country = { houses: [], streets: [], green: [{ cls: 'grass', ring: slab(-2500, -900, 2500, 900) }], seen: () => [70, 105, 55], up: () => 40 }, build = (air, tier = 'high') => buildSite({ lat: AT[0], lon: AT[1], tier, exact: true, ...madePlace(...AT, { ...country, air })(tier, { lat: AT[0], lon: AT[1] }) });
    const big = build([{ cls: 'aerodrome', ring: slab(-2500, -900, 2500, 900) }, { cls: 'runway', pts: [-1500, 60, 1500, 60] }, { cls: 'taxiway', pts: [-900, -80, 900, -80] }]), strip = build([{ cls: 'runway', pts: [-300, 60, 300, 60] }]);
    const wide = ({ near: { cover, n, cell } }, x) => { let s = 0; for (let j = 0; j < n; j++) { const y = (j + 0.5 - n / 2) * cell; if (y > 0 && y < 130 && cover[4 * (j * n + Math.floor(x / cell + n / 2))] > 127) s += cell; } return s; };
    assert.ok(Math.abs(wide(big, 20) - 45) < 2 && Math.abs(wide(strip, 20) - 18) < 3, `${wide(big, 20)} ${wide(strip, 20)}`);
    const o = 4 * (Math.floor(60 / strip.near.cell + strip.near.n / 2) * strip.near.n + Math.floor(20 / strip.near.cell + strip.near.n / 2)), { cover } = strip.near;
    assert.ok(Math.abs(cover[o + 2] / cover[o] - codeOf(SOIL.earth)) < 0.01);
    assert.ok(big.town.fine.index.length > (strip.town?.fine.index.length ?? 0) + 200, 'marks and lights');
    assert.ok(big.flora.feet.length === 0 && strip.flora.feet.length > 0, `${big.flora.feet.length / 5} trees within 200 m`);
    assert.equal(big.waterM, Infinity, 'and nowhere is there water');
});

test('the beams under a viaduct go from one girder to the other, whichever way the map drew its tracks', () => {
    for (const back of [false, true]) {
        const at = { lat: 41.8776, lon: -87.6262 }, rail = [238, 242].map((y, i) => ({ cls: 'transit', sub: 'subway', bridge: true, tags: { layer: 2 }, pts: back && i ? [900, y - 209, -900, y - 215] : [-900, y - 215, 900, y - 209] }));
        const { solid: t } = buildSite({ ...at, tier: 'high', exact: true, ...madePlace(at.lat, at.lon, { ...Q, houses: Q.houses.filter(({ ring }) => !(ring[1] > -12 && ring[1] < 52)), streets: [...Q.streets, ...rail] })('high', at) }).town, wide = [];
        // (Level faces in the beams' own tone: how far across they reach.)
        for (let i = 0; i + 3 < t.pos.length / 3; i++) if (t.tone[4 * i] === 85 && t.tone[4 * i + 1] === 78 && t.tone[4 * i + 2] === 70 && t.nor[4 * i + 2] > 120) { const p = (k) => t.pos.subarray(3 * (i + k), 3 * (i + k) + 3); wide.push(Math.max(Math.hypot(p(1)[0] - p(0)[0], p(1)[1] - p(0)[1]), Math.hypot(p(2)[0] - p(1)[0], p(2)[1] - p(1)[1]))); i += 3; }
        // (A tie, 2.44 m, may have the same tone.)
        for (let i = wide.length; i--;) if (Math.abs(wide[i] - 2.44) < 0.01) wide.splice(i, 1);
        assert.ok(wide.length > 20 && wide.every((v) => Math.abs(v - 8.44) < 0.1), `${wide.length}: ${Math.min(...wide)} to ${Math.max(...wide)}`);
    }
});

test('where a branch leaves an elevated line there is one deck, without a slit and without a girder that ends in the air', () => {
    const at = { lat: 41.8776, lon: -87.6262 }, line = (pts) => ({ cls: 'transit', sub: 'subway', bridge: true, tags: { layer: 2 }, pts }), faces = [], old = Sheet.prototype.stone;
    // (The branch begins in the middle of the line, on it, and goes off to the left.)
    Sheet.prototype.stone = function (A, B, C, D, ...r) { if (/viaducts/.test(new Error().stack)) faces.push([[A, B, C, D].map((p) => [...p]), this.c.map(Math.round).join()]); return old.call(this, A, B, C, D, ...r); };
    try { buildSite({ ...at, tier: 'high', exact: true, ...madePlace(at.lat, at.lon, { houses: [], streets: [line([-900, 10, 900, 10]), line([-20, 10, 6, 12.2, 40, 20, 80, 34, 400, 160])] })('high', at) }); } finally { Sheet.prototype.stone = old; }
    const level = faces.filter(([p]) => Math.abs(p[0][2] - p[3][2]) < 0.05 && Math.hypot(p[0][0] - p[3][0], p[0][1] - p[3][1]) > 0.3).map(([p]) => p), on = (q, x, y) => { let is = false; for (let a = 0, b = 3; a < 4; b = a++) if ((q[a][1] > y) !== (q[b][1] > y) && x < (q[b][0] - q[a][0]) * (y - q[a][1]) / (q[b][1] - q[a][1]) + q[a][0]) is = !is; return is; };
    // From the line's right edge to the branch's left one there is a deck all the way, as long as they are close (from 14 m on each has its own).
    let looked = 0;
    for (let x = -30; x < 13.5; x += 0.55) { const row = []; for (let y = 5; y < 26; y += 0.13) row.push(level.some((q) => on(q, x + 0.013, y + 0.007))); const a = row.indexOf(true), b = row.lastIndexOf(true); assert.ok(a >= 0 && b - a > 30, `a deck at ${x}`); assert.ok(row.slice(a, b + 1).every(Boolean), `a slit at ${x.toFixed(1)}`); looked++; }
    assert.ok(looked > 70);
    // Outer girders: upright plates 1.57 m high. Between the two tracks there is none while they share the deck.
    const plates = faces.filter(([p, c]) => c === '122,112,100' && Math.abs(p[3][2] - p[0][2] - 1.57) < 0.01).map(([p]) => p);
    assert.ok(plates.length > 20);
    for (const p of plates) for (const q of [p[0], p[1]]) if (q[0] > -18 && q[0] < 13) { const row = level.filter((d) => on(d, q[0] + 0.01, q[1] + 1)).length, below = level.filter((d) => on(d, q[0] + 0.01, q[1] - 1)).length; assert.ok(!(row && below), `a girder inside the deck at ${q.map((v) => v.toFixed(1))}`); }
});
