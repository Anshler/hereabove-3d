/**
 * Reads a window of one layer out of a cloud-optimised GeoTIFF, at one of the smaller sizes it carries, by byte
 * ranges. Just what the building heights need (geo/scenery-source.js): little-endian TIFF, tiles, one plane per
 * layer, zlib, 32-bit floats with the floating-point predictor. Also the two bits of map geometry around it: UTM and
 * the S2 cell the files are filed under. Pure.
 * @module geo/cog
 */
import { inflate } from './pmtiles.js';

const DEG = Math.PI / 180;

/** UTM zone of a longitude. */
export const utmZone = (lon) => Math.floor((((lon + 180) % 360) + 360) % 360 / 6) + 1;
/** Easting and northing (m) of a place in a UTM zone (WGS84; a few millimetres off at most inside it), counted from the south or the north. */
export function utm(latDeg, lonDeg, zone, south = latDeg < 0) {
    const a = 6378137, f = 1 / 298.257223563, k0 = 0.9996, e2 = f * (2 - f), ep = e2 / (1 - e2), p = latDeg * DEG, l = (lonDeg - (zone * 6 - 183)) * DEG;
    const N = a / Math.sqrt(1 - e2 * Math.sin(p) ** 2), T = Math.tan(p) ** 2, C = ep * Math.cos(p) ** 2, A = Math.cos(p) * l;
    const M = a * ((1 - e2 / 4 - 3 * e2 * e2 / 64 - 5 * e2 ** 3 / 256) * p - (3 * e2 / 8 + 3 * e2 * e2 / 32 + 45 * e2 ** 3 / 1024) * Math.sin(2 * p)
        + (15 * e2 * e2 / 256 + 45 * e2 ** 3 / 1024) * Math.sin(4 * p) - 35 * e2 ** 3 / 3072 * Math.sin(6 * p));
    return [k0 * N * (A + (1 - T + C) * A ** 3 / 6 + (5 - 18 * T + T * T + 72 * C - 58 * ep) * A ** 5 / 120) + 5e5,
        k0 * (M + N * Math.tan(p) * (A * A / 2 + (5 - T + 9 * C + 4 * C * C) * A ** 4 / 24 + (61 - 58 * T + T * T + 600 * C - 330 * ep) * A ** 6 / 720)) + (south ? 1e7 : 0)];
}

/** The token of the S2 cell of a level that holds a place (s2geometry.io). */
export function s2Token(latDeg, lonDeg, level) {
    const c = Math.cos(latDeg * DEG), p = [c * Math.cos(lonDeg * DEG), c * Math.sin(lonDeg * DEG), Math.sin(latDeg * DEG)], b = p.map(Math.abs);
    const axis = b[0] >= b[1] && b[0] >= b[2] ? 0 : b[1] >= b[2] ? 1 : 2, face = p[axis] < 0 ? axis + 3 : axis, [x, y, z] = p;
    const [u, v] = [[y / x, z / x], [-x / y, z / y], [-x / z, -y / z], [z / x, y / x], [z / y, -x / y], [-y / z, -x / z]][face];
    const st = (w) => (w >= 0 ? 0.5 * Math.sqrt(1 + 3 * w) : 1 - 0.5 * Math.sqrt(1 - 3 * w)), n = 2 ** 30, ij = (w) => Math.min(n - 1, Math.max(0, Math.floor(n * st(w))));
    const i = ij(u), j = ij(v), TO_POS = [[0, 1, 3, 2], [0, 3, 1, 2], [2, 3, 1, 0], [2, 1, 3, 0]], TURN = [1, 0, 0, 3];
    let turn = face & 1, id = BigInt(face);
    for (let k = 29; k >= 30 - level; k--) {
        const pos = TO_POS[turn][(Math.floor(i / 2 ** k) % 2) * 2 + Math.floor(j / 2 ** k) % 2];
        id = id * 4n + BigInt(pos);
        turn ^= TURN[pos];
    }
    return ((id * 2n + 1n) << BigInt(60 - 2 * level)).toString(16).padStart(16, '0').replace(/0+$/, '');
}

/** The images in a TIFF's head: tag → number, or {at, count, type} for longer values. */
function directories(b) {
    const v = new DataView(b.buffer, b.byteOffset, b.byteLength), out = [];
    if (v.getUint16(0, true) !== 0x4949 || v.getUint16(2, true) !== 42) throw new Error('cog: not a little-endian TIFF');
    for (let o = v.getUint32(4, true); o && o + 2 <= b.length;) {
        const n = v.getUint16(o, true), d = new Map();
        if (o + 6 + 12 * n > b.length) break;
        for (let i = 0; i < n; i++) {
            const p = o + 2 + 12 * i, type = v.getUint16(p + 2, true), count = v.getUint32(p + 4, true);
            d.set(v.getUint16(p, true), count === 1 && (type === 3 || type === 4) ? (type === 3 ? v.getUint16(p + 8, true) : v.getUint32(p + 8, true)) : { at: v.getUint32(p + 8, true), count, type });
        }
        out.push(d);
        o = v.getUint32(o + 2 + 12 * n, true);
    }
    return out;
}

/** Where a TIFF lies: its size, metres per pixel, the easting and northing of its corner and its UTM zone, from its first few KB. */
export function placeOf(b) {
    const v = new DataView(b.buffer, b.byteOffset, b.byteLength), d = directories(b)[0], s = d?.get(33550), t = d?.get(33922);
    if (!s || !t || t.at + 48 > b.length || s.at + 8 > b.length) throw new Error('cog: no place');
    // The projection is a number among the GeoKeys: 326zz north, 327zz south.
    const g = d.get(34735);
    let code = 0;
    for (let i = 4; g && i + 3 < g.count && g.at + 2 * i + 8 <= b.length; i += 4) if (v.getUint16(g.at + 2 * i, true) === 3072) code = v.getUint16(g.at + 2 * i + 6, true);
    if (!(code > 32600 && code < 32761)) throw new Error('cog: not in UTM');
    return { w: d.get(256), h: d.get(257), m: v.getFloat64(s.at, true), x: v.getFloat64(t.at + 24, true), y: v.getFloat64(t.at + 32, true), zone: code % 100, south: code > 32700 };
}

/** How much of the start of a file holds every image's description (the pixels follow). */
export const HEAD = 65536;

/**
 * Reads the values round a point.
 * @param {(from:number, length:number, signal?:AbortSignal) => Promise<Uint8Array>} range
 * @param {{layer:number, m:number, x:number, y:number, r:number}} o which plane; about how many metres a value should
 *   stand for; easting, northing and half the width (m) of the window. Whole tiles come back, so it is wider than that
 * @returns {Promise<{x:number, y:number, m:number, w:number, h:number, data:Float32Array}|null>} its north-west corner,
 *   metres per value, size, rows from the north; null when the window misses the file
 */
export async function readWindow(range, { layer, m, x, y, r }, signal) {
    const b = await range(0, HEAD, signal), v = new DataView(b.buffer, b.byteOffset, b.byteLength), at = placeOf(b);
    const levels = directories(b).map((d) => ({ d, w: d.get(256), h: d.get(257), m: at.m * at.w / d.get(256) }));
    const L = levels.reduce((a, c) => (Math.abs(Math.log(c.m / m)) < Math.abs(Math.log(a.m / m)) ? c : a)), { d } = L;
    if (d.get(259) !== 8 || d.get(284) !== 2 || d.get(317) !== 3) throw new Error('cog: unknown packing');
    const T = d.get(322), nx = Math.ceil(L.w / T), ny = Math.ceil(L.h / T), lo = (c, n) => Math.max(0, Math.min(n, Math.floor((c - r) / L.m / T))), hi = (c, n) => Math.min(n - 1, Math.floor((c + r) / L.m / T));
    const [i0, i1, j0, j1] = [lo(x - at.x, nx), hi(x - at.x, nx), lo(at.y - y, ny), hi(at.y - y, ny)];
    if (i1 < i0 || j1 < j0) return null;
    const w = (i1 - i0 + 1) * T, h = (j1 - j0 + 1) * T, data = new Float32Array(w * h), jobs = [];
    /** Entry k of one of the tables of tile offsets and lengths. */
    const entry = (tag, k) => {
        const e = d.get(tag), size = e.type === 3 ? 2 : 4, o = e.at + size * k;
        if (o + size > b.length) throw new Error('cog: tables past the head');
        return size === 2 ? v.getUint16(o, true) : v.getUint32(o, true);
    };
    for (let j = j0; j <= j1; j++) for (let i = i0; i <= i1; i++) jobs.push((async () => {
        const k = layer * nx * ny + j * nx + i, n = entry(325, k);
        if (!n) return;
        const q = await inflate(await range(entry(324, k), n, signal), 'deflate');
        if (q.length !== T * T * 4) throw new Error('cog: tile size');
        // The predictor: bytes sorted by significance, each stored as the difference to the one before.
        const out = new Uint8Array(4), f = new DataView(out.buffer);
        for (let y0 = 0; y0 < T; y0++) {
            const s = y0 * T * 4;
            for (let c = 1; c < T * 4; c++) q[s + c] = (q[s + c] + q[s + c - 1]) & 255;
            const to = ((j - j0) * T + y0) * w + (i - i0) * T;
            for (let c = 0; c < T; c++) {
                out[0] = q[s + c]; out[1] = q[s + T + c]; out[2] = q[s + 2 * T + c]; out[3] = q[s + 3 * T + c];
                data[to + c] = f.getFloat32(0);
            }
        }
    })());
    await Promise.all(jobs);
    return { x: at.x + i0 * T * L.m, y: at.y - j0 * T * L.m, m: L.m, w, h, data };
}
