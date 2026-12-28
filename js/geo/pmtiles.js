/**
 * Reads single tiles out of a PMTiles (v3) archive: one file of any size on a plain web server, of which a few
 * byte ranges are fetched. Knows no address: the caller brings `range` (geo/scenery-source.js).
 * Format: https://github.com/protomaps/PMTiles/blob/main/spec/v3/spec.md. Pure.
 * @module geo/pmtiles
 */

/** Header and root directory always lie in the first 16 KB. */
export const HEAD = 16384;

/** Unpacks gzip (`gzip`) or zlib (`deflate`) data. */
export async function inflate(bytes, format = 'gzip') {
    return new Uint8Array(await new Response(new Blob([bytes]).stream().pipeThrough(new DecompressionStream(format))).arrayBuffer());
}
const unpack = (bytes, kind) => {
    if (kind === 2) return inflate(bytes);
    if (kind === 1) return bytes;
    throw new Error(`pmtiles: compression ${kind}`);
};

/** A tile's number along the Hilbert curves of all zooms laid end to end. */
export function tileId(z, x, y) {
    let d = 0;
    for (let s = 2 ** (z - 1); s >= 1; s /= 2) {
        const rx = Math.floor(x / s) % 2, ry = Math.floor(y / s) % 2;
        d += s * s * ((3 * rx) ^ ry);
        if (!ry) {
            if (rx) { x = s - 1 - (x % s); y = s - 1 - (y % s); } else { x %= s; y %= s; }
            [x, y] = [y, x];
        } else { x %= s; y %= s; }
    }
    return (4 ** z - 1) / 3 + d;
}

/** A directory: ids ascending; `run` tiles share an entry, 0 means its bytes are another directory. */
function directory(b) {
    let p = 0;
    const varint = () => {
        let r = 0, s = 1, c;
        do { if (p >= b.length) throw new RangeError('pmtiles: truncated'); c = b[p++]; r += (c & 127) * s; s *= 128; } while (c & 128);
        return r;
    };
    const n = varint();
    if (!(n > 0 && n < 1e6)) throw new RangeError('pmtiles: directory');
    const id = new Float64Array(n), run = new Float64Array(n), len = new Float64Array(n), at = new Float64Array(n);
    for (let i = 0, last = 0; i < n; i++) id[i] = last += varint();
    for (let i = 0; i < n; i++) run[i] = varint();
    for (let i = 0; i < n; i++) len[i] = varint();
    for (let i = 0; i < n; i++) { const o = varint(); at[i] = o === 0 && i ? at[i - 1] + len[i - 1] : o - 1; }
    return { id, run, len, at };
}

/** The last entry at or before an id, or −1. */
function find({ id }, want) {
    let a = 0, b = id.length - 1;
    while (a <= b) { const m = (a + b) >> 1; if (id[m] > want) b = m - 1; else a = m + 1; }
    return b;
}

/**
 * Opens an archive.
 * @param {(from:number, length:number, ...how:any) => Promise<Uint8Array>} range `how`: whatever `tile` was given beyond its place
 * @param {Uint8Array|null} [head] its first bytes, if they are known already
 * @returns {Promise<{maxZoom:number, tile:(z:number, x:number, y:number, ...how:any) => Promise<Uint8Array|null>}>}
 *   `tile`: its unpacked bytes, null where there is none
 */
export async function openArchive(range, head = null) {
    const h = head ?? await range(0, HEAD), v = new DataView(h.buffer, h.byteOffset, h.byteLength), big = (o) => Number(v.getBigUint64(o, true));
    if (String.fromCharCode(...h.subarray(0, 7)) !== 'PMTiles' || h[7] !== 3) throw new Error('pmtiles: not a v3 archive');
    const [rootAt, rootLen, leafAt, dataAt] = [big(8), big(16), big(40), big(56)], inner = h[97], outer = h[98];
    const root = directory(await unpack(h.subarray(rootAt, rootAt + rootLen), inner)), leaves = new Map();
    const leaf = (at, len) => {
        if (!leaves.has(at)) {
            const p = range(leafAt + at, len).then((b) => unpack(b, inner)).then(directory);
            p.catch(() => leaves.delete(at));
            leaves.set(at, p);
        }
        return leaves.get(at);
    };
    return {
        maxZoom: h[101],
        async tile(z, x, y, ...how) {
            const id = tileId(z, x, y);
            let d = root;
            for (let depth = 0; depth < 4; depth++) {
                const i = find(d, id);
                if (i < 0) return null;
                if (d.run[i] > 0) return id < d.id[i] + d.run[i] ? unpack(await range(dataAt + d.at[i], d.len[i], ...how), outer) : null;
                d = await leaf(d.at[i], d.len[i]);
            }
            throw new Error('pmtiles: too deep');
        },
    };
}
