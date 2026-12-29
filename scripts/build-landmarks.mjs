#!/usr/bin/env node
// Famous buildings as they are (js/geo/landmarks.js): OpenStreetMap's own 3D detail, which the vector tiles leave out, as one small file a landmark.
//
//   node scripts/build-landmarks.mjs [id…]     data/raw/landmarks/<id>.json (Overpass JSON) and <n>.glb (3dmr.eu; both fetched once if they are not there, never committed) → data/landmarks/<id>.json and index.json
//
// The app never asks Overpass: public servers are not meant for that. What comes from OpenStreetMap is © OpenStreetMap contributors, under the ODbL 1.0; the models are free of rights
// (CC0): only their shapes and what each part is made of are kept, no pictures (data/landmarks/README.md).
import fs from 'node:fs';
import path from 'node:path';
import zlib from 'node:zlib';
import { fileURLToPath } from 'node:url';
import { nestsOf, untangle } from '../js/geo/parts.js';
import { colourOf, inset } from '../js/geo/town.js';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..'), RAW = path.join(ROOT, 'data/raw/landmarks'), OUT = path.join(ROOT, 'data/landmarks');
const OVERPASS = 'https://overpass.private.coffee/api/interpreter';

/**
 * at: the middle, from which everything counts · far: from so far (m) one sees it · round: so far round (m) is asked for · box: only what lies in it [west, south, east, north] (m), and all of the map's houses there go
 * whole: OSM ids of the outlines it lies within (else): what is in them is the landmark, and there the map's houses go
 * style: what the map does not say (js/geo/landmarks.js dressMark, crownOf) · swap: colours calmer than on the map · drop, keep: OSM ids · masts: lattice, which no map has as such
 * usual: [shape, rise by half the width, height (m)] of the houses there of which nothing is said
 * model: number of a CC0 model at 3dmr.eu, which counts from `at`, true north · grid: points nearer than that (m) become one
 * cell: how finely (m) its ground plan is judged, where one walks between its stones · sink: so much (m) of it lies under the ground: a bridge, whose deck the map's road runs on
 * dials: OSM ids of a clock's face and of its hands, which the map has as half a barrel and three beams: drawn round, with a rim, hours and hands (dialsOf)
 */
const LANDMARKS = {
    forbidden: {
        name: 'Forbidden City', at: [39.9172, 116.3908], far: 3000, round: 700, box: [-392, -672, 394, 390],
        style: { wall: '9a3d30', stone: 'cdc5b4', tiles: 'c98d3e', cover: 'tiles', lift: 1.1, ridge: 1, bands: '3d5c66', posts: 4.6, hall: 1 }, swap: { fb994d: 'c98d3e', '#fb994d': 'c98d3e' }, shapes: { hipped: 'wudian' }, usual: ['gabled', 0.34, 6.6],
    },
    eiffel: {
        name: 'Eiffel Tower', at: [48.85826, 2.2945], far: 6000, round: 150, keep: [69034127, 69034135, 69034179, 69034180], clear: [[-72, -72, 144, 0, 0, 144, -144, 0]], style: { wall: 'b5a88f', skin: 'stone' },
        masts: [{ c: '8a7455', turn: 46, rows: [[0, 624, 250, 0], [280, 470, 195, 5], [570, 352, 150, 5], [860, 268, 122, 5], [1155, 201, 100, 5], [1500, 152, 152, 6], [1950, 110, 110, 8], [2760, 86, 86, 14], [3000, 30, 30, 5], [3300, 12, 12, 5]],
            decks: [[570, 352, 40], [1150, 201, 50], [2760, 86, 40]], arches: [[60, 520, 370]], lights: [[570, 340], [1150, 195], [2760, 84]] }],
    },
    westminster: { name: 'Palace of Westminster', at: [51.49985, -0.12462], far: 3000, round: 260, whole: [1567699, 123557148, 367642689, 367642699, 367642700, 367642704], style: { wall: 'cdb98f', stone: 'cdb98f', tiles: '5f676b', cover: 'slate', skin: 'stone', face: 'classic' }, swap: { ddbb55: 'b3975a' },
        dials: [[1139769330, 1453248398, 1453248399, 1453248400], [1139769331, 1453248395, 1453248396, 1453248397], [1139769332, 1453248392, 1453248393, 1453248394], [1139769333, 1453248389, 1453248390, 1453248391]] },
    notredame: { name: 'Notre-Dame de Paris', model: 85, at: [48.8529729, 2.3499096], far: 3000 },
    taj: { name: 'Taj Mahal', model: 111, at: [27.1750077, 78.0420989], far: 3000 },
    sydney: { name: 'Sydney Opera House', model: 124, at: [-33.8571126, 151.2151244], far: 4000, grid: 1.1 },
    colosseum: { name: 'Colosseum', model: 125, at: [41.8902669, 12.4923463], far: 3000, grid: 0.55 },
    pisa: { name: 'Leaning Tower of Pisa', model: 112, at: [43.7230066, 10.3966324], far: 2500, grid: 0.1 },
    towerbridge: { name: 'Tower Bridge', model: 122, at: [51.5055426, -0.0753419], far: 4000, sink: 10.1, clear: [[-43, -42, 44, -18, 42, 102, -44, 18]] },
    empire: { name: 'Empire State Building', raw: 'esb', at: [40.74844, -73.98566], far: 6000, round: 75, whole: [34633854], style: { wall: 'cfc7b6', tiles: '8d8a82', skin: 'stone', face: 'grid' } },
    hagia: { name: 'Hagia Sophia', model: 135, at: [41.0085368, 28.9799727], far: 3000, grid: 0.6 },
    pyramid: { name: 'Louvre Pyramid', model: 95, at: [48.8610127, 2.3358526], far: 1500 },
    triomphe: { name: 'Arc de Triomphe', model: 80, at: [48.8737774, 2.2950373], far: 3000, grid: 0.12 },
    sacrecoeur: { name: 'Sacré-Cœur', model: 86, at: [48.8867725, 2.3430194], far: 3000, grid: 0.2 },
    brandenburg: { name: 'Brandenburg Gate', model: 123, at: [52.5162749, 13.3777025], far: 2500, grid: 0.12, cell: 1 },
    parthenon: { name: 'Parthenon', model: 126, at: [37.9715033, 23.7266176], far: 3000, grid: 0.15 },
    stonehenge: { name: 'Stonehenge', model: 130, at: [51.1788474, -1.8261473], far: 2000, cell: 1 },
    sagrada: { name: 'Sagrada Família', model: 131, at: [41.4035367, 2.1743377], far: 4000, grid: 0.7 },
    basil: { name: 'Saint Basil’s Cathedral', model: 132, at: [55.7524933, 37.6230884], far: 2500, grid: 0.4 },
    peter: { name: 'St Peter’s Basilica', model: 137, at: [41.902154, 12.4537301], far: 4000, grid: 0.7 },
    giza: { name: 'Great Pyramid of Giza', model: 107, at: [29.9791687, 31.1342125], far: 9000 },
    chrysler: { name: 'Chrysler Building', model: 116, at: [40.7516182, -73.9753613], far: 6000 },
};

/** What the models are made of, by the words of who made them: colour, geo/town.js MAT, and a wall's skin. */
const STUFF = [
    [/^dial$/, ['e6e0cf', 'lamp']], [/^dial's paint$/, ['22354f', 'plain']],
    [/sarsen/i, ['a39e92', 'plain']], [/pierres bleues/i, ['78807f', 'plain']], [/trencad/i, ['cdb98d', 'plain']], [/vert-de-gris/i, ['6f9a86', 'plain']], [/brique blanche/i, ['d6d1c4', 'skin', 'brick']], [/nirosta|inox/i, ['b4babf', 'plain']], [/fen[eê]tre|cadran/i, ['33424c', 'pane']], [/m[eé]tal/i, ['8a8a86', 'plain']],
    [/marbre de makrana/i, ['ece7dc', 'skin', 'tile']], [/marbre|carrare|pent[eé]lique/i, ['e4decf', 'skin', 'stone']], [/travertin/i, ['d2c3a3', 'skin', 'stone']], [/brique et tuf|tuf/i, ['b28f6c', 'skin', 'brick']], [/brique/i, ['a5654a', 'skin', 'brick']],
    [/plomb/i, ['87919a', 'seam']], [/toits|ardoise|zinc/i, ['5f6a72', 'slate']], [/tuiles de h/i, ['ece9e0', 'plain']], [/tuiles \(bandes/i, ['ddd8c8', 'plain']], [/tuile/i, ['a86a48', 'tiles']], [/dor[eé]|dorure|\bor\b/i, ['c9a03c', 'plain']], [/cuivre/i, ['6f9a86', 'seam']],
    [/verre et acier/i, ['9fb6c2', 'pane']], [/verre/i, ['33424c', 'pane']], [/peint en blanc/i, ['e6e6e0', 'plain']], [/peint en bleu/i, ['5f8fa8', 'plain']], [/acier|fonte|bronze|fer\b/i, ['5d5a54', 'plain']], [/bois/i, ['8a6a4a', 'plain']], [/enduit ocre/i, ['c98f78', 'skin', 'stucco']], [/enduit|pl[aâ]tre|stuc/i, ['ddd3bf', 'skin', 'stucco']],
    [/granit|b[eé]ton/i, ['b5a999', 'skin', 'concrete']], [/gr[eè]s/i, ['c0a57c', 'skin', 'stone']], [/pierre|calcaire|murs|stone/i, ['d3c8b0', 'skin', 'stone']],
];

/** A paint-box colour as weather leaves it. */
const calm = (c) => { const v = [0, 2, 4].map((i) => parseInt(c.slice(i, i + 2), 16)), g = (v[0] + v[1] + v[2]) / 3; return v.map((x) => Math.round(x + (g - x) * 0.22).toString(16).padStart(2, '0')).join(''); };
const DEG = Math.PI / 180, R = 6378137;
const metres = (v) => { const m = /^\s*(-?[\d.]+)\s*(m\b|ft|')?/.exec(String(v ?? '')); return m ? Number(m[1]) * (m[2] && m[2] !== 'm' ? 0.3048 : 1) : undefined; };
const hex = (v) => { const c = colourOf(String(v ?? '').trim()); return c ? c.map((x) => x.toString(16).padStart(2, '0')).join('') : ''; };
const mid = (r) => { let x = 0, y = 0; for (let i = 0; i < r.length; i += 2) { x += r[i]; y += r[i + 1]; } return [2 * x / r.length, 2 * y / r.length]; };
const inRing = (r, x, y) => { let c = false; for (let i = 0, j = r.length - 2; i < r.length; j = i, i += 2) if ((r[i + 1] > y) !== (r[j + 1] > y) && x < (r[j] - r[i]) * (y - r[i + 1]) / (r[j + 1] - r[i + 1]) + r[i]) c = !c; return c; };
const turn = (r) => { const q = []; for (let i = r.length - 2; i >= 0; i -= 2) q.push(r[i], r[i + 1]); return q; };
const area = (r) => { let a = 0; for (let i = 0, n = r.length; i < n; i += 2) a += r[i] * r[(i + 3) % n] - r[(i + 2) % n] * r[i + 1]; return a / 2; };
/** Decimetres, each corner as the way from the last. */
const packed = (r) => { const d = r.map((v) => Math.round(v * 10)); return d.map((v, i) => (i < 2 ? v : v - d[i - 2])); };

async function rawOf(id, { raw = id, at, round }) {
    const file = path.join(RAW, `${raw}.json`);
    if (!fs.existsSync(file)) {
        const a = `(around:${round},${at.join(',')})`, q = `[out:json][timeout:60];(wr${a}["building"];wr${a}["building:part"];);out body geom;`;
        const res = await fetch(OVERPASS, { method: 'POST', headers: { 'content-type': 'application/x-www-form-urlencoded', 'user-agent': 'landmark-extract/1' }, body: `data=${encodeURIComponent(q)}`, signal: AbortSignal.timeout(90000) });
        if (!res.ok) throw new Error(`${id}: HTTP ${res.status} from Overpass`);
        fs.mkdirSync(RAW, { recursive: true });
        fs.writeFileSync(file, await res.text());
    }
    return JSON.parse(fs.readFileSync(file, 'utf8'));
}

async function modelOf(n) {
    const file = path.join(RAW, `${n}.glb`);
    if (!fs.existsSync(file)) {
        const res = await fetch(`https://3dmr.eu/api/model/${n}`, { headers: { 'user-agent': 'landmark-extract/1' }, signal: AbortSignal.timeout(90000) });
        if (!res.ok) throw new Error(`model ${n}: HTTP ${res.status}`);
        fs.mkdirSync(RAW, { recursive: true });
        fs.writeFileSync(file, Buffer.from(await res.arrayBuffer()));
    }
    return fs.readFileSync(file);
}

/** A binary glTF's triangles by material: name → [[x, y, z] × 3, …], metres east, north and up. (Ours have Z up and millimetres under one turned root: what the nodes say is done.) */
function trianglesOf(b, sink = 0) {
    if (b.readUInt32LE(0) !== 0x46546c67) throw new Error('no glb');
    const n = b.readUInt32LE(12), j = JSON.parse(b.subarray(20, 20 + n).toString('utf8')), bin = b.subarray(28 + n), out = new Map();
    const read = (i) => {
        const a = j.accessors[i], v = j.bufferViews[a.bufferView], size = { SCALAR: 1, VEC3: 3 }[a.type], T = { 5121: [Uint8Array, 1, 'readUInt8'], 5123: [Uint16Array, 2, 'readUInt16LE'], 5125: [Uint32Array, 4, 'readUInt32LE'], 5126: [Float32Array, 4, 'readFloatLE'] }[a.componentType], step = v.byteStride ?? size * T[1], from = (v.byteOffset ?? 0) + (a.byteOffset ?? 0), r = new T[0](a.count * size);
        for (let k = 0; k < a.count; k++) for (let c = 0; c < size; c++) r[k * size + c] = bin[T[2]](from + k * step + c * T[1]);
        return r;
    };
    const mul = (p, q) => { const r = new Array(16).fill(0); for (let c = 0; c < 4; c++) for (let w = 0; w < 4; w++) for (let k = 0; k < 4; k++) r[4 * c + w] += p[4 * k + w] * q[4 * c + k]; return r; };
    const own = ({ matrix, translation: t = [0, 0, 0], rotation: [x, y, z, w] = [0, 0, 0, 1], scale: [a, b2, c] = [1, 1, 1] }) => matrix ?? [(1 - 2 * (y * y + z * z)) * a, 2 * (x * y + z * w) * a, 2 * (x * z - y * w) * a, 0, 2 * (x * y - z * w) * b2, (1 - 2 * (x * x + z * z)) * b2, 2 * (y * z + x * w) * b2, 0, 2 * (x * z + y * w) * c, 2 * (y * z - x * w) * c, (1 - 2 * (x * x + y * y)) * c, 0, ...t, 1];
    const walk = (i, up) => {
        const node = j.nodes[i], m = mul(up, own(node));
        for (const p of node.mesh === undefined ? [] : j.meshes[node.mesh].primitives) {
            const pos = read(p.attributes.POSITION), idx = p.indices === undefined ? pos.map((_, k) => k).subarray(0, pos.length / 3) : read(p.indices), name = j.materials?.[p.material]?.name ?? '', list = out.get(name) ?? out.set(name, []).get(name);
            const at = (k) => { const [x, y, z] = pos.subarray(3 * k, 3 * k + 3), q = [0, 1, 2].map((r) => m[r] * x + m[4 + r] * y + m[8 + r] * z + m[12 + r]); return [q[0], -q[2], q[1] - sink]; };       // (glTF: Y up, Z south)
            for (let k = 0; k + 2 < idx.length; k += 3) list.push([at(idx[k]), at(idx[k + 1]), at(idx[k + 2])]);
        }
        for (const c of node.children ?? []) walk(c, m);
    };
    for (const i of j.scenes[j.scene ?? 0].nodes) walk(i, [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1]);
    return out;
}
const UNIT = 0.05;
/** Its triangles for a file: [look, x, y, z (each point in UNIT m as the way from the last), corners (each as how far back from the newest it is, 0: a new one)]. */
function meshes(id, L, shapes) {
    const grid = L.grid ?? 0.05, looks = [], out = [];
    let tris = 0;
    for (const [name, list] of shapes) {
        const tint = /#([0-9a-f]{6})/i.exec(name)?.[1].toLowerCase(), stuff = tint ? [calm(tint), 'plain'] : STUFF.find(([re]) => re.test(name))?.[1];
        if (!stuff) throw new Error(`${id}: what is '${name}'?`);
        // (Points of one cell are one, in the middle of those that are in it; two sheets a hand apart may touch then, which nobody sees from the street.)
        const cells = new Map(), pts = [], seen = new Set(), idx = [], of = (p) => { const key = p.map((v) => Math.round(v / grid)).join(); let c = cells.get(key); if (c === undefined) { cells.set(key, c = pts.length); pts.push([0, 0, 0, 0]); } const q = pts[c]; for (let i = 0; i < 3; i++) q[i] += p[i]; q[3]++; return c; };
        for (const t of list) {
            if (Math.max(t[0][2], t[1][2], t[2][2]) < (L.sink ? -4 : -0.3)) continue;      // (what is under the ground; a bridge's piers stand in the river)
            const [a, b, c] = t.map(of), key = [a, b, c].sort((p, q) => p - q).join();
            if (a === b || b === c || a === c || seen.has(`${key}/${a < b === b < c}`)) continue;
            seen.add(`${key}/${a < b === b < c}`);
            idx.push(a, b, c);
        }
        if (!idx.length) continue;
        // Neighbours one after the other, points in the order they come up: small numbers, which pack well.
        const T = Array.from({ length: idx.length / 3 }, (_, k) => idx.slice(3 * k, 3 * k + 3)), at = new Map(), order = [], corners = [], left = new Set(T.keys()), by = pts.map(() => []);
        T.forEach((t, k) => t.forEach((v) => by[v].push(k)));
        const visit = (first) => { const todo = [first]; while (todo.length) { const k = todo.pop(); if (!left.delete(k)) continue; for (const v of T[k]) { if (!at.has(v)) { at.set(v, order.length); order.push(v); corners.push(0); } else corners.push(order.length - at.get(v)); } for (const v of T[k]) for (const q of by[v]) if (left.has(q)) todo.push(q); } };
        while (left.size) visit(left.values().next().value);
        const axis = (i) => { let was = 0; return order.map((v) => { const q = Math.round(pts[v][i] / pts[v][3] / UNIT), d = q - was; was = q; return d; }); };
        let l = looks.findIndex((q) => JSON.stringify(q) === JSON.stringify(stuff));
        if (l < 0) l = looks.push(stuff) - 1;
        out.push([l, axis(0), axis(1), axis(2), corners]);
        tris += idx.length / 3;
    }
    return { looks, meshes: out, tris };
}

/**
 * Where a model stands and how high it is: [x, y, wide, deep, from, to], …, boxes of whole cells (counted in cells from `at`) and metres. `from` is 0 where one cannot walk: its walls, and
 * what they enclose; under an arch it is the height of the arch.
 */
function blocksOf(glb, CELL, sink) {
    const cells = new Map(), put = (x, y, z) => { const k = `${Math.floor(x / CELL)},${Math.floor(y / CELL)}`, c = cells.get(k) ?? cells.set(k, { lo: Infinity, hi: 0, wall: false }).get(k); c.lo = Math.min(c.lo, z); c.hi = Math.max(c.hi, z); if (z > 0.25 && z < 2.4) c.wall = true; };
    for (const list of trianglesOf(glb, sink).values()) for (const [a, b, c] of list) {
        const long = Math.max(Math.hypot(b[0] - a[0], b[1] - a[1], b[2] - a[2]), Math.hypot(c[0] - a[0], c[1] - a[1], c[2] - a[2]), Math.hypot(c[0] - b[0], c[1] - b[1], c[2] - b[2])), n = Math.min(400, Math.ceil(long / (0.4 * CELL)));
        for (let i = 0; i <= n; i++) for (let j = 0; j <= n - i; j++) { const [x, y, z] = [0, 1, 2].map((q) => a[q] + (b[q] - a[q]) * i / n + (c[q] - a[q]) * j / n); if (z > 0.25) put(x, y, z); }
    }
    const at = [...cells.keys()].map((k) => k.split(',').map(Number)), x0 = Math.min(...at.map((p) => p[0])) - 1, y0 = Math.min(...at.map((p) => p[1])) - 1, w = Math.max(...at.map((p) => p[0])) - x0 + 2, h = Math.max(...at.map((p) => p[1])) - y0 + 2;
    // What one cannot reach from outside is taken too.
    const open = new Uint8Array(w * h), todo = [0], cell = (x, y) => cells.get(`${x + x0},${y + y0}`);
    while (todo.length) { const i = todo.pop(), x = i % w, y = (i - x) / w; if (open[i] || cell(x, y)?.wall) continue; open[i] = 1; if (x) todo.push(i - 1); if (x < w - 1) todo.push(i + 1); if (y) todo.push(i - w); if (y < h - 1) todo.push(i + w); }
    const kind = new Int32Array(w * h).fill(-1), step = 3;
    for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) { const c = cell(x, y), i = y * w + x; if (!c && open[i]) continue; const to = Math.max(step, Math.ceil((c?.hi ?? 3) / step) * step), from = open[i] ? Math.floor(c.lo / step) * step : 0; if (open[i] && c.lo < 2.4) kind[i] = to * 1000; else if (to > from) kind[i] = to * 1000 + from; }
    const out = [];
    for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
        const k = kind[y * w + x];
        if (k < 0) continue;
        let e = x, d = y;
        while (e + 1 < w && kind[y * w + e + 1] === k) e++;
        for (let row = true; row && d + 1 < h;) { for (let q = x; q <= e && row; q++) row = kind[(d + 1) * w + q] === k; if (row) d++; }
        for (let r = y; r <= d; r++) for (let q = x; q <= e; q++) kind[r * w + q] = -1;
        out.push([x + x0, y + y0, e - x + 1, d - y + 1, k % 1000, Math.floor(k / 1000)]);
    }
    return out;
}

/** Ways with common ends as closed rings. */
function joined(ways) {
    const out = [], left = ways.map((w) => w.slice()), same = (p, q) => p.lat === q.lat && p.lon === q.lon;
    while (left.length) {
        let r = left.pop();
        for (let i = 0; i < left.length;) {
            const w = left[i], e = r.at(-1);
            if (same(e, w[0])) r = r.concat(w.slice(1)); else if (same(e, w.at(-1))) r = r.concat(w.slice().reverse().slice(1)); else { i++; continue; }
            left.splice(i, 1);
            i = 0;
        }
        out.push(r);
    }
    return out;
}

/** A tower clock's faces: glass lit from within, a painted rim, twelve hours, two hands at eight minutes past ten. `items`: the map's parts, of which each face's plan says where it hangs. */
function dialsOf(id, L, items) {
    const glass = [], paint = [], faces = L.dials.map(([d]) => items.find((b) => b.id === d)), hub = faces.map((b) => mid(b.o)).reduce((a, m) => a.map((v, i) => v + m[i] / faces.length), [0, 0]);
    for (const { o, t } of faces) {
        const [ax, ay] = [0, 1, 2, 3].map((i) => [o[(2 * i + 2) % 8] - o[2 * i], o[(2 * i + 3) % 8] - o[2 * i + 1]]).sort((a, b) => Math.hypot(...b) - Math.hypot(...a))[0], l = Math.hypot(ax, ay), [cx, cy] = mid(o), side = Math.sign((cx - hub[0]) * ay - (cy - hub[1]) * ax), nx = side * ay / l, ny = -side * ax / l, z = (metres(t.min_height) + metres(t.height)) / 2, R0 = l / 2;
        // (a to the right as one looks at it, b up, `out` before the wall.)
        const at = (a, b, out) => [cx - ny * a + nx * out, cy + nx * a + ny * out, z + b], round = (r, k, n) => [r * Math.sin(k / n * 2 * Math.PI), r * Math.cos(k / n * 2 * Math.PI)], N = 36;
        const quad = (list, out, ...p) => { const q = p.map(([a, b]) => at(a, b, out)); list.push([q[0], q[2], q[1]], [q[0], q[3], q[2]]); }, bar = (k, n, r0, r1, w, out) => { const [s, c] = round(1, k, n), P = (r, v) => [s * r + c * v, c * r - s * v]; quad(paint, out, P(r0, -w), P(r1, -w * 0.7), P(r1, w * 0.7), P(r0, w)); };
        for (let k = 0; k < N; k++) { glass.push([at(0, 0, 0.2), at(...round(R0 * 0.97, k + 1, N), 0.2), at(...round(R0 * 0.97, k, N), 0.2)]); quad(paint, 0.3, round(R0 * 0.91, k, N), round(R0, k, N), round(R0, k + 1, N), round(R0 * 0.91, k + 1, N)); }
        for (let k = 0; k < 12; k++) bar(k, 12, R0 * 0.70, R0 * 0.86, 0.09, 0.3);
        bar(10 + 8 / 60, 12, -0.5, R0 * 0.52, 0.17, 0.4); bar(8, 60, -0.7, R0 * 0.82, 0.12, 0.45);
    }
    const { looks, meshes: m } = meshes(id, L, new Map([['dial', glass], ["dial's paint", paint]]));
    return { stuff: looks, meshes: m, cell: 2, blocks: [] };
}

const SHAPES = new Set('gabled hipped pyramidal dome onion skillion barrel gambrel mansard cone xieshan wudian'.split(' ')), SAME = { round: 'barrel', 'half-hipped': 'xieshan', 'side_hipped': 'xieshan', conical: 'cone', circular: 'dome' };

function build(id, L, json) {
    const k = Math.cos(L.at[0] * DEG), merc = (a) => Math.log(Math.tan(Math.PI / 4 + a * DEG / 2)) * R, y0 = merc(L.at[0]), lx = (p) => (p.lon - L.at[1]) * DEG * R * k, ly = (p) => (merc(p.lat) - y0) * k;
    const ringOf = (g) => { let r = g.flatMap((p) => [lx(p), ly(p)]); if (Math.hypot(r[0] - r.at(-2), r[1] - r.at(-1)) < 0.01) r = r.slice(0, -2); r = r.filter((_, i) => { const a = i - (i % 2), b = (a + r.length - 2) % r.length; return Math.hypot(r[a] - r[b], r[a + 1] - r[b + 1]) > 0.06; }); return area(r) < 0 ? turn(r) : r; };
    const items = [];
    for (const e of json?.elements ?? []) {
        const t = e.tags ?? {}, of = (role) => joined((e.members ?? []).filter((m) => m.role === role && m.geometry).map((m) => m.geometry));
        if (L.drop?.includes(e.id) || (L.keep && !L.keep.includes(e.id)) || !(t.building || t['building:part']) || t['building:part'] === 'no' && !t.building) continue;
        const outer = e.type === 'way' ? (e.geometry?.length > 3 ? [e.geometry] : []) : of('outer'), inner = e.type === 'relation' && outer.length === 1 ? of('inner').map((g) => turn(ringOf(g))) : [];
        for (const g of outer) { const o = ringOf(g); if (o.length >= 6) items.push({ id: e.id, t, part: !!t['building:part'] && t['building:part'] !== 'no', o, inner }); }
    }
    const wholes = items.filter((b) => L.whole?.includes(b.id));
    if (L.whole && wholes.length < L.whole.length) throw new Error(`${id}: an outline is missing`);
    const within = L.whole ? ({ o }) => wholes.some((h) => inRing(h.o, ...mid(o)) || h.o === o) : L.box ? ({ o }) => { const [x, y] = mid(o); return x > L.box[0] && x < L.box[2] && y > L.box[1] && y < L.box[3]; } : () => true;
    // A whole that is drawn in parts is not drawn itself.
    const clock = new Set((L.dials ?? []).flat()), shown = items.filter((b) => !clock.has(b.id) && within(b) && (b.part || !items.some((p) => p.part && inRing(b.o, ...mid(p.o))))).map(({ t, o, inner }, i) => {
        const levels = metres(t['building:levels']);
        let h = metres(t.height) ?? (levels !== undefined ? (levels + (metres(t['roof:levels']) ?? 0)) * 3.6 : 6);
        const min = Math.min(metres(t.min_height) ?? (metres(t['building:min_level']) ?? 0) * 3.6, h - 0.2);
        let shape = SAME[t['roof:shape']] ?? t['roof:shape'] ?? 'flat', rise = metres(t['roof:height']);
        shape = L.shapes?.[shape] ?? shape;
        if (!SHAPES.has(shape)) shape = 'flat';
        if (shape !== 'flat' && rise === undefined) {
            const a = metres(t['roof:angle']), xs = o.filter((_, q) => !(q % 2)), ys = o.filter((_, q) => q % 2), small = Math.min(Math.max(...xs) - Math.min(...xs), Math.max(...ys) - Math.min(...ys));
            rise = a ? Math.tan(a * DEG) * small / (shape === 'skillion' ? 1 : 2) : Math.min(0.4 * (h - min), 4);
        }
        rise = shape === 'flat' ? 0 : Math.min(rise, h - min);
        if (L.usual && !t['roof:shape'] && !t.height && levels === undefined && !t['building:part'] && !inner.length) {
            let least = Infinity;
            for (let q = 0; q < o.length; q += 2) { const p2 = (q + 2) % o.length, a1 = Math.atan2(o[p2 + 1] - o[q + 1], o[p2] - o[q]), v = []; for (let w = 0; w < o.length; w += 2) v.push(o[w + 1] * Math.cos(a1) - o[w] * Math.sin(a1)); least = Math.min(least, Math.max(...v) - Math.min(...v)); }
            if (Math.abs(area(o)) > 24 && least > 3 && least < 16) { [shape] = L.usual; rise = L.usual[1] * least; h = Math.max(h, L.usual[2] + rise * 0.4); }
        }
        const say = (v) => { const c = hex(v); return L.swap?.[c] ?? c; };
        return { rings: [o, ...inner], min, h: h - rise, rise, shape, ax: 0, ay: 0, seed: i, colour: '', known: true,
            look: [say(t['building:colour'] ?? t['building:color']), t['building:material'] ?? '', say(t['roof:colour'] ?? t['roof:color']), t['roof:material'] ?? ''], dir: shape === 'skillion' ? Math.round(metres(t['roof:direction']) ?? 0) : t['roof:orientation'] === 'across' ? 1 : 0 };
    });
    // What stands in another goes, or begins on its roof (js/geo/parts.js); done here once, with the walls alone: roofs are no walls.
    // `h` are their eaves; a roof that sits on another part has no walls of its own.
    const gone = new Set(), looks = [], nests = nestsOf(shown);
    for (const [c, d] of nests) if (!gone.has(d) && !gone.has(c) && c.min >= d.min - 0.1 && c.h + c.rise <= d.h + (c.rise ? 0 : 0.05) && !(nests.some(([p, q]) => p === d && q === c) && c.seed < d.seed && d.h + d.rise <= c.h + 0.05)) gone.add(c);
    for (const [c, d] of nests) if (!gone.has(c) && !gone.has(d) && c.min < d.h && c.h + c.rise > d.h) c.min = Math.min(Math.max(c.min, d.h - 0.1), c.h);
    const parts = untangle(shown.filter((b) => !gone.has(b)), [], inset);
    const rows = parts.map((b) => {
        const key = JSON.stringify(b.look);
        let l = looks.findIndex((q) => JSON.stringify(q) === key);
        if (l < 0) l = looks.push(b.look) - 1;
        return [l, b.rise ? b.shape : 0, Math.round(b.min * 10), Math.round((b.h + b.rise) * 10), Math.round(b.rise * 10), b.dir, ...b.rings.map(packed)];
    });
    const [w, s, e, n] = L.box ?? [], clear = L.clear ?? (L.box ? [[w, s, e, s, e, n, w, n]] : wholes.map((b) => b.o));
    return { v: 1, id, name: L.name, at: L.at, credit: '© OpenStreetMap contributors, ODbL 1.0', ...(json?.osm3s?.timestamp_osm_base && { of: json.osm3s.timestamp_osm_base.slice(0, 10) }), style: L.style ?? {}, clear: L.clear ? L.clear.map((r) => r.map((v) => v * 10)) : clear.map(packed), looks, parts: rows, ...(L.masts && { masts: L.masts }), ...(L.dials && dialsOf(id, L, items)) };
}

/** A landmark from a model: its triangles, and where it stands. */
function model(id, L, glb) {
    const { looks, meshes: m, tris } = meshes(id, L, trianglesOf(glb, L.sink));
    return { file: { v: 1, id, name: L.name, at: L.at, credit: `3dmr.eu ${L.model}, CC0 1.0; after OpenStreetMap, © OpenStreetMap contributors`, clear: (L.clear ?? []).map((r) => r.map((v) => v * 10)), looks: [], parts: [], stuff: looks, meshes: m, cell: L.cell ?? 2, blocks: blocksOf(glb, L.cell ?? 2, L.sink) }, tris };
}

const only = process.argv.slice(2);
fs.mkdirSync(OUT, { recursive: true });
for (const [id, L] of Object.entries(LANDMARKS)) {
    if (only.length && !only.includes(id)) continue;
    const made = L.model ? model(id, L, await modelOf(L.model)) : { file: build(id, L, L.round ? await rawOf(id, L) : null) }, { file } = made, text = JSON.stringify(file), shapes = {};
    for (const p of file.parts) shapes[p[1] || 'flat'] = (shapes[p[1] || 'flat'] ?? 0) + 1;
    fs.writeFileSync(path.join(OUT, `${id}.json`), `${text}\n`);
    console.log(`${id}: ${made.tris ? `${made.tris} triangles, ${file.blocks.length} blocks` : `${file.parts.length} parts`}, ${(text.length / 1000).toFixed(1)} kB (${(zlib.gzipSync(text).length / 1000).toFixed(1)} gzipped)`, JSON.stringify(shapes));
}
fs.writeFileSync(path.join(OUT, 'index.json'), `${JSON.stringify({ v: 1, rows: Object.entries(LANDMARKS).map(([id, L]) => [id, ...L.at, L.far]) })}\n`);
