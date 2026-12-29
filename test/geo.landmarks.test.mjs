// Famous buildings (js/geo/landmarks.js, data/landmarks/): every file is whole and small, what it says takes the place of the map's houses, and a step changes nothing.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import * as M from '../js/geo/landmarks.js';
import { buildSite } from '../js/geo/scenery.js';
import { isOpen, offsetToLatLon } from '../js/geo/stepping.js';
import { MAT } from '../js/geo/town.js';
import { SKIN } from '../js/geo/quarters.js';
import { compared, noted } from './helpers/steady.mjs';
import { madePlace, slab } from './helpers/made-place.mjs';

const DIR = new URL('../data/landmarks/', import.meta.url), read = (id) => JSON.parse(fs.readFileSync(new URL(`${id}.json`, DIR), 'utf8')), index = read('index').rows, files = new Map(index.map(([id]) => [id, read(id)]));
const marks = (...ids) => ({ ...M, list: ids.map((id) => files.get(id)), said: Object.fromEntries(ids.map((id) => [id, 1])) });
/** A street of the map's houses, some of them where the landmark stands. */
const street = { houses: Array.from({ length: 40 }, (_, i) => ({ h: 10, ring: slab(-400 + i * 20, -8, -386 + i * 20, 8) })), streets: [{ cls: 'minor', pts: [-500, 220, 500, 220] }] };
const near = (id, o = {}) => { const f = files.get(id), tiles = madePlace(...f.at, street), at = offsetToLatLon({ lat: f.at[0], lon: f.at[1], mpp: 2 * Math.PI * 6378137 * Math.cos(f.at[0] * Math.PI / 180) }, 0, -230); return (tier = 'medium', p = at, more = {}) => buildSite({ ...p, tier, ...tiles(tier, p), exact: true, marks: marks(id), ...o, ...more }); };

test('the files: listed and there, small, at their place, made of what the app knows', () => {
    const there = fs.readdirSync(DIR).filter((f) => f.endsWith('.json') && f !== 'index.json').map((f) => f.slice(0, -5));
    assert.deepEqual(there.sort(), index.map(([id]) => id).sort());
    let all = 0;
    for (const [id, lat, lon, far] of index) {
        const f = files.get(id), size = fs.statSync(new URL(`${id}.json`, DIR)).size;
        all += size;
        assert.ok(size < 620e3 && far >= 1000 && far <= 9000, `${id}: ${size}`);
        assert.ok(Math.abs(f.at[0] - lat) < 1e-9 && Math.abs(f.at[1] - lon) < 1e-9 && f.v === 1 && f.id === id && f.name && /ODbL|CC0/.test(f.credit), id);
        assert.ok(f.clear.length + (f.blocks?.length ?? 0) && f.clear.every((r) => r.length >= 6 && r.every(Number.isInteger)), `${id}: where the map's houses go`);
        for (const b of f.blocks ?? []) assert.ok(b.length === 6 && b.every(Number.isInteger) && b[2] > 0 && b[3] > 0 && b[4] >= 0 && b[5] > b[4], `${id}: ${b}`);
        assert.equal(!!f.meshes, !!f.blocks, id);
        for (const [look, shape, z0, z1, rise, , ...rings] of f.parts) {
            assert.ok(f.looks[look] && z1 > z0 && rise >= 0 && rise <= z1 - z0 + 1 && (shape === 0) === (rise === 0), `${id}: ${[look, shape, z0, z1, rise]}`);
            for (const r of rings) assert.ok(r.length >= 6 && r.every(Number.isInteger), id);
        }
        for (const [c, mat, skin] of f.stuff ?? []) assert.ok(/^[0-9a-f]{6}$/.test(c) && mat in MAT && (mat !== 'skin' || skin in SKIN), `${id}: ${[c, mat, skin]}`);
        for (const [stuff, x, y, z, back] of f.meshes ?? []) {
            let top = 0;
            assert.ok(f.stuff[stuff] && x.length === y.length && y.length === z.length && back.length % 3 === 0, id);
            for (const v of back) { assert.ok(v >= 0 && v <= top, id); if (!v) top++; }
            assert.equal(top, x.length, `${id}: every point is used`);
        }
    }
    assert.ok(all < 4.6e6, `${all} bytes in all`);
});

test('marksNear: from as far as one sees it, over the date line too', () => {
    assert.deepEqual(M.marksNear(index, 48.8560, 2.2980).includes('eiffel'), true);
    assert.deepEqual(M.marksNear(index, 10, 10), []);
    assert.deepEqual(M.marksNear([['a', -17, 179.995, 2000], ['b', -17, 179.9, 2000]], -17, -179.995), ['a']);
});

test('each of them builds without a broken corner, on a street of houses that make way for it', () => {
    for (const [id] of index) {
        const s = near(id)(), t = s.town.solid;
        assert.ok(t.pos.every(Number.isFinite) && s.buildings.pos.every(Number.isFinite), `${id}: a corner nowhere`);
        assert.deepEqual(s.home.marks, { [id]: 1 });
        const E = s.buildings.edges, F = files.get(id), inside = (x, y) => Math.hypot(x, y - 230) < 6;
        // (The map's house in its middle is gone.)
        let left = 0;
        for (let i = 0; i < E.length; i += 5) if (inside(E[i], E[i + 1]) && Math.abs(E[i + 4] - 10) < 0.2) left++;
        if (!F.parts.length && !['triomphe', 'brandenburg', 'colosseum', 'towerbridge', 'stonehenge'].includes(id)) assert.equal(left, 0, id);
    }
});

test('a landmark stands where it stands after a step, on every tier, and in the first glimpse', () => {
    for (const id of ['forbidden', 'eiffel', 'taj']) {
        const make = near(id), a = noted(() => make()), to = offsetToLatLon(a.site.at, 31, 12), b = noted(() => make('medium', to, { home: a.site.home })), c = compared(a, b);
        assert.deepEqual(Object.keys(c.lost).filter((k) => k !== 'poly' && k !== 'box' && k !== 'rod' && c.lost[k].length), [], `${id}: ${JSON.stringify(Object.entries(c.lost).map(([k, v]) => [k, v.length]))}`);
        const top = (s) => { let h = 0; for (const m of [s.buildings, s.town.solid]) for (let i = 2; i < m.pos.length; i += 3) h = Math.max(h, m.pos[i]); return h; }, high = top(a.site);
        for (const s of [make('low'), make('high'), make('medium', undefined, { first: true })]) assert.ok(Math.abs(top(s) - high) < 0.6, `${id}: ${top(s)} for ${high}`);
        assert.ok(a.site.maxEyeM >= Math.min(320, 0.9 * high), 'one may rise to its top');
    }
});

test('nobody walks through a landmark, nor arrives in one; under an arch and in an arena one may', () => {
    const open = (id, lat, lon) => { const f = files.get(id), tiles = madePlace(...f.at, {}), at = { lat, lon }; return buildSite({ ...at, tier: 'medium', ...tiles('medium', at), exact: true, marks: marks(id) }).open; };
    // From the middle of the Arc de Triomphe: free under the vault, a pier 14 m to the north-east of it.
    const arc = files.get('triomphe').at, o = open('triomphe', arc[0], arc[1]);
    assert.ok(isOpen(o, 0, 0), 'under the vault');
    let taken = 0;
    for (let x = -22; x < 22; x++) for (let y = -22; y < 22; y++) if (!isOpen(o, x, y)) taken++;
    assert.ok(taken > 300 && taken < 1500, `the piers: ${taken} m²`);
    const s = files.get('stonehenge').at, ring = open('stonehenge', s[0], s[1]);
    let between = 0;
    for (let x = -14; x < 14; x++) for (let y = -14; y < 14; y++) if (isOpen(ring, x, y)) between++;
    assert.ok(between > 120, `within the stones: ${between} m²`);
    for (const id of ['pyramid', 'giza', 'notredame', 'taj']) {
        const f = files.get(id), tiles = madePlace(...f.at, {}), at = { lat: f.at[0], lon: f.at[1] }, s = buildSite({ ...at, tier: 'medium', ...tiles('medium', at), marks: marks(id) });
        assert.ok(Math.hypot(...s.stand.slice(0, 2)) > (id === 'giza' ? 100 : 12), `${id}: one arrives beside it, ${s.stand}`);
    }
});

test('on a slope it stands on the middle height of the ground, its walls down to the lower side, and light and skyline know how high it is', () => {
    const f = files.get('sacrecoeur'), up = (x) => 40 + x * 0.08, tiles = madePlace(...f.at, { up }), at = offsetToLatLon({ lat: f.at[0], lon: f.at[1], mpp: 2 * Math.PI * 6378137 * Math.cos(f.at[0] * Math.PI / 180) }, 0, -120), s = buildSite({ ...at, tier: 'medium', ...tiles('medium', at), exact: true, marks: marks('sacrecoeur') }), p = s.town.solid.pos;
    let low = Infinity, high = -Infinity;
    for (let i = 0; i < p.length; i += 3) if (Math.hypot(p[i] , p[i + 1] - 120) < 60) { high = Math.max(high, p[i + 2]); if (p[i] < -15) low = Math.min(low, p[i + 2]); }
    assert.ok(Math.abs(high - 90.2) < 2, `its dome at ${high}`);
    assert.ok(low < -0.9, `its west wall down to ${low}`);
    const E = s.buildings.edges;
    let sky = 0;
    for (let i = 4; i < E.length; i += 5) sky = Math.max(sky, E[i]);
    assert.ok(sky > 85 && s.maxEyeM > 120, `${sky}, ${s.maxEyeM}`);
});

test('without its file the map\'s own houses stay, and stay for the walk; the lattice on low is of solid bars alone', () => {
    const f = files.get('eiffel'), tiles = madePlace(...f.at, street), at = { lat: f.at[0] - 0.002, lon: f.at[1] }, none = buildSite({ ...at, tier: 'medium', ...tiles('medium', at), exact: true, marks: { list: [], said: { none: 1 } } });
    assert.ok(none.buildings && none.home.marks.none === 1);
    assert.equal(near('eiffel')('low').town.fine.pos.length, 0);
    assert.ok(near('eiffel')('medium').town.fine.pos.length > 1000);
});

test('Tower Bridge: its deck lies under the road, which runs free from bank to bank; Big Ben has four round faces before its walls; the Meridian Gate is whole', () => {
    const corners = (f, only) => { const out = []; for (const [l, dx, dy, dz] of f.meshes) { if (only && f.stuff[l][1] !== only) continue; for (let i = 0, x = 0, y = 0, z = 0; i < dx.length; i++) out.push([(x += dx[i]) * 0.05, (y += dy[i]) * 0.05, (z += dz[i]) * 0.05]); } return out; };
    const f = files.get('towerbridge'), tiles = madePlace(...f.at, {}), at = { lat: f.at[0], lon: f.at[1] }, { open } = buildSite({ ...at, tier: 'medium', ...tiles('medium', at), exact: true, marks: marks('towerbridge') });
    // (The road crosses 23 degrees east of north.)
    for (let s = -110; s <= 110; s += 5) assert.ok(isOpen(open, s * Math.sin(0.397), s * Math.cos(0.397)), `the way is barred ${s} m from the middle`);
    for (const [x, y, z] of corners(f)) if (Math.hypot(x, y) < 25 && Math.abs(x * Math.cos(0.397) - y * Math.sin(0.397)) < 5) assert.ok(z < -0.2 || z > 5, `the deck at ${z}`);
    const w = files.get('westminster'), glass = corners(w, 'lamp'), rings = w.parts.filter(([, , z0, z1]) => z0 < 560 && z1 > 560).map(([, , , , , , r]) => { let x = 0, y = 0; return r.map((v, i) => (i % 2 ? (y += v) : (x += v)) / 10); });
    const inside = (r, x, y) => { let c = false; for (let i = 0, j = r.length - 2; i < r.length; j = i, i += 2) if ((r[i + 1] > y) !== (r[j + 1] > y) && x < (r[j] - r[i]) * (y - r[i + 1]) / (r[j + 1] - r[i + 1]) + r[i]) c = !c; return c; };
    assert.ok(glass.length > 100);
    for (const [x, y] of glass) assert.ok(!rings.some((r) => inside(r, x, y)), `a face in the wall at ${[x, y]}`);
    let south = 0;
    for (const [, , , , , , r] of files.get('forbidden').parts) south = Math.min(south, r[1] / 10);
    assert.ok(south < -655);
});
