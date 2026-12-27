#!/usr/bin/env node
// The two small files that save the sky view's surroundings their slowest requests (js/geo/scenery-source.js).
// data/footprints-head.bin: the beginning of the archive of found buildings, its header and first directory.
// data/heights.json: which files of Google's Open Buildings 2.5D Temporal dataset hold the building heights of each
// city in data/cities.json and within NEAR metres of it. The files are named at random and filed fifty to a region;
// the app can find one by itself, but that takes some fifty requests. A place outside this list is looked up that way.
//
//   node scripts/build-heights-index.mjs            downloads the dataset's public file lists (some 300 MB) and writes the index
//   node scripts/build-heights-index.mjs --keep=dir keeps the lists there and uses them the next time
//
// Rows: [region token, UTM zone, 1 south of the equator, [[file, easting, northing (north-west corner)], …]]; every file covers `size` metres.
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { s2Token, utm, utmZone } from '../js/geo/cog.js';
import { HEAD } from '../js/geo/pmtiles.js';
import { HEIGHTS_IN, HEIGHTS_YEAR as YEAR, SERVICES } from '../js/geo/scenery-source.js';

const ROOT = path.dirname(path.dirname(fileURLToPath(import.meta.url)));
const BUCKET = 'https://storage.googleapis.com/storage/v1/b/open-buildings-temporal-data/o';
const keep = process.argv.find((a) => a.startsWith('--keep='))?.slice(7);
const cities = JSON.parse(fs.readFileSync(path.join(ROOT, 'data/cities.json'), 'utf8')), [LAT, LON] = ['lat', 'lon'].map((f) => cities.fields.indexOf(f));

const get = async (url) => {
    for (let k = 0; ; k++) {
        try {
            const r = await fetch(url, { signal: AbortSignal.timeout(60000) });
            if (!r.ok) throw new Error(`HTTP ${r.status}`);
            return await r.text();
        } catch (err) { if (k === 2) throw err; }
    }
};
{
    const r = await fetch(SERVICES.feet[0].archive, { headers: { Range: `bytes=0-${HEAD - 1}` } }), b = new Uint8Array(await r.arrayBuffer());
    if (r.status !== 206 || b.length !== HEAD) throw new Error(`the archive's head: HTTP ${r.status}, ${b.length} bytes`);
    fs.writeFileSync(path.join(ROOT, 'data/footprints-head.bin'), b);
    console.log('footprints-head.bin, archive', r.headers.get('etag'), r.headers.get('last-modified'));
}
const names = [];
for (let page = ''; ;) {
    const l = JSON.parse(await get(`${BUCKET}?prefix=v1/manifests/&maxResults=1000&fields=items(name),nextPageToken${page && `&pageToken=${encodeURIComponent(page)}`}`));
    names.push(...(l.items ?? []).map((i) => i.name).filter((n) => n.endsWith(`${YEAR}.json`)));
    if (!(page = l.nextPageToken)) break;
}

// The lists are named after the S2 cell of level 2 and the projection, `…/31_EPSG_32648_2023_06_30.json`: UTM zone 48
// north. A region on the border of two zones is filed in one of them, not always the city's own.
const NEAR = 4000;
const places = cities.rows.map((r) => ({ lat: r[LAT], lon: r[LON] })).filter(({ lat, lon }) => HEIGHTS_IN.some(([s, n, w, e]) => lat >= s && lat <= n && lon >= w && lon <= e))
    .map((p) => ({ ...p, token: s2Token(p.lat, p.lon, 7), cell: s2Token(p.lat, p.lon, 2), zone: utmZone(p.lon), near: [] }));
const cells = new Set(places.map((p) => p.cell)), jobs = names.map((name) => [name, .../\/([0-9a-f]+)_EPSG_32([67])(\d\d)_/.exec(name).slice(1)])
    .filter(([, cell, , zone]) => cells.has(cell) && places.some((p) => p.cell === cell && [0, 1, 59].includes(Math.abs(p.zone - zone))));
let size = 0;
console.log(`${names.length} lists, ${jobs.length} to read for ${places.length} cities`);
await Promise.all(Array.from({ length: 4 }, async () => {
    while (jobs.length) {
        const [name, , half, zz] = jobs.shift(), zone = Number(zz), south = half === '7', file = keep && path.join(keep, path.basename(name));
        const text = file && fs.existsSync(file) ? fs.readFileSync(file, 'utf8') : await get(`${BUCKET}/${encodeURIComponent(name)}?alt=media`);
        if (file && !fs.existsSync(file)) { fs.mkdirSync(keep, { recursive: true }); fs.writeFileSync(file, text); }
        const m = JSON.parse(text), head = m.uriPrefix.split('/geotiffs/')[1], here = places.filter((p) => [0, 1, 59].includes(Math.abs(p.zone - zone))).map((p) => ({ p, at: utm(p.lat, p.lon, zone, south) }));
        for (const { uris: [uri], affineTransform: t, dimensions } of m.tilesets.flatMap((q) => q.sources)) {
            const w = dimensions.width * t.scaleX, [, token, id] = /^([0-9a-f]+)_.*tile_(.+)\.tif$/.exec(head + uri);
            size ||= w;
            if (w !== size) throw new Error(`a file of another size: ${uri}`);
            for (const { p, at: [e, n] } of here) {
                const by = Math.max(t.translateX - e, e - t.translateX - w, n - t.translateY, t.translateY - w - n);
                if (by < NEAR) p.near.push({ token, id, x: t.translateX, y: t.translateY, zone, south, by });
            }
        }
    }
}));
const regions = new Map(), without = [];
for (const p of places) {
    const main = p.near.find((f) => f.token === p.token && f.by < 0);
    if (!main) { without.push(p); continue; }
    for (const f of p.near) {
        if (f.zone !== main.zone || f.south !== main.south) continue;
        const key = `${f.token} ${f.zone} ${f.south}`, r = regions.get(key) ?? regions.set(key, { ...f, files: new Map() }).get(key);
        r.files.set(f.id, [f.id, f.x, f.y]);
    }
}
const order = (a, b) => (a < b ? -1 : a > b ? 1 : 0), rows = [...regions].sort((a, b) => order(a[0], b[0])).map(([, r]) => [r.token, r.zone, r.south ? 1 : 0, [...r.files.values()].sort((a, b) => order(a[0], b[0]))]);
fs.writeFileSync(path.join(ROOT, 'data/heights.json'), `{"v":2,"source":"Google Open Buildings 2.5D Temporal (CC BY 4.0)","year":"${YEAR}","size":${size},"rows":[\n${rows.map((r) => JSON.stringify(r)).join(',\n')}\n]}\n`);
console.log(`${rows.reduce((n, r) => n + r[3].length, 0)} files in ${rows.length} regions for ${places.length - without.length} cities; ${(fs.statSync(path.join(ROOT, 'data/heights.json')).size / 1024).toFixed(0)} KB`);
console.log(`${without.length} cities in no file:`, without.map((p) => `${p.lat},${p.lon}`).join(' '));
