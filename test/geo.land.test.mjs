// Fields, shores and the things of a region (js/geo/land.js, js/geo/sown.js, js/geo/things.js): plots that lie on the map, rows that run true, a calendar.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { anchorOf } from '../js/geo/anchor.js';
import { climateOf } from '../js/geo/flora.js';
import { CODE, CONTOUR, CROP, ROW, WAY, WAYS, cropsOf, cutsOf, landOf, rowsOf, useOf, wayOf } from '../js/geo/land.js';
import { buildSite, fillRings } from '../js/geo/scenery.js';
import { offsetToLatLon } from '../js/geo/stepping.js';
import { compared, groundCompared, noted } from './helpers/steady.mjs';
import { madePlace, slab } from './helpers/made-place.mjs';

const MPP = 2 * Math.PI * 6378137, at = (iso, lat, zone) => cropsOf(Date.parse(iso), lat, zone);
const frame = (east = 0) => { const mpp = Math.cos(36 * Math.PI / 180) * MPP; return anchorOf({ cx: 0.88 + east / mpp, cy: 0.39, mpp }, 36); };

test('rows run with the longest side, which is never the edge of a tile', () => {
    assert.equal(wayOf([[0.1, 0.1, 0.9, 0.1, 0.9, 0.3, 0.1, 0.3]]), 0, 'east');
    assert.equal(wayOf([[0.1, 0.1, 0.3, 0.1, 0.3, 0.9, 0.1, 0.9]]), WAYS / 2, 'north');
    assert.ok(Math.abs(wayOf([[0.1, 0.9, 0.8, 0.2, 0.9, 0.3, 0.2, 1]]) - WAYS / 4) <= 1, 'y runs south: up to the north-east');
    const cut = [1, 0, 1, 0.9, 0.7, 0.8, 0.7, 0.1];
    assert.equal(wayOf([cut]), WAYS / 2);
    assert.deepEqual([...cutsOf(cut)], [1, 0, 0, 0], 'no fence along the cut');
    for (const gap of ROW) for (const d of [0, 7, 50, 99]) { const [x, y] = rowsOf(d, gap); assert.ok(Number.isInteger(Math.round(x * 500e6) / 1e6) && Math.abs(1 / Math.hypot(x, y) / gap - 1) < 0.03, `${gap} m, ${d}`); }
});

test('the crops keep their calendar: paddies under water in May and gold in September, wheat gold in July, bare vines in winter', () => {
    const may = at('2026-05-25', 36, 'east'), sept = at('2026-09-10', 36, 'east'), july = at('2026-07-14', 48, 'temperate'), jan = at('2026-01-15', 45, 'temperate');
    assert.ok(may[CROP.rice].wet === 1 && may[CROP.rice].share < 0.4 && may[CROP.rice].high < 0.4);
    assert.ok(sept[CROP.rice].wet === 0 && sept[CROP.rice].ripe > 0.95 && sept[CROP.rice].c[0] > 1.3 * sept[CROP.rice].c[1]);
    assert.ok(july[CROP.wheat].ripe > 0.7 && july[CROP.maize].c[1] > july[CROP.maize].c[0]);
    assert.ok(jan[CROP.vine].high === 0 && jan[CROP.rice].wet === 0 && at('2026-01-10', -36, 'mild')[CROP.sunflower].high > 0.9, 'and the south half a year later');
    for (let m = 0; m < 24; m++) for (const [lat, zone] of [[36, 'east'], [10, 'tropic'], [60, 'north'], [-35, 'mild']]) for (const s of cropsOf(Date.UTC(2026, 0, 1 + 15 * m), lat, zone)) assert.ok(s.c.length === 3 && [...s.c, s.share, s.high, s.ripe, s.wet].every((v) => v >= 0 && v <= 1), JSON.stringify(s));
    const wet = Array.from({ length: 12 }, (_, m) => cropsOf(Date.UTC(2026, m, 10), 10, 'tropic')).filter((c) => c[0].wet !== c[1].wet);
    assert.ok(wet.length > 2, 'in the tropics neighbours are not at the same stage');
});

test('nothing in the fields happens at New Year, nor half a year later in the south', () => {
    for (const [lat, zone] of [[36, 'east'], [47, 'temperate'], [52, 'north'], [-33, 'mild']]) for (const [m, d] of [[0, 1], [6, 2], [6, 3]]) {
        if (m && lat > 0) continue;
        const a = cropsOf(Date.UTC(2027, m, d - 1), lat, zone), b = cropsOf(Date.UTC(2027, m, d), lat, zone);
        for (const k of ['rice', 'rice2', 'wheat', 'maize', 'sunflower', 'rape', 'vine']) { const p = a[CROP[k]], q = b[CROP[k]]; assert.ok(Math.abs(p.share - q.share) < 0.05 && Math.abs(p.high - q.high) < 0.05 && p.wet === q.wet && p.c.every((v, i) => Math.abs(v - q.c[i]) < 0.03), `${k} at ${lat}: ${JSON.stringify([p, q])}`); }
    }
});

test('every country grows what belongs to it', () => {
    const use = (lat, lon, region) => useOf(lat, lon, region, climateOf(lat, lon, 50).zone);
    assert.ok(use(37.8, 138.9, 'japan').flat.filter((c) => c === CROP.rice).length > 5 && !use(48.4, 1.7, 'france').flat.some((c) => c < 2));
    assert.ok(use(43.84, 6, 'france').flat.includes(CROP.lavender) && !use(52.5, -1.5, 'britain').flat.includes(CROP.lavender));
    for (const [lat, lon, region] of [[10, 106, 'seasia'], [40, -95, 'america'], [-34, -60, 'latin'], [30, 31, 'maghreb'], [47, 8, 'alps'], [64, -20, 'iceland'], [0, 30, 'world']]) { const u = use(lat, lon, region); assert.ok(u.flat.length > 5 && u.steep.length && [...u.flat, ...u.steep].every((c) => c >= 0 && c < ROW.length) && u.long > u.wide, region); }
});

test('a plot is the same from wherever one looks at it, and the ground map says so only where all is green', () => {
    const ring = [-900, -900, 900, -900, 900, 900, -900, 900], make = (east) => landOf({ fields: [Object.assign([ring.map((v, i) => (i % 2 ? v : v - east))], { way: 30, sub: 'farmland' })], use: useOf(36, 138, 'japan', 'east'), elev: () => 20, fill: fillRings, w: frame(east) }), a = make(0), b = make(40), A = a.near(200), B = b.near(200);
    let seen = 0;
    for (let x = -50; x < 90; x += 3.1) for (let y = -90; y < 90; y += 3.3) { const p = A(x, y), q = B(x - 40, y); if (p && q) { seen++; if (p.crop !== q.crop || p.way !== q.way || Math.abs(p.lot - q.lot) > 1e-9) assert.ok([[0.6, 0], [-0.6, 0], [0, 0.6], [0, -0.6]].some(([u, v]) => A(x + u, y + v) !== p), 'only on the line between two'); } }
    assert.ok(seen > 1000 && a.plots.length > 5 && new Set(a.plots.map((p) => p.crop)).size > 1);
    const n = 256, cover = new Uint8Array(4 * n * n);
    for (let i = 0; i < n * n; i++) cover[4 * i + (i % n < 100 ? 0 : i % n > 200 ? 2 : 1)] = 255;
    a.till(cover, n, 1, true);
    let tilled = 0;
    for (let i = 0; i < n * n; i++) {
        const [r, g, bl] = cover.subarray(4 * i, 4 * i + 3), x = i % n;
        if (r + g <= 255) continue;
        tilled++;
        assert.ok(x > 100 && x < 200 && bl === 0 && r >= CODE && (r - CODE) % 4 === 0 && (r - CODE) / 4 < ROW.length && g >= WAY && (g < WAY + WAYS || g === CONTOUR), `${r}, ${g}`);
    }
    assert.ok(tilled > 15000, String(tilled));
});

test('the country stays put too: after a step every wall, post, stone, boat and gravestone is where it was, and nothing stands in the water but boats', () => {
    for (const [lat, lon, cls] of [[37.795, 138.93, 'farmland'], [54.3, -2.2, 'farmland'], [44.89, -0.15, 'vineyard'], [35.66, 139.72, 'cemetery']]) {
        const map = { green: [{ cls, ring: [-300, -260, 280, -300, 300, 290, -290, 300] }], streets: [{ cls: 'minor', pts: [-300, 3, 300, 8] }], water: [slab(-200, -60, 200, -30)], up: (x, y) => 40 + x / 90 + y / 70, seen: () => [74, 96, 52] };
        const tiles = madePlace(lat, lon, map), site = (p, o = {}) => buildSite({ ...p, tier: 'medium', ...tiles('medium', p), ...o }), a = noted(() => site({ lat, lon })), b = noted(() => site(offsetToLatLon(a.site.at, 17, 12), { exact: true, home: a.site.home })), c = compared(a, b), g = groundCompared(a.site, b.site);
        assert.deepEqual(Object.entries(c.lost).map(([k, v]) => `${cls} ${v.length} × ${k} ${JSON.stringify(v[0])}`), []);
        assert.ok(Object.values(c.checked).reduce((s, v) => s + v, 0) > 20, JSON.stringify(c.checked));
        assert.ok(g.water < 0.003 && g.paved < 0.02 && g.green < 0.02, `${cls} ${JSON.stringify(g)}`);
    }
});
