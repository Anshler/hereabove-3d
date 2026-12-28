// Reading parts of big files on a plain server: the footprint archive (js/geo/pmtiles.js) and the height files (js/geo/cog.js).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { deflateSync, gzipSync } from 'node:zlib';
import { openArchive, tileId, inflate, HEAD } from '../js/geo/pmtiles.js';
import { tiff } from './fixtures/tiff.mjs';
import { readWindow, placeOf, s2Token, utm, utmZone } from '../js/geo/cog.js';

const varint = (n) => { const o = []; do { o.push((n % 128) | (n >= 128 ? 128 : 0)); n = Math.floor(n / 128); } while (n > 0); return o; };
const dir = (e) => { let id = 0; return Buffer.from([...varint(e.length), ...e.flatMap((x) => { const d = x.id - id; id = x.id; return varint(d); }), ...e.flatMap((x) => varint(x.run)), ...e.flatMap((x) => varint(x.len)), ...e.flatMap((x, i) => varint(i && x.at === e[i - 1].at + e[i - 1].len ? 0 : x.at + 1))]); };
/** A server of one file: hands out ranges and notes them. */
const serve = (file) => { const asked = []; return Object.assign(async (from, length) => { asked.push([from, length]); return new Uint8Array(file.subarray(from, from + length)); }, { asked }); };

/** An archive of zoom 3 whose tiles say their own name; the later half behind a leaf directory. Two neighbours share one entry. */
function archive() {
    const all = [];
    for (let y = 0; y < 8; y++) for (let x = 0; x < 8; x++) if (!(x === 5 && y === 5)) all.push({ id: tileId(3, x, y), body: gzipSync(`${x},${y}`) });
    all.sort((a, b) => a.id - b.id);
    let at = 0;
    const entries = all.map(({ id, body }) => { const e = { id, run: 1, len: body.length, at }; at += body.length; return e; });
    entries[2].run = 2; entries.splice(3, 1);
    const leaf = gzipSync(dir(entries.slice(30))), root = gzipSync(dir([...entries.slice(0, 30), { id: entries[30].id, run: 0, len: leaf.length, at: 0 }]));
    const h = Buffer.alloc(HEAD);
    h.write('PMTiles', 0); h[7] = 3;
    const u64 = (v, o) => h.writeBigUInt64LE(BigInt(v), o);
    u64(127, 8); u64(root.length, 16); u64(HEAD, 40); u64(leaf.length, 48); u64(HEAD + leaf.length, 56);
    h[97] = 2; h[98] = 2; h[101] = 3;
    root.copy(h, 127);
    return { file: Buffer.concat([h, leaf, ...all.map((t) => t.body)]), all };
}
const text = async (b) => new TextDecoder().decode(b);

test('tileId counts along the Hilbert curve, zoom after zoom, as the format says', () => {
    assert.equal(tileId(0, 0, 0), 0);
    assert.deepEqual([[0, 0], [0, 1], [1, 1], [1, 0]].map(([x, y]) => tileId(1, x, y)), [1, 2, 3, 4]);
    assert.equal(tileId(2, 0, 0), 5);
    for (const z of [2, 5]) {
        const ids = [], n = 2 ** z;
        for (let y = 0; y < n; y++) for (let x = 0; x < n; x++) ids.push([tileId(z, x, y), x, y]);
        ids.sort((a, b) => a[0] - b[0]);
        ids.forEach(([id, x, y], i) => {
            assert.equal(id, (4 ** z - 1) / 3 + i, 'every number once');
            if (i) assert.equal(Math.abs(x - ids[i - 1][1]) + Math.abs(y - ids[i - 1][2]), 1, 'each step goes to a neighbour');
        });
    }
});

test('an archive gives each tile by a few ranges, through a leaf directory too, and null where there is none', async () => {
    const { file, all } = archive(), range = serve(file), a = await openArchive(range);
    assert.equal(a.maxZoom, 3);
    assert.deepEqual(range.asked, [[0, HEAD]]);
    const shared = all[3].id;
    for (let y = 0; y < 8; y++) for (let x = 0; x < 8; x++) {
        const got = await a.tile(3, x, y);
        if (x === 5 && y === 5) assert.equal(got, null);
        else if (tileId(3, x, y) !== shared) assert.equal(await text(got), `${x},${y}`);
    }
    assert.equal(range.asked.length, 1 + 1 + 63, 'the leaf once, each tile once');
    const known = serve(file), b = await openArchive(known, new Uint8Array(file.subarray(0, HEAD)));
    assert.equal(await text(await b.tile(3, 0, 0)), '0,0');
    assert.equal(known.asked[0][0] >= HEAD, true, 'a beginning known already is not asked for');
});

test('what is no archive, or a broken one, fails with an error and never hangs', async () => {
    await assert.rejects(openArchive(serve(Buffer.alloc(HEAD))), /not a v3 archive/);
    const { file } = archive(), bad = Buffer.from(file);
    bad.fill(255, 127, 400);
    await assert.rejects(openArchive(serve(bad)));
    let fail = true;
    const range = serve(file), a = await openArchive(async (f, n) => { if (f >= HEAD && fail) { fail = false; throw new Error('gone'); } return range(f, n); });
    const [x, y] = [7, 7];
    await assert.rejects(a.tile(3, x, y));
    assert.equal(await text(await a.tile(3, x, y)), '7,7', 'a leaf that failed is asked for again');
});

test('a height file: where it lies, and a window of one plane at the size asked for', async () => {
    const file = tiff(256, 32, [500000, 1200000]);
    assert.deepEqual(placeOf(new Uint8Array(file.subarray(0, 4096))), { w: 256, h: 256, m: 0.5, x: 500000, y: 1200000, zone: 48, south: false });
    assert.deepEqual([placeOf(new Uint8Array(tiff(256, 32, [500000, 9200000], 32735)))].map((p) => [p.zone, p.south]), [[35, true]]);
    assert.throws(() => placeOf(new Uint8Array(tiff(256, 32, [10, 50], 4326))), /not in UTM/, 'degrees would be read as metres');
    const range = serve(file), g = await readWindow(range, { layer: 1, m: 1, x: 500000 + 40, y: 1200000 - 60, r: 6 });
    assert.equal(g.m, 1);
    assert.deepEqual([g.x, g.y, g.w, g.h], [500032, 1200000 - 32, 32, 64], 'whole tiles round the window');
    assert.equal(range.asked.length, 3, 'the head and two tiles');
    // Column 40 m east = 80 of the full picture's columns; row 50 m south = 100 of its rows.
    const v = g.data[(50 - 32) * g.w + (40 - 32)];
    assert.ok(Math.abs(v - (100 + 80 + 1)) < 0.01, String(v));
    assert.equal(await readWindow(range, { layer: 1, m: 1, x: 500000 - 900, y: 1200000, r: 6 }), null, 'beside the file');
    const odd = Buffer.from(file); odd.writeUInt16LE(43, 2);
    await assert.rejects(readWindow(serve(odd), { layer: 1, m: 1, x: 500040, y: 1199940, r: 6 }), /TIFF/);
});

test('the map geometry round it: UTM on the central meridian and across a zone, S2 cells as Google files them', () => {
    assert.deepEqual([utmZone(-180), utmZone(106.63), utmZone(179.9), utmZone(180)], [1, 48, 60, 1]);
    const [e, n] = utm(0, 105, 48);
    assert.ok(Math.abs(e - 5e5) < 1e-6 && Math.abs(n) < 1e-6);
    assert.ok(Math.abs(utm(45, 9, 32)[1] - 0.9996 * 4984944.378) < 0.01, 'the meridian arc to 45° (WGS84)');
    // Scale: a step of 100 m on the ground is 0.9996 of that on the map by the meridian; mirror images east and west.
    const a = utm(10, 105 + 0.001, 48), b = utm(10, 105 - 0.001, 48);
    assert.ok(Math.abs(a[0] + b[0] - 1e6) < 1e-6 && Math.abs((a[0] - 5e5) / (0.9996 * 109.6394) - 1) < 1e-4, String(a[0]));
    assert.ok(utm(-10, 105, 48)[1] > 8.8e6, 'south of the equator');
    // Cells whose files were found there (2026-12-27).
    for (const [lat, lon, token] of [[10.82, 106.63, '31754'], [21.034, 105.851, '3135c'], [10.25, 105.97, '310ac'], [6.5, 3.37, '103bc'], [25.687, 32.64, '14494'], [-12.05, -77.04, '9105c'], [48.86, 2.34, '47e64']]) assert.equal(s2Token(lat, lon, 7), token, `${lat}, ${lon}`);
});

test('inflate reads gzip and zlib', async () => {
    assert.equal(await text(await inflate(gzipSync('abc'))), 'abc');
    assert.equal(await text(await inflate(deflateSync('abc'), 'deflate')), 'abc');
});
