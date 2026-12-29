// The quarters of a town and how each country builds in them (js/geo/quarters.js), and the life in the houses (js/geo/life.js).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { NOWHERE } from '../js/geo/anchor.js';
import { fillRings } from '../js/geo/scenery.js';
import { FACE, MAT, REACH, SKIN, areaOf, boxOf, dress, regionOf } from '../js/geo/town.js';
import { DECK, alike, giveQuarters, peopleOf, quarterOf, stylesOf, useOf } from '../js/geo/quarters.js';
import { windowAt } from '../js/geo/life.js';

const PLACES = [[35.7, 139.8], [37.55, 126.98], [39.9, 116.4], [31.2, 121.4], [22.3, 114.17], [21.03, 105.85], [13.75, 100.5], [-6.2, 106.8], [14.6, 121], [23.74, 90.37], [9.97, 76.24], [26.92, 75.82], [27.7, 85.3], [28.65, 77.23], [6.5, 3.35], [12.63, -8], [-1.3, 36.8], [30.05, 31.25], [25.2, 55.27],
    [33.6, -7.6], [31.78, 35.22], [39.93, 32.85], [32.6, 51.7], [41.3, 69.2], [59.3, 18.07], [55.75, 37.6], [52.37, 4.88], [52.23, 21], [44.8, 20.5], [52.5, 13.4], [41.15, -8.6], [40.4, -3.7], [41.9, 12.5], [48.86, 2.35], [55.95, -3.2], [51.5, -0.1], [46.02, 7.75], [36.4, 25.4], [-33.9, 18.4],
    [41.9, -87.6], [40.68, -73.97], [35.7, -105.9], [19.43, -99.13], [23.1, -82.4], [-34.6, -58.4], [-13.5, -72], [-22.9, -43.2], [-37.8, 145], [64.15, -21.94]];
const slab = (x0, y0, x1, y1) => [x0, y0, x1, y0, x1, y1, x0, y1];

test('every people, every quarter: whole, of known materials and colours, shares between 0 and 1', () => {
    const who = new Set();
    for (const [lat, lon] of PLACES) {
        const st = regionOf(lat, lon), all = stylesOf(st, lat, lon), name = peopleOf(lat, lon, st.name);
        who.add(name);
        assert.equal(Object.keys(all).length, 10);
        for (const [q, s] of Object.entries(all)) {
            for (const list of [s.hw, s.mw, s.barn]) for (const [skin, tones] of list) assert.ok(Object.values(SKIN).includes(skin) && tones.length && tones.flat().every((v) => v >= 0 && v < 256), `${name}.${q}`);
            for (const [mat, tones, old] of s.cover) assert.ok(mat > 0 && mat < 4 && tones.length && (!old || old === 64), `${name}.${q}: roofs`);
            assert.ok(s.decks.every((d) => Object.values(DECK).includes(d)) && s.faces.length && s.faces.every((f) => Object.values(FACE).includes(f)), `${name}.${q}`);
            for (const [k, v] of Object.entries(s.life)) assert.ok(v >= 0 && v <= 1, `${name}.${q}: ${k} ${v}`);
            for (const k of ['unit', 'wear', 'balcony', 'pitched', 'signs']) assert.ok(Number.isFinite(s[k]), `${name}.${q}: ${k}`);
        }
        assert.ok(all.office.life.cloth === 0 && all.works.balcony === 0 && all.slab.unit === 0, name);
    }
    assert.ok(who.size > 40, `${who.size} peoples`);
});

test('quarterOf: what stands about a house says what kind of place it is', () => {
    const q = (o) => quarterOf({ n: 60, share: 0.3, mean: 200, high: 8, slabs: 0, tall: 0, sheds: 0, use: 0, ...o });
    assert.deepEqual([q({ share: 0.5, high: 14 }), q({}), q({ share: 0.18 }), q({ slabs: 0.7, share: 0.15, high: 24, mean: 900 }), q({ high: 18, mean: 600, share: 0.35 }), q({ tall: 0.5, high: 60 }), q({ use: 1 }), q({ use: 4 }), q({ n: 12, share: 0.06 }), q({ n: 2, share: 0.01 }), q({ share: 0.5, mean: 60, high: 7 })],
        ['old', 'row', 'villa', 'slab', 'block', 'office', 'works', 'campus', 'village', 'farm', 'row']);
    assert.equal(useOf({ class: 'industrial' }), 1);
    assert.equal(useOf({ class: 'cemetery' }), 0);
});

test('a church is a church, whole and of stone; a block of flats among low houses stays one', () => {
    const [lat, lon] = [47.6, -122.3], at = (x, y, w, d, h, i) => ({ rings: [slab(x, y, x + w, y + d)], h, min: 0, ax: x + w / 2, ay: y + d / 2, seed: (i * 0.37) % 1, area: w * d }), st = regionOf(lat, lon);
    const homes = Array.from({ length: 200 }, (_, i) => at(-300 + 30 * (i % 20), -150 + 30 * Math.floor(i / 20), 11, 9, 6.5, i + 1));
    for (const [place, great] of [[[lat, lon], true], [[37.55, 126.98], false]]) {
        const flats = at(12, 14, 26, 14, 27, 301), church = at(-78, 14, 26, 14, 14, 302), spire = at(-84, 16, 6, 6, 30, 303), map = { buildings: [...homes, flats, church, spire].map((b) => ({ ...b })), uses: [], pois: [{ x: -65, y: 21, kind: 'holy' }] };
        giveQuarters(map, great ? st : regionOf(...place), ...place, fillRings, boxOf, NOWHERE);
        const of = (h) => map.buildings.filter((b) => b.h === h);
        assert.ok(of(27).length === 1 && !of(27)[0].great, 'flats');
        assert.ok(of(14).length === 1 && of(14)[0].great === great && of(30)[0].great === great, 'the church and its spire');
        for (const b of map.buildings) { Object.assign(b, { top: b.h, low: 0, dist: 50, near: 40, cx: b.ax, cy: b.ay }); dress(b, st, REACH.high); }
        if (great) assert.ok(of(14)[0].face === FACE.classic && [SKIN.stone, SKIN.brick].includes(of(14)[0].skin) && of(27)[0].face !== FACE.classic);
    }
});

test('a row the map has drawn as one is taken apart: the same ground, the same outline, houses of their own', () => {
    const [lat, lon] = [52.37, 4.88], at = (x, y, w, d, i) => ({ rings: [slab(x, y, x + w, y + d)], h: 13, min: 0, ax: x + w / 2, ay: y + d / 2, seed: (i * 0.37) % 1, area: w * d });
    const map = { buildings: Array.from({ length: 30 }, (_, i) => at(-180 + (i % 3) * 120, -120 + 24 * Math.floor(i / 3), 117, 17, i + 1)), uses: [] }, before = map.buildings.reduce((s, b) => s + b.area, 0), st = regionOf(lat, lon);
    giveQuarters(map, st, lat, lon, fillRings, boxOf, NOWHERE);
    assert.ok(map.buildings.length > 500, `${map.buildings.length} houses`);
    assert.ok(Math.abs(map.buildings.reduce((s, b) => s + areaOf(b.rings[0]), 0) - before) < 1, 'as much ground as before');
    assert.ok(map.buildings.every((b) => b.st && b.h === 13 && b.rings[0].length === 8), 'as high as the map says');
    assert.ok(new Set(map.buildings.map((b) => b.seed)).size > 490);
    for (const b of map.buildings) { Object.assign(b, { top: 13, low: 0, dist: 50, near: 40, cx: b.ax, cy: b.ay }); dress(b, st, REACH.high); assert.ok(b.wear >= 0 && b.wear < 4 && b.eaves > 5 && b.top === 13); }
    assert.ok(map.buildings.filter((b) => b.skin === SKIN.brick).length > map.buildings.length / 2, 'Dutch brick');
});

test('the skins of walls and the kinds of flat roofs are the shaders\' own; three bits of skin, a shutter, two more, two of wear', () => {
    const wall = fs.readFileSync(new URL('../js/render/shaders/scenery.glsl.js', import.meta.url), 'utf8'), life = fs.readFileSync(new URL('../js/geo/life.js', import.meta.url), 'utf8');
    for (const [name, k] of Object.entries(SKIN)) if (k && k !== SKIN.panel) assert.ok(wall.includes(`skin == ${k}`), name);
    assert.match(wall, /skin = \(skinV & 7\) \| \(\(skinV >> 1\) & 24\)/);
    for (const k of Object.values(SKIN)) for (const shut of [0, 8]) for (const wear of [0, 3]) { const v = (k & 7) | shut | ((k & 24) << 1) | (wear << 6); assert.ok(v < 256 && ((v & 7) | ((v >> 1) & 24)) === k && (v & 8) === shut && v >> 6 === wear); }
    // What hangs at a window is where the shader cuts it.
    for (const s of ['w = min(0.58, bw * 0.3); b = 0.42; t = min(2.75, hh - 0.5)', 'if (col < 0.32) { w = 0.36; b = 1.15;', 'w = min(0.88, bw * 0.34)', 'if (one > 0.9) w = -1.0;', 'if (col < 0.4) { w = 0.34; b = 1.1;', 'w = min(bw * 0.30, 0.85)']) assert.ok(wall.includes(s), s);
    assert.match(life, /Math\.min\(0\.58, bw \* 0\.3\), 0\.42, Math\.min\(2\.75, hh - 0\.5\)/);
    for (let i = 0; i < 40; i++) for (const kind of [FACE.house, FACE.flats, FACE.classic]) { const w = windowAt({ seed: i / 40 }, kind, i % 7, 1 + i % 3, 3, 2.9); assert.ok(w === null || (w[0] > 0.3 && w[0] < 1.5 && w[1] < w[2] && w[2] < 2.9), `${kind}: ${w}`); }
});

test('alike: a street keeps to its key, with an odd one out now and then', () => {
    const list = [...'abcdefgh'], got = Array.from({ length: 400 }, (_, i) => alike(list, 0.3, i / 400)), kin = got.filter((v) => 'cdef'.includes(v)).length;
    assert.ok(kin > 350 && kin < 400 && new Set(got).size === 8, `${kin}`);
    assert.ok(MAT.seam === 2 && MAT.slate === 3 && MAT.tiles === 1, 'quarters.js COVER counts on it');
});

test('the old towns of the south have no slabs with balconies: their taller houses have old fronts', () => {
    for (const at of [[43.32, 11.33], [37.39, -5.99], [38.71, -9.14], [48.86, 2.35], [42.65, 18.09]]) { const st = stylesOf(regionOf(...at), ...at).old; assert.deepEqual([...new Set(st.faces)], [FACE.classic], `${at}: ${st.faces}`); }
});
