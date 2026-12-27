#!/usr/bin/env node
// Builds data/seasons.png: how long snow lies on the land and ice on the sea, for the globe's seasons.
//
//   node scripts/build-seasons.mjs [--refresh] [--raw=<dir>]
//
// Sources, both 1° monthly fields served by the NOAA Physical Sciences Laboratory (https://psl.noaa.gov), works of the
// US government in the public domain:
//  - snowcover.mon.ltm.nc: NSIDC's Northern Hemisphere EASE-Grid weekly snow cover, its mean month (1971 to 1995);
//  - icec.mnmean.nc: the ice concentration of NOAA's OI SST V2 (Reynolds et al. 2002); the mean of 1991 to 2020 is taken.
// The raw files (65 MB) are cached in data/raw/cache/ (gitignored).
//
// Each texel holds half the length of the season, in days: the time during which more than half of the place is white in the
// mean year (monthly means, linear between the middles of the months). Where that never happens the number is negative, by
// how far the best month misses the half; where it always is white, more than half a year by as much. So the line of snow
// lies where the number equals the days to the middle of the season (js/geo/seasons.js), at any day of the year.
//
// Output: 360 × 180 RGB, row 0 the North Pole, column 0 the date line. r: snow on land, g: ice on the sea, b: how far the
// middle of the season is off its hemisphere's (js/geo/seasons.js decodes them). Land and sea are each carried on over the
// other, so that a coast does not bleed. South of the equator nobody keeps such a record of the land: the Andes and New
// Zealand's Alps are given the season their height and latitude have in the north; Antarctica is white all year.
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { encodePng } from './lib/png.mjs';
import { HALF_MAX, HALF_MIN, SHIFT_MAX, MIDDLE } from '../js/geo/seasons.js';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const OUT = path.join(ROOT, 'data', 'seasons.png');
const BASE = 'https://downloads.psl.noaa.gov/Datasets/';
const FILES = { snow: 'snowcover/snowcover.mon.ltm.nc', ice: 'noaa.oisst.v2/icec.mnmean.nc' };
const W = 360, H = 180, DAYS = [31, 28.25, 31, 30, 31, 30, 31, 31, 30, 31, 30, 31];
/** A month short by this share of the half counts so many days (the scale beyond the line). */
const DAYS_PER_SHARE = 90;

/** The variables of a NetCDF classic file: name → {dims, attrs, read(record) → Int16Array of raw values}. */
export function readNetcdf(buf) {
    let p = 4;
    const i4 = () => { p += 4; return buf.readInt32BE(p - 4); };
    const text = () => { const n = i4(), s = buf.toString('latin1', p, p + n); p += (n + 3) & ~3; return s; };
    if (buf.toString('latin1', 0, 3) !== 'CDF' || buf[3] !== 1) throw new Error('not a NetCDF classic file');
    const size = { 1: 1, 2: 1, 3: 2, 4: 4, 5: 4, 6: 8 };
    const attrs = () => {
        const out = {};
        i4();
        for (let n = i4(); n > 0; n--) {
            const name = text(), type = i4(), count = i4(), at = p;
            p += (count * size[type] + 3) & ~3;
            out[name] = type === 2 ? buf.toString('latin1', at, at + count) : type === 5 ? buf.readFloatBE(at) : type === 3 ? buf.readInt16BE(at) : NaN;
        }
        return out;
    };
    i4();
    const dims = [];
    i4();
    for (let n = i4(); n > 0; n--) dims.push({ name: text(), size: i4() });
    attrs();
    const vars = {};
    let stride = 0;
    i4();
    for (let n = i4(); n > 0; n--) {
        const name = text(), of = Array.from({ length: i4() }, () => dims[i4()]), a = attrs(), type = i4(), bytes = i4(), begin = i4();
        const rec = of[0]?.size === 0;
        if (rec) stride += bytes;
        vars[name] = { dims: of, attrs: a, type, rec, bytes, begin };
    }
    for (const v of Object.values(vars)) {
        const each = v.dims.slice(1).reduce((s, d) => s * d.size, 1);
        v.count = v.rec ? Math.floor((buf.length - v.begin) / stride) : v.dims[0]?.size ?? 1;
        v.read = (r) => {
            const at = v.begin + r * (v.rec ? stride : each * size[v.type]), out = new Float64Array(each);
            const { add_offset: o = 0, scale_factor: k = 1, missing_value: miss } = v.attrs;
            for (let i = 0; i < each; i++) {
                const x = v.type === 3 ? buf.readInt16BE(at + i * 2) : v.type === 6 ? buf.readDoubleBE(at + i * 8) : buf.readFloatBE(at + i * 4);
                out[i] = x === miss ? NaN : x * k + o;
            }
            return out;
        };
    }
    return vars;
}

async function raw(file, dir, refresh) {
    const at = path.join(dir, path.basename(file));
    if (refresh || !fs.existsSync(at)) {
        const res = await fetch(BASE + file);
        if (!res.ok) throw new Error(`HTTP ${res.status} for ${file}`);
        fs.mkdirSync(dir, { recursive: true });
        fs.writeFileSync(at, Buffer.from(await res.arrayBuffer()));
    }
    return fs.readFileSync(at);
}

/** Twelve monthly shares (0…1) → {half, mid} above the share `line`: half the season's length and the day of the year in its middle (NaN: none). */
export function seasonOf(f, line = 0.5) {
    let lo = 1, hi = 0, best = 0;
    for (let m = 0; m < 12; m++) { if (f[m] > hi) { hi = f[m]; best = m; } lo = Math.min(lo, f[m]); }
    if (hi <= line) return { half: (hi - line) * DAYS_PER_SHARE, mid: NaN };
    if (lo >= line) return { half: 182.6 + (lo - line) * DAYS_PER_SHARE, mid: NaN };
    const centre = [];
    let day = 0;
    for (const d of DAYS) { centre.push(day + d / 2); day += d; }
    const at = (m) => centre[((m % 12) + 12) % 12] + 365.25 * Math.floor(m / 12), v = (m) => f[((m % 12) + 12) % 12];
    const cross = (step) => {
        let m = best;
        while (v(m + step) > line) m += step;
        return at(m) + (at(m + step) - at(m)) * (v(m) - line) / (v(m) - v(m + step));
    };
    const a = cross(-1), b = cross(1);
    return { half: (b - a) / 2, mid: (((a + b) / 2) % 365.25 + 365.25) % 365.25 };
}

/** Fills the NaN texels of a W × H field from their neighbours, near ones first; the date line wraps. */
function carryOn(f) {
    for (let round = 0; round < 400; round++) {
        const next = f.slice();
        let left = 0;
        for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) {
            const i = y * W + x;
            if (!Number.isNaN(f[i])) continue;
            let s = 0, n = 0;
            for (let dy = -1; dy <= 1; dy++) for (let dx = -1; dx <= 1; dx++) {
                const yy = y + dy, v = yy < 0 || yy >= H ? NaN : f[yy * W + (x + dx + W) % W];
                if (!Number.isNaN(v)) { s += v; n++; }
            }
            if (n) next[i] = s / n; else left++;
        }
        f.set(next);
        if (!left) return f;
    }
    return f;
}

/** Where nothing is known the middle of the season is its hemisphere's: the known texels' shifts fade out over some ten degrees, smoothed. */
function ease(f) {
    const known = Array.from(f, (v) => !Number.isNaN(v));
    for (let i = 0; i < f.length; i++) if (!known[i]) f[i] = 0;
    for (let round = 0; round < 24; round++) {
        const was = f.slice();
        for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) {
            const i = y * W + x, up = Math.max(y - 1, 0) * W + x, dn = Math.min(y + 1, H - 1) * W + x, l = y * W + (x + W - 1) % W, r = y * W + (x + 1) % W;
            const mean = (was[up] + was[dn] + was[l] + was[r]) / 4;
            if (!known[i]) f[i] = 0.98 * mean; else if (round < 2) f[i] = 0.5 * was[i] + 0.5 * mean;
        }
    }
}

/** The cordilleras of the south that snow lies on in July: points of their crest (lat, lon), half width (degrees), half the season (days). */
const SOUTH = [
    [[-29, -69.8], [-33, -70], [-36, -70.8], [-40, -71.7], [-44, -72], [-47, -73], [-50, -73.2], [-53, -71.5], [-54.6, -69]],
    [[-42.3, 172.6], [-43.5, 170.8], [-44.6, 168.4], [-45.4, 167.2]],
];
function southHalf(lat, lon) {
    let d = 9;
    for (const line of SOUTH) for (let i = 0; i + 1 < line.length; i++) {
        const [a, b] = [line[i], line[i + 1]], c = Math.cos(lat * Math.PI / 180), ux = (b[1] - a[1]) * c, uy = b[0] - a[0], px = (lon - a[1]) * c, py = lat - a[0];
        const t = Math.min(1, Math.max(0, (px * ux + py * uy) / (ux * ux + uy * uy)));
        d = Math.min(d, Math.hypot(px - t * ux, py - t * uy));
    }
    const half = Math.min(98, 62 + 2.2 * (-lat - 33));
    return Math.max(-45, half - 95 * Math.max(0, d - 0.35));
}

async function main() {
    const arg = (k) => process.argv.find((a) => a.startsWith(`--${k}`)), dir = arg('raw=')?.slice(6) ?? path.join(ROOT, 'data', 'raw', 'cache');
    const snow = readNetcdf(await raw(FILES.snow, dir, !!arg('refresh'))).snowcover, iceFile = readNetcdf(await raw(FILES.ice, dir, !!arg('refresh')));
    const ice = iceFile.icec, days = iceFile.time;
    const sum = Array.from({ length: 12 }, () => new Float64Array(W * H)), n = new Float64Array(12);
    for (let r = 0; r < ice.count; r++) {
        const d = new Date(Date.UTC(1800, 0, 1) + days.read(r)[0] * 86400e3), y = d.getUTCFullYear();
        if (y < 1991 || y > 2020) continue;
        const v = ice.read(r), m = d.getUTCMonth();
        n[m]++;
        for (let i = 0; i < v.length; i++) sum[m][i] += v[i];
    }
    const months = Array.from({ length: 12 }, (_, m) => snow.read(m));
    const make = () => new Float64Array(W * H).fill(NaN), land = make(), sea = make(), landMid = make(), seaMid = make(), f = new Float64Array(12);
    for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) {
        const lat = 89.5 - y, i = y * W + x, from = y * W + (x + 180) % W, dry = Number.isNaN(sum[0][from]);
        const put = (half, mid, of) => {
            const s = seasonOf(of, half === sea ? 0.45 : 0.5);      // (loose ice still looks white)
            half[i] = s.half;
            if (!Number.isNaN(s.mid)) mid[i] = ((s.mid - MIDDLE[(half === sea ? 'sea' : 'land') + (lat > 0 ? 'N' : 'S')] + 548) % 365.25) - 182.6;
        };
        if (!dry) { for (let m = 0; m < 12; m++) f[m] = sum[m][from] / n[m] / 100; put(sea, seaMid, f); }
        if (y < 90) {
            let any = 0;
            for (let m = 0; m < 12; m++) any += f[m] = Math.min(Math.max(months[m][from] / 100, 0), 1);
            // (The record has no snow on the sea, and its coasts are half sea: only what it knows to be land.)
            if (dry && (any > 0 || lat < 40)) put(land, landMid, f);
        } else if (dry) {
            land[i] = lat < -61 ? HALF_MAX : southHalf(lat, x - 179.5);
            if (lat < -61) sea[i] = HALF_MAX;                 // (the ice shelves, which the water map takes for sea)
        }
    }
    // Lakes are holes in the record of the snow: the land round them goes on over them.
    const near = [];
    const whole = land.slice();
    for (let y = 1; y < 90; y++) for (let x = 0; x < W; x++) {
        near.length = 0;
        for (let dy = -1; dy <= 1; dy++) for (let dx = -1; dx <= 1; dx++) { const v = whole[(y + dy) * W + (x + dx + W) % W]; if ((dx || dy) && !Number.isNaN(v)) near.push(v); }
        near.sort((a, b) => a - b);
        if (near.length > 2 && whole[y * W + x] < near[near.length >> 1] - 25) land[y * W + x] = NaN;
    }
    for (const a of [land, sea]) carryOn(a);
    const mid = make();
    for (let i = 0; i < W * H; i++) mid[i] = Number.isNaN(landMid[i]) ? seaMid[i] : landMid[i];
    ease(mid);
    const px = new Uint8Array(W * H * 3), byte = (v, a, b) => Math.round(255 * Math.min(1, Math.max(0, (v - a) / (b - a))));
    for (let i = 0; i < W * H; i++) {
        px[i * 3] = byte(land[i], HALF_MIN, HALF_MAX);
        px[i * 3 + 1] = byte(sea[i], HALF_MIN, HALF_MAX);
        px[i * 3 + 2] = byte(Math.round(mid[i] / 3) * 3, -SHIFT_MAX, SHIFT_MAX);
    }
    const png = encodePng(W, H, px, { channels: 3 });
    fs.writeFileSync(OUT, png);
    console.log(`data/seasons.png: ${png.length} bytes`);
}
if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) await main();
