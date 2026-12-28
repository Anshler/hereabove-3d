/**
 * A small Mapbox Vector Tile (v2) reader for the sky view's surroundings (geo/scenery.js): it
 * decodes only the layers asked for, into plain arrays. Pure; runs in the scenery worker and Node.
 * @module geo/mvt
 */

/**
 * @typedef {{type:1|2|3, tags:Record<string, string|number|boolean>, rings:number[][]}} TileFeature
 *   type: 1 points, 2 lines, 3 polygons; rings: flat [x0, y0, x1, y1, …] in tile units (0…1 across the
 *   tile, y down), one per line or polygon ring, without the closing point
 */

const utf8 = new TextDecoder();

/** Protobuf cursor over [p, end). */
class Reader {
    constructor(bytes, p = 0, end = bytes.length) {
        this.b = bytes;
        this.p = p;
        this.end = end;
        this.view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
    }

    varint() {
        let r = 0, s = 1, c;
        do {
            if (this.p >= this.end) throw new RangeError('mvt: truncated');
            c = this.b[this.p++];
            r += (c & 127) * s;
            s *= 128;
        } while (c & 128);
        return r;
    }

    /** The sub-message or string at the cursor, which moves past it. */
    sub() {
        const n = this.varint(), p = this.p;
        this.p = p + n;
        if (this.p > this.end) throw new RangeError('mvt: truncated');
        return new Reader(this.b, p, this.p);
    }

    text() {
        const s = this.sub();
        return utf8.decode(this.b.subarray(s.p, s.end));
    }

    skip(wire) {
        if (wire === 0) this.varint();
        else if (wire === 1) this.p += 8;
        else if (wire === 2) this.sub();
        else if (wire === 5) this.p += 4;
        else throw new RangeError(`mvt: wire type ${wire}`);
    }
}

function readValue(r) {
    let v = null;
    while (r.p < r.end) {
        const k = r.varint();
        switch (k >> 3) {
            case 1: v = r.text(); break;
            case 2: v = r.view.getFloat32(r.p, true); r.p += 4; break;
            case 3: v = r.view.getFloat64(r.p, true); r.p += 8; break;
            case 4: case 5: v = r.varint(); break;
            case 6: { const z = r.varint(); v = z % 2 ? -(z + 1) / 2 : z / 2; break; }
            case 7: v = r.varint() !== 0; break;
            default: r.skip(k & 7);
        }
    }
    return v;
}

/** Where a feature's rings and a ring's numbers are gathered: pushed into arrays of their own they would take twice the room they fill. */
const RINGS = [], RING = [];

function readFeature(r, keys, values, extent, only) {
    const f = { type: 0, tags: {}, rings: RINGS };
    let rings = 0, n1 = 0;
    while (r.p < r.end) {
        const k = r.varint();
        if (k >> 3 === 2) {
            const s = r.sub();
            while (s.p < s.end) {
                const i = s.varint(), j = s.varint();
                if (only && !only.has(keys[i])) continue;
                const v = values[j];
                f.tags[keys[i]] = v instanceof Reader ? (values[j] = readValue(v)) : v;
            }
        } else if (k >> 3 === 3) f.type = r.varint();
        else if (k >> 3 === 4) {
            const s = r.sub();
            let x = 0, y = 0;
            while (s.p < s.end) {
                const c = s.varint(), id = c & 7;
                if (id === 7) continue;                      // ClosePath
                for (let n = c >> 3; n > 0; n--) {
                    const a = s.varint(), b = s.varint();
                    x += a % 2 ? -(a + 1) / 2 : a / 2;
                    y += b % 2 ? -(b + 1) / 2 : b / 2;
                    if (id === 1 && n1) { RINGS[rings++] = RING.slice(0, n1); n1 = 0; }
                    if (id !== 1 && !n1) continue;
                    RING[n1++] = x / extent;
                    RING[n1++] = y / extent;
                }
            }
        } else r.skip(k & 7);
    }
    if (n1) RINGS[rings++] = RING.slice(0, n1);
    f.rings = RINGS.slice(0, rings);
    return f;
}

/**
 * Decodes the wanted layers of a tile. Throws a RangeError on malformed input.
 * @param {Uint8Array} bytes the uncompressed tile
 * @param {ReadonlySet<string>} want layer names
 * @param {ReadonlySet<string>|null} [only] the tags to read; all of them without
 * @returns {Record<string, TileFeature[]>} an array (maybe empty) per wanted layer
 */
export function decodeTile(bytes, want, only = null) {
    const out = {};
    for (const name of want) out[name] = [];
    const r = new Reader(bytes);
    while (r.p < r.end) {
        const k = r.varint();
        if (k >> 3 !== 3) { r.skip(k & 7); continue; }
        const s = r.sub();
        let name = '', extent = 4096;
        const keys = [], values = [], features = [];
        while (s.p < s.end) {
            const q = s.varint();
            switch (q >> 3) {
                case 1: name = s.text(); if (!want.has(name)) s.p = s.end; break;      // (names come first: the rest is not looked at)
                case 2: features.push(s.sub()); break;
                case 3: keys.push(s.text()); break;
                case 4: values.push(s.sub()); break;              // read when a feature asks: most are names nobody shows
                case 5: extent = s.varint(); break;
                default: s.skip(q & 7);
            }
        }
        if (want.has(name)) for (const f of features) out[name].push(readFeature(f, keys, values, extent, only));
    }
    RINGS.length = 0;
    return out;
}

/** Twice the signed area of a flat ring. */
export function ringArea2(r) {
    let a = 0;
    for (let i = 0, n = r.length; i < n; i += 2) {
        const j = (i + 2) % n;
        a += r[i] * r[j + 1] - r[j] * r[i + 1];
    }
    return a;
}

/**
 * Splits a polygon feature's rings into polygons. Tiles merge many buildings with equal tags into
 * one multi-polygon: a ring wound like the first one starts a new polygon, the others are its holes.
 * @param {number[][]} rings
 * @returns {number[][][]} [[outer, ...holes], …]
 */
export function polygonsOf(rings) {
    const out = [];
    let outer = 0;
    for (const r of rings) {
        if (r.length < 6) continue;
        const s = Math.sign(ringArea2(r));
        if (!s) continue;
        outer ||= s;
        if (s === outer) out.push([r]);
        else out[out.length - 1].push(r);
    }
    return out;
}
