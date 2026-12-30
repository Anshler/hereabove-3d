/**
 * What lies lower than the ground: the carriageways of a town between their kerbs, and calm water behind its quays and banks. The map gives neither
 * height; how high a kerb is and what a quay is built of goes by region, by how much of a town it is and by the kind of water.
 *
 * The terrain's mesh knows nothing of it: a cut along its triangles would have saw teeth. The shader leaves out of the ground what is sunk, pixel by pixel, by the
 * ground's own painted cover (TERRAIN_FRAG), a second sheet of the same mesh lies as much lower and shows only that, and along the line between the two, taken
 * from the same map (contours), run kerb stones, walls and banks. So whatever stands on a pavement stays where it was.
 *
 * Pure (worker, Node).
 * @module geo/sunk
 */
import { hash, NOWHERE, gridOf } from './anchor.js';
import { spanSteps, spansOf } from './bridges.js';
import { SQUARE } from './ground-lod.js';
import { MAT, SKIN } from './town.js';

const TAU = 2 * Math.PI, clamp = (x, a, b) => Math.min(b, Math.max(a, x));
const smooth = (a, b, x) => { const t = clamp((x - a) / (b - a), 0, 1); return t * t * (3 - 2 * t); };
/** So far (m) off one sees how a wall is laid; its colour does farther on, and costs less. */
export const BOND = 95;
/** Added to a skin, or a plain face's number: nobody sees that from behind, or if, it is dark (TOWN_FRAG). */
export const LONE = 64, ALONE = 6;
/** Deeper (m) than that nobody leaves a quay without a railing. */
const FALL = 2.6;
/** So far (m) from the middle kerbs go, running out over the last of it; so do walls beside water of which nobody knows how low it lies. */
export const KERB_M = 61, QUAY_M = 224;
/**
 * So far (m) goes the water whose height is known (geo/lay.js), level as it lies, with its walls and the bridges over it; a wall ends it there. (It used to climb to the ground's height from 172 m on: seen from above, a river
 * went up to its bridges like a ramp.) Past `RIM` m from the middle, along either axis, the shader goes over from the near map to the far one: scenery.glsl.js nearK.
 */
export const WATER_M = 400;
/** So far (m) a street lies a whole kerb lower (kerbLeft), and is drawn of the simplified ground's triangles. */
const EVEN = 47;
/** So far (m) the water's sheet has a quarter of the spokes it has farther out. */
const INNER = 90;
const RIM = [0.42 * 512, 0.49 * 512], nearBy = (x, y) => { const m = Math.max(Math.abs(x), Math.abs(y)); return m <= RIM[0] ? 1 : m >= RIM[1] ? 0 : 1 - smooth(RIM[0], RIM[1], m); };
export const kerbLeft = (r) => 1 - smooth(48, 59, r), quayLeft = (r) => 1 - smooth(172, 220, r);

const { concrete, stone, brick } = SKIN, grey = [92, 98, 104];
/** A region's kerb: how high and wide (m), its stone, whether side streets have one, the paint on it by turns. */
const KERB = {
    world: [0.13, 0.18, [176, 174, 168], 1], france: [0.12, 0.30, [182, 178, 170], 1], britain: [0.11, 0.30, [170, 167, 162], 1], mediterranean: [0.12, 0.28, [194, 186, 170], 0], aegean: [0.13, 0.24, [226, 223, 214], 0], maghreb: [0.16, 0.20, [190, 182, 166], 0],
    alps: [0.10, 0.22, [158, 158, 156], 0], north: [0.10, 0.18, [168, 166, 162], 1], iceland: [0.12, 0.16, [170, 170, 166], 1], america: [0.15, 0.16, [188, 184, 174], 1], latin: [0.18, 0.18, [184, 178, 166], 1, [206, 180, 104]], japan: [0.14, 0.18, [184, 182, 176], 0],
    korea: [0.15, 0.20, [178, 176, 172], 0], china: [0.15, 0.20, [178, 176, 170], 1], seasia: [0.17, 0.20, [178, 173, 162], 1, [206, 200, 188]], southasia: [0.18, 0.18, [184, 178, 166], 0, [84, 82, 80]],
};
export const kerbOf = (st) => { const [h, w, c, lanes, paint] = KERB[st.name] ?? KERB.world; return { h, w, c, lanes, paint }; };
/** A region's quays: the wall's stone and skin, its coping, how much lower (m) a town's river lies, how many stretches have a railing, its iron; null: bridges have a parapet of stone. */
const QUAY = {
    world: [[166, 162, 152], concrete, [186, 183, 174], 1.2, 0.35, grey], france: [[190, 179, 156], stone, [208, 199, 178], 1.7, 0, null], britain: [[146, 132, 116], stone, [176, 172, 164], 1.5, 0.3, [44, 52, 50]], north: [[138, 96, 78], brick, [176, 171, 162], 1.1, 0, [52, 70, 62]],
    mediterranean: [[178, 163, 140], stone, [218, 213, 202], 0.75, 0, null], aegean: [[196, 188, 172], stone, [222, 218, 208], 0.9, 0, null], alps: [[156, 154, 148], stone, [180, 178, 172], 1.0, 0.4, [70, 72, 74]], japan: [[150, 148, 140], stone, [178, 177, 170], 1.6, 0.7, [176, 178, 174]],
    korea: [[168, 164, 156], stone, [186, 184, 178], 1.5, 0.5, [150, 152, 150]], china: [[150, 146, 138], stone, [184, 181, 172], 1.1, 0.4, null], seasia: [[160, 156, 144], concrete, [184, 180, 168], 1.0, 0.5, [104, 124, 116]],
};
/** How much lower (m) than its shore the water of a kind lies: in a town, out of one. */
const DEEP = { ocean: [1.5, 0.8], dock: [1.5, 1.2], river: [1, 0.7], canal: [1, 0.8], lake: [0.7, 0.5], pond: [0.45, 0.4], stream: [0.6, 0.45], ditch: [0.5, 0.5], drain: [0.5, 0.5], swimming_pool: [0.18, 0.18] };
/** A map of n² cells (`k` numbers to each, the c-th of them) read smoothly at column u, row v; 0 past its edge. */
const soft = (a, n, u, v, k = 1, c = 0) => {
    const i = Math.floor(u), j = Math.floor(v), s = u - i, t = v - j, o = k * (j * n + i) + c, p = k * n;
    return i < 0 || j < 0 || i > n - 2 || j > n - 2 ? 0 : (a[o] * (1 - s) + a[o + k] * s) * (1 - t) + (a[o + p] * (1 - s) + a[o + p + k] * s) * t;
};

/** What is sunk here, or null. `near`, `far`: the ground maps (scenery.js groundMap); `reach`: how far (m) calm water is drawn as low as it lies; `depth`: how far calm water lies under the ground, `level`: how high that is over the viewer's foot (geo/lay.js; NaN: not known); `soak`: texels and metres across the soak map, whose third byte says where a street has kerbs. */
export function sunkOf({ map, near, far: wide_ = null, reach = 0, plan, st, soil, coast, fill, blur, soak, w = NOWHERE, depth = null, level = null }) {
    const { n, cell, cover } = near, N = soak.n, C = soak.m / N, lay = new Float32Array(N * N), K = kerbOf(st), Q = QUAY[st.name] ?? QUAY.world;
    // ---- streets with kerbs ----
    const wide = [], own = [], flush = [];
    for (const way of map.ways) {
        const segs = way.segs.filter(({ line: [ax, ay, bx, by, l] }) => Math.hypot(ax + bx, ay + by) / 2 - l / 2 < KERB_M + 8);
        if (!segs.length) continue;
        if (way.cls === 'tram') continue;                      // (its rails lie in the street, which goes on beside them)
        const has = way.rank > 1 && !way.raw && !/service|track|rail|motorway/.test(way.cls) && (way.rank === 3 || K.lanes) && (way.kerb = paved(way, plan, soil, w));
        for (const q of segs) {
            if (!has) { if (!q.foot) flush.push(grownBand(q.line, q.half + 0.7)); continue; }
            wide.push(grownBand(q.line, q.half + 2.2));
            own.push(grownBand(q.line, q.half + 0.35));
        }
    }
    /** Has the ground map a crop's code (geo/land.js till) here, which reads like paving? */
    const tilled = (x, y) => { const p = 4 * (Math.floor(y / cell + n / 2 - 0.5) * n + Math.floor(x / cell + n / 2 - 0.5)); return [p, p + 4, p + 4 * n, p + 4 * n + 4].some((q) => cover[q] + cover[q + 1] > 281); };
    const paint = (list, v) => { for (const r of list) fill([r], N, C, (i) => { lay[i] = v; }); };
    if (wide.length) {
        paint(wide, 1);
        for (const q of map.roads) if (!q.line && !q.foot) fill(q.rings, N, C, (i) => { lay[i] = q.bridge ? 1 : 0; });      // (a bridge's deck has its kerb at the railing)
        paint(flush, 0);
        paint(own, 1);
        // (Where a tram runs beside a carriageway with kerbs that goes on under its rails.)
        const kerbs = (x, y) => { const i = Math.floor(x / C + N / 2), j = Math.floor(y / C + N / 2); return i >= 0 && j >= 0 && i < N && j < N && lay[j * N + i] === 1; }, rails = map.roads.filter(({ cls, street, line }) => cls === 'tram' && street && [0.25, 0.5, 0.75].some((t) => [0, 2.7, -2.7].some((o) => kerbs(line[0] + (line[2] - line[0]) * t - (line[3] - line[1]) / line[4] * o, line[1] + (line[3] - line[1]) * t + (line[2] - line[0]) / line[4] * o))));
        paint(rails.map((q) => grownBand(q.line, q.half + 0.35)), 1);
        blur(lay, N, 2);
        const far = (KERB_M / C) ** 2, h = N / 2 - 0.5;
        for (let j = 0, o = 0; j < N; j++) for (let i = 0; i < N; i++, o++) if ((i - h) ** 2 + (j - h) ** 2 > far || (lay[o] && tilled((i - h) * C, (j - h) * C))) lay[o] = 0;
    }
    const kerbed = (x, y) => soft(lay, N, x / C + N / 2 - 0.5, y / C + N / 2 - 0.5), reaches = Math.max(QUAY_M, reach), beyond = wide_, at4 = (c, x, y) => {
        const k = beyond ? nearBy(x, y) : 1, v = k > 0 ? soft(cover, n, x / cell + n / 2 - 0.5, y / cell + n / 2 - 0.5, 4, c) : 0;
        return (k < 1 ? v * k + (1 - k) * soft(beyond.cover, beyond.n, x / beyond.cell + beyond.n / 2 - 0.5, y / beyond.cell + beyond.n / 2 - 0.5, 4, c) : v) / 255;
    };
    // (Paved and under water at once is a way that is not of tar: geo/lines.js. No more water than the paving leaves room for, and the shore between the two runs as true as elsewhere.)
    const read = (c, x, y) => { const v = at4(c, x, y); return c === 2 && v > 0 ? Math.min(v, 1 - at4(0, x, y)) : v; };
    const road = (x, y) => (wide.length && x * x + y * y < 3900 ? Math.min(read(0, x, y), kerbed(x, y)) : 0);
    const kerbs = wide.length ? contours(cover, n, cell, KERB_M + 2, 0, (x, y) => kerbed(x, y) * 255) : [];
    // ---- calm water ----
    let shores = [], deep = null;
    if (!coast && map.water.length) {
        const soils = map.roads.some((q) => q.soil), both = (x, y) => 255 * (soils ? read(2, x, y) : at4(2, x, y)), R = Math.ceil((QUAY_M + 1) / cell), a = (0.5 - R) * cell, side = 2 * R;
        shores = contours(cover, n, cell, QUAY_M + 1, 2, soils ? (x, y) => { const o = 4 * (Math.floor(y / cell + n / 2) * n + Math.floor(x / cell + n / 2)); return 255 - cover[o]; } : null, 0.055, beyond && { from: RIM[0], at: both });
        // (Farther out by the far map, a metre to a square, about the hole that is done.)
        if (beyond && reaches > QUAY_M) { const c = side * cell / Math.round(side * cell), hole = Math.round(side * cell), more = Math.ceil((reaches + 2 + a) / c); shores.push(...contoursOf(both, a - more * c, a - more * c, hole + 2 * more + 1, c, [more, more + hole], 0.2)); }
        // How deep, by the kinds of water round about: even from one to the next.
        const M = 64, G = gridOf(w, M, 8), sum = new Float32Array(M * M), of = new Float32Array(M * M);
        if (shores.length) for (const r of map.water) {
            const [town, land] = DEEP[r.cls] ?? DEEP.river, x = r[0]?.[0] ?? 0, y = r[0]?.[1] ?? 0;
            let d = null;
            fill(r, M, G.cell, (i) => { d ??= land; const k = smooth(0.15, 0.5, soil.town(((i % M) + 0.5 - G.u) * G.cell, (Math.floor(i / M) + 0.5 - G.v) * G.cell)); const v = land + (town * (town >= 1 ? Q[3] : 1) - land) * k; sum[i] += v; of[i]++; }, G.u, G.v);
            // (Narrower than a cell: by its first corner.)
            if (d === null && Math.hypot(x, y) < 250) { const i = Math.floor(y / G.cell + G.v) * M + Math.floor(x / G.cell + G.u); if (i >= 0 && i < M * M) { sum[i] += 0.3 * land; of[i] += 0.3; } }
        }
        blur(sum, M, 2); blur(of, M, 2);
        blur(sum, M, 1); blur(of, M, 1);
        deep = (x, y) => {
            // (The ground says itself how much lower the water lies: geo/lay.js. What is too narrow for that, a brook, is as deep as usual.)
            const d = depth ? depth(x, y) : NaN;
            if (d === d) return d;
            const u = clamp(x / G.cell + G.u - 0.5, 0, M - 1.001), v = clamp(y / G.cell + G.v - 0.5, 0, M - 1.001), k = soft(of, M, u, v);
            return (k > 1e-4 ? soft(sum, M, u, v) / k : 0.6) * quayLeft(Math.hypot(x, y));
        };
    }
    if (!kerbs.length && !shores.length) return null;
    const drop = (x, y) => K.h * kerbLeft(Math.hypot(x, y));
    return {
        kerbs, shores, st, kerb: K, quay: Q, moors: !/japan|korea/.test(st.name), high: kerbs.length ? K.h : 0, far: shores.length ? reaches : 0, drop, deep, depth, level, road, read, near, wide: beyond,
        /** How far (m) the carriageway lies under the ground here; 0 beside it. */
        street: (x, y) => (road(x, y) >= 0.5 ? drop(x, y) : 0),
        /** … or whatever is sunk here. */
        at(x, y) { const s = this.street(x, y); return s || (deep && x * x + y * y < reaches * reaches && read(2, x, y) >= 0.5 ? deep(x, y) : 0); },
        /** … as high (m) as that is where the drawn ground is `z` high. */
        low(x, y, z) { const s = this.street(x, y); if (s) return z - s; if (!deep || x * x + y * y >= reaches * reaches || !(read(2, x, y) >= 0.5)) return z; const l = level ? level(x, y) : NaN; return l === l ? Math.min(z, l) : z - deep(x, y); },
        /** Where kerbs are, for the soak map's third byte. */
        mask: () => { const out = new Uint8Array(N * N); for (let i = 0; i < out.length; i++) out[i] = 255 * lay[i]; return out; },
    };
}

/** A street has pavements where houses stand close and leave room beside it: judged once for the whole street, by the ground known from the start. */
function paved(way, plan, soil, w) {
    if (way.rank < 3 && way.segs.every((q) => q.half < 2.2)) return false;
    let sum = 0, all = 0, room = 0;
    for (const known of [400, Infinity]) {
        for (const { line: [ax, ay, bx, by, l], half } of way.segs) {
            const x = (ax + bx) / 2, y = (ay + by) / 2, u = (bx - ax) / l, v = (by - ay) / l;
            if (w.off(x, y) > known) continue;
            all += l; sum += l * soil.town(x, y);
            for (const s of [1, -1]) if (!plan.height(x - v * s * (half + 1.2), y + u * s * (half + 1.2))) room += l / 2;
        }
        if (all) break;
    }
    return sum > (way.rank === 3 ? 0.22 : 0.38) * all && room > 0.35 * all;
}
function grownBand([ax, ay, bx, by, l], half) {
    const ux = (bx - ax) / l, uy = (by - ay) / l, e = Math.min(half, 4), nx = -uy * half, ny = ux * half;
    return [ax - ux * e + nx, ay - uy * e + ny, bx + ux * e + nx, by + uy * e + ny, bx + ux * e - nx, by + uy * e - ny, ax - ux * e - nx, ay - uy * e - ny];
}

/**
 * The lines along which a map (n² cells of four bytes about the middle, the `c`-th of them; `most` (x, y): no more than that) passes 127.5, as far as `far` m, what is inside on their left: marching squares, as exact as
 * the map read smoothly, and as straight as it. @returns {number[][]} x, y, … (m); a closed one ends where it begins
 */
export function contours(map, n, cell, far, c, most = null, slack = 0.055, rim = null) {
    const R = Math.min(n / 2 - 2, Math.ceil(far / cell)), i0 = Math.floor(n / 2) - R, W = 2 * R + 1, v = new Float32Array(W * W), X = (i) => (i + i0 + 0.5 - n / 2) * cell;
    for (let j = 0, o = 0; j < W; j++) for (let i = 0, p = 4 * ((j + i0) * n + i0) + c; i < W; i++, o++, p += 4) if (map[p]) v[o] = most ? Math.min(map[p], most(X(i), X(j))) : map[p];
    // (`rim`: so far out, along either axis, another map comes in.)
    if (rim) for (let j = 0, o = 0; j < W; j++) for (let i = 0; i < W; i++, o++) if (Math.max(Math.abs(X(i)), Math.abs(X(j))) > rim.from) v[o] = rim.at(X(i), X(j));
    return trace(v, W, X(0), X(0), cell, slack);
}
/** … along which at(x, y), 0 … 255, does; asked at W² points `cell` m apart from (x0, y0) on, but for the squares from `hole[0]` to `hole[1]` both ways. */
export function contoursOf(at, x0, y0, W, cell, hole, slack) {
    const v = new Float32Array(W * W), [a, b] = hole;
    for (let j = 0, o = 0; j < W; j++) for (let i = 0; i < W; i++, o++) if (!(i > a && i < b && j > a && j < b)) v[o] = at(x0 + i * cell, y0 + j * cell);
    return trace(v, W, x0, y0, cell, slack, (i, j) => i >= a && i < b && j >= a && j < b);
}
function trace(v, W, x0, y0, cell, slack, skip = null) {
    const half = 127.5, next = new Map(), into = new Set(), out = [];
    const E = new Int32Array(4), I = new Uint8Array(4);
    for (let j = 0; j < W - 1; j++) for (let i = 0; i < W - 1; i++) {
        const o = j * W + i, a = v[o] >= half, b = v[o + 1] >= half, c = v[o + W + 1] >= half, d = v[o + W] >= half;
        if ((a === b && b === c && c === d) || skip?.(i, j)) continue;
        // The square's sides, counter-clockwise: the line comes in where one leaves the inside, and goes out where one last entered it.
        E[0] = 2 * o; E[1] = 2 * (o + 1) + 1; E[2] = 2 * (o + W); E[3] = 2 * o + 1;
        I[0] = a; I[1] = b; I[2] = c; I[3] = d;
        for (let k = 0; k < 4; k++) if (I[k] && !I[(k + 1) & 3]) { let q = (k + 3) & 3; while (!(I[(q + 1) & 3] && !I[q])) q = (q + 3) & 3; next.set(E[k], E[q]); into.add(E[q]); }
    }
    const point = (e, to) => { const o = e >> 1, s = e & 1 ? W : 1, a = v[o], t = (half - a) / (v[o + s] - a), x = o % W, y = (o - x) / W; to.push(x0 + (x + (e & 1 ? 0 : t)) * cell, y0 + (y + (e & 1 ? t : 0)) * cell); };
    const walk = (from) => { const p = []; let e = from; do { point(e, p); const q = next.get(e); next.delete(e); e = q; } while (e !== undefined && e !== from); if (e === from) point(from, p); if (p.length >= 6) out.push(straight(p, slack)); };
    for (const e of [...next.keys()]) if (!into.has(e)) walk(e);
    for (const e of [...next.keys()]) if (next.has(e)) walk(e);
    return out;
}
/** Leaves out the points a line can do without by `slack` m (Douglas and Peucker). */
function straight(p, slack) {
    const n = p.length / 2, keep = new Uint8Array(n), todo = [];
    keep[0] = keep[n - 1] = 1;
    // (A closed line has no ends: cut at the point farthest from its first.)
    let mid = 0, most = 0;
    if (p[0] === p[2 * n - 2] && p[1] === p[2 * n - 1]) for (let i = 1; i < n; i++) { const d = Math.hypot(p[2 * i] - p[0], p[2 * i + 1] - p[1]); if (d > most) { most = d; mid = i; } }
    if (mid) { keep[mid] = 1; todo.push(0, mid, mid, n - 1); } else todo.push(0, n - 1);
    while (todo.length) {
        const b = todo.pop(), a = todo.pop(), x = p[2 * a], y = p[2 * a + 1], dx = p[2 * b] - x, dy = p[2 * b + 1] - y, l = Math.hypot(dx, dy) || 1;
        let far = slack, at = 0;
        for (let i = a + 1; i < b; i++) { const d = Math.abs((p[2 * i] - x) * dy - (p[2 * i + 1] - y) * dx) / l; if (d > far) { far = d; at = i; } }
        if (at) { keep[at] = 1; todo.push(a, at, at, b); }
    }
    const out = [];
    for (let i = 0; i < n; i++) if (keep[i]) out.push(p[2 * i], p[2 * i + 1]);
    return out;
}

/**
 * Goes along a line stone by stone: visit(a, b), each {x, y: on the line; nx, ny: toward what is sunk, longer in a corner; r: how far off; u: metres along the map}. The
 * joints lie on the map (every `step` metres of the axis the line runs along), so that they stay where they are from place to place.
 */
function along(p, w, stepOf, visit) {
    const n = p.length / 2, closed = p[0] === p[2 * n - 2] && p[1] === p[2 * n - 1], dir = (i) => { const x = p[2 * i + 2] - p[2 * i], y = p[2 * i + 3] - p[2 * i + 1], l = Math.hypot(x, y) || 1; return [x / l, y / l, l]; };
    const D = Array.from({ length: n - 1 }, (_, i) => dir(i));
    const corner = (i) => { const a = D[i - 1] ?? (closed ? D[n - 2] : D[0]), b = D[i] ?? (closed ? D[0] : D[n - 2]), k = 1 / Math.max(1 + a[0] * b[0] + a[1] * b[1], 0.45); return [-(a[1] + b[1]) * k, (a[0] + b[0]) * k]; };
    let N0 = corner(0);
    for (let i = 0; i < n - 1; i++) {
        const [ux, uy, l] = D[i], N1 = corner(i + 1), x = p[2 * i], y = p[2 * i + 1], flat = Math.abs(ux) > Math.abs(uy), step = stepOf(Math.hypot(x + ux * l / 2, y + uy * l / 2) - l / 2), c = flat ? w.X(x) : w.Y(y), g = (flat ? ux : uy) * w.s;
        const at = (t) => { const s = t / l, X = x + ux * t, Y = y + uy * t; return { x: X, y: Y, nx: N0[0] + (N1[0] - N0[0]) * s, ny: N0[1] + (N1[1] - N0[1]) * s, r: Math.hypot(X, Y), u: c + g * t }; };
        let a = at(0);
        const ts = [];
        for (let k = Math.ceil(Math.min(c, c + g * l) / step) * step; k < Math.max(c, c + g * l); k += step) { const t = (k - c) / g; if (t > 0.08 && t < l - 0.08) ts.push(t); }
        if (g < 0) ts.reverse();
        for (const t of [...ts, l]) { const b = at(t); visit(a, b, ux, uy, flat); a = b; }
        N0 = N1;
    }
}

/**
 * Puts up what stands along the lines: kerb stones, lowered where one crosses (`zebras`: x, y, direction, half the street's width) and where a drive or a lane without pavement comes in; quays and banks.
 * `rail`: puts up a railing in the fine mesh (town.js bars); `walls`: what is in the way of a foot there (town.js buildTown).
 * @param {object} m town.js Sheet, the solid one @param {(x:number, y:number) => number} ground the drawn terrain
 */
export function buildEdges(m, sunk, ground, { map, soil, zebras = [], walls = [], rail = () => {}, fill, w = NOWHERE }) {
    m.quiet = true;
    const { kerb: K, drop, deep, read } = sunk, P = (a, o, z) => [a.x + a.nx * o, a.y + a.ny * o, a.z + z], shade = (c, k) => c.map((v) => Math.min(255, v * k));
    const lot = (a, k) => hash(Math.round(w.X(a.x) / 2), Math.round(w.Y(a.y) / 2), k);
    for (const line of sunk.kerbs) along(line, w, (r) => (r < 34 ? 1 : 2), (a, b, ux, uy) => {
        const x = (a.x + b.x) / 2, y = (a.y + b.y) / 2, r = Math.hypot(x, y), g = Math.min(K.w, 0.3);
        if (r > 59) return;
        m.at(x, y, 1.5);
        for (const p of [a, b]) {
            p.z = ground(p.x, p.y); p.h = drop(p.x, p.y);
            // How far it is let down to the street: 1 a ramp.
            p.low = read(0, p.x, p.y) > 0.66 ? 1 : 0;
            for (const [X, Y, u, v, wide] of zebras) { const s = Math.abs((p.x - X) * u + (p.y - Y) * v); if (s < 2.7 && Math.abs((p.y - Y) * u - (p.x - X) * v) < wide + 1.5) p.low = Math.max(p.low, 1 - smooth(1.6, 2.5, s)); }
        }
        const tone = 0.93 + 0.14 * hash(Math.floor(Math.min(a.u, b.u) + 0.01), Math.round(w.X(x) / 8) + Math.round(w.Y(y) / 8), 71), low = (a.low + b.low) / 2;
        const painted = K.paint && low < 0.5 && hash(Math.round(w.X(x) / 60), Math.round(w.Y(y) / 60), 72) < 0.4 && Math.floor(Math.min(a.u, b.u) + 0.01) % 2 === 0, c = shade(painted ? K.paint : K.c, 0.84 * tone);      // (street stone is never clean)
        const out = (p) => 0.05 + 0.5 * p.low, u0 = a.u % 300, u1 = u0 + b.u - a.u;
        // The stone's top, a bevel, its face. (Dirt gathers along its foot.)
        m.as(shade(c, 1.06), MAT.plain, 3).stone(P(a, 0.03, 0.012), P(b, 0.03, 0.012), P(b, -g, 0.008), P(a, -g, 0.008), u0, u1, 0.08, 0.08 + g);
        m.as(shade(c, 0.98), MAT.plain, 3).stone(P(a, out(a), -a.h - 0.004), P(b, out(b), -b.h - 0.004), P(b, 0.03, 0.012), P(a, 0.03, 0.012), u0, u1, 0.1, 0.3, shade(c, 0.70 + 0.2 * low));
    });
    if (deep) quays(m, sunk, ground, { map, soil, walls, rail, fill, w, P, shade, lot });
    m.quiet = false;
}

/** Walls, copings, steps and rings where the water lies in a town, banks elsewhere, and the bridges (geo/bridges.js). */
function quays(m, sunk, ground, { map, soil, walls, rail, fill, w, P, shade, lot }) {
    const { quay: [WALL, skin, TOP, , rails, iron], read, level, far } = sunk, { plain } = MAT;
    // (From the ground as it is drawn, coarser than it is worked out, down to where the water is: a wall ends in it.)
    const deep = !level ? sunk.deep : (x, y) => { const z = level(x, y); return z === z ? Math.max(0, ground(x, y) - z) : sunk.deep(x, y); };
    // Where bridges are (cells of a metre).
    const B = 2 * far + 8, deck = new Uint8Array(B * B);
    for (const q of map.roads) if (q.bridge) fill(q.line ? [grownBand(q.line, q.half + 1)] : q.rings, B, 1, (i) => { deck[i] = 1; });
    const bridge = (x, y) => { const i = Math.floor(x + B / 2), j = Math.floor(y + B / 2); return i >= 0 && j >= 0 && i < B && j < B && deck[j * B + i] === 1; };
    const spans = spansOf({ map, st: sunk.st, deep, whole: sunk.depth ?? deep, ground, read, far, wall: WALL, skin, top: TOP, fill, w });
    spans.build(m);
    sunk.below = spans.below;
    const GRASS = [106, 122, 78], EARTH = [92, 86, 62], MUD = [56, 51, 42];
    /** (A harbour's own ground has few houses: those behind it count.) */
    const built = (x, y) => soil.town(x, y) > 0.3 || [[45, 0], [-45, 0], [0, 45], [0, -45]].some(([u, v]) => soil.town(x + u, y + v) > 0.42);
    /** What the shore is made of at p: 0 a bank … 1 a wall (so high nothing else stands, lawn behind it or not); 2 a bridge. */
    const kind = (p) => { const x = p.x - p.nx * 1.4, y = p.y - p.ny * 1.4; return bridge(x, y) ? 2 : deep(p.x, p.y) > 1.9 ? 1 : read(1, x, y) > 0.5 && read(1, x - p.nx * 2, y - p.ny * 2) > 0.5 ? 0 : built(x, y) || read(0, x, y) > 0.5 ? 1 : 0; };
    // Where all this ends a wall does it, from the water to the ground that goes on there; in the middle of a river there is nothing to close.
    if (level) for (let n = Math.ceil(TAU * far / 2.5), i = 0, last = null; i <= n; i++) {
        const t = TAU * i / n, x = Math.sin(t) * (far - 0.05), y = Math.cos(t) * (far - 0.05), low = level(x, y), q = { x, y, low, z: ground(x, y) };
        if (last && low === low && last.low === last.low && Math.max(q.z - low, last.z - last.low) > 0.08) {
            const X = (x + last.x) / 2, Y = (y + last.y) / 2, under = !(read(2, X, Y) >= 0.35) && !!spans.under(X, Y);
            if (under || read(2, X, Y) >= 0.35) m.at(X, Y, 3).as(shade(WALL, under ? 0.34 : 0.62), plain, 5).stone([last.x, last.y, last.low - 0.4], [x, y, low - 0.4], [x, y, q.z + 0.03], [last.x, last.y, last.z + 0.03], 0, 2.5, 0, 1);
        }
        last = q;
    }
    for (const line of sunk.shores) {
        // (Its own stretch of one kind: single stones of another would look like teeth.)
        const run = [];
        along(line, w, (r) => (r > 230 ? 4 : 2), (a, b, ux, uy) => { if (Math.min(a.r, b.r) < far) run.push([a, b, ux, uy, kind({ x: (a.x + b.x) / 2, y: (a.y + b.y) / 2, nx: -uy, ny: ux })]); });
        const K = run.map((q) => q[4]), n = K.length;
        for (let i = 0; i < n; i++) if (K[i] < 2) { let s = 0, k = 0; for (let j = Math.max(0, i - 5); j <= Math.min(n - 1, i + 5); j++) if (K[j] < 2) { s += K[j]; k++; } run[i][4] = s * 2 > k ? 1 : 0; }
        /** A railing or a parapet: on bridges and where one would fall deep always, along other quays by stretches of some 40 m. */
        const fencedAt = (q) => { if (!q || !q[4]) return false; const [a, b, , , k] = q; return k === 2 || Math.min(deep(a.x, a.y), deep(b.x, b.y)) > FALL || (hash(Math.round(w.X((a.x + b.x) / 2) / 40), Math.round(w.Y((a.y + b.y) / 2) / 40), 77) < rails && Math.max(deep(a.x, a.y), deep(b.x, b.y)) > 0.6 && read(1, a.x - a.nx * 1.4, a.y - a.ny * 1.4) < 0.5); };
        run.forEach(([a, b, ux, uy, k], i) => {
            for (const p of [a, b]) { p.z = ground(p.x, p.y); p.d = deep(p.x, p.y); }
            const D = Math.max(a.d, b.d), r = Math.min(a.r, b.r), laid = r < BOND ? [MAT.skin, skin + LONE] : [plain, ALONE], u0 = a.u % 300, u1 = u0 + b.u - a.u, x = (a.x + b.x) / 2, y = (a.y + b.y) / 2, z = (a.z + b.z) / 2, half = Math.hypot(b.x - a.x, b.y - a.y) / 2, block = (c, q) => hash(Math.round(w.X(x) / c), Math.round(w.Y(y) / c), q);
            /** A face along the stone, from o, h (out, up) to another; `under`: its lower edge's colour. */
            const band = (o, h, o2, h2, v0, v1, foot) => m.stone(P(a, o, h), P(b, o, h), P(b, o2, h2), P(a, o2, h2), u0, u1, v0, v1, foot);
            /** The same, looking out over the water: only so may its back be dark (LONE). */
            const front = (o, h, o2, h2, v0, v1, foot) => m.stone(P(b, o, h), P(a, o, h), P(a, o2, h2), P(b, o2, h2), u1, u0, v0, v1, foot);
            if (D < 0.02) return;
            m.at(x, y, 3);
            if (k === 0) {
                // A bank: grass over its edge, earth, mud at the water.
                const wide = (p) => 0.25 + p.d * (0.9 + 0.5 * lot(p, 73)), t = 0.88 + 0.24 * lot(a, 74), T = 0.88 + 0.24 * lot(b, 74), t0 = (t + T) / 2;
                const rows = [[-0.35, -0.02], [0.16, 0.12], [0.55, 0.62], [1, 1.12]], at = (p, [o, z]) => P(p, o < 0 ? o : o * wide(p), z < 0 ? 0.02 : -z * p.d - 0.02), tint = [GRASS, GRASS, EARTH, MUD].map((c) => shade(c, t0));
                for (let q = 1; q < 4; q++) m.as(tint[q - 1], MAT.plain, 4).stone(at(a, rows[q]), at(b, rows[q]), at(b, rows[q - 1]), at(a, rows[q - 1]), u0, u1, 1.8 - 0.5 * q, 2.3 - 0.5 * q, tint[q]);
                return;
            }
            const under = k === 2, top = 0.05, lip = under ? 0.10 : 0.07, back = under ? 0.25 : 0.42, thick = Math.min(under ? 0.45 : 0.22, 0.4 * D);
            // The coping, or a deck's edge.
            m.as(shade(TOP, 0.8 + 0.12 * lot(a, 76)), plain, 3); band(lip, top, -back, top, 0.05, 0.55);
            m.as(shade(TOP, 0.84), plain, 3); band(lip, -thick, lip, top, 0, thick + top); band(-back, -0.02, -back, top, 0, 0.1);
            const fenced = fencedAt(run[i]);
            if (fenced && r < 100) {
                const low = Math.min(a.z, b.z) + top, [X, Y] = P(a, under ? 0 : -0.12, 0), [X2, Y2] = P(b, under ? 0 : -0.12, 0);
                if ((under || D > FALL) && !iron) {
                    m.as(shade(TOP, 0.86), MAT.skin, skin); band(0.09, 0.03, 0.09, 0.84, 0, 0.8); band(-0.21, 0.03, -0.21, 0.84, 0, 0.8);
                    m.as(shade(TOP, 0.95), plain, 3); band(0.13, 0.92, -0.25, 0.92, 0.05, 0.4); band(0.13, 0.83, 0.13, 0.92, 0, 0.1); band(-0.25, 0.83, -0.25, 0.92, 0, 0.1);
                } else {
                    rail(X, Y, X2, Y2, a.z + top, 1, iron ?? grey, 0, b.z + top);      // (as the ground climbs)
                    m.as(iron ?? grey).rod(X, Y, a.z + top - 0.02, a.z + top + 1.04, 0.03);
                    if (!fencedAt(run[i + 1])) m.rod(X2, Y2, b.z + top - 0.02, b.z + top + 1.04, 0.03);
                }
                walls.push(X, Y, X2, Y2, 0.12, low + 0.95, 1);
            }
            const over = under && spans.under(b.x, b.y, b.nx, b.ny) && spans.under(a.x, a.y, a.nx, a.ny);
            // (Of a square laid over the water the map says no more: that stands on a wall.)
            if (over) {
                // Its side, down to its underside or a pier's foot.
                let last = null;
                for (const s of spans.cuts(over.b, a, b, spanSteps(r))) {
                    const q = { x: a.x + (b.x - a.x) * s, y: a.y + (b.y - a.y) * s, nx: a.nx + (b.nx - a.nx) * s, ny: a.ny + (b.ny - a.ny) * s, z: a.z + (b.z - a.z) * s, u: u0 + (u1 - u0) * s }, h = spans.under(q.x, q.y, q.nx, q.ny) ?? spans.under(a.x, a.y, a.nx, a.ny);
                    q.low = Math.min(h.z - q.z, -thick); q.wet = h.water - q.z; q.solid = h.solid; q.look = spans.look(h.b); q.arch = h.arch;
                    if (last) {
                        const { c, skin: made, edge } = q.look, V = (p, o, z) => P(p, o, z), foot = (last.solid || q.solid) ? c.map((v, k) => v * [0.40, 0.45, 0.36][k]) : shade(c, 0.70);
                        m.as(shade(c, 0.86), ...(r < BOND ? [MAT.skin, made + LONE] : [plain, ALONE])).stone(V(q, 0.02, q.low), V(last, 0.02, last.low), V(last, 0.02, -thick), V(q, 0.02, -thick), q.u, last.u, q.low, -thick, foot, last.low);
                        // The ring of an arch's own stones.
                        if (q.arch && !q.solid && !last.solid && r < 110) { const up = (p) => Math.min(p.low + 0.42, -thick + 0.02); m.as(shade(edge, 0.80), plain, 3).stone(V(last, 0.05, last.low), V(q, 0.05, q.low), V(q, 0.05, up(q)), V(last, 0.05, up(last)), last.u, q.u, 0, 0.42); }
                    }
                    last = q;
                }
                return;
            }
            // The wall: dry above, green and dark where the water reaches.
            const wet = Math.min(0.2 + 0.13 * D, 0.5 * D) - D, pale = shade(WALL, 0.74);
            m.as(WALL, ...laid); front(0.02, wet, 0.02, -thick, wet, -thick, pale);
            m.as(pale, ...laid); front(0.03, -D - 0.4, 0.02, wet, -D - 0.4, wet, WALL.map((v, q) => v * [0.43, 0.49, 0.38][q]));
            if (r > 90 || D < 0.6 || half < 0.45 || read(2, a.x + a.nx * 9, a.y + a.ny * 9) < 0.5) return;      // (nobody moors in a brook)
            // Now and then steps go down to the water, or there is a ladder, a ring, a bollard: each at its own spot of the map.
            const n = Math.max(3, Math.round(D / 0.17)), l = lot(a, 75), put = (o, s, h, h2, hx, hy) => m.box(x + ux * s - uy * o, y + uy * s + ux * o, z + h, z + h2, ux, uy, hx, hy, true);
            if (!fenced && block(9, 78) < 0.07) for (let k = 0, o = 0; k < n; k++) { const e = (k + 1) * 0.32 + 0.04; m.as(TOP.map((v, q) => v * (0.8 + 0.03 * (k % 2)) * (k > n - 4 ? [0.62, 0.68, 0.55][q] : 1)), plain, 3); put((o + e) / 2, 0, -D - 0.4, -(k + 0.55) * D / n, half, (e - o) / 2); o = e; }
            else if (l < 0.035) {
                m.as([96, 78, 64]);
                for (const s of [-0.22, 0.22]) put(0.13, s, -D - 0.3, 0.05, 0.022, 0.03);
                for (let h = -D + 0.15; h < -0.05; h += 0.28) put(0.13, 0, h, h + 0.03, 0.22, 0.02);
            } else if (l < 0.10) { m.as([52, 50, 48]); put(0.06, 0, -0.5, -0.34, 0.07, 0.035); }
            else if (l < 0.13 && D > 0.9 && sunk.moors) m.as([52, 50, 48]).drum(x + uy * 0.2, y - ux * 0.2, z + top, z + top + 0.34, 0.10, 0.04).drum(x + uy * 0.2, y - ux * 0.2, z + top + 0.30, z + top + 0.40, 0.15, 0.03);
        });
    }
}

/**
 * Where the ground's own depth, which goes ahead of the picture, has to stay under what is sunk (TERRAIN_VERT AHEAD): 255 at every corner of the mesh that has water, a bridge over it or stairs that go down (`wells`) in one of its triangles, as
 * they are drawn from high up or from the street; 0 elsewhere: there it hides whatever lies behind it, and nobody works on that for nothing. (All of it as low as the lowest water hid next to nothing.) @returns {Uint8Array}
 */
export function lowOver({ pos, A, K, index, street }, sunk, wells = []) {
    const C = 4, far = Math.max(sunk?.far ?? 0, ...wells.map(([x, y]) => Math.hypot(x, y) + 8)), M = sunk?.wet ? sunk.wet.M : 2 * Math.ceil((far + 24) / C), W = M + 1, on = new Uint8Array(M * M), sum = new Int32Array(W * W), low = new Uint8Array(A * K), slot = (v) => clamp(Math.floor(v / C + M / 2), 0, M - 1);
    if (!(far > 0)) return low;
    if (sunk?.wet) on.set(sunk.wet.on);
    for (const [x, y] of wells) for (const a of [-3, 0, 3]) for (const b of [-3, 0, 3]) on[slot(y + b) * M + slot(x + a)] = 1;
    // (How many of them lie before each: whether any is in a rectangle takes four looks.)
    for (let j = 0; j < M; j++) for (let i = 0, s = 0; i < M; i++) { s += on[j * M + i]; sum[(j + 1) * W + i + 1] = sum[j * W + i + 1] + s; }
    const any = (...v) => {
        let x0 = Infinity, x1 = -Infinity, y0 = Infinity, y1 = -Infinity;
        for (const p of v) { const x = pos[3 * p], y = pos[3 * p + 1]; if (x < x0) x0 = x; if (x > x1) x1 = x; if (y < y0) y0 = y; if (y > y1) y1 = y; }
        const a = slot(x0 - 1), b = slot(x1 + 1) + 1, c = slot(y0 - 1), d = slot(y1 + 1) + 1;
        if (sum[d * W + b] - sum[c * W + b] - sum[d * W + a] + sum[c * W + a] > 0) for (const p of v) low[p] = 255;
    };
    let last = 1;
    while (last < K - 1 && pos[3 * last * A + 1] < far + 12) last++;
    for (let k = 0; k < last; k++) for (let a = 0; a < A; a++) { const p = k * A + a, q = k * A + (a + 1) % A; any(p, q, q + A, p + A); }
    for (const [first, count] of street) for (let k = first; k < first + count; k += 3) if (Math.min(index[k], index[k + 1], index[k + 2]) < last * A) any(index[k], index[k + 1], index[k + 2]);
    return low;
}

/**
 * The sheet that shows what is sunk: the terrain's own mesh where there is some of it, as much lower; `sink`: 1 a carriageway, 2 water (2.3 by a bridge), 3 water under it, and how deep.
 * `most`: nothing of it lies lower (m) than that under the ground.
 * @param {{pos:Float32Array, normal:Int8Array, tone:Uint8Array, A:number, K:number}} terrain
 */
export function sunkSheet(terrain, sunk) {
    const { pos, normal, tone, A, K, street } = terrain, { n: n0, cell, cover } = sunk.near, C = 4, M = 2 * Math.ceil((Math.max(sunk.far, QUAY_M) + 40) / C), parts = [], decked = new Uint8Array(M * M), { min, max } = Math;
    for (const [kind, far, depth] of [[1, sunk.high && KERB_M + 3, sunk.drop], [2, sunk.far && sunk.far + 12, sunk.deep], [3, sunk.below?.length && sunk.far + 3, sunk.deep]]) {
        if (!far) continue;
        // Which squares of 4 m have any of it.
        const on = new Uint8Array(M * M), slot = (v) => clamp(Math.floor(v / C + M / 2), 0, M - 1);
        if (kind === 3) for (let i = 0; i < sunk.below.length; i += 2) on[slot(sunk.below[i + 1]) * M + slot(sunk.below[i])] = 1;
        else for (let j = 0, R = Math.min(n0 / 2, Math.ceil(far / cell)), i0 = n0 / 2 - R; j < 2 * R; j++) for (let i = 0, y = (j + 0.5 - R) * cell, row = slot(y) * M, p = 4 * ((j + i0) * n0 + i0) + 2 * (kind - 1); i < 2 * R; i++, p += 4) if (cover[p] > 45 && (kind === 1 || cover[p] >= cover[p - 2])) {
            const x = (i + 0.5 - R) * cell, o = row + slot(x);
            // (Read smoothly it reaches a cell farther.)
            if (!on[o] && (kind === 2 || sunk.road(x, y) > 0.15)) on[o] = 1;
        }
        // (Past the near map by the far one, cell by cell: read smoothly each reaches as far as its neighbours.)
        if (kind === 2 && far > QUAY_M + 12) for (let { n, cell: c, cover: a } = sunk.wide, R = min(n / 2, Math.ceil((far + C) / c)), j = n / 2 - R; j < n / 2 + R; j++) for (let i = n / 2 - R, y = (j + 0.5 - n / 2) * c; i < n / 2 + R; i++) {
            const p = 4 * (j * n + i), x = (i + 0.5 - n / 2) * c;
            if (a[p + 2] < 60 || a[p + 2] < 0.6 * a[p] || max(Math.abs(x), Math.abs(y)) < RIM[0] - c || x * x + y * y > (far + 2 * C) ** 2) continue;
            for (let v = slot(y - c), v1 = slot(y + c), u1 = slot(x + c); v <= v1; v++) for (let u = slot(x - c); u <= u1; u++) on[v * M + u] = 1;
        }
        if (kind > 1) { sunk.wet ??= { on: new Uint8Array(M * M), M }; for (let o = 0; o < on.length; o++) if (on[o]) sunk.wet.on[o] = 1; }
        const verts = [], index = [];
        if (kind === 2 && sunk.below?.length) for (let i = 0; i < sunk.below.length; i += 2) { const a = slot(sunk.below[i]), b = slot(sunk.below[i + 1]); for (let v = max(0, b - 3); v <= min(M - 1, b + 3); v++) for (let u = max(0, a - 3); u <= min(M - 1, a + 3); u++) decked[v * M + u] = 1; }
        let last = 1;
        while (last < K - 1 && pos[3 * last * A + 1] < far + 2) last++;
        // (Paint lies on the carriageway to a hair, so that is what the ground beside it is drawn of, for an eye in the street: geo/ground-lod.js; nothing does on the water, and it is level: there a cell is some metres wide, and past `INNER` m, where fewer spokes are left out, the two reach over each other.)
        const ringAt = (k) => pos[3 * k * A + 1], inside = kind === 1 ? (() => { let k = (K - 1) % SQUARE; while (k + SQUARE < last && ringAt(k + SQUARE) < EVEN) k += SQUARE; return k; })() : 0;
        // (From where the kerbs run out it climbs back to the pavement, ring by ring: in larger triangles it came out some centimetres low, and there was a slit. The two reach over each other by a square.)
        const bands = kind === 1 ? [{ k0: inside, k1: last, wide: 1, step: () => 0 }] : (() => { let k = 0; while (k < last && ringAt(k) < INNER) k++; const step = (r) => clamp(0.07 * r, 1, 7); return [{ k0: 0, k1: k, wide: 16, step }, { k0: max(0, k - 2), k1: last, wide: 4, step }]; })();
        // (The ground's own triangles reach up to a square of it past the last ring.)
        const at = new Int32Array(Math.min(K, Math.max(last + 1, inside + 2 * SQUARE + 1)) * A).fill(-1), vert = (p) => { if (at[p] < 0) at[p] = verts.push(p) - 1; return at[p]; };
        if (kind === 1) for (const [first, count] of street) for (let k = first; k < first + count; k += 3) {
            const [a, b, c] = [terrain.index[k], terrain.index[k + 1], terrain.index[k + 2]], ring = Math.floor(min(a, b, c) / A);
            if (ring >= inside + SQUARE) continue;
            const x1 = pos[3 * a], x2 = pos[3 * b], x3 = pos[3 * c], y1 = pos[3 * a + 1], y2 = pos[3 * b + 1], y3 = pos[3 * c + 1], i0 = slot(min(x1, x2, x3) - 0.6), i1 = slot(max(x1, x2, x3) + 0.6), j1 = slot(max(y1, y2, y3) + 0.6);
            let any = 0;
            for (let j = slot(min(y1, y2, y3) - 0.6); j <= j1 && !any; j++) for (let i = i0; i <= i1; i++) any |= on[j * M + i];
            if (any) index.push(vert(a), vert(b), vert(c));
        }
        for (const { k0, k1, wide, step } of bands) for (let k = k0, next = k; k < k1; k = next) {
            next = k + 1;
            while (next < k1 && ringAt(next + 1) - ringAt(k) < step(ringAt(k))) next++;
            for (let a = 0; a < A; a += wide) {
            const p = k * A + a, q = k * A + (a + wide) % A, r = next * A + a, t = next * A + (a + wide) % A, x1 = pos[3 * p], x2 = pos[3 * q], x3 = pos[3 * r], x4 = pos[3 * t], y1 = pos[3 * p + 1], y2 = pos[3 * q + 1], y3 = pos[3 * r + 1], y4 = pos[3 * t + 1];
            const i0 = slot(min(x1, x2, x3, x4) - 0.6), i1 = slot(max(x1, x2, x3, x4) + 0.6), j1 = slot(max(y1, y2, y3, y4) + 0.6);
            let any = 0;
            for (let j = slot(min(y1, y2, y3, y4) - 0.6); j <= j1 && !any; j++) for (let i = i0; i <= i1; i++) any |= on[j * M + i];
            if (!any) continue;
            // (Of a brook nobody knows how high it lies: it follows the ground, ring by ring, as that is drawn.)
            if (kind > 1 && (next > k + 1 || wide > 4) && !(sunk.level && [p, q, r, t].every((c) => { const z = sunk.level(pos[3 * c], pos[3 * c + 1]); return z === z; }))) {
                for (let i = k; i < next; i++) for (let c = a; c < a + wide; c += 4) { const e = vert(i * A + c), g = vert((i + 1) * A + (c + 4) % A); index.push(e, vert(i * A + (c + 4) % A), g, e, g, vert((i + 1) * A + c)); }
                continue;
            }
            const e = vert(p), g = vert(t);
            index.push(e, vert(q), g, e, g, vert(r));
            }
        }
        parts.push({ kind, depth, verts, index, decked: kind === 2 ? (x, y) => decked[slot(y) * M + slot(x)] : null });
    }
    const n = parts.reduce((s, p) => s + p.verts.length, 0);
    if (!n) return null;
    const out = { pos: new Float32Array(3 * n), normal: new Int8Array(4 * n), tone: new Uint8Array(4 * n), sink: new Float32Array(2 * n), index: new Uint32Array(parts.reduce((s, p) => s + p.index.length, 0)), most: 0.2 };
    let v = 0, o = 0;
    for (const { kind, depth, verts, index, decked: by } of parts) {
        for (const i of index) out.index[o++] = v + i;
        for (const p of verts) {
            // (Calm water by its own height where that is known: the drawn ground over it is not everywhere what was worked out.)
            const z = kind > 1 && sunk.level ? sunk.level(pos[3 * p], pos[3 * p + 1]) : NaN, d = z === z ? pos[3 * p + 2] - z : Math.max(0, depth(pos[3 * p], pos[3 * p + 1]));
            out.pos.set([pos[3 * p], pos[3 * p + 1], pos[3 * p + 2] - d], 3 * v);
            out.normal.set(normal.subarray(4 * p, 4 * p + 4), 4 * v);
            if (kind > 1) {
                // Water lies level where the ground over it does not: its slope is the ground's less what it lies lower.
                const x = pos[3 * p], y = pos[3 * p + 1];
                if (z === z) { const s = 6, l0 = (v) => (v === v ? v : z), a = (l0(sunk.level(x - s, y)) - l0(sunk.level(x + s, y))) / (2 * s), b = (l0(sunk.level(x, y - s)) - l0(sunk.level(x, y + s))) / (2 * s), l = 127 / Math.hypot(a, b, 1); out.normal[4 * v] = a * l; out.normal[4 * v + 1] = b * l; out.normal[4 * v + 2] = l; }
                else { const s = Math.max(4, Math.hypot(x, y) * 0.007), up = Math.max(normal[4 * p + 2], 1), a = normal[4 * p] / up + (depth(x + s, y) - depth(x - s, y)) / (2 * s), b = normal[4 * p + 1] / up + (depth(x, y + s) - depth(x, y - s)) / (2 * s), l = 127 / Math.hypot(a, b, 1);
                out.normal[4 * v] = a * l; out.normal[4 * v + 1] = b * l; out.normal[4 * v + 2] = l; }
            }
            out.tone.set(tone.subarray(4 * p, 4 * p + 4), 4 * v);
            out.sink.set([kind + (by?.(pos[3 * p], pos[3 * p + 1]) ? 0.3 : 0), d], 2 * v++);
            if (d + 0.1 > out.most) out.most = d + 0.1;
        }
    }
    return out;
}
