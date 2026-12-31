/**
 * Where a person can stand round the viewer, and what is in the way of a look there: the map geo/stepping.js reads on the main thread when
 * somebody points at the ground. Made with the site, from what it is made of: outlines, streets, water, what the town and the plants put up.
 *
 * Pure (worker, Node).
 * @module geo/open-ground
 */
import { NOWHERE, gridOf } from './anchor.js';
import { LOW } from './town.js';

/** Cells across and their size (m, of the map: they lie on it, so that a spot is as open from one place as from the next): some 105 m each way, in 992 KB. */
export const OPEN_N = 332, OPEN_M = 0.64;
/** Every so many cells the ground is asked for its height: it is smooth, and its mesh no finer. */
const Q = 4;
/** Steeper than this (rise by run) nobody stands. */
const STEEP = 0.9;
/** How near (m) one comes to a thing, a wall. How far from the water's edge one stays, on a wall or bank and on the sand waves run up. */
const ARM = 0.4, EDGE = 0.8, SURF = 9;
/** A yard with houses all round it and no way on the map that leads in is shut, unless it is as large (m²) as a square. */
const YARD = 2500;

/**
 * @param {{map:object, coast:object|null, z0:number, town:object|null, stems?:number[], lamps:ArrayLike<number>, arm:number, ground:(x:number, y:number) => number, fill:Function}} o
 *   `map`: readMap's, its houses dressed; `coast`: geo/surf.js; `town`: buildTown's (`props`, `parked`, `walls`, `hung`); `stems`: buildFlora's; `ground`: the drawn surface; `fill`: geo/scenery.js fillRings; `w`: the frame's anchor;
 *   `deck` (x, y): how high a pier's deck lies there, or null; `over`: what hangs over the ground (geo/works.js): outline, underside, top
 * @returns {{n:number, cell:number, u:number, v:number, z:Float32Array, top:Float32Array, ok:Uint8Array, hang:Float32Array}} n² cells about the viewer, who is at column `u`, row `v` (row 0 in the south). `z`: the ground (water: its
 *   surface); `top`: how high what stands there blocks the sight, z where nothing does (crowns do not: one sees the ground under them); `ok`: 1 where one can stand. Where something hangs over
 *   open ground (a gateway, a house on stilts) `top` is z − 1 − k, and `hang[2k]`, `hang[2k + 1]` are its underside and its top
 */
export function openGround({ map, coast, z0, town, stems = [], lamps, arm, ground, fill: fillAt, w = NOWHERE, sunk = null, deck = null, over = [] }) {
    const n = OPEN_N, N = n * n, { cell, u: U, v: V } = gridOf(w, n, OPEN_M), half = n / 2, fill = (r, visit) => fillAt(r, n, cell, visit, U, V), z = new Float32Array(N), top = new Float32Array(N), ok = new Uint8Array(N).fill(1), hang = [];
    // The ground, its slope and the sea's edge, on a coarser grid and even between.
    const m = n / Q + 1, H = new Float32Array(m * m), wet = coast ? new Float32Array(m * m) : null;
    for (let j = 0, o = 0; j < m; j++) for (let i = 0; i < m; i++, o++) {
        const x = (Q * i + 0.5 - U) * cell, y = (Q * j + 0.5 - V) * cell;
        H[o] = ground(x, y);
        if (!coast) continue;
        const d = coast.at(x, y);
        wet[o] = d + EDGE + SURF * Math.max(coast.sandAt(x, y), 0) * Math.min(1, 2 * coast.open(x, y));
        if (d > 0) H[o] = Math.max(H[o], coast.level - z0);
    }
    /** The coarse grid's square at (i, j), cell by cell: visit(index, value there). */
    const spread = (a, i, j, visit) => {
        const o = j * m + i, p = a[o], q = a[o + 1] - p, r = a[o + m] - p, s = a[o + m + 1] - p - q - r;
        for (let v = 0, k = (j * n + i) * Q; v < Q; v++, k += n) for (let u = 0; u < Q; u++) visit(k + u, p + (q * u + (r + s * u / Q) * v) / Q);
    };
    for (let j = 0; j < m - 1; j++) for (let i = 0; i < m - 1; i++) {
        const o = j * m + i, dx = H[o + 1] - H[o], dy = H[o + m] - H[o], steep = dx * dx + dy * dy > (STEEP * Q * cell) ** 2;
        spread(H, i, j, (k, h) => { z[k] = h; if (steep) ok[k] = 0; });
    }
    // A carriageway lies a kerb lower, calm water behind its quay (geo/sunk.js): cell by cell, for these are steps.
    if (sunk) for (let j = 0, k = 0; j < n; j++) for (let i = 0; i < n; i++, k++) z[k] = sunk.low((i + 0.5 - U) * cell, (j + 0.5 - V) * cell, z[k]);
    top.set(z);
    // Water; but whatever way the map leads over it is ground: bridges, piers, quays. (Not over the sea, where only what is paved stands above the waves.)
    const way = new Uint8Array(N), solid = new Uint8Array(N);
    for (const q of map.roads) fill(q.rings, (i) => { way[i] = 1; });
    for (const w of map.water) fill(w, (i) => { if (!way[i]) ok[i] = 0; });
    if (coast) for (let j = 0; j < m - 1; j++) for (let i = 0; i < m - 1; i++) if (Math.max(wet[j * m + i], wet[j * m + i + 1], wet[(j + 1) * m + i], wet[(j + 1) * m + i + 1]) > 0) spread(wet, i, j, (k, w) => { if (w > 0) ok[k] = 0; });
    // One stands on a pier, whatever is under it.
    if (deck) for (let j = 0, k = 0; j < n; j++) for (let i = 0; i < n; i++, k++) { const h = deck((i + 0.5 - U) * cell, (j + 0.5 - V) * cell); if (h !== null && h > z[k] - 0.3) { z[k] = top[k] = h; ok[k] = 1; way[k] = 1; } }
    // Under a viaduct one walks.
    for (const q of over) { const k = hang.length / 2; hang.push(q.under, q.top); fill(q.ring, (i) => { if (top[i] === z[i] && q.under > z[i] + LOW) top[i] = z[i] - 1 - k; }); }
    // Houses, and what hangs in the air.
    for (const b of map.buildings) {
        if (b.near > 1.5 * half * cell) continue;
        if (b.min > LOW) {
            const k = hang.length / 2;
            hang.push(b.top - b.h + b.min, b.top);
            // (Under a balcony nobody steps; under the vault of the Arc de Triomphe one does.)
            const vault = b.ghost && b.min > 3.5;
            fill(b.rings, (i) => { if (!vault) ok[i] = 0; if (top[i] <= z[i]) top[i] = z[i] - 1 - k; });
        }
    }
    // (Over a pitched roof's eaves one sees the ground behind: over a box it is as high as its slopes; any other is a block up to the middle of its slope, but for the outermost cells.)
    const whose = new Int32Array(N);
    map.buildings.forEach((b, k) => {
        if (b.near > 1.5 * half * cell || b.min > LOW) return;
        const pitched = b.eaves < b.top && b.roof !== 'flat', high = pitched ? (b.eaves + b.top) / 2 : b.top;
        fill(b.rings, (i) => { solid[i] = 1; ok[i] = 0; whose[i] = k + 1; if (!pitched && top[i] < high) top[i] = high; });
        if (pitched && b.box && b.base[0].length === 8 && b.pitch) {
            // Its slopes: a x + b y + c is how far in from the eaves, times the pitch.
            const [r] = b.base, S = [0, 1, 2, 3].flatMap((e) => { if (!(b.runs[0][e] ?? b.runs[0])) return []; const x = r[2 * e], y = r[2 * e + 1], q = (2 * e + 2) % 8, X = r[q] - x, Y = r[q + 1] - y, l = b.pitch / Math.hypot(X, Y); return [[-Y * l, X * l, (x * Y - y * X) * l]]; });
            fill(b.rings, (i) => { const x = (i % n + 0.5 - U) * cell, y = (Math.floor(i / n) + 0.5 - V) * cell; let h = b.top - b.eaves; for (const [p, q, c] of S) h = Math.min(h, p * x + q * y + c); h = b.eaves + Math.max(h, 0); if (top[i] < h) top[i] = h; });
        } else if (pitched) fill(b.rings, (i) => { const h = whose[i - 1] === k + 1 && whose[i + 1] === k + 1 && whose[i - n] === k + 1 && whose[i + n] === k + 1 ? high : b.eaves; if (top[i] < h) top[i] = h; });
    });
    shutYards(solid, way, ok, n, cell);
    // (Half a metre from the walls: the cells next to theirs.)
    for (let k = n + 1; k < N - n - 1; k++) if (!solid[k] && ok[k] && (solid[k - 1] | solid[k + 1] | solid[k - n] | solid[k + n] | solid[k - n - 1] | solid[k - n + 1] | solid[k + n - 1] | solid[k + n + 1])) ok[k] = 0;
    // What the town and the plants have put up.
    const near = (x, y, x2, y2, r, visit) => {
        if (Math.min(Math.abs(x), Math.abs(x2)) - r > half * cell || Math.min(Math.abs(y), Math.abs(y2)) - r > half * cell) return;
        const l2 = (x2 - x) ** 2 + (y2 - y) ** 2 || 1, lo = (a, b, o) => Math.max(0, Math.ceil((Math.min(a, b) - r) / cell + o - 0.5)), hi = (a, b, o) => Math.min(n - 1, Math.floor((Math.max(a, b) + r) / cell + o - 0.5));
        for (let j = lo(y, y2, V), j1 = hi(y, y2, V); j <= j1; j++) for (let i = lo(x, x2, U), i1 = hi(x, x2, U); i <= i1; i++) {
            const X = (i + 0.5 - U) * cell, Y = (j + 0.5 - V) * cell, t = Math.min(1, Math.max(0, ((X - x) * (x2 - x) + (Y - y) * (y2 - y)) / l2)), d = Math.hypot(X - x - (x2 - x) * t, Y - y - (y2 - y) * t);
            if (d < r) visit(j * n + i, d);
        }
    }, bar = (k) => { ok[k] = 0; };
    const { props = [], parked = [], walls = [], hung = [] } = town ?? {};
    for (let i = 0; i < hung.length; i += 7) { const under = hung[i + 5] - LOW, over = hung[i + 6] - 0.2; near(hung[i], hung[i + 1], hung[i + 2], hung[i + 3], hung[i + 4] + 0.3, (k) => { if (z[k] > under && z[k] < over) ok[k] = 0; }); }
    for (let i = 0; i < props.length; i += 3) near(props[i], props[i + 1], props[i], props[i + 1], props[i + 2] + ARM, bar);
    for (let i = 0; i < parked.length; i += 3) near(parked[i], parked[i + 1], parked[i], parked[i + 1], parked[i + 2] + ARM, bar);
    for (let i = 0; i < stems.length; i += 3) near(stems[i], stems[i + 1], stems[i], stems[i + 1], stems[i + 2], bar);
    for (let i = 0; i < lamps.length; i += 4) {
        const a = lamps[i + 3] * 2 * Math.PI, x = lamps[i] - Math.cos(a) * arm, y = lamps[i + 1] - Math.sin(a) * arm;
        near(x, y, x, y, 0.1 + ARM, bar);
    }
    for (let i = 0; i < walls.length; i += 7) {
        const [x, y, x2, y2, w, high, open] = walls.slice(i, i + 7);
        near(x, y, x2, y2, w + 0.6, (k, d) => { ok[k] = 0; if (!open && d < w + cell / 2 && top[k] >= z[k]) top[k] = Math.max(top[k], high); });
    }
    return { n, cell, u: U, v: V, z, top, ok, hang: Float32Array.from(hang) };
}

/** Takes the yards nobody could walk into off the map. */
function shutYards(solid, way, ok, n, cell) {
    const seen = solid.slice(), todo = new Int32Array(n * n), most = YARD / (cell * cell);
    const flood = (from) => {
        let a = 0, b = 0, open = false;
        todo[b++] = from;
        seen[from] = 1;
        while (a < b) {
            const k = todo[a++], x = k % n, y = (k - x) / n;
            if (way[k] || x === 0 || y === 0 || x === n - 1 || y === n - 1) open = true;
            if (x > 0 && !seen[k - 1]) { seen[k - 1] = 1; todo[b++] = k - 1; }
            if (x < n - 1 && !seen[k + 1]) { seen[k + 1] = 1; todo[b++] = k + 1; }
            if (y > 0 && !seen[k - n]) { seen[k - n] = 1; todo[b++] = k - n; }
            if (y < n - 1 && !seen[k + n]) { seen[k + n] = 1; todo[b++] = k + n; }
        }
        return open || b > most ? 0 : b;
    };
    const mid = (n >> 1) * n + (n >> 1);
    if (!seen[mid]) flood(mid);                              // (the one the viewer is in is his)
    for (let k = 0; k < n * n; k++) if (!seen[k]) for (let i = flood(k) - 1; i >= 0; i--) ok[todo[i]] = 0;
}
