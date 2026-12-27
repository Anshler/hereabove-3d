// Makes a small height file (js/geo/cog.js) for the tests.
import { deflateSync } from 'node:zlib';
import { HEAD as COG_HEAD } from '../../js/geo/cog.js';

/**
 * A GeoTIFF of three planes with smaller versions, as the height files are built.
 * @param {number} w pixels a side
 * @param {number} T pixels a side of a tile
 * @param {number[]} corner easting and northing of the north-west corner
 * @param {number} [projection] its EPSG number
 * @param {(plane:number, column:number, row:number) => number} [value]
 * @param {number} [m] metres a pixel
 */
export function tiff(w, T, corner, projection = 32648, value = (p, x, y) => 100 * p + x + y / 100, m = 0.5) {
    const sizes = [w, w / 2, w / 4], tags = [], blobs = [];
    let end = 8 + sizes.length * (2 + 14 * 12 + 4);
    const extra = (b) => { const at = end; blobs.push(b); end += b.length; return at; };
    const pixels = [];
    for (const s of sizes) {
        const n = Math.ceil(s / T), offs = [], lens = [];
        for (let p = 0; p < 3; p++) for (let j = 0; j < n; j++) for (let i = 0; i < n; i++) {
            const raw = Buffer.alloc(T * T * 4), row = Buffer.alloc(T * 4);
            for (let y = 0; y < T; y++) {
                for (let x = 0; x < T; x++) { const f = Buffer.alloc(4); f.writeFloatBE(value(p, (i * T + x) * (w / s), (j * T + y) * (w / s))); for (let k = 0; k < 4; k++) row[k * T + x] = f[k]; }
                for (let c = T * 4 - 1; c > 0; c--) row[c] = (row[c] - row[c - 1]) & 255;
                row.copy(raw, y * T * 4);
            }
            const z = deflateSync(raw);
            pixels.push(z); offs.push(pixels.length - 1); lens.push(z.length);
        }
        tags.push({ s, offs, lens });
    }
    const u32 = (a) => { const b = Buffer.alloc(4 * a.length); a.forEach((v, i) => b.writeUInt32LE(v, 4 * i)); return b; }, f64 = (a) => Buffer.from(Float64Array.from(a).buffer);
    for (const t of tags) { t.offAt = end; end += 4 * t.offs.length; t.lenAt = extra(u32(t.lens)) + 0; }
    // (Offsets are known once everything before the pixels is laid out.)
    const scale = [end, end += 24][0], tie = [end, end += 48][0], keys = [end, end += 24][0], start = Math.max(end, COG_HEAD);
    const at = []; let p = start; for (const z of pixels) { at.push(p); p += z.length; }
    const file = Buffer.alloc(p);
    file.write('II'); file.writeUInt16LE(42, 2); file.writeUInt32LE(8, 4);
    let o = 8;
    tags.forEach((t, k) => {
        const e = [[256, 3, 1, t.s], [257, 3, 1, t.s], [259, 3, 1, 8], [277, 3, 1, 3], [284, 3, 1, 2], [317, 3, 1, 3], [322, 3, 1, T], [323, 3, 1, T], [324, 4, t.offs.length, t.offAt], [325, 4, t.lens.length, t.lenAt], ...(k ? [] : [[33550, 12, 3, scale], [33922, 12, 6, tie], [34735, 3, 12, keys]])];
        file.writeUInt16LE(e.length, o);
        e.forEach(([tag, type, n, v], i) => { const q = o + 2 + 12 * i; file.writeUInt16LE(tag, q); file.writeUInt16LE(type, q + 2); file.writeUInt32LE(n, q + 4); file.writeUInt32LE(v, q + 8); });
        const next = o + 2 + 12 * e.length + 4;
        file.writeUInt32LE(k < tags.length - 1 ? next : 0, next - 4);
        o = next;
        u32(t.offs.map((i) => at[i])).copy(file, t.offAt);
        u32(t.lens).copy(file, t.lenAt);
    });
    f64([m, m, 0]).copy(file, scale);
    f64([0, 0, 0, ...corner, 0]).copy(file, tie);
    [1, 1, 0, 2, 1024, 0, 1, 1, 3072, 0, 1, projection].forEach((v, i) => file.writeUInt16LE(v, keys + 2 * i));
    pixels.forEach((z, i) => z.copy(file, at[i]));
    return file;
}
