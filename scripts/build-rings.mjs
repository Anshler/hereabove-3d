#!/usr/bin/env node
// Saturn's rings as one line of numbers:  node scripts/build-rings.mjs
//
// Solar System Scope's ring map (CC BY 4.0; data/raw/textures/8k_saturn_ring_alpha.png, pinned in vendor/VENDOR.json, never shipped) is a
// strip along the radius whose alpha is how bright and dense the rings are there: every ringlet of the real ones. This reads it, lays it on
// the radii known from Cassini (the outer edges of the B ring, 117 507 km, and of the A ring, 136 780 km), turns alpha into normal optical
// depth so that each ring has the depth stellar occultations give it (C ≈ 0.1 with plateaus of 0.4, B 1 to 4, Cassini Division ≈ 0.1, A 0.5 to 0.9), and
// writes js/astro/saturn-rings.js: a byte per sample, depth = 6·(b/255)². No dependencies: the PNG is unpacked here.

import fs from 'node:fs';
import path from 'node:path';
import zlib from 'node:zlib';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const SOURCE = path.join(ROOT, 'data/raw/textures/8k_saturn_ring_alpha.png');
const OUT = path.join(ROOT, 'js/astro/saturn-rings.js');
const B_OUTER = 117507, A_OUTER = 136780;
const FROM_KM = 74000, TO_KM = 137200, SAMPLES = 2048;
/** [alpha, normal optical depth] */
const DEPTH = [[0, 0], [0.02, 0.002], [0.1, 0.012], [0.25, 0.05], [0.39, 0.1], [0.5, 0.2], [0.6, 0.32], [0.69, 0.5], [0.75, 0.66], [0.81, 0.9],
    [0.84, 1.15], [0.9, 1.7], [0.93, 2.4], [0.945, 3.2], [0.96, 4.5], [1, 6]];

/** An 8-bit RGBA, non-interlaced PNG → {w, h, px}. */
function readPng(file) {
    const b = fs.readFileSync(file);
    let o = 8, w = 0, h = 0;
    const idat = [];
    while (o < b.length) {
        const n = b.readUInt32BE(o), type = b.toString('latin1', o + 4, o + 8), d = b.subarray(o + 8, o + 8 + n);
        if (type === 'IHDR') {
            w = d.readUInt32BE(0);
            h = d.readUInt32BE(4);
            if (d[8] !== 8 || d[9] !== 6 || d[12] !== 0) throw new Error(`${file}: not an 8-bit RGBA PNG without interlace`);
        } else if (type === 'IDAT') idat.push(d);
        o += n + 12;
    }
    const raw = zlib.inflateSync(Buffer.concat(idat)), row = w * 4, px = Buffer.alloc(row * h);
    for (let y = 0; y < h; y++) {
        const f = raw[y * (row + 1)];
        for (let x = 0; x < row; x++) {
            const a = x >= 4 ? px[y * row + x - 4] : 0, up = y ? px[(y - 1) * row + x] : 0, ul = x >= 4 && y ? px[(y - 1) * row + x - 4] : 0;
            const p = a + up - ul, pa = Math.abs(p - a), pb = Math.abs(p - up), pc = Math.abs(p - ul);
            const pred = [0, a, up, (a + up) >> 1, pa <= pb && pa <= pc ? a : pb <= pc ? up : ul][f];
            px[y * row + x] = raw[y * (row + 1) + 1 + x] + pred;
        }
    }
    return { w, h, px };
}

const { w, h, px } = readPng(SOURCE);
const alpha = new Float64Array(w);
for (let x = 0; x < w; x++) for (let y = 0; y < h; y += 7) alpha[x] += px[(y * w + x) * 4 + 3] / 255 / Math.ceil(h / 7);
/** The column where the profile falls most between two (means over 24 on each side, so that no ringlet is taken for the edge). */
function edge(from, to) {
    let best = from, most = -Infinity;
    for (let x = from; x < to; x++) {
        let d = 0;
        for (let k = 1; k <= 24; k++) d += alpha[x - k] - alpha[x + k];
        if (d > most) { most = d; best = x; }
    }
    return best;
}
const xB = edge(5400, 5600), xA = edge(7600, 7800), km = (x) => B_OUTER + (x - xB) * (A_OUTER - B_OUTER) / (xA - xB);
const depth = (a) => {
    for (let i = 1; i < DEPTH.length; i++) {
        const [a0, t0] = DEPTH[i - 1], [a1, t1] = DEPTH[i];
        if (a <= a1) return t0 + (t1 - t0) * (a - a0) / (a1 - a0);
    }
    return 6;
};
const bytes = Buffer.alloc(SAMPLES), step = (TO_KM - FROM_KM) / SAMPLES, perKm = (xA - xB) / (A_OUTER - B_OUTER);
for (let i = 0; i < SAMPLES; i++) {
    const x0 = xB + (FROM_KM + i * step - B_OUTER) * perKm, x1 = x0 + step * perKm;
    let s = 0, n = 0;
    for (let x = Math.max(0, Math.round(x0)); x <= Math.min(w - 1, Math.round(x1)); x++) { s += depth(alpha[x]); n++; }
    bytes[i] = Math.round(255 * Math.sqrt(Math.min(6, n ? s / n : 0) / 6));
}
const b64 = bytes.toString('base64').replace(/.{1,160}/g, "    + '$&'\n").replace(/^ {4}\+ /, '    ').trimEnd();
fs.writeFileSync(OUT, `/**
 * Saturn's rings along the radius, from Solar System Scope's ring map (CC BY 4.0, https://www.solarsystemscope.com/textures/).
 * Made by scripts/build-rings.mjs: do not edit. A byte per sample, evenly from FROM_KM to TO_KM: normal optical depth = 6·(b/255)².
 *
 * @module astro/saturn-rings
 */
export const FROM_KM = ${FROM_KM}, TO_KM = ${TO_KM}, SAMPLES = ${SAMPLES};
export const DEPTHS =
${b64};
`);
console.log(`B ring ends at column ${xB}, A ring at ${xA}: ${(1 / perKm).toFixed(2)} km a column; Encke gap expected at ${(xB + (133589 - B_OUTER) * perKm).toFixed(0)}`);
for (const [name, a, b] of [['C', 74658, 91975], ['B', 91975, 117507], ['Cassini', 117507, 122340], ['A', 122340, 136780]]) {
    let s = 0, n = 0;
    for (let i = 0; i < SAMPLES; i++) { const r = FROM_KM + (i + 0.5) * step; if (r > a && r < b) { s += 6 * (bytes[i] / 255) ** 2; n++; } }
    console.log(`${name.padEnd(8)} mean depth ${(s / n).toFixed(2)}`);
}
console.log(`${path.relative(ROOT, OUT)}: ${km(0).toFixed(0)} to ${km(w - 1).toFixed(0)} km in the map`);
